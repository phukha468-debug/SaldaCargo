import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import {
  unbillShuttleLog,
  unbillShuttleLogSchema,
  type UnbillShuttleLogInput,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const logIdParamSchema = z.string().uuid();

export const POST = createWebApiHandler<
  UnbillShuttleLogInput,
  Record<string, string>,
  { logId: string }
>(
  {
    routeName: 'POST /api/staff/shuttle/logs/[logId]/unbill',
    roles: ['owner', 'admin'],
    requiredModule: 'finance',
    bodySchema: unbillShuttleLogSchema,
  },
  async ({ auth, params }) => {
    const parsedId = logIdParamSchema.safeParse(params.logId);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор записи рейса');
    }
    const supabase = createAdminClient();
    const result = await unbillShuttleLog(supabase, auth.organizationId, parsedId.data);
    return NextResponse.json({ ok: true, ...result });
  },
);
