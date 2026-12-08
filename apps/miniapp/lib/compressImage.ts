const IMAGE_EXT_RE = /\.(jpe?g|png)$/i;
const IMAGE_MIME_SET = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png']);

/**
 * Лимит тела запроса Vercel Serverless Functions — 4.5 МБ.
 * Оставляем запас под multipart/form-data заголовки.
 */
export const MAX_SERVERLESS_UPLOAD_BYTES = 4 * 1024 * 1024;

/**
 * Лимит сырого файла для JSON+base64 fallback (base64 добавляет ~33% → до ~4 МБ).
 */
export const MAX_JSON_FALLBACK_BYTES = 3 * 1024 * 1024;

export const NETWORK_UPLOAD_ERROR_MESSAGE =
  'Нет связи с сервером при загрузке файла. Проверьте интернет/VPN и попробуйте ещё раз.';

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

/**
 * Читает файл целиком в память (Uint8Array), чтобы отвязать его от временного
 * Android WebView `content://` URI до отправки через fetch/FormData.
 */
export async function readFileBytes(file: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof file.arrayBuffer === 'function') {
    try {
      const ab = await file.arrayBuffer();
      return new Uint8Array(ab.slice(0));
    } catch {
      // Fallback на FileReader для нестандартных Android WebView
    }
  }

  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result.slice(0)));
      } else {
        reject(new Error('Не удалось прочитать файл'));
      }
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsArrayBuffer(file);
  });
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export interface UploadMiniappDocumentParams {
  url: string;
  file: File;
  entityField: 'driverId' | 'assetId';
  entityId: string;
  isPassPackage?: boolean;
}

/**
 * Надёжная загрузка документа в MiniApp (Android WebView / MAX / Telegram):
 * 1) Сразу читает байты файла в память (защита от ERR_UPLOAD_FILE_CHANGED / content://).
 * 2) Сжимает крупные JPG/PNG фото.
 * 3) Отправляет Blob из памяти через FormData.
 * 4) При сетевом TypeError (например, `Failed to fetch` из-за бага FormData в WebView)
 *    автоматически повторяет отправку через application/json (base64).
 */
export async function uploadDocumentWithFallback({
  url,
  file,
  entityField,
  entityId,
  isPassPackage = true,
}: UploadMiniappDocumentParams): Promise<void> {
  const rawName = file.name?.trim() || 'document';
  const rawMime = file.type || 'application/octet-stream';

  const initialBytes = await readFileBytes(file);
  const detachedFile = new File([initialBytes], rawName, {
    type: rawMime,
    lastModified: file.lastModified || Date.now(),
  });

  const preparedFile = await compressImageForUpload(detachedFile);

  if (preparedFile.size > MAX_SERVERLESS_UPLOAD_BYTES) {
    throw new Error('Файл больше 4 МБ — уменьшите размер перед загрузкой');
  }

  const finalBytes =
    preparedFile === detachedFile ? initialBytes : await readFileBytes(preparedFile);
  const finalName = preparedFile.name?.trim() || rawName;
  const finalMime = preparedFile.type || rawMime;

  const formData = new FormData();
  formData.append('file', new Blob([finalBytes], { type: finalMime }), finalName);
  formData.append(entityField, entityId);
  formData.append('isPassPackage', String(isPassPackage));

  let res: Response | null = null;
  let multipartNetworkError: unknown = null;

  try {
    res = await fetch(url, {
      method: 'POST',
      body: formData,
      credentials: 'same-origin',
    });
  } catch (err: unknown) {
    multipartNetworkError = err;
  }

  if (res) {
    if (!res.ok) {
      throw new Error(await parseUploadError(res));
    }
    return;
  }

  // Fallback через application/json (base64), если WebView сломал multipart/form-data
  if (finalBytes.byteLength <= MAX_JSON_FALLBACK_BYTES) {
    try {
      const jsonRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          [entityField]: entityId,
          isPassPackage,
          fileName: finalName,
          mimeType: finalMime,
          fileBase64: bytesToBase64(finalBytes),
        }),
      });

      if (!jsonRes.ok) {
        throw new Error(await parseUploadError(jsonRes));
      }
      return;
    } catch (fallbackErr: unknown) {
      if (fallbackErr instanceof Error && !(fallbackErr instanceof TypeError)) {
        throw fallbackErr;
      }
    }
  }

  if (multipartNetworkError instanceof TypeError) {
    throw new Error(NETWORK_UPLOAD_ERROR_MESSAGE);
  }
  throw multipartNetworkError instanceof Error
    ? multipartNetworkError
    : new Error(NETWORK_UPLOAD_ERROR_MESSAGE);
}
