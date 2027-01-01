/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { createWebApiHandler } from '@/lib/api';
import { getWalletsSummary } from '@saldacargo/domain-service';
import { NextResponse } from 'next/server';

const sum = (rows: any[]) =>
  (rows ?? []).reduce((s: number, r: any) => s + parseFloat(r.amount ?? '0'), 0);

/**
 * GET /api/finance/reconcile — Полная финансовая ревизия активов, пассивов и капитала
 */
export const GET = createWebApiHandler(
  {
    routeName: 'web:/api/finance/reconcile',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
  },
  async ({ auth }) => {
    try {
      const organizationId = auth.organizationId;
      const supabase = createAdminClient();

      const [wallets, { data: loans }, { data: receivables }, { data: supplierDebts }] =
        await Promise.all([
          getWalletsSummary(supabase, { organizationId }),
          (supabase.from('loans') as any).select('remaining_amount').eq('is_active', true),
          (supabase.from('trip_orders') as any)
            .select('amount')
            .eq('organization_id', organizationId)
            .eq('payment_method', 'bank_invoice')
            .eq('settlement_status', 'pending')
            .eq('lifecycle_status', 'approved'),
          (supabase.from('supplier_debts') as any).select('amount'),
        ]);

      const bankBalance = parseFloat(wallets.bank.balance) || 0;
      const cashBalance = parseFloat(wallets.cash.balance) || 0;
      const fuelBalance = parseFloat(wallets.fuel_card.balance) || 0;
      const garageBalance = parseFloat(wallets.garage.balance) || 0;

      const totalLiquid = bankBalance + cashBalance + fuelBalance + garageBalance;

      const loansTotal = (loans ?? []).reduce(
        (s: number, l: any) => s + parseFloat(l.remaining_amount ?? '0'),
        0,
      );
      const receivablesTotal = sum(receivables ?? []);
      const supplierDebtsTotal = sum(supplierDebts ?? []);

      const totalLiabilities = loansTotal + supplierDebtsTotal;
      const netWorth = totalLiquid + receivablesTotal - totalLiabilities;

      return NextResponse.json({
        liquid_assets: {
          bank: bankBalance.toFixed(2),
          cash: cashBalance.toFixed(2),
          fuel_card: fuelBalance.toFixed(2),
          garage: garageBalance.toFixed(2),
          total: totalLiquid.toFixed(2),
        },
        receivables: receivablesTotal.toFixed(2),
        liabilities: {
          loans: loansTotal.toFixed(2),
          suppliers: supplierDebtsTotal.toFixed(2),
          total: totalLiabilities.toFixed(2),
        },
        net_worth: netWorth.toFixed(2),
      });
    } catch (err: any) {
      return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
    }
  },
);
