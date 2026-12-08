const IMAGE_EXT_RE = /\.(jpe?g|png)$/i;
const IMAGE_MIME_SET = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png']);

/**
 * Лимит тела запроса Vercel Serverless Functions — 4.5 МБ.
 * Оставляем запас под multipart/form-data заголовки.
 */
export const MAX_SERVERLESS_UPLOAD_BYTES = 4 * 1024 * 1024;

interface CompressOptions {
  maxDimension?: number;
  quality?: number;
  skipBelowBytes?: number;
}

function isCompressibleImage(file: File): boolean {
  const mime = (file.type || '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (IMAGE_MIME_SET.has(mime)) return true;
  return IMAGE_EXT_RE.test(file.name);
}

function toJpegFileName(originalName: string): string {
  const trimmed = originalName.trim() || 'document.jpg';
  if (/\.jpe?g$/i.test(trimmed)) return trimmed;
  if (/\.png$/i.test(trimmed)) return trimmed.replace(/\.png$/i, '.jpg');
  return `${trimmed}.jpg`;
}

async function decodeImageSource(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function renderToJpegBlob(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  quality: number,
): Promise<Blob | null> {
  const scale = Math.min(1, maxDimension / Math.max(srcWidth, srcHeight));
  const targetWidth = Math.max(1, Math.round(srcWidth * scale));
  const targetHeight = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

/**
 * Сжимает крупные JPG/PNG фото документов перед загрузкой в MiniApp,
 * чтобы гарантированно уложиться в лимит тела запроса Vercel (4.5 МБ)
 * и сохранить читаемость текста документов.
 */
export async function compressImageForUpload(
  file: File,
  options: CompressOptions = {},
): Promise<File> {
  const maxDimension = options.maxDimension ?? 2048;
  const quality = options.quality ?? 0.85;
  const skipBelowBytes = options.skipBelowBytes ?? 1.5 * 1024 * 1024;

  if (typeof window === 'undefined' || !isCompressibleImage(file)) {
    return file;
  }

  if (file.size <= skipBelowBytes) {
    return file;
  }

  let decoded: Awaited<ReturnType<typeof decodeImageSource>> | null = null;
  try {
    decoded = await decodeImageSource(file);
    let blob = await renderToJpegBlob(
      decoded.source,
      decoded.width,
      decoded.height,
      maxDimension,
      quality,
    );

    if (blob && blob.size > MAX_SERVERLESS_UPLOAD_BYTES * 0.9) {
      blob = await renderToJpegBlob(decoded.source, decoded.width, decoded.height, 1600, 0.72);
    }

    if (!blob || blob.size >= file.size) {
      return file;
    }

    return new File([blob], toJpegFileName(file.name), {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    decoded?.cleanup();
  }
}

/**
 * Извлекает понятное сообщение об ошибке из HTTP-ответа загрузки документа,
 * включая не-JSON ответы прокси/Vercel (например, 413 Payload Too Large).
 */
export async function parseUploadError(res: Response): Promise<string> {
  if (res.status === 413) {
    return 'Файл слишком большой для загрузки (лимит 4 МБ). Попробуйте уменьшить размер файла.';
  }

  const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
  if (errBody?.error) {
    return errBody.error;
  }

  return `Ошибка загрузки (HTTP ${res.status})`;
}
