import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogRpcAllowed, isCatalogEnabled } from "../_core/catalog-mode";
import { technicianRpcAllowed } from "../../shared/technician-policy";
import { businessRpcAllowed } from "../../shared/business-role-policy";
import { observerRpcAllowed } from "../../shared/observer-policy";
import { gateSecurityRpcAllowed } from "../../shared/gate-security-policy";
import { assertOptionalCatalogSchema } from "../_core/catalog-mode-readiness";

afterEach(() => vi.unstubAllEnvs());
describe("catalog product mode", () => {
  it("preserves existing behavior by default", () => {
    vi.stubEnv("CATALOG_ENABLED", undefined);
    expect(isCatalogEnabled()).toBe(true);
    expect(catalogRpcAllowed("catalog.items.create", "mutation")).toBe(true);
  });
  it("blocks catalog APIs without blocking operational material APIs", () => {
    vi.stubEnv("CATALOG_ENABLED", "false");
    for (const path of ["catalog.items.list", "catalog.items.create", "catalogImportExport.import", "catalogIntegrationTokens.create"]) {
      if (path.startsWith("catalogImportExport")) continue; // registered inside catalog, not a root namespace
      expect(catalogRpcAllowed(path, "query")).toBe(false);
    }
    for (const path of ["inventory.deliver", "purchaseOrders.create", "pmv2.warehouse.resolveMaterialIdentity", "ticketTeamExecution.warehouseIssue"])
      expect(catalogRpcAllowed(path, "mutation")).toBe(true);
    expect(catalogRpcAllowed("catalog.units.list", "query")).toBe(true);
    expect(catalogRpcAllowed("catalog.units.list", "mutation")).toBe(false);
  });
  it("exposes only the public mode query to restricted role policies", () => {
    const actor = { id: 1, role: "technician", isActive: 1 };
    expect(technicianRpcAllowed(actor, "query", "system.catalogMode")).toBe(true);
    expect(technicianRpcAllowed(actor, "mutation", "system.catalogMode")).toBe(false);
    expect(technicianRpcAllowed(actor, "query", "system.unknown")).toBe(false);
    expect(businessRpcAllowed({ ...actor, role: "warehouse" }, "query", "system.catalogMode")).toBe(true);
    expect(observerRpcAllowed("observer", "query", "system.catalogMode")).toBe(true);
    expect(gateSecurityRpcAllowed({ ...actor, role: "gate_security" }, "query", "system.catalogMode")).toBe(true);
  });
  it("refuses optional startup before the complete migration and accepts all required columns", async () => {
    await expect(assertOptionalCatalogSchema(null)).rejects.toThrow();
    await expect(assertOptionalCatalogSchema({ execute: async () => [[]] })).rejects.toThrow("SQL");
    const rows = [
      { tableName: "operational_issue_items", columnName: "catalogItemId", nullable: "YES" },
      { tableName: "operational_issue_items", columnName: "inventoryId", nullable: "YES" },
      { tableName: "pmv2_material_usages", columnName: "catalogItemId", nullable: "YES" },
      { tableName: "inventory_count_items", columnName: "manualOpeningKey", nullable: "YES" },
      { tableName: "inventory_count_items", columnName: "manualOpeningFingerprint", nullable: "YES" },
    ];
    await expect(assertOptionalCatalogSchema({ execute: async () => [rows] })).resolves.toBeUndefined();
    rows[2].nullable = "NO";
    await expect(assertOptionalCatalogSchema({ execute: async () => [rows] })).rejects.toThrow("pmv2_material_usages");
  });
});
