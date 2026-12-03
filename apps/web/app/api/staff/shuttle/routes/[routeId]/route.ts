import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import {
  updateShuttleRoute,
  updateShuttleRouteSchema,
  type UpdateShuttleRouteInput,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const routeIdParamSchema = z.string().uuid();

export const PATCH = createWebApiHandler<
  UpdateShuttleRouteInput,
  Record<string, string>,
  { routeId: string }
>(
  {
    routeName: 'PATCH /api/staff/shuttle/routes/[routeId]',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    bodySchema: updateShuttleRouteSchema,
  },
  async ({ auth, body, params }) => {
    const parsedId = routeIdParamSchema.safeParse(params.routeId);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор маршрута');
    }
    const supabase = createAdminClient();
    await updateShuttleRoute(supabase, auth.organizationId, parsedId.data, body);
    return NextResponse.json({ ok: true });
  },
);
