import { NextResponse } from 'next/server';
import {
  bulkCancelShuttleLogs,
  bulkCancelShuttleLogsSchema,
  type BulkCancelShuttleLogsInput,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const POST = createWebApiHandler<BulkCancelShuttleLogsInput>(
  {
    routeName: 'POST /api/staff/shuttle/logs/bulk-cancel',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    bodySchema: bulkCancelShuttleLogsSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const result = await bulkCancelShuttleLogs(supabase, auth.organizationId, body);
    return NextResponse.json({ ok: true, ...result });
  },
);
