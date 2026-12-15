import { NextResponse } from 'next/server';
import { getQuickOrderBootstrap } from '@saldacargo/domain-service';
import { createMiniappApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const GET = createMiniappApiHandler(
  {
    roles: ['owner', 'admin'],
    requiredModule: 'transport',
    routeName: 'GET /api/admin/quick-orders/bootstrap',
  },
  async ({ auth }) => {
    const supabase = createAdminClient();
    const data = await getQuickOrderBootstrap(supabase, auth.organizationId, auth.orgSettings);
    return NextResponse.json(data);
  },
);
