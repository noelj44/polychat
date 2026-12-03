/**
 * Shrinks a picked photo before encryption: max 1600 px, WebP (JPEG where the browser
 * can't encode WebP, e.g. Safari), ≤ ~450 KB. Re-encoding through a canvas also strips
 * all EXIF metadata (GPS position, device, time).
 */
export interface PreparedPhoto {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
  w: number;
  h: number;
}

const MAX_DIM = 1600;
const TARGET_BYTES = 450_000;
const HARD_LIMIT_BYTES = 520_000; // rules allow ≤ 700k base64 chars ≈ 525 KB ciphertext
const ATTEMPTS: Array<[scale: number, quality: number]> = [
  [1, 0.82],
  [1, 0.7],
  [0.8, 0.7],
  [0.65, 0.65],
  [0.5, 0.6],
];

export class PhotoError extends Error {
  constructor(public kind: "unsupported" | "too_large") {
    super(kind);
  }
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; w: number; h: number; close: () => void }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
  } catch {
    // Fallback: <img> decoding (applies EXIF orientation by default in current browsers).
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
      await img.decode();
      return { source: img, w: img.naturalWidth, h: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
    } catch {
      URL.revokeObjectURL(url);
      throw new PhotoError("unsupported");
    }
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function preparePhoto(file: Blob): Promise<PreparedPhoto> {
  if (file.type && !file.type.startsWith("image/")) throw new PhotoError("unsupported");
  const img = await decode(file);
  try {
    if (!img.w || !img.h) throw new PhotoError("unsupported");
    const base = Math.min(1, MAX_DIM / Math.max(img.w, img.h));
    let best: { blob: Blob; w: number; h: number } | null = null;
    let type = "image/webp";

    for (const [scale, quality] of ATTEMPTS) {
      const w = Math.max(1, Math.round(img.w * base * scale));
      const h = Math.max(1, Math.round(img.h * base * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new PhotoError("unsupported");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img.source, 0, 0, w, h);
      let blob = await toBlob(canvas, type, quality);
      // Browsers without a WebP encoder silently return PNG → switch to JPEG.
      if (!blob || blob.type !== type) {
        type = "image/jpeg";
        blob = await toBlob(canvas, type, quality);
      }
      canvas.width = canvas.height = 0; // free memory early (iOS)
      if (!blob) throw new PhotoError("unsupported");
      best = { blob, w, h };
      if (blob.size <= TARGET_BYTES) break;
    }
    if (!best || best.blob.size > HARD_LIMIT_BYTES) throw new PhotoError("too_large");
    return { bytes: new Uint8Array(await best.blob.arrayBuffer()), type: best.blob.type, w: best.w, h: best.h };
  } finally {
    img.close();
  }
}
