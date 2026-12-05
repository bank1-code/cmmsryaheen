import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { purchaseSpecificationsDatabase } from "./fixtures/purchaseSpecificationsDatabase";
import { loadSpecificationRejectionPhotos, SPECIFICATION_REJECTION_ATTACHMENT } from "../services/purchase-specification-photos";

let f: ReturnType<typeof purchaseSpecificationsDatabase>;
beforeEach(() => { f = purchaseSpecificationsDatabase(); });
afterEach(() => f.close());

describe("Rejection photo source batches", () => {
  it("loads 1201 distinct authorized lot sources in three batches and does not expose an undisplayed source", async () => {
    const ids = Array.from({ length: 1201 }, (_, index) => index + 1);
    for (const id of [...ids, 9999]) f.insert("attachments", { id, entityType: SPECIFICATION_REJECTION_ATTACHMENT,
      entityId: id, fileName: `photo-${id}.webp`, fileKey: `cmms/uploads/u-31/photo-${id}.webp`,
      fileUrl: "https://untrusted.invalid/ignored", mimeType: "image/webp", fileSize: 100, uploadedById: 31 });
    const photos = await loadSpecificationRejectionPhotos(f.db, [...ids, ...ids]);
    expect(photos.size).toBe(1201); expect(photos.has(9999)).toBe(false);
    expect(photos.get(1)).toEqual([{ id: 1, fileKey: "cmms/uploads/u-31/photo-1.webp", fileUrl: "/api/media?key=cmms%2Fuploads%2Fu-31%2Fphoto-1.webp" }]);
    expect(f.queries).toHaveLength(3);
    expect(f.queries.map(query => query.params.filter(value => typeof value === "number").length)).toEqual([500, 500, 201]);
  });
  it("does not query attachments for an empty authorized display", async () => {
    expect(await loadSpecificationRejectionPhotos(f.db, [])).toEqual(new Map()); expect(f.queries).toEqual([]);
  });
});
