import { NextResponse } from 'next/server';
import {
  CreateQuickOrderSchema,
  QuickOrdersListQuerySchema,
  createQuickOrder,
  listQuickOrders,
  processScheduledAutoStartOrders,
} from '@saldacargo/domain-service';
import { createMiniappApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const GET = createMiniappApiHandler(
  {
    roles: ['owner', 'admin'],
    requiredModule: 'transport',
    querySchema: QuickOrdersListQuerySchema,
    routeName: 'GET /api/admin/quick-orders',
  },
  async ({ auth, query }) => {
    const supabase = createAdminClient();
    await processScheduledAutoStartOrders(supabase, auth.organizationId).catch(() => null);
    const orders = await listQuickOrders(supabase, auth.organizationId, query);
    return NextResponse.json({ orders });
  },
);

export const POST = createMiniappApiHandler(
  {
    roles: ['owner', 'admin'],
    requiredModule: 'transport',
    bodySchema: CreateQuickOrderSchema,
    routeName: 'POST /api/admin/quick-orders',
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const { order, alreadyExisted } = await createQuickOrder(
      supabase,
      auth.organizationId,
      body,
      new Date().toISOString(),
      auth.orgSettings.branding.timezone,
    );
    return NextResponse.json({ order, alreadyExisted }, { status: alreadyExisted ? 200 : 201 });
  },
);
