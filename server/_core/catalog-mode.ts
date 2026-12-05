/** Runtime product mode. Omitted setting preserves all existing behavior. */
export function isCatalogEnabled(): boolean {
  return process.env.CATALOG_ENABLED !== "false";
}

export const CATALOG_UNAVAILABLE_MESSAGE = "الكتالوج متوقف مؤقتًا؛ استخدم بيانات المادة والمخزون";

/** This restricts catalog capabilities, never grants a role or resource scope. */
export function catalogRpcAllowed(path: string, type: string): boolean {
  if (isCatalogEnabled()) return true;
  if (path === "catalog.units.list" && type === "query") return true; // historical localization
  return !/^(catalog|catalogIntegrationTokens)\./.test(path);
}
