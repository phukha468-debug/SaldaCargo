import { NextResponse } from 'next/server';
import { createShuttleLog, createShuttleLogSchema } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const POST = createWebApiHandler(
  {
    routeName: 'POST /api/staff/shuttle/logs',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    bodySchema: createShuttleLogSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const result = await createShuttleLog(
      supabase,
      auth.organizationId,
      auth.userId,
      body,
      auth.orgSettings,
    );
    return NextResponse.json(result, { status: result.isDuplicate ? 200 : 201 });
  },
);
