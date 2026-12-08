import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import { uploadEntityDocument } from '@saldacargo/domain-service';
import { createMiniappApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const jsonUploadSchema = z.object({
  driverId: z.string().trim().min(1),
  isPassPackage: z.boolean().optional(),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().max(150).optional(),
  fileBase64: z.string().min(1).max(6_000_000),
});

export const POST = createMiniappApiHandler(
  {
    roles: ['owner', 'admin'],
    routeName: 'POST /api/admin/driver-documents/upload',
    rateLimit: { keyPrefix: 'miniapp-driver-doc-upload', limit: 30, windowMs: 60_000 },
  },
  async ({ auth, request }) => {
    const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
    let driverId: string;
    let isPassPackage: boolean;
    let fileName: string;
    let mimeType: string;
    let buffer: Buffer;

    if (contentType.includes('application/json')) {
      const rawBody: unknown = await request.json().catch(() => null);
      const parsed = jsonUploadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new ApiError(400, 'Некорректные данные файла для загрузки');
      }

      driverId = parsed.data.driverId;
      isPassPackage = parsed.data.isPassPackage ?? true;
      fileName = parsed.data.fileName;
      mimeType = parsed.data.mimeType ?? 'application/octet-stream';
      buffer = Buffer.from(parsed.data.fileBase64, 'base64');

      if (buffer.length === 0) {
        throw new ApiError(400, 'Файл пустой');
      }
    } else {
      const formData = await request.formData();
      const file = formData.get('file');
      driverId = String(formData.get('driverId') ?? '').trim();
      const isPassPackageRaw = formData.get('isPassPackage');
      isPassPackage = isPassPackageRaw === null ? true : String(isPassPackageRaw) !== 'false';

      if (!(file instanceof File) || !driverId) {
        throw new ApiError(400, 'Необходимо передать файл и driverId');
      }

      fileName = file.name;
      mimeType = file.type;
      buffer = Buffer.from(await file.arrayBuffer());
    }

    const supabase = createAdminClient();
    const doc = await uploadEntityDocument(supabase, {
      organizationId: auth.organizationId,
      entityKind: 'driver',
      entityId: driverId,
      uploadedBy: auth.userId,
      fileName,
      mimeType,
      buffer,
      isPassPackage,
    });

    return NextResponse.json(doc, { status: 201 });
  },
);
