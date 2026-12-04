import { NextResponse } from 'next/server';
import { getShuttleBootstrap, shuttleBootstrapQuerySchema } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const GET = createWebApiHandler(
  {
    routeName: 'GET /api/staff/shuttle/bootstrap',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    querySchema: shuttleBootstrapQuerySchema,
  },
  async ({ auth, query }) => {
    const supabase = createAdminClient();
    const data = await getShuttleBootstrap(supabase, auth.organizationId, query);
    const organizationLabel = auth.orgSettings.branding?.short_name || auth.organizationName;
    return NextResponse.json({
      ...data,
      organization_name: organizationLabel,
    });
  },
);
