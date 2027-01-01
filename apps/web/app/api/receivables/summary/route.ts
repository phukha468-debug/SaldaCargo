/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { createWebApiHandler } from '@/lib/api';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** GET /api/receivables/summary — lightweight summary for dashboard widget */
export const GET = createWebApiHandler(
  {
    routeName: 'web:/api/receivables/summary',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
  },
  async ({ auth }) => {
    try {
      const supabase = createAdminClient();
      const orgId = auth.organizationId;
      const today = new Date().toISOString().split('T')[0]!;
      const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString();

      const [ordersRes, manualsRes, followUpsRes] = await Promise.all([
        (supabase as any)
          .from('trip_orders')
          .select('amount, counterparty_id, created_at')
          .eq('organization_id', orgId)
          .eq('settlement_status', 'pending')
          .eq('lifecycle_status', 'approved'),
        (supabase as any)
          .from('manual_receivables')
          .select('amount')
          .eq('organization_id', orgId)
          .eq('settled', false),
        (supabase as any)
          .from('receivable_follow_ups')
          .select('status, promise_date, counterparty_id')
          .eq('organization_id', orgId),
      ]);

      const orders: any[] = ordersRes.data ?? [];
      const manuals: any[] = manualsRes.data ?? [];
      const followUps: any[] = followUpsRes.data ?? [];

      const total = [...orders, ...manuals]
        .reduce((s, r) => s + parseFloat(r.amount ?? '0'), 0)
        .toFixed(2);

      // Unique real counterparty debtors
      const counterpartyIds = new Set(orders.map((o) => o.counterparty_id).filter(Boolean));
      const count = counterpartyIds.size + manuals.length;

      // Overdue: oldest order per counterparty > 30 days (simplified: any order > 30 days)
      const overdueIds = new Set(
        orders.filter((o) => o.created_at < thirtyDaysAgo).map((o) => o.counterparty_id),
      );
      const overdueCount = overdueIds.size;

      // Aging buckets (0–15 / 16–30 / 31–60 / 60+ days)
      const nowMs = Date.now();
      const aging = {
        d0_15: 0,
        d16_30: 0,
        d31_60: 0,
        d60_plus: 0,
      };
      for (const o of orders) {
        const amtCents = Math.round((parseFloat(o.amount ?? '0') || 0) * 100);
        const days = Math.floor((nowMs - new Date(o.created_at).getTime()) / 86400000);
        if (days <= 15) aging.d0_15 += amtCents;
        else if (days <= 30) aging.d16_30 += amtCents;
        else if (days <= 60) aging.d31_60 += amtCents;
        else aging.d60_plus += amtCents;
      }

      // Promised debtors
      const promisedCount = followUps.filter((f) => f.status === 'promised').length;

      // Urgent: promise_date today or overdue
      const urgentToday = followUps.filter((f) => f.promise_date && f.promise_date <= today).length;

      return NextResponse.json({
        total,
        count,
        overdueCount,
        promisedCount,
        urgentToday,
        aging: {
          d0_15: (aging.d0_15 / 100).toFixed(2),
          d16_30: (aging.d16_30 / 100).toFixed(2),
          d31_60: (aging.d31_60 / 100).toFixed(2),
          d60_plus: (aging.d60_plus / 100).toFixed(2),
        },
      });
    } catch (err: any) {
      return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
    }
  },
);
