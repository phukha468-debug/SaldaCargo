import { NextResponse } from 'next/server';
import { createShuttleRoute, createShuttleRouteSchema } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const POST = createWebApiHandler(
  {
    routeName: 'POST /api/staff/shuttle/routes',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    bodySchema: createShuttleRouteSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const route = await createShuttleRoute(supabase, auth.organizationId, body);
    return NextResponse.json({ route }, { status: 201 });
  },
);
