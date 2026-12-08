import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64,
  NETWORK_UPLOAD_ERROR_MESSAGE,
  uploadDocumentWithFallback,
} from '../compressImage';

describe('miniapp document upload helper', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('encodes binary bytes to base64 accurately', () => {
    const sample = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const b64 = bytesToBase64(sample);
    expect(Buffer.from(b64, 'base64')).toEqual(Buffer.from(sample));
  });

  it('uploads via FormData when fetch succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 'doc-1' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const file = new File([new Uint8Array([1, 2, 3, 4])], 'passport.jpg', { type: 'image/jpeg' });

    await uploadDocumentWithFallback({
      url: '/api/admin/driver-documents/upload',
      file,
      entityField: 'driverId',
      entityId: 'drv-1',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/admin/driver-documents/upload');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBeInstanceOf(FormData);
    const fd = init.body as FormData;
    expect(fd.get('driverId')).toBe('drv-1');
    expect(fd.get('isPassPackage')).toBe('true');
    const uploaded = fd.get('file');
    expect(uploaded).toBeInstanceOf(File);
    expect((uploaded as File).name).toBe('passport.jpg');
  });

  it('falls back to JSON base64 upload when FormData fetch throws TypeError (Failed to fetch)', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'doc-2' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    const file = new File([bytes], 'license.pdf', { type: 'application/pdf' });

    await uploadDocumentWithFallback({
      url: '/api/admin/driver-documents/upload',
      file,
      entityField: 'driverId',
      entityId: 'drv-2',
      isPassPackage: false,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, secondInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(secondInit.headers).toEqual({ 'Content-Type': 'application/json' });
    const parsed = JSON.parse(String(secondInit.body)) as {
      driverId: string;
      isPassPackage: boolean;
      fileName: string;
      mimeType: string;
      fileBase64: string;
    };
    expect(parsed).toEqual({
      driverId: 'drv-2',
      isPassPackage: false,
      fileName: 'license.pdf',
      mimeType: 'application/pdf',
      fileBase64: bytesToBase64(bytes),
    });
  });

  it('shows Russian network error when both FormData and JSON fallback fail with TypeError', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    const file = new File([new Uint8Array([1, 2, 3])], 'sts.jpg', { type: 'image/jpeg' });

    await expect(
      uploadDocumentWithFallback({
        url: '/api/admin/asset-documents/upload',
        file,
        entityField: 'assetId',
        entityId: 'asset-1',
      }),
    ).rejects.toThrow(NETWORK_UPLOAD_ERROR_MESSAGE);
  });

  it('does not trigger JSON fallback on HTTP 413 response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('Payload Too Large', { status: 413 }));
    vi.stubGlobal('fetch', fetchMock);

    const file = new File([new Uint8Array([1, 2, 3])], 'big.pdf', { type: 'application/pdf' });

    await expect(
      uploadDocumentWithFallback({
        url: '/api/admin/driver-documents/upload',
        file,
        entityField: 'driverId',
        entityId: 'drv-3',
      }),
    ).rejects.toThrow('Файл слишком большой для загрузки');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
