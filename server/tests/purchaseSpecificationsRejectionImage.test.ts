import { Readable } from "node:stream";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectSpecificationImage, readSpecificationImageBytes, specificationPhotoPort, SPECIFICATION_PHOTO_MAX_BYTES } from "../services/purchase-specification-photos";

const spies = vi.hoisted(() => ({ storage: vi.fn() }));
vi.mock("../_core/storage", () => ({ storageGetStream: spies.storage }));
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());
const image = () => sharp({ create: { width: 2, height: 3, channels: 3, background: { r: 30, g: 90, b: 160 } } });

describe("Rejection image validation decodes bounded stored bytes", () => {
  it.each(["png", "jpeg", "webp"] as const)("accepts a real %s image and derives its MIME and size from the bytes", async format => {
    const bytes = await image()[format]().toBuffer();
    await expect(inspectSpecificationImage(bytes)).resolves.toEqual({ mimeType: `image/${format}`, fileSize: bytes.length });
  });

  it.each([
    ["SVG", '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"><rect width="2" height="3"/></svg>'],
    ["HTML", "<html><script>alert(1)</script></html>"],
    ["PDF", "%PDF-1.4\nNot an image"],
    ["corrupt JPEG", "\u00ff\u00d8\u00ffinvalid-image-data"],
  ])("rejects %s content even when presented as an uploaded image", async (_name, body) => {
    await expect(inspectSpecificationImage(Buffer.from(body))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects a truncated PNG whose real image cannot be decoded", async () => {
    const bytes = await image().png().toBuffer();
    await expect(inspectSpecificationImage(bytes.subarray(0, 40))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it.each([0, SPECIFICATION_PHOTO_MAX_BYTES + 1])("rejects invalid byte length %s before image decoding", async size => {
    await expect(inspectSpecificationImage(Buffer.alloc(size))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("reads a valid image from bounded chunks without changing its contents", async () => {
    const bytes = await image().png().toBuffer();
    await expect(readSpecificationImageBytes(Readable.from([bytes.subarray(0, 20), bytes.subarray(20)]))).resolves.toEqual(bytes);
  });

  it("destroys a stored stream immediately after it exceeds the ten MiB cap", async () => {
    const stream = Readable.from([Buffer.alloc(SPECIFICATION_PHOTO_MAX_BYTES), Buffer.from([1])]);
    await expect(readSpecificationImageBytes(stream)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(stream.destroyed).toBe(true);
  });

  it("rejects an empty stream and propagates a failed storage stream", async () => {
    await expect(readSpecificationImageBytes(Readable.from([]))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const failure = new Error("fixture storage stream failed");
    const stream = new Readable({ read() { this.destroy(failure); } });
    await expect(readSpecificationImageBytes(stream)).rejects.toBe(failure);
  });

  it("uses the actual stored image rather than trusting the storage Content-Type header", async () => {
    const bytes = await image().png().toBuffer();
    const key = "cmms/uploads/u-31/1730000000000-ABCDEFGH.jpg";
    spies.storage.mockResolvedValue({ stream: Readable.from([bytes]), contentType: "application/pdf" });
    await expect(specificationPhotoPort.validateUpload(key)).resolves.toEqual({ mimeType: "image/png", fileSize: bytes.length });
    expect(spies.storage).toHaveBeenCalledWith(key, expect.objectContaining({ signal: expect.anything() }));
  });

  it("rejects nonimage stored bytes even with a forged image Content-Type header", async () => {
    spies.storage.mockResolvedValue({ stream: Readable.from([Buffer.from("<script>invalid-image</script>")]), contentType: "image/png" });
    await expect(specificationPhotoPort.validateUpload("cmms/uploads/u-31/1730000000000-ABCDEFGH.png")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects a stream that closes before end instead of leaving the decision pending", async () => {
    const stream = new Readable({ read() {} });
    const result = expect(readSpecificationImageBytes(stream)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    stream.destroy();
    await result;
  });

  it("times out and aborts a storage GET that never resolves after twenty seconds", async () => {
    vi.useFakeTimers();
    let entered!: () => void, signal: AbortSignal | undefined;
    const called = new Promise<void>(resolve => { entered = resolve; });
    spies.storage.mockImplementation((_key, options) => {
      signal = options.signal; entered();
      return new Promise(() => {});
    });
    const result = expect(specificationPhotoPort.validateUpload("cmms/uploads/u-31/stalled.png")).rejects.toMatchObject({ code: "TIMEOUT" });
    await called;
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
    expect(signal?.aborted).toBe(true);
  });

  it("destroys an open stream that stops delivering bytes when the validation deadline expires", async () => {
    vi.useFakeTimers();
    const stream = new Readable({ read() {} });
    let entered!: () => void;
    const called = new Promise<void>(resolve => { entered = resolve; });
    spies.storage.mockImplementation(async () => { entered(); return { stream, contentType: "image/png" }; });
    const result = expect(specificationPhotoPort.validateUpload("cmms/uploads/u-31/stalled-stream.png")).rejects.toMatchObject({ code: "TIMEOUT" });
    await called;
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
    expect(stream.destroyed).toBe(true);
  });

  it("destroys a late storage response after its GET has already timed out", async () => {
    vi.useFakeTimers();
    const stream = new Readable({ read() {} });
    let entered!: () => void, respond!: (value: unknown) => void;
    const called = new Promise<void>(resolve => { entered = resolve; });
    spies.storage.mockImplementation(() => { entered(); return new Promise(resolve => { respond = resolve; }); });
    const result = expect(specificationPhotoPort.validateUpload("cmms/uploads/u-31/late-stream.png")).rejects.toMatchObject({ code: "TIMEOUT" });
    await called;
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
    respond({ stream, contentType: "image/png" });
    await Promise.resolve();
    await Promise.resolve();
    expect(stream.destroyed).toBe(true);
  });
});
