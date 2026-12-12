import { NextResponse } from 'next/server';
import { createServiceAct, createServiceActSchema } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const POST = createWebApiHandler(
  {
    routeName: 'POST /api/prepayments/acts',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
    bodySchema: createServiceActSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const result = await createServiceAct(supabase, auth.organizationId, auth.userId, body);
    return NextResponse.json(result, { status: result.isDuplicate ? 200 : 201 });
  },
);
