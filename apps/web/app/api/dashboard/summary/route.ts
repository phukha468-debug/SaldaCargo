/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { NextResponse } from 'next/server';
import {
  fetchPeriodBusinessReport,
  isBalanceAdjustmentTx,
  isCompanyCashExpense,
  isFuelPoolWallet,
  resolveOrganizationFinanceIds,
} from '@saldacargo/domain-service';
import { DEFAULT_ORGANIZATION_ID } from '@saldacargo/shared';

let summaryCache: { data: any; timestamp: number } | null = null;
const SUMMARY_CACHE_TTL = 30000; // 30 секунд

export function invalidateSummaryCache() {
  summaryCache = null;
}

export async function GET(request?: Request) {
  try {
    const url = request ? new URL(request.url) : null;
    const forceRefresh = url?.searchParams.get('force') === '1';

    if (!forceRefresh && summaryCache && Date.now() - summaryCache.timestamp < SUMMARY_CACHE_TTL) {
      return NextResponse.json(summaryCache.data, {
        headers: {
          'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
          'X-Cache': 'HIT',
        },
      });
    }

    const supabase = createAdminClient();
    const organizationId = DEFAULT_ORGANIZATION_ID;
    const ids = resolveOrganizationFinanceIds();

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const monthEnd = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
      23,
      59,
      59,
      999,
    ).toISOString();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();

    const [report, { data: todayOrders }, { count: reviewTripsCount }, { data: recentTxRaw }] =
      await Promise.all([
        fetchPeriodBusinessReport(supabase as any, {
          startIso: monthStart,
          endIso: monthEnd,
          organizationId,
        }),

        (supabase as any)
          .from('trip_orders')
          .select('amount, trips!inner(id, started_at, lifecycle_status)')
          .eq('organization_id', organizationId)
          .eq('lifecycle_status', 'approved')
          .eq('trips.lifecycle_status', 'approved')
          .gte('trips.started_at', todayStart),

        (supabase as any)
          .from('trips')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', organizationId)
          .eq('status', 'completed')
          .in('lifecycle_status', ['draft', 'returned']),

        (supabase as any)
          .from('transactions')
          .select(
            'id, amount, direction, description, category_id, from_wallet_id, to_wallet_id, trip_id, created_at, lifecycle_status, settlement_status, category:transaction_categories(name, code)',
          )
          .eq('organization_id', organizationId)
          .eq('lifecycle_status', 'approved')
          .eq('settlement_status', 'completed')
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

    const todayRevenue = (todayOrders ?? []).reduce(
      (s: number, o: any) => s + parseFloat(o.amount ?? '0'),
      0,
    );

    const todayTripsCount = new Set(
      (todayOrders ?? []).map((o: any) => o.trips?.id).filter(Boolean),
    ).size;

    const recentTransactions = ((recentTxRaw ?? []) as any[])
      .filter((t) => {
        if (isBalanceAdjustmentTx(t.description)) return false;
        if (isFuelPoolWallet(t.from_wallet_id, ids)) return false;
        if (t.direction === 'income') {
          return Boolean(t.to_wallet_id) && !isFuelPoolWallet(t.to_wallet_id, ids);
        }
        return isCompanyCashExpense(t, ids);
      })
      .slice(0, 8);

    const totalPayroll =
      report.expenses.byGroup.payroll_linear + report.expenses.byGroup.payroll_office;

    const result = {
      month: {
        revenue: report.revenue.total.toFixed(2),
        expenses: report.expenses.totalCashExpenses.toFixed(2),
        profit: report.netCashProfit.toFixed(2),
        fuel: report.fuelBalance.totalCashFuelRub.toFixed(2),
        fuelConsumedByFleet: report.fuelBalance.totalConsumedByFleetRub.toFixed(2),
        payroll: totalPayroll.toFixed(2),
        overhead: report.expenses.overheadCashExpenses.toFixed(2),
      },
      today: {
        revenue: todayRevenue.toFixed(2),
        tripsCount: todayTripsCount,
      },
      alerts: {
        tripsForReview: reviewTripsCount ?? 0,
      },
      recentTransactions,
    };

    summaryCache = { data: result, timestamp: Date.now() };

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
        'X-Cache': 'MISS',
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
  }
}
