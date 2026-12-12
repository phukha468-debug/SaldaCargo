import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import {
  patchServiceAct,
  patchServiceActSchema,
  type PatchServiceActInput,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const idParamSchema = z.string().uuid();

export const PATCH = createWebApiHandler<
  PatchServiceActInput,
  Record<string, string>,
  { id: string }
>(
  {
    routeName: 'PATCH /api/prepayments/acts/[id]',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
    bodySchema: patchServiceActSchema,
  },
  async ({ auth, body, params }) => {
    const parsedId = idParamSchema.safeParse(params.id);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор Акта');
    }
    const supabase = createAdminClient();
    const result = await patchServiceAct(supabase, auth.organizationId, parsedId.data, body);
    return NextResponse.json(result);
  },
);
