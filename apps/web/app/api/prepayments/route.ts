import { NextResponse } from 'next/server';
import {
  createCounterpartyPrepayment,
  createPrepaymentSchema,
  getPrepaymentsOverview,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const GET = createWebApiHandler(
  {
    routeName: 'GET /api/prepayments',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
  },
  async ({ auth }) => {
    const supabase = createAdminClient();
    const overview = await getPrepaymentsOverview(supabase, auth.organizationId);
    return NextResponse.json(overview);
  },
);

export const POST = createWebApiHandler(
  {
    routeName: 'POST /api/prepayments',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
    bodySchema: createPrepaymentSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const result = await createCounterpartyPrepayment(
      supabase,
      auth.organizationId,
      auth.userId,
      body,
    );
    return NextResponse.json(result, { status: result.isDuplicate ? 200 : 201 });
  },
);
