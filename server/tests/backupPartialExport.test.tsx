import React from "react";
import { Readable } from "node:stream";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  language: "ar", actor: { id: 7, role: "owner", isActive: 1 } as any,
  projected: undefined as any, rows: [] as any[], loading: false, error: false,
  refetch: vi.fn(), mutate: vi.fn(), createOptions: undefined as any, restoreHook: vi.fn(),
  list: vi.fn(), record: vi.fn(), restore: vi.fn(), save: vi.fn(), remove: vi.fn(), audit: vi.fn(), export: vi.fn(),
  readFile: vi.fn(), putFile: vi.fn(), toast: vi.fn(),
}));
// Real UI/router/authorization; only persistence, storage and browser hooks are
// fixtures. The isolated config forbids live database/environment imports.
vi.mock("../_core/db", () => ({
  getBackups: f.list, getBackupById: f.record, restoreFromBackup: f.restore,
  createBackup: f.save, deleteBackup: f.remove, createAuditLog: f.audit, exportAllTablesData: f.export,
}));
vi.mock("../_core/storage", () => ({ storagePut: f.putFile, storageGetStream: f.readFile }));
vi.mock("../../client/src/_core/hooks/useAuth", () => ({
  useAuth: () => ({ user: f.projected ?? f.actor, authenticatedUser: f.actor }),
}));
vi.mock("../../client/src/contexts/LanguageContext", () => ({ useTranslation: () => ({ language: f.language }) }));
vi.mock("sonner", () => ({ toast: { success: f.toast, error: f.toast } }));
vi.mock("../../client/src/lib/trpc", () => ({ trpc: { backups: {
  list: { useQuery: () => ({ data: f.rows, isLoading: f.loading, isError: f.error, refetch: f.refetch }) },
  create: { useMutation: (options: unknown) => { f.createOptions = options; return { mutate: f.mutate, isPending: false }; } },
  restore: { useMutation: f.restoreHook },
} } }));

import { router } from "../_core/trpc";
import { backupsRouter } from "../routers/system/backups.router";
import { assertMediaAccess } from "../_core/authz/media-access";
import Backup, { backupDownloadHref, formatBackupDate, formatBackupSize } from "../../client/src/pages/admin/Backup";
import { loadMediaHandler, mediaRequest, MediaResponse } from "./helpers/storage-media-fixture";

const api = router({ backups: backupsRouter });
const actor = (role: string, isActive = 1) => ({ id: 7, role, isActive });
const caller = (role: string | null, projected = false) => api.createCaller({
  req: {}, res: {}, user: role ? actor(projected ? "admin" : role) : null,
  authenticatedUser: role ? actor(role) : null,
} as any).backups;
const row = (overrides = {}) => ({
  id: 1, name: "backup-2026-12-06T16-37-00-000Z", fileKey: "cmms/backups/backup-2026-12-06T16-37-00-000Z.json",
  fileUrl: "https://public.invalid/never-use-this.json", tablesCount: 11, recordsCount: 42,
  fileSize: 2048, createdAt: "2026-12-06 16:37:00", ...overrides,
});
function noRestoreEffects() {
  for (const fn of [f.list, f.record, f.restore, f.save, f.remove, f.audit, f.export, f.readFile, f.putFile]) expect(fn).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  f.language = "ar"; f.actor = actor("owner"); f.projected = undefined;
  f.rows = [row()]; f.loading = false; f.error = false;
  f.list.mockResolvedValue([row()]); f.save.mockResolvedValue(1);
  f.export.mockResolvedValue({ data: { sites: [{ id: 1 }] }, tablesCount: 11, recordsCount: 42 });
  f.putFile.mockImplementation(async (key: string) => ({ key, url: `/api/media?key=${encodeURIComponent(key)}` }));
});

describe("partial-export restore RPC is unavailable before any side effect", () => {
  it.each(["owner", "admin"])("refuses even %s before reading metadata, a file or writing/deleting rows", async role => {
    await expect(caller(role).restore({ id: 1 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("تصدير جزئي") });
    noRestoreEffects();
  });
  it("keeps authentication required", async () => {
    await expect(caller(null).restore({ id: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    noRestoreEffects();
  });
  it.each(["warehouse", "technician", "it_manager", "it_member", "delegate", "delegate_manager", "user", "operator", "supervisor", "purchase_requester", "accountant", "senior_management", "executive_director", "maintenance_manager", "general_maintenance_manager", "construction_procurement_manager", "purchase_manager", "food_warehouse_manager", "food_warehouse_assistant", "gate_security", "observer"])("does not grant restore to %s", async role => {
    await expect(caller(role).restore({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    noRestoreEffects();
  });
  it("does not mistake a projected observer admin view for restore authorization", async () => {
    await expect(caller("observer", true).restore({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    noRestoreEffects();
  });
  it.each([1, -1, 0, 900001])("does not inspect any selected record when restore id=%s", async id => {
    await expect(caller("owner").restore({ id })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    noRestoreEffects();
  });
});

describe("existing partial-export list/create path remains unchanged", () => {
  it.each(["owner", "admin"])("keeps %s list metadata and the private file reference", async role => {
    expect(await caller(role).list()).toEqual([row()]);
    expect(f.list).toHaveBeenCalledOnce();
    expect(f.readFile).not.toHaveBeenCalled();
  });
  it("saves metadata only after the existing private object upload succeeds", async () => {
    const result = await caller("owner").create({ description: "fixture partial export" });
    expect(f.export).toHaveBeenCalledOnce();
    expect(f.putFile).toHaveBeenCalledWith(expect.stringMatching(/^cmms\/backups\/backup-.*\.json$/), expect.any(Buffer), "application/json");
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ tablesCount: 11, recordsCount: 42, description: "fixture partial export", createdById: 7, fileSize: expect.any(Number), fileUrl: expect.stringMatching(/^\/api\/media\?key=/) }));
    expect(f.putFile.mock.invocationCallOrder[0]).toBeLessThan(f.save.mock.invocationCallOrder[0]);
    expect(result.recordsCount).toBe(42);
    expect(f.audit).toHaveBeenCalledOnce();
    expect(f.restore).not.toHaveBeenCalled();
  });
  it("does not save a completed metadata record or audit when upload fails", async () => {
    f.putFile.mockRejectedValueOnce(Error("fixture upload failure"));
    await expect(caller("owner").create()).rejects.toThrow("fixture upload failure");
    expect(f.save).not.toHaveBeenCalled(); expect(f.audit).not.toHaveBeenCalled();
    expect(f.restore).not.toHaveBeenCalled();
  });
  it.each(["observer", "warehouse", "technician", "delegate", "accountant"])("keeps create forbidden for %s", async role => {
    await expect(caller(role).create()).rejects.toMatchObject({ code: "FORBIDDEN" });
    noRestoreEffects();
  });
});

describe("actual partial-export page", () => {
  it.each(["ar", "en", "ur"])("shows truthful partial/saved metadata and a disabled restore for %s", language => {
    f.language = language;
    const html = renderToStaticMarkup(<Backup />);
    expect(html).toContain("11"); expect(html).toContain("42"); expect(html).toContain(language === "ar" ? "٢ KB" : "2 KB");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="backup-restore-unavailable"/);
    expect(html).toContain(language === "ar" ? "تصدير جزئي محفوظ" : language === "en" ? "Partial export saved" : "جزوی برآمد محفوظ");
    expect(html).not.toContain("https://public.invalid");
    const href = html.match(/<a[^>]+href="([^"]+)"/)?.[1].replaceAll("&amp;", "&");
    expect(href).toBe(backupDownloadHref(row().fileKey, row().name));
    expect(f.restoreHook).not.toHaveBeenCalled(); expect(f.mutate).not.toHaveBeenCalled();
  });
  it("uses actual observer identity, leaving the read list visible without create/download/restore", () => {
    f.actor = actor("observer"); f.projected = actor("admin");
    const html = renderToStaticMarkup(<Backup />);
    expect(html).toContain("42"); expect(html).not.toContain("<a ");
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
    expect(f.restoreHook).not.toHaveBeenCalled();
  });
  it.each([actor("owner", 0), actor("warehouse"), null])("does not render raw-file download for an unauthorized identity %#", identity => {
    f.actor = identity;
    expect(renderToStaticMarkup(<Backup />)).not.toContain("<a ");
  });
  it("keeps zero counts, unknown size/date and absent-key rows readable without manufacturing a download", () => {
    f.rows = [row({ recordsCount: 0, fileSize: null, createdAt: "invalid", fileKey: undefined })];
    const html = renderToStaticMarkup(<Backup />);
    expect(html).toContain("0 سجلات"); expect(html).toContain("—"); expect(html).not.toContain("<a ");
  });
  it("distinguishes loading or a failed read from an empty list", () => {
    f.rows = []; f.loading = true;
    expect(renderToStaticMarkup(<Backup />)).toContain('role="status"');
    f.loading = false; f.error = true;
    const html = renderToStaticMarkup(<Backup />);
    expect(html).toContain('role="alert"'); expect(html).not.toContain("لا توجد ملفات");
  });
  it("reports saved partial export and refreshes only after the existing create hook succeeds", () => {
    renderToStaticMarkup(<Backup />);
    f.createOptions.onSuccess();
    expect(f.toast).toHaveBeenCalledWith("تم حفظ ملف التصدير الجزئي");
    expect(f.refetch).toHaveBeenCalledOnce(); expect(f.restoreHook).not.toHaveBeenCalled();
  });
});

describe("Riyadh export dates and file metadata", () => {
  it.each(["UTC", "Asia/Riyadh", "America/Los_Angeles", "Asia/Tokyo"].flatMap(zone => ["ar-SA", "en-US", "ur-PK"].map(locale => ({ zone, locale }))))("keeps SQL UTC instants consistent for $locale in $zone", ({ zone, locale }) => {
    const previous = process.env.TZ;
    try {
      process.env.TZ = zone;
      const expected = new Intl.DateTimeFormat(locale, { timeZone: "Asia/Riyadh", calendar: "gregory", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date("2026-12-06T16:37:00Z"));
      for (const value of ["2026-12-06 16:37:00", "2026-12-06T16:37:00Z", "2026-12-06T19:37:00+03:00", new Date("2026-12-06T16:37:00Z")]) expect(formatBackupDate(value, locale)).toBe(expected);
    } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
  });
  it.each([null, undefined, "", "bad-date", new Date(NaN)])("uses a placeholder for a missing/invalid timestamp %#", value => {
    expect(formatBackupDate(value, "en-US")).toBe("—");
  });
  it("keeps zero file bytes distinct from missing/invalid values", () => {
    expect(formatBackupSize(0, "en-US")).toBe("0 B");
    expect(formatBackupSize(2048, "en-US")).toBe("2 KB");
    expect(formatBackupSize(2 * 1024 * 1024, "en-US")).toBe("2 MB");
    for (const value of [null, undefined, -1, NaN]) expect(formatBackupSize(value, "en-US")).toBe("—");
  });
  it.each([null, "https://public.invalid/x.json", "cmms/uploads/private.json", "cmms/backups/../secrets.json", "cmms/backups/%2e%2e/x.json", "cmms/backups/x\\y.json", "cmms/backups/x?other.json", "cmms//backups/x.json"])("does not manufacture a media download for an invalid key %s", key => {
    expect(backupDownloadHref(key, "fixture")).toBeNull();
  });
});

describe("existing authenticated media download, no new capability", () => {
  async function download(identity: ReturnType<typeof actor> | null) {
    const open = vi.fn(async () => ({ stream: Readable.from([Buffer.from('{"fixture":"partial export"}')]), contentType: "application/json" }));
    const response = new MediaResponse();
    const handler = loadMediaHandler({
      sdk: { authenticateRequest: async () => { if (!identity) throw Error("fixture logged out"); return identity; } },
      assertMediaAccess, storageGetStream: open,
      isSessionAuthenticationError: (error: Error) => error.message === "fixture logged out",
    });
    const href = backupDownloadHref(row().fileKey, row().name)!;
    const query = Object.fromEntries(new URL(href, "https://fixture.invalid").searchParams);
    await handler(mediaRequest(query), response);
    return { open, response };
  }
  it.each(["owner", "admin"])("streams the exact private JSON to active %s with attachment/no-store headers", async role => {
    const { open, response } = await download(actor(role));
    expect(open).toHaveBeenCalledWith(row().fileKey, { signal: expect.any(AbortSignal) });
    expect(response.body).toBe('{"fixture":"partial export"}');
    expect(response.headers["Content-Disposition"]).toContain("attachment;");
    expect(response.headers["Cache-Control"]).toContain("private, no-store");
    expect(response.headers.Vary).toBe("Cookie");
  });
  it.each([actor("observer"), actor("warehouse"), actor("delegate"), actor("owner", 0), null])("rejects a known backup URL before opening storage for an unauthorized identity %#", async identity => {
    const { open, response } = await download(identity);
    expect(open).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(identity ? 403 : 401);
  });
});
