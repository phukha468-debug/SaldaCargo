import { NextResponse } from 'next/server';
import { UpdateQuickOrderActionSchema, updateQuickOrder } from '@saldacargo/domain-service';
import { createMiniappApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const PATCH = createMiniappApiHandler(
  {
    roles: ['owner', 'admin'],
    requiredModule: 'transport',
    bodySchema: UpdateQuickOrderActionSchema,
    routeName: 'PATCH /api/admin/quick-orders/[id]',
  },
  async ({ auth, body, params }) => {
    const orderId = params.id;
    if (!orderId) {
      return NextResponse.json({ error: 'Не указан ID заявки' }, { status: 400 });
    }
    const supabase = createAdminClient();
    const order = await updateQuickOrder(
      supabase,
      auth.organizationId,
      orderId,
      body,
      new Date().toISOString(),
      auth.orgSettings.branding.timezone,
    );
    return NextResponse.json({ order });
  },
);
