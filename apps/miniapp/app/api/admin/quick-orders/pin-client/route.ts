import { NextResponse } from 'next/server';
import { ToggleClientQuickPinSchema, toggleCounterpartyQuickPin } from '@saldacargo/domain-service';
import { createMiniappApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const POST = createMiniappApiHandler(
  {
    roles: ['owner', 'admin'],
    requiredModule: 'transport',
    bodySchema: ToggleClientQuickPinSchema,
    routeName: 'POST /api/admin/quick-orders/pin-client',
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const result = await toggleCounterpartyQuickPin(supabase, auth.organizationId, body);
    return NextResponse.json(result);
  },
);
