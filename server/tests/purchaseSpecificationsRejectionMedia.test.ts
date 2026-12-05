import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertMediaAccess, assertMediaInputAccess, mediaAccessPort, type MediaReference } from "../_core/authz/media-access";
import { specificationFixture, seedSpecificationReceipt, specificationPeople as people } from "./fixtures/purchaseSpecificationsSeed";

const spies = vi.hoisted(() => ({ database: vi.fn(), readGuard: vi.fn() }));
vi.mock("../_core/db", () => ({ getDb: spies.database }));
vi.mock("../_core/authz/guard", () => ({ createPurchaseOrderReadGuard: spies.readGuard }));

const entityType = "purchase_specification_rejection";
const key = "cmms/uploads/u-31/1730000000000-ABCDEFGH.webp";
const url = `/api/media?key=${encodeURIComponent(key)}`;
let f: ReturnType<typeof specificationFixture>;
let grafts: MediaReference[];
beforeEach(() => {
  f = specificationFixture();
  grafts = [];
  vi.clearAllMocks();
  spies.database.mockImplementation(async () => f.db);
  spies.readGuard.mockImplementation((actor: any, orders: any[]) => f.ports.readGuard(actor, orders));
  f.memory.exec(`CREATE TABLE IF NOT EXISTS attachments(id INTEGER PRIMARY KEY,entityType TEXT,entityId INTEGER,fileName TEXT,
    fileUrl TEXT,fileKey TEXT,mimeType TEXT,fileSize INTEGER,uploadedById INTEGER,createdAt TEXT DEFAULT CURRENT_TIMESTAMP)`);
  seedSpecificationReceipt(f, { quantity: 20, status: "partial" });
  f.memory.exec("UPDATE inventory_lots SET specificationRejectedQuantity=9,specificationRejectedRemainingQuantity=9 WHERE id=1");
  f.insert("attachments", { id: 1, entityType, entityId: 1, fileName: "rejection.webp", fileUrl: url,
    fileKey: key, mimeType: "image/webp", fileSize: 128, uploadedById: 31 });
});
afterEach(() => f.close());

const port = {
  references: async (requested: string): Promise<MediaReference[]> => [
    ...f.memory.prepare("SELECT id,entityType,entityId AS parentId,uploadedById AS ownerId FROM attachments WHERE fileKey=?")
      .all(requested).map((row: any) => ({ ...row, kind: "attachment" })),
    ...grafts,
  ],
  authorize: mediaAccessPort.authorize,
};
const read = (actor: typeof people.construction = people.construction, requested = key) => assertMediaAccess(actor, requested, port);

describe("Saved specification rejection evidence has its own fresh media scope", () => {
  it.each([people.construction, people.warehouse, people.senior])("allows the currently authorized $role to read the exact saved image", async actor => {
    await expect(read(actor)).resolves.toBe(key);
    expect(f.readGuard).toHaveBeenCalled();
  });

  it.each(["technician", "accountant", "purchase_requester", "delegate", "gate_security"])("does not grant rejection archive access to %s", async role => {
    const actor = { id: 60, role, isActive: 1, name: "Fixture role" };
    f.insert("users", actor);
    await expect(read(actor)).rejects.toThrow();
  });

  it.each([people.owner, people.admin, { id: 70, role: "observer", isActive: 1, name: "Observer" }])("preserves the existing global media policy for $role", async actor => {
    await expect(read(actor)).resolves.toBe(key);
  });

  it("rechecks the original uploader's PO scope on every read instead of falling back to own-upload preview", async () => {
    f.scope.set(31, new Set([10]));
    await expect(read()).resolves.toBe(key);
    f.scope.set(31, new Set());
    await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each(["inactive", "role"])("rejects a stale authenticated identity after its current %s state changes", async change => {
    await expect(read()).resolves.toBe(key);
    if (change === "inactive") f.memory.exec("UPDATE users SET isActive=0 WHERE id=31");
    else f.memory.exec("UPDATE users SET role='technician' WHERE id=31");
    await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("does not let a readable catalog reference graft bypass the saved rejection's denied PO scope", async () => {
    f.scope.set(31, new Set());
    grafts = [{ kind: "reference", id: 9000, parentId: 9000 }];
    await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets senior oversight read this verified rejection image without granting its parent PO", async () => {
    f.scope.set(35, new Set());
    await expect(read(people.senior)).resolves.toBe(key);
    const order = f.get("purchase_orders", 10);
    const ordinaryOrderGuard = await f.ports.readGuard(people.senior, [order]);
    expect(() => ordinaryOrderGuard(order)).toThrow();
    f.memory.exec("UPDATE warehouse_receipts SET status='draft' WHERE id=3001");
    await expect(read(people.senior)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("recognizes rejectionPhotoKeys in the central mutation input guard and blocks grafting saved evidence", async () => {
    f.scope.set(31, new Set());
    grafts = [{ kind: "reference", id: 9000, parentId: 9000 }];
    await expect(assertMediaInputAccess(people.construction, { rejectionPhotoKeys: [key] },
      (actor, requested) => assertMediaAccess(actor, requested, port))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("requires the exact attachment key and lot, rather than accepting a known image belonging to another decision", async () => {
    seedSpecificationReceipt(f, { id: 2, status: "rejected" });
    const reference = { kind: "attachment", id: 1, parentId: 2, entityType };
    await expect(mediaAccessPort.authorize(people.construction, reference, key)).rejects.toThrow();
    await expect(mediaAccessPort.authorize(people.construction, { ...reference, parentId: 1 }, `${key}.other`)).rejects.toThrow();
  });

  it.each(["missing_lot", "missing_order", "wrong_item", "wrong_receipt", "unconfirmed", "unreviewed"])("denies broken or inappropriate %s source membership", async change => {
    if (change === "missing_lot") f.memory.exec("DELETE FROM inventory_lots WHERE id=1");
    if (change === "missing_order") f.memory.exec("DELETE FROM purchase_orders WHERE id=10");
    if (change === "wrong_item") f.memory.exec("UPDATE warehouse_receipt_items SET purchaseOrderItemId=999 WHERE id=4001");
    if (change === "wrong_receipt") f.memory.exec("UPDATE inventory_lots SET receiptId=999 WHERE id=1");
    if (change === "unconfirmed") f.memory.exec("UPDATE warehouse_receipts SET status='draft' WHERE id=3001");
    if (change === "unreviewed") f.memory.exec("UPDATE inventory_lots SET specificationStatus='pending' WHERE id=1");
    await expect(read()).rejects.toThrow();
  });

  it("retains authorized evidence after rejected stock is fully returned without granting stock operations", async () => {
    f.memory.exec("UPDATE inventory_lots SET remainingQuantity=0,specificationRejectedRemainingQuantity=0 WHERE id=1; UPDATE inventory_lot_balances SET quantity=0 WHERE lotId=1; UPDATE inventory SET quantity=0 WHERE id=2001");
    await expect(read(people.warehouse)).resolves.toBe(key);
  });

  it("propagates infrastructure failure instead of granting uploader preview or a readable graft", async () => {
    const failure = new Error("fixture authorization unavailable");
    spies.database.mockRejectedValue(failure);
    grafts = [{ kind: "reference", id: 9000, parentId: 9000 }];
    await expect(read()).rejects.toBe(failure);
  });
});
