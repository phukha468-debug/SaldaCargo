/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { NextResponse } from 'next/server';
import { invalidateWalletsCache, resolveOrganizationFinanceIds } from '@saldacargo/domain-service';
import { DEFAULT_ORGANIZATION_ID, logger } from '@saldacargo/shared';
import { createWebApiHandler } from '@/lib/api';
import { invalidateDailyBalanceCache } from '@/app/api/finance/daily-balance/route';

const sum = (rows: any[]) =>
  (rows ?? []).reduce((s: number, r: any) => s + parseFloat(r.amount ?? '0'), 0);

/** POST /api/wallets/set-balance — скорректировать баланс кошелька (сейф, топливо, гараж) */
export const POST = createWebApiHandler(
  {
    routeName: 'web:/api/wallets/set-balance',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
  },
  async ({ request, auth }) => {
    const { wallet, target_amount, notes, audited_by } = (await request.json()) as {
      wallet: string;
      target_amount: string | number;
      notes?: string;
      audited_by?: string;
    };

    const organizationId = auth.organizationId || DEFAULT_ORGANIZATION_ID;
    const ids = resolveOrganizationFinanceIds(auth.orgSettings);
    const WALLET_IDS: Record<string, string> = {
      bank: ids.bankId,
      cash: ids.cashId,
      fuel_card: ids.fuelCardId,
      garage: ids.garageId,
    };

    const walletId = WALLET_IDS[wallet];
    if (!walletId) return NextResponse.json({ error: 'Неизвестный кошелёк' }, { status: 400 });

    let target =
      typeof target_amount === 'number' ? target_amount : parseFloat(String(target_amount));
    if (isNaN(target)) {
      return NextResponse.json({ error: 'Некорректная сумма' }, { status: 400 });
    }

    // Топливный кошелёк не может иметь отрицательное значение (минимум 0)
    if (wallet === 'fuel_card') {
      target = Math.max(0, target);
    }

    const supabase = createAdminClient();

    const { data: actorUser } = await (supabase.from('users') as any)
      .select('id, name')
      .eq('id', auth.userId)
      .maybeSingle();

    const createdById = actorUser?.id || auth.userId;
    const actorName = audited_by || actorUser?.name || 'Директор';

    const BANK_ID = ids.bankId;
    const CASH_ID = ids.cashId;
    const FUEL_CARD_ID = ids.fuelCardId;
    const GARAGE_ID = ids.garageId;
    const CASH_COLLECT_CAT = ids.cashCollectCat;

    // 1. Получаем последний подтвержденный суточный аудит
    const { data: latestAudit, error: auditReadError } = await (
      supabase.from('daily_finance_audits') as any
    )
      .select('*')
      .eq('organization_id', organizationId)
      .eq('status', 'confirmed')
      .order('date', { ascending: false })
      .order('audited_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (auditReadError) {
      logger.error(
        'Failed to read latest audit in set-balance',
        { organizationId },
        auditReadError,
      );
      return NextResponse.json(
        { error: `Ошибка чтения аудита: ${auditReadError.message}` },
        { status: 500 },
      );
    }

    const fallbackSafeCash =
      auth.orgSettings?.finance?.default_safe_cash_base ??
      (organizationId === DEFAULT_ORGANIZATION_ID ? 29000 : 0);
    const fallbackFuelCard =
      auth.orgSettings?.finance?.default_fuel_card_base ??
      (organizationId === DEFAULT_ORGANIZATION_ID ? 926.13 : 0);

    const baseCash = Number(latestAudit?.safe_cash_actual ?? fallbackSafeCash);
    const baseFuel = Math.max(0, Number(latestAudit?.fuel_card_balance ?? fallbackFuelCard));
    const auditCutoff =
      latestAudit?.audited_at ||
      (latestAudit?.date ? `${latestAudit.date}T09:57:13Z` : '1970-01-01T00:00:00Z');

    // 2. Считаем фактические движения
    const [
      { data: bankOrders },
      { data: bankIn },
      { data: bankOut },
      { data: collectionsAfterAudit },
      { data: cashInAfterAudit },
      { data: cashOutAfterAudit },
      { data: fuelInAfterAudit },
      { data: fuelOutAfterAudit },
      { data: garageIn },
      { data: garageOut },
    ] = await Promise.all([
      (supabase.from('trip_orders') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .in('payment_method', ['bank_invoice', 'qr'])
        .eq('settlement_status', 'completed')
        .eq('lifecycle_status', 'approved'),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('to_wallet_id', BANK_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed'),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('from_wallet_id', BANK_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed'),
      (supabase.from('cash_collections') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .gt('created_at', auditCutoff),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('to_wallet_id', CASH_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .neq('category_id', CASH_COLLECT_CAT)
        .gt('created_at', auditCutoff),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('from_wallet_id', CASH_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .gt('created_at', auditCutoff),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('to_wallet_id', FUEL_CARD_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .gt('created_at', auditCutoff),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('from_wallet_id', FUEL_CARD_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .gt('created_at', auditCutoff),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('to_wallet_id', GARAGE_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed'),
      (supabase.from('transactions') as any)
        .select('amount')
        .eq('organization_id', organizationId)
        .eq('from_wallet_id', GARAGE_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed'),
    ]);

    const bankBalance = sum(bankOrders ?? []) + sum(bankIn ?? []) - sum(bankOut ?? []);
    const cashBalance =
      baseCash +
      sum(collectionsAfterAudit ?? []) +
      sum(cashInAfterAudit ?? []) -
      sum(cashOutAfterAudit ?? []);
    const fuelBalance = Math.max(
      0,
      baseFuel + sum(fuelInAfterAudit ?? []) - sum(fuelOutAfterAudit ?? []),
    );
    const garageBalance = sum(garageIn ?? []) - sum(garageOut ?? []);

    const currentBalances: Record<string, number> = {
      bank: bankBalance,
      cash: cashBalance,
      fuel_card: fuelBalance,
      garage: garageBalance,
    };

    const current = currentBalances[wallet] ?? 0;
    const delta = target - current;

    const CAT_OTHER_INCOME = '68225ea2-d7de-4442-8ed8-ce2366b5d369';
    const CAT_OTHER_EXPENSE = ids.otherCat || 'df1022df-4ea6-46fc-b9aa-f3c9eb4e7f30';

    const now = new Date();
    const TIMEZONE_OFFSET_HOURS = 5; // Asia/Yekaterinburg (UTC+5)
    const todayStr = new Date(now.getTime() + TIMEZONE_OFFSET_HOURS * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
    const isIncome = delta > 0;
    const adjustmentAmount = Math.abs(delta).toFixed(2);

    // 3. Если есть разница, создаем финансовую проводку
    if (Math.abs(delta) >= 0.01) {
      const defaultDesc =
        wallet === 'cash'
          ? isIncome
            ? 'Корректировка остатка сейфа (внесение/излишек)'
            : 'Корректировка остатка сейфа (списание/недостача)'
          : wallet === 'fuel_card'
            ? 'Корректировка топливной карты'
            : 'Корректировка остатка';

      const { error: txError } = await (supabase.from('transactions') as any).insert({
        organization_id: organizationId,
        direction: isIncome ? 'income' : 'expense',
        amount: adjustmentAmount,
        category_id: isIncome ? CAT_OTHER_INCOME : CAT_OTHER_EXPENSE,
        ...(isIncome ? { to_wallet_id: walletId } : { from_wallet_id: walletId }),
        lifecycle_status: 'approved',
        settlement_status: 'completed',
        description: notes || defaultDesc,
        created_by: createdById,
        // Записываем за 1 сек до аудита, чтобы точка отсчета аудита фиксировала новый баланс
        created_at: new Date(now.getTime() - 1000).toISOString(),
        idempotency_key: crypto.randomUUID(),
      });

      if (txError) {
        logger.error(
          'Failed to insert adjustment transaction in set-balance',
          { organizationId, wallet },
          txError,
        );
        return NextResponse.json(
          { error: `Не удалось создать проводку корректировки: ${txError.message}` },
          { status: 500 },
        );
      }
    }

    // 4. Фиксируем новый подтвержденный остаток в daily_finance_audits (для сейфа или топлива)
    if (wallet === 'cash' || wallet === 'fuel_card') {
      const auditId =
        organizationId === DEFAULT_ORGANIZATION_ID ? todayStr : `${organizationId}:${todayStr}`;
      const auditPayload = {
        id: auditId,
        organization_id: organizationId,
        date: todayStr,
        audited_at: now.toISOString(),
        audited_by: actorName,
        safe_cash_actual: wallet === 'cash' ? target : cashBalance,
        safe_cash_expected: wallet === 'cash' ? current : cashBalance,
        safe_discrepancy: wallet === 'cash' ? delta : 0,
        fuel_card_balance: wallet === 'fuel_card' ? target : fuelBalance,
        status: 'confirmed',
        notes: notes || `Корректировка остатка ${wallet === 'cash' ? 'сейфа' : 'топливной карты'}`,
        updated_at: now.toISOString(),
      };

      const { error: auditError } = await (supabase.from('daily_finance_audits') as any).upsert(
        auditPayload,
        {
          onConflict: 'organization_id,date',
        },
      );

      if (auditError) {
        logger.error(
          'Failed to upsert daily_finance_audits in set-balance',
          { organizationId, wallet, todayStr },
          auditError,
        );
        return NextResponse.json(
          { error: `Не удалось зафиксировать остаток в журнале аудита: ${auditError.message}` },
          { status: 500 },
        );
      }
    }

    // 5. Очищаем кэш балансов кошельков и суточного баланса
    invalidateWalletsCache(organizationId);
    invalidateDailyBalanceCache(todayStr);

    return NextResponse.json({
      ok: true,
      adjustment: (isIncome ? '+' : '-') + adjustmentAmount,
      previous_balance: current.toFixed(2),
      new_balance: target.toFixed(2),
      delta: delta.toFixed(2),
      message: 'Остаток успешно скорректирован',
    });
  },
);
