import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  asset: vi.fn(), site: vi.fn(), localize: vi.fn(), navigate: vi.fn(), query: vi.fn(),
  effects: [] as Array<() => void>, tag: "UAT-RFID-01",
  queryResult: { data: undefined, isLoading: false, isError: false } as any,
}));
// Actual router/middleware and redirect component; only external persistence,
// translation and browser effects are replaced. The isolated config rejects DB/env imports.
vi.mock("../_core/db", () => ({ getAssetByRfidTag: f.asset, getSiteById: f.site }));
vi.mock("../services/translation/localizedMasterData", () => ({ localizeNamedRecords: f.localize }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useEffect: (effect: () => void) => { f.effects.push(effect); },
}));
vi.mock("wouter", () => ({
  useRoute: () => [true, { rfidTag: f.tag }],
  useLocation: () => ["/tag/UAT-RFID-01", f.navigate],
}));
vi.mock("../../client/src/lib/trpc", () => ({
  trpc: { nfc: { lookupTag: { useQuery: (...args: any[]) => {
    f.query(...args);
    return f.queryResult;
  } } } },
}));

import { router } from "../_core/trpc";
import { nfcRouter } from "../routers/assets/nfc.router";
import NfcRedirect from "../../client/src/pages/assets/NfcRedirect";

const api = router({ nfc: nfcRouter });
const caller = (role: string | null = "owner") => api.createCaller({
  req: {}, res: {}, user: role ? { id: 7, role, isActive: 1, preferredLanguage: "ar" } : null,
} as any).nfc;
const fixture = (overrides = {}) => ({
  id: 1140001, assetNumber: "AST-00001", name: "UAT أصل", rfidTag: "UAT-RFID-01",
  siteId: 600001, sectionId: 390001, locationDetail: "ممر 1 / باب & مخرج؟", photoUrl: null,
  ...overrides,
});
function renderRedirect(data: unknown, extra = {}) {
  f.queryResult = { data, isLoading: false, isError: false, ...extra };
  const html = renderToStaticMarkup(<NfcRedirect />);
  for (const effect of f.effects.splice(0)) effect();
  return html;
}
function redirectedParams() {
  expect(f.navigate).toHaveBeenCalledOnce();
  const [path, options] = f.navigate.mock.calls[0];
  expect(options).toEqual({ replace: true });
  const url = new URL(path, "https://uat.invalid");
  expect(url.pathname).toBe("/tickets/new");
  return url.searchParams;
}

beforeEach(() => {
  vi.clearAllMocks();
  f.effects.length = 0;
  f.tag = "UAT-RFID-01";
  f.asset.mockResolvedValue(fixture());
  f.site.mockResolvedValue({ id: 600001, name: "موقع UAT" });
  f.localize.mockImplementation(async (_kind: string, records: unknown[]) => records);
});

describe("direct NFC ticket handoff", () => {
  it.each(["owner", "admin"])("keeps the actual asset site, section and location through API and redirect for %s", async role => {
    const data = await caller(role).lookupTag({ rfidTag: f.tag });
    expect(data?.asset).toMatchObject({ id: 1140001, siteId: 600001, sectionId: 390001 });
    renderRedirect(data);
    const params = redirectedParams();
    expect(params.get("assetId")).toBe("1140001");
    expect(params.get("siteId")).toBe("600001");
    expect(params.get("sectionId")).toBe("390001");
    expect(params.get("locationDetail")).toBe(fixture().locationDetail);
    expect(f.asset).toHaveBeenCalledWith(f.tag);
    expect(f.asset).toHaveBeenCalledTimes(1);
  });

  it("does not manufacture a section for a site-only asset", async () => {
    f.asset.mockResolvedValue(fixture({ sectionId: null, locationDetail: null }));
    const data = await caller().lookupTag({ rfidTag: f.tag });
    expect(data?.asset.sectionId).toBeNull();
    renderRedirect(data);
    const params = redirectedParams();
    expect(params.get("siteId")).toBe("600001");
    expect(params.has("sectionId")).toBe(false);
    expect(params.has("locationDetail")).toBe(false);
  });

  it("does not manufacture a site or section for an unassigned asset", async () => {
    f.asset.mockResolvedValue(fixture({ siteId: null, sectionId: null }));
    renderRedirect(await caller().lookupTag({ rfidTag: f.tag }));
    const params = redirectedParams();
    expect(params.get("assetId")).toBe("1140001");
    expect(params.has("siteId")).toBe(false);
    expect(params.has("sectionId")).toBe(false);
    expect(f.site).not.toHaveBeenCalled();
  });

  it("shows an unknown tag without redirecting or selecting another asset", async () => {
    f.asset.mockResolvedValue(null);
    const data = await caller().lookupTag({ rfidTag: "UAT-NOT-FOUND" });
    expect(data).toBeNull();
    expect(renderRedirect(data)).toContain("الأصل غير موجود");
    expect(f.navigate).not.toHaveBeenCalled();
    expect(f.site).not.toHaveBeenCalled();
  });

  it("does not query or redirect for a missing tag parameter", () => {
    f.tag = "";
    renderRedirect(undefined);
    expect(f.query).toHaveBeenCalledWith({ rfidTag: "" }, { enabled: false, retry: false });
    expect(f.navigate).not.toHaveBeenCalled();
  });

  it("shows a lookup error without redirecting", () => {
    expect(renderRedirect(undefined, { isError: true })).toContain("الأصل غير موجود");
    expect(f.navigate).not.toHaveBeenCalled();
  });

  it("rejects empty tag input before reading persistence", async () => {
    await expect(caller().lookupTag({ rfidTag: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(f.asset).not.toHaveBeenCalled();
  });

  it("keeps authentication required before reading the asset", async () => {
    await expect(caller(null).lookupTag({ rfidTag: f.tag })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(f.asset).not.toHaveBeenCalled();
  });

  it("does not grant a technician the directory lookup outside its existing capabilities", async () => {
    await expect(caller("technician").lookupTag({ rfidTag: f.tag })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.asset).not.toHaveBeenCalled();
  });

  it("reads each tag afresh rather than reusing a previous asset section", async () => {
    const first = await caller().lookupTag({ rfidTag: f.tag });
    f.asset.mockResolvedValue(fixture({ id: 1140002, siteId: 600002, sectionId: 390002 }));
    f.site.mockResolvedValue({ id: 600002, name: "موقع آخر" });
    const second = await caller().lookupTag({ rfidTag: "UAT-RFID-02" });
    expect(first?.asset.sectionId).toBe(390001);
    expect(second?.asset).toMatchObject({ id: 1140002, siteId: 600002, sectionId: 390002 });
    expect(f.asset).toHaveBeenNthCalledWith(2, "UAT-RFID-02");
  });
});
