import { LineItem, LineItemPhoto } from '../types';
import { generateId } from './generateId';

/**
 * Photos live inline in the invoice, in localStorage, which browsers cap at
 * roughly 5 MB for the whole app. A phone photo is 2–5 MB on its own, so every
 * photo is downscaled and re-encoded before it is stored. At these settings a
 * photo is typically 80–200 KB — still sharp at the size the PDF prints it.
 */
export const PHOTO_MAX_EDGE = 1024;
export const PHOTO_JPEG_QUALITY = 0.7;

/** Fits `width` × `height` inside a `maxEdge` square, keeping aspect ratio. Never upscales. */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Decodes an image file, downscales it, and re-encodes it as JPEG.
 * Rejects if the browser cannot decode the file (e.g. HEIC on desktop Chrome).
 */
export async function compressPhoto(file: File): Promise<LineItemPhoto> {
  const url = URL.createObjectURL(file);
  try {
    // An <img> applies EXIF orientation when drawn, so portrait phone photos
    // stay upright once the EXIF data is stripped by re-encoding.
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not read "${file.name}" as an image.`));
      el.src = url;
    });
    const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, PHOTO_MAX_EDGE);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot process images.');
    // JPEG has no alpha: paint white first so transparent PNGs don't turn black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return {
      id: generateId(),
      dataUrl: canvas.toDataURL('image/jpeg', PHOTO_JPEG_QUALITY),
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Line items that have at least one photo, in document order. Both renderers use this. */
export function itemsWithPhotos(items: LineItem[]): Array<LineItem & { photos: LineItemPhoto[] }> {
  return items.filter((i): i is LineItem & { photos: LineItemPhoto[] } => !!i.photos?.length);
}

/** The pointer shown under a line item whose photos appear in the Photos section, or ''. */
export function photoReferenceLabel(item: LineItem): string {
  const n = item.photos?.length ?? 0;
  if (n === 0) return '';
  return `${n} photo${n === 1 ? '' : 's'} — see Photos`;
}

/** Heading for one line item's group in the Photos section. */
export function photoGroupTitle(item: LineItem): string {
  return item.description.trim() || 'Untitled item';
}
