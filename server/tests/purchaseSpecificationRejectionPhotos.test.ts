import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { specificationDecisionInput } from "../../shared/purchase-specifications";
import { PurchaseSpecificationsService } from "../services/purchase-specifications";
import { specificationFixture, seedSpecificationReceipt, specificationPeople as people } from "./fixtures/purchaseSpecificationsSeed";

let f: ReturnType<typeof specificationFixture>;
let service: PurchaseSpecificationsService;
let validateUpload: ReturnType<typeof vi.fn>;
let references: ReturnType<typeof vi.fn>;
const key = (number: number, owner = 31) => `cmms/uploads/u-${owner}/rejection-${number}.webp`;
const reject = (keys: string[] = []) => ({ id: 1, revision: 0, decision: "rejected" as const, rejectedQuantity: 9,
  notes: "المقاس غير مطابق", rejectionPhotoKeys: keys });
beforeEach(() => {
  f = specificationFixture(); seedSpecificationReceipt(f, { quantity: 20 });
  validateUpload = vi.fn(async () => ({ mimeType: "image/webp", fileSize: 1234 }));
  references = vi.fn(async () => []);
  service = new PurchaseSpecificationsService({ ...f.ports, photos: { validateUpload, references } });
});
afterEach(() => f.close());

describe("Optional rejection photo input", () => {
  it("accepts an image-free old payload and at most four distinct uploaded keys", () => {
    expect(specificationDecisionInput.parse({ id: 1, revision: 0, decision: "approved" })).toEqual({ id: 1, revision: 0, decision: "approved" });
    expect(specificationDecisionInput.parse(reject([1, 2, 3, 4].map(number => key(number)))).rejectionPhotoKeys).toHaveLength(4);
  });
  it.each([
    [1, 2, 3, 4, 5].map(number => key(number)), [key(1), key(1)],
    ["https://example.com/photo.jpg"], ["/api/media?key=cmms/uploads/u-31/a.webp"],
    ["cmms/uploads/u-31/../u-32/photo.webp"], ["cmms/uploads/u-31/file.pdf"], ["cmms/uploads/u-31/file.svg"],
  ])("refuses invalid keys or more than four photos before reading any database: %j", async keys => {
    await expect(service.decide(people.construction, reject(keys))).rejects.toThrow();
    expect(f.queries).toEqual([]); expect(validateUpload).not.toHaveBeenCalled();
  });
  it("never accepts rejection photos as part of a complete approval", async () => {
    await expect(service.decide(people.construction, { ...reject([key(1)]), decision: "approved" })).rejects.toThrow();
    expect(f.queries).toEqual([]);
  });
});

describe("Photos are committed with the exact rejection decision", () => {
  it("saves four verified images with the partial decision and preserves all stock and invoice rows", async () => {
    const before = f.snapshot(), keys = [1, 2, 3, 4].map(number => key(number));
    await service.decide(people.construction, reject(keys));
    const saved = f.memory.prepare("SELECT * FROM attachments ORDER BY id").all() as any[];
    expect(saved).toHaveLength(4);
    expect(saved.map(row => row.fileKey)).toEqual(keys);
    for (const row of saved) expect(row).toMatchObject({ entityType: "purchase_specification_rejection", entityId: 1, uploadedById: 31, mimeType: "image/webp", fileSize: 1234 });
    expect(validateUpload).toHaveBeenCalledTimes(4); expect(references).toHaveBeenCalledTimes(4);
    expect(f.snapshot()).toEqual(before);
    expect(f.get("inventory_lots", 1)).toMatchObject({ specificationStatus: "partial", originalQuantity: 20,
      remainingQuantity: 20, specificationRejectedQuantity: 9, specificationRejectedRemainingQuantity: 9 });
    const visible = (await service.rejectedReturns(people.warehouse, {})).rows[0];
    expect(visible.rejectionPhotos.map((photo: any) => photo.fileKey)).toEqual(keys);
    expect(visible.rejectionPhotos).toEqual(saved.map(photo => ({ id: photo.id, fileKey: photo.fileKey, fileUrl: photo.fileUrl })));
    expect((await service.rejectedReturnSource(people.warehouse, 1)).rejectionPhotos).toEqual(visible.rejectionPhotos);
    const audit = f.memory.prepare("SELECT newValues FROM audit_logs").get() as any;
    expect(JSON.parse(audit.newValues).rejectionPhotoKeys).toEqual(keys);
  });
  it("allows full and partial rejections without images, without contacting storage", async () => {
    await service.decide(people.construction, reject());
    expect(f.memory.prepare("SELECT * FROM attachments").all()).toEqual([]);
    expect(validateUpload).not.toHaveBeenCalled(); expect(references).not.toHaveBeenCalled();
    expect((await service.rejectedReturns(people.warehouse, {})).rows[0].rejectionPhotos).toEqual([]);
  });
  it("keeps full rejection with photos inside the same old return workflow", async () => {
    await service.decide(people.construction, { ...reject([key(1)]), rejectedQuantity: 20 });
    expect(f.get("inventory_lots", 1)).toMatchObject({ specificationStatus: "rejected", originalQuantity: 20, remainingQuantity: 20 });
    expect((await service.rejectedReturnSource(people.warehouse, 1)).rejectionPhotos).toHaveLength(1);
  });
  it("refuses another user's upload key without publishing any attachment", async () => {
    await expect(service.decide(people.construction, reject([key(1, 33)]))).rejects.toThrow();
    expect(f.get("inventory_lots", 1).specificationStatus).toBe("pending");
    expect(f.memory.prepare("SELECT * FROM attachments").all()).toEqual([]);
    expect(validateUpload).not.toHaveBeenCalled();
  });
  it("cannot graft a file already linked to another saved document, even under its own upload prefix", async () => {
    references.mockResolvedValue([{ kind: "po", id: 777, parentId: 888 }]);
    await expect(service.decide(people.construction, reject([key(1)]))).rejects.toThrow();
    expect(f.get("inventory_lots", 1).specificationStatus).toBe("pending");
    expect(f.memory.prepare("SELECT * FROM attachments").all()).toEqual([]);
  });
  it("rolls back classification and every attachment if audit persistence fails", async () => {
    const before = f.snapshot();
    f.memory.exec("CREATE TRIGGER audit_failure BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit failure'); END");
    await expect(service.decide(people.construction, reject([key(1), key(2)]))).rejects.toThrow("audit failure");
    expect(f.get("inventory_lots", 1)).toMatchObject({ specificationStatus: "pending", specificationRevision: 0 });
    expect(f.memory.prepare("SELECT * FROM attachments").all()).toEqual([]);
    expect(f.snapshot()).toEqual(before);
  });
  it("rolls back the first image if linking the second image fails", async () => {
    f.memory.exec("CREATE TRIGGER second_photo_failure BEFORE INSERT ON attachments WHEN (SELECT COUNT(*) FROM attachments)=1 BEGIN SELECT RAISE(ABORT,'photo link failure'); END");
    await expect(service.decide(people.construction, reject([key(1), key(2)]))).rejects.toThrow("photo link failure");
    expect(f.get("inventory_lots", 1).specificationStatus).toBe("pending");
    expect(f.memory.prepare("SELECT * FROM attachments").all()).toEqual([]);
    expect(f.memory.prepare("SELECT * FROM audit_logs").all()).toEqual([]);
  });
  it("refuses unreadable storage or invalid content without publishing a partial decision", async () => {
    validateUpload.mockRejectedValue(Error("تعذر التحقق من الصورة"));
    await expect(service.decide(people.construction, reject([key(1)]))).rejects.toThrow();
    expect(f.get("inventory_lots", 1).specificationStatus).toBe("pending");
    expect(f.memory.prepare("SELECT * FROM attachments").all()).toEqual([]);
  });
  it("does not upload or link photos using a stale decision or a changed actor/scope", async () => {
    f.scope.set(31, new Set());
    await expect(service.decide(people.construction, reject([key(1)]))).rejects.toThrow();
    expect(validateUpload).not.toHaveBeenCalled();
    f.scope.set(31, new Set([10]));
    await service.decide(people.construction, reject());
    await expect(service.decide(people.construction, reject([key(1)]))).rejects.toThrow();
    expect(validateUpload).not.toHaveBeenCalled();
    expect(f.memory.prepare("SELECT * FROM attachments").all()).toEqual([]);
  });
  it("does not return photos of a parent the current warehouse cannot read", async () => {
    await service.decide(people.construction, reject([key(1)]));
    f.scope.set(32, new Set());
    expect((await service.rejectedReturns(people.warehouse, {})).rows).toEqual([]);
    await expect(service.rejectedReturnSource(people.warehouse, 1)).rejects.toThrow();
  });
  it("batch-loads photos only for the authorized displayed lots, with no query per row", async () => {
    for (let id = 2; id <= 55; id++) seedSpecificationReceipt(f, { id, orderId: id + 10, status: "rejected" });
    await service.decide(people.construction, reject([key(1)]));
    const start = f.queries.length;
    const result = await service.rejectedReturns(people.warehouse, { page: 1, pageSize: 50 });
    expect(result.rows).toHaveLength(50);
    const photoQueries = f.queries.slice(start).filter(query => /FROM attachments/.test(query.sql));
    expect(photoQueries).toHaveLength(1);
    expect(photoQueries[0].params.filter(value => typeof value === "number")).toHaveLength(50);
    expect(result.rows.filter((row: any) => row.id !== 1).every((row: any) => row.rejectionPhotos.length === 0)).toBe(true);
  });
});
