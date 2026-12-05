import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import type { Readable } from "node:stream";
import { readScopeChunks } from "../_core/authz/read-batch";
import { MAX_SPECIFICATION_REJECTION_PHOTOS, MAX_SPECIFICATION_REJECTION_PHOTO_BYTES, type SpecificationRejectionPhoto } from "../../shared/purchase-specifications";

export const SPECIFICATION_REJECTION_ATTACHMENT = "purchase_specification_rejection";
export const SPECIFICATION_PHOTO_MAX_BYTES = MAX_SPECIFICATION_REJECTION_PHOTO_BYTES;
export type { SpecificationRejectionPhoto } from "../../shared/purchase-specifications";
export type SpecificationPhotoPort = {
  validateUpload(key: string): Promise<{ mimeType: string; fileSize: number }>;
  references(key: string): Promise<unknown[]>;
};
const badImage = (message = "يرجى رفع صورة صالحة لسبب رفض المطابقة") => new TRPCError({ code: "BAD_REQUEST", message });
const photoUrl = (key: string) => `/api/media?key=${encodeURIComponent(key)}`;

export function assertSpecificationPhotoKey(key: unknown, actorId: number): asserts key is string {
  if (typeof key !== "string" || !key.startsWith(`cmms/uploads/u-${actorId}/`) || key.length > 500 ||
    /[\\%?#\x00-\x20]/.test(key) || key.split("/").some(segment => !segment || segment === "." || segment === "..") ||
    !/\.(webp|jpe?g|png|gif|heic|heif|bmp|tiff?)$/i.test(key)) throw badImage("يرجى رفع صور الرفض من حسابك؛ روابط الملفات الخارجية غير مقبولة");
}

/** Bound bytes before decoding; metadata is read from the actual stored image, never client MIME. */
export async function readSpecificationImageBytes(stream: Readable, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0, settled = false;
    const finish = (error?: Error) => {
      if (settled) return; settled = true; signal?.removeEventListener("abort", abort);
      if (error) reject(error); else resolve(Buffer.concat(chunks));
    };
    const abort = () => { finish(new TRPCError({ code: "TIMEOUT", message: "استغرق فحص الصورة وقتًا طويلًا؛ أعد المحاولة" })); stream.destroy(); };
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, { once: true });
    stream.once("error", finish);
    stream.once("close", () => { if (!settled) finish(badImage("انقطع تحميل الصورة؛ يرجى إعادة المحاولة")); });
    stream.on("data", (chunk: Buffer | Uint8Array) => {
      if (settled) return;
      const data = Buffer.from(chunk); size += data.length;
      if (size > SPECIFICATION_PHOTO_MAX_BYTES) {
        finish(badImage("حجم صورة الرفض يجب ألا يتجاوز 10 ميجابايت")); stream.destroy(); return;
      }
      chunks.push(data);
    });
    stream.once("end", () => finish(size ? undefined : badImage("الصورة فارغة؛ يرجى إعادة رفعها")));
  });
}

export async function inspectSpecificationImage(buffer: Buffer): Promise<{ mimeType: string; fileSize: number }> {
  if (!buffer.length || buffer.length > SPECIFICATION_PHOTO_MAX_BYTES) throw badImage("حجم صورة الرفض يجب أن يكون بين بايت واحد و10 ميجابايت");
  try {
    const sharp = (await import("sharp")).default;
    const image = sharp(buffer, { limitInputPixels: 40_000_000, failOn: "error" });
    const metadata = await image.metadata();
    const formats: Record<string, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heif: "image/heif", tiff: "image/tiff" };
    if (!metadata.format || !formats[metadata.format] || !metadata.width || !metadata.height) throw badImage();
    // Decode one bounded frame as well: a forged/truncated header is not image evidence.
    await image.resize(1, 1, { fit: "inside" }).timeout({ seconds: 15 }).raw().toBuffer();
    return { mimeType: formats[metadata.format], fileSize: buffer.length };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw badImage("تعذر قراءة الصورة؛ ارفع صورة واضحة بصيغة JPG أو PNG أو WebP");
  }
}

export const specificationPhotoPort: SpecificationPhotoPort = {
  async validateUpload(key) {
    const { storageGetStream } = await import("../_core/storage");
    const controller = new AbortController(); let stream: Readable | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = () => new TRPCError({ code: "TIMEOUT", message: "استغرق فحص الصورة وقتًا طويلًا؛ أعد المحاولة" });
    try {
      const expiration = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(timeout()); }, 20_000); });
      const inspect = async () => {
        const response = await storageGetStream(key, { signal: controller.signal }); stream = response.stream as Readable;
        if (controller.signal.aborted) { stream.destroy(); throw timeout(); }
        return inspectSpecificationImage(await readSpecificationImageBytes(stream, controller.signal));
      };
      return await Promise.race([inspect(), expiration]);
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر التحقق من الصورة المخزنة؛ أعد رفعها ثم حاول مجددًا", cause: error });
    } finally {
      if (timer) clearTimeout(timer); controller.abort(); if (stream && !stream.readableEnded) stream.destroy();
    }
  },
  async references(key) {
    const { mediaAccessPort } = await import("../_core/authz/media-access");
    return mediaAccessPort.references(key);
  },
};

/** Decision-only writer. Generic attachment APIs deliberately do not grant this entity type. */
export async function saveSpecificationRejectionPhotos(tx: any, actorId: number, lotId: number, keys: string[], port = specificationPhotoPort): Promise<SpecificationRejectionPhoto[]> {
  if (keys.length > MAX_SPECIFICATION_REJECTION_PHOTOS || new Set(keys).size !== keys.length) throw badImage("يمكن إرفاق أربع صور مختلفة كحد أقصى");
  keys.forEach(key => assertSpecificationPhotoKey(key, actorId));
  const validated = await Promise.all(keys.map(async key => {
    if ((await port.references(key)).length) throw badImage("الصورة مرتبطة بسجل محفوظ؛ يرجى رفع صورة جديدة لهذا الرفض");
    const metadata = await port.validateUpload(key);
    if (!metadata.mimeType.startsWith("image/") || !Number.isSafeInteger(metadata.fileSize) || metadata.fileSize <= 0 || metadata.fileSize > SPECIFICATION_PHOTO_MAX_BYTES) throw badImage();
    return { key, ...metadata };
  }));
  const saved: SpecificationRejectionPhoto[] = [];
  for (const image of validated) {
    const fileUrl = photoUrl(image.key), fileName = image.key.split("/").pop()!;
    const result = await tx.execute(sql`INSERT INTO attachments(entityType,entityId,fileName,fileUrl,fileKey,mimeType,fileSize,uploadedById)
      VALUES (${SPECIFICATION_REJECTION_ATTACHMENT},${lotId},${fileName},${fileUrl},${image.key},${image.mimeType},${image.fileSize},${actorId})`);
    const id = Number(result?.[0]?.insertId);
    if (!Number.isSafeInteger(id) || id <= 0) throw Error("تعذر ربط صورة رفض المطابقة");
    saved.push({ id, fileKey: image.key, fileUrl });
  }
  return saved;
}

/** Load only authorized, already selected lots in bounded batches, not a per-card reader. */
export async function loadSpecificationRejectionPhotos(db: any, lotIds: number[]): Promise<Map<number, SpecificationRejectionPhoto[]>> {
  const records = await readScopeChunks(lotIds, async chunk => {
    const result = await db.execute(sql`SELECT id,entityId,fileKey FROM attachments WHERE entityType=${SPECIFICATION_REJECTION_ATTACHMENT}
      AND entityId IN (${sql.join(chunk.map(id => sql`${id}`), sql`,`)}) ORDER BY entityId,id`);
    if (!Array.isArray(result?.[0])) throw Error("تعذر تحميل صور رفض المطابقة");
    return result[0] as any[];
  });
  const photos = new Map<number, SpecificationRejectionPhoto[]>();
  for (const row of records) {
    const key = String(row.fileKey), id = Number(row.entityId), files = photos.get(id) || [];
    files.push({ id: Number(row.id), fileKey: key, fileUrl: photoUrl(key) }); photos.set(id, files);
  }
  return photos;
}
