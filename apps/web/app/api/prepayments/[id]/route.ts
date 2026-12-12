import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import {
  cancelCounterpartyPrepayment,
  cancelPrepaymentSchema,
  type CancelPrepaymentInput,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const idParamSchema = z.string().uuid();

export const PATCH = createWebApiHandler<
  CancelPrepaymentInput,
  Record<string, string>,
  { id: string }
>(
  {
    routeName: 'PATCH /api/prepayments/[id]',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
    bodySchema: cancelPrepaymentSchema,
  },
  async ({ auth, body, params }) => {
    const parsedId = idParamSchema.safeParse(params.id);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор предоплаты');
    }
    const supabase = createAdminClient();
    const result = await cancelCounterpartyPrepayment(
      supabase,
      auth.organizationId,
      parsedId.data,
      body,
    );
    return NextResponse.json(result);
  },
);
