import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import { removeShuttleRouteStop } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const stopIdParamSchema = z.string().uuid();

export const DELETE = createWebApiHandler<undefined, Record<string, string>, { stopId: string }>(
  {
    routeName: 'DELETE /api/staff/shuttle/stops/[stopId]',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
  },
  async ({ auth, params }) => {
    const parsedId = stopIdParamSchema.safeParse(params.stopId);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор точки');
    }
    const supabase = createAdminClient();
    await removeShuttleRouteStop(supabase, auth.organizationId, parsedId.data);
    return NextResponse.json({ ok: true });
  },
);
