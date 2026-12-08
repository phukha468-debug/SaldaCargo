import { describe, expect, it } from 'vitest';
import { ApiError } from '@saldacargo/shared';
import { MAX_DOCUMENT_FILE_SIZE_BYTES, validateDocumentFile } from '../documents/constants';

describe('validateDocumentFile', () => {
  it('accepts standard JPG and mobile WebView MIME aliases', () => {
    for (const mime of ['image/jpeg', 'image/jpg', 'image/pjpeg', 'application/octet-stream', '']) {
      const meta = validateDocumentFile('passport.JPG', mime, 512_000);
      expect(meta).toEqual({
        cleanFileName: 'passport.JPG',
        extension: 'jpg',
        canonicalMimeType: 'image/jpeg',
      });
    }
  });

  it('accepts PNG, PDF and DOCX with generic octet-stream MIME', () => {
    expect(
      validateDocumentFile('scan.png', 'application/octet-stream', 1024).canonicalMimeType,
    ).toBe('image/png');
    expect(
      validateDocumentFile('sts.pdf', 'application/octet-stream', 2048).canonicalMimeType,
    ).toBe('application/pdf');
    expect(
      validateDocumentFile('attorney.docx', 'application/octet-stream', 4096).canonicalMimeType,
    ).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });

  it('rejects mismatched MIME types', () => {
    expect(() => validateDocumentFile('passport.jpg', 'application/pdf', 1024)).toThrow(ApiError);
  });

  it('rejects unsupported extensions and oversized/empty files', () => {
    expect(() => validateDocumentFile('script.exe', 'application/octet-stream', 1024)).toThrow(
      ApiError,
    );
    expect(() => validateDocumentFile('empty.jpg', 'image/jpeg', 0)).toThrow(ApiError);
    expect(() =>
      validateDocumentFile('huge.jpg', 'image/jpeg', MAX_DOCUMENT_FILE_SIZE_BYTES + 1),
    ).toThrow(ApiError);
  });
});
