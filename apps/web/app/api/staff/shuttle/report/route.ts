import { NextResponse } from 'next/server';
import {
  billShuttleLogsSchema,
  billShuttleLogsToReceivable,
  getShuttleReport,
  shuttleReportQuerySchema,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const GET = createWebApiHandler(
  {
    routeName: 'GET /api/staff/shuttle/report',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    querySchema: shuttleReportQuerySchema,
  },
  async ({ auth, query }) => {
    const supabase = createAdminClient();
    const report = await getShuttleReport(supabase, auth.organizationId, query);
    return NextResponse.json(report);
  },
);

export const POST = createWebApiHandler(
  {
    routeName: 'POST /api/staff/shuttle/report (bill to receivables)',
    roles: ['owner', 'admin'],
    requiredModule: 'finance',
    bodySchema: billShuttleLogsSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const result = await billShuttleLogsToReceivable(
      supabase,
      auth.organizationId,
      auth.userId,
      body,
    );
    return NextResponse.json(result, { status: 201 });
  },
);
