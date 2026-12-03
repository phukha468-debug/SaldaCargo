import { NextResponse } from 'next/server';
import { addShuttleRouteStop, createShuttleStopSchema } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const POST = createWebApiHandler(
  {
    routeName: 'POST /api/staff/shuttle/stops',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    bodySchema: createShuttleStopSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const stop = await addShuttleRouteStop(supabase, auth.organizationId, body);
    return NextResponse.json({ stop }, { status: 201 });
  },
);
