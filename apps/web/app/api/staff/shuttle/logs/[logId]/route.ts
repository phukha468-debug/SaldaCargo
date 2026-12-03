import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import {
  cancelShuttleLog,
  cancelShuttleLogSchema,
  updateShuttleLog,
  updateShuttleLogSchema,
  type CancelShuttleLogInput,
  type UpdateShuttleLogInput,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const logIdParamSchema = z.string().uuid();

export const PATCH = createWebApiHandler<
  UpdateShuttleLogInput,
  Record<string, string>,
  { logId: string }
>(
  {
    routeName: 'PATCH /api/staff/shuttle/logs/[logId]',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    bodySchema: updateShuttleLogSchema,
  },
  async ({ auth, body, params }) => {
    const parsedId = logIdParamSchema.safeParse(params.logId);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор записи рейса');
    }
    const supabase = createAdminClient();
    const log = await updateShuttleLog(supabase, auth.organizationId, parsedId.data, body);
    return NextResponse.json({ log });
  },
);

export const POST = createWebApiHandler<
  CancelShuttleLogInput,
  Record<string, string>,
  { logId: string }
>(
  {
    routeName: 'POST /api/staff/shuttle/logs/[logId] (cancel)',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    bodySchema: cancelShuttleLogSchema,
  },
  async ({ auth, body, params }) => {
    const parsedId = logIdParamSchema.safeParse(params.logId);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор записи рейса');
    }
    const supabase = createAdminClient();
    await cancelShuttleLog(supabase, auth.organizationId, parsedId.data, body);
    return NextResponse.json({ ok: true });
  },
);
