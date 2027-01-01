/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { createWebApiHandler } from '@/lib/api';
import { NextResponse } from 'next/server';
import {
  BUSINESS_EXPENSE_GROUPS,
  classifyBusinessExpenseGroup,
  isBalanceAdjustmentTx,
  isCompanyCashExpense,
  isFuelPoolWallet,
  isInternalMoneyTransfer,
  isPassThroughTransaction,
  resolveOrganizationFinanceIds,
} from '@saldacargo/domain-service';

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Нал',
  qr: 'QR / Р/С',
  bank_invoice: 'Р/С (договор)',
  card_driver: 'Карта',
  debt_cash: 'Долг нал',
};

function breakdownByPayment(orders: any[]): Record<string, string> {
  const acc: Record<string, number> = {};
  for (const o of orders) {
    const method = o.payment_method ?? 'unknown';
    acc[method] = (acc[method] ?? 0) + parseFloat(o.amount ?? '0');
  }
  const result: Record<string, string> = {};
  for (const [method, total] of Object.entries(acc)) {
    result[method] = total.toFixed(2);
  }
  return result;
}

export const GET = createWebApiHandler(
  {
    routeName: 'web:/api/finance',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
  },
  async ({ request, auth }) => {
    try {
      const { searchParams } = new URL(request.url);
      const direction = searchParams.get('direction');
      const limit = parseInt(searchParams.get('limit') ?? '50');

      const supabase = createAdminClient();
      const ids = resolveOrganizationFinanceIds(auth.orgSettings);

      const month = searchParams.get('month');
      if (month) {
        const [yearStr, monStr] = month.split('-');
        const year = parseInt(yearStr ?? '0', 10);
        const mon = parseInt(monStr ?? '1', 10);
        const monthStart = new Date(year, mon - 1, 1).toISOString();
        const monthEnd = new Date(year, mon, 0, 23, 59, 59, 999).toISOString();

        const [expRes, incRes, revenueRes, clientSoRes] = await Promise.all([
          (supabase as any)
            .from('transactions')
            .select(
              'id, amount, direction, description, created_at, category_id, from_wallet_id, to_wallet_id, trip_id, service_order_id, related_user_id, category:transaction_categories(name, code), related_user:users!related_user_id(id, name, roles)',
            )
            .in('direction', ['expense', 'transfer'])
            .eq('lifecycle_status', 'approved')
            .eq('settlement_status', 'completed')
            .gte('created_at', monthStart)
            .lte('created_at', monthEnd)
            .order('created_at', { ascending: false }),
          (supabase as any)
            .from('transactions')
            .select(
              'id, amount, direction, description, created_at, category_id, from_wallet_id, to_wallet_id, category:transaction_categories(name, code), counterparty:counterparties(name), to_wallet:wallets!to_wallet_id(name)',
            )
            .eq('direction', 'income')
            .eq('lifecycle_status', 'approved')
            .eq('settlement_status', 'completed')
            .not('to_wallet_id', 'is', null)
            .gte('created_at', monthStart)
            .lte('created_at', monthEnd)
            .order('created_at', { ascending: false }),
          (supabase as any)
            .from('trip_orders')
            .select('amount, payment_method, trips!inner(started_at, lifecycle_status)')
            .eq('lifecycle_status', 'approved')
            .eq('settlement_status', 'completed')
            .eq('trips.lifecycle_status', 'approved')
            .gte('trips.started_at', monthStart)
            .lte('trips.started_at', monthEnd),
          (supabase as any)
            .from('service_orders')
            .select(
              'id, machine_type, lifecycle_status, service_order_works(price_client, status), service_order_parts(client_price, quantity)',
            )
            .eq('machine_type', 'client')
            .eq('lifecycle_status', 'approved')
            .gte('created_at', monthStart)
            .lte('created_at', monthEnd),
        ]);

        const cleanExpenses = ((expRes.data ?? []) as any[])
          .filter((t) => isCompanyCashExpense(t, ids))
          .map((t) => ({
            ...t,
            expense_group: classifyBusinessExpenseGroup(t, auth.orgSettings),
          }));
        const cleanIncomes = ((incRes.data ?? []) as any[]).filter(
          (t) =>
            !isBalanceAdjustmentTx(t.description) &&
            !isPassThroughTransaction(t) &&
            !isFuelPoolWallet(t.to_wallet_id, ids) &&
            !isInternalMoneyTransfer(t, ids),
        );

        const orders = (revenueRes.data ?? []) as any[];
        let garageRev = 0;
        for (const so of (clientSoRes.data ?? []) as any[]) {
          for (const w of so.service_order_works ?? []) {
            if (w.status !== 'cancelled') garageRev += parseFloat(w.price_client ?? '0') || 0;
          }
          for (const p of so.service_order_parts ?? []) {
            garageRev +=
              (parseFloat(p.client_price ?? '0') || 0) * (parseFloat(p.quantity ?? '1') || 1);
          }
        }
        const revenue =
          orders.reduce((s: number, o: any) => s + parseFloat(o.amount ?? '0'), 0) + garageRev;

        return NextResponse.json({
          pnl: [],
          transactions: cleanExpenses,
          income_transactions: cleanIncomes,
          payrollTotal: '0',
          revenue: revenue.toFixed(2),
          revenue_breakdown: breakdownByPayment(orders),
          revenue_labels: PAYMENT_LABELS,
          expense_groups: BUSINESS_EXPENSE_GROUPS,
        });
      }

      const now = new Date();

      // Last 6 months P&L: revenue from trip_orders + expenses from transactions
      const months: { label: string; start: string; end: string }[] = [];
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        months.push({
          label: d.toLocaleString('ru-RU', { month: 'short', year: '2-digit' }),
          start: d.toISOString(),
          end: new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59).toISOString(),
        });
      }

      const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1).toISOString();

      const [{ data: allOrders }, { data: allExpenseTx }, { data: transactions }] =
        await Promise.all([
          // Revenue: cash-basis — только settled trip_orders одобренных рейсов
          (supabase as any)
            .from('trip_orders')
            .select('amount, payment_method, trips!inner(started_at, lifecycle_status)')
            .eq('lifecycle_status', 'approved')
            .eq('settlement_status', 'completed')
            .eq('trips.lifecycle_status', 'approved')
            .gte('trips.started_at', sixMonthsAgo),

          // Expenses: только реальные кассовые расходы компании (без дублей Кубика и ТК!)
          (supabase as any)
            .from('transactions')
            .select(
              'id, amount, direction, description, category_id, from_wallet_id, to_wallet_id, trip_id, created_at, category:transaction_categories(code, name)',
            )
            .in('direction', ['expense', 'transfer'])
            .eq('lifecycle_status', 'approved')
            .eq('settlement_status', 'completed')
            .gte('created_at', sixMonthsAgo),

          // Journal: по дате или последние N (без внутренних списаний водителей из Кубика/ТК)
          (() => {
            const date = searchParams.get('date'); // YYYY-MM-DD
            let q = (supabase as any)
              .from('transactions')
              .select(
                'id, amount, direction, description, category_id, from_wallet_id, to_wallet_id, trip_id, service_order_id, related_user_id, created_at, lifecycle_status, category:transaction_categories(name, code), related_user:users!related_user_id(id, name, roles)',
              )
              .eq('lifecycle_status', 'approved')
              .eq('settlement_status', 'completed')
              .order('created_at', { ascending: false });
            if (direction) q = q.eq('direction', direction);
            if (date) {
              q = q
                .gte('created_at', `${date}T00:00:00.000Z`)
                .lte('created_at', `${date}T23:59:59.999Z`);
            } else {
              q = q.limit(limit * 2);
            }
            return q;
          })(),
        ]);

      const allOrdersArr = (allOrders ?? []) as any[];
      const cleanAllExpenseTx = ((allExpenseTx as any[]) ?? []).filter((t) =>
        isCompanyCashExpense(t, ids),
      );
      const cleanJournalTxs = ((transactions as any[]) ?? [])
        .filter((t) => {
          if (isBalanceAdjustmentTx(t.description)) return false;
          if (isPassThroughTransaction(t)) return false;
          if (isFuelPoolWallet(t.from_wallet_id, ids)) return false;
          if (t.direction === 'income') {
            return Boolean(t.to_wallet_id) && !isFuelPoolWallet(t.to_wallet_id, ids);
          }
          return isCompanyCashExpense(t, ids);
        })
        .slice(0, limit)
        .map((t) =>
          t.direction === 'income'
            ? t
            : {
                ...t,
                expense_group: classifyBusinessExpenseGroup(t, auth.orgSettings),
              },
        );

      // Build P&L by month (with revenue breakdown per month)
      const pnl = months.map((m) => {
        const monthOrders = allOrdersArr.filter((o: any) => {
          const d = o.trips?.started_at;
          return d && d >= m.start && d <= m.end;
        });

        const revenue = monthOrders.reduce(
          (s: number, o: any) => s + parseFloat(o.amount ?? '0'),
          0,
        );

        const expenses = cleanAllExpenseTx
          .filter((t: any) => t.created_at >= m.start && t.created_at <= m.end)
          .reduce((s: number, t: any) => s + parseFloat(t.amount ?? '0'), 0);

        return {
          label: m.label,
          revenue: revenue.toFixed(2),
          expenses: expenses.toFixed(2),
          profit: (revenue - expenses).toFixed(2),
          revenue_breakdown: breakdownByPayment(monthOrders),
        };
      });

      return NextResponse.json({
        pnl,
        transactions: cleanJournalTxs,
        revenue_labels: PAYMENT_LABELS,
        expense_groups: BUSINESS_EXPENSE_GROUPS,
      });
    } catch (err: any) {
      return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
    }
  },
);
