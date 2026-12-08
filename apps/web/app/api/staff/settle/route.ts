/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedWebSession, getVerifiedWebUserId } from '@/lib/auth';
import { DEFAULT_ORGANIZATION_ID } from '@saldacargo/shared';
import {
  buildPayrollSettlementMeta,
  invalidateWalletsCache,
  type PayrollSettledHoldMeta,
  type PayrollSplitAccrualMeta,
} from '@saldacargo/domain-service';
import { NextResponse } from 'next/server';

const ADVANCE_CATEGORY_ID = 'a0000000-0000-0000-0000-000000000001';
const CASH_COLLECT_CAT = '72f677d4-84af-4d0d-a845-a1b63c7ae607';

const PAYROLL_CATEGORY_IDS = [
  'd79213ee-3bc6-4433-b58a-ca7ea1040d00', // PAYROLL_DRIVER
  '18792fa8-fda8-472d-8e04-e19d2c6c053c', // PAYROLL_LOADER
  '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6', // PAYROLL_MECHANIC
];

async function getAdminId(request: Request): Promise<string | null> {
  const authHeader = request.headers.get('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.split('Bearer ')[1] ?? null;
  }
  const token = await getVerifiedWebUserId();
  if (token) return token;

  const supabase = createAdminClient();
  const { data: adminUser } = await (supabase.from('users') as any)
    .select('id')
    .filter('roles', 'cs', '{"admin"}')
    .limit(1)
    .single();
  return adminUser?.id ?? null;
}

/**
 * GET /api/staff/settle?user_id=...
 * Возвращает сводку: сколько pending ЗП, сколько аванса, сколько к выплате
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('user_id');
  if (!userId) return NextResponse.json({ error: 'user_id обязателен' }, { status: 400 });

  const supabase = createAdminClient();

  const [
    { data: pendingPayroll },
    { data: advanceGiven },
    { data: advanceOffset },
    { data: activeHolds },
  ] = await Promise.all([
    // Начисленная, но не выплаченная ЗП (отсутствует списание из кошелька)
    (supabase.from('transactions') as any)
      .select(
        `
        id, amount, description, created_at, transaction_date, category_id,
        trip:trips(trip_number, started_at, lifecycle_status, driver:users!trips_driver_id_fkey(name)),
        service_order:service_orders(order_number, created_at)
      `,
      )
      .eq('direction', 'expense')
      .eq('lifecycle_status', 'approved')
      .eq('settlement_status', 'pending')
      .is('from_wallet_id', null)
      .not('description', 'ilike', 'Выплата зарплаты%')
      .eq('related_user_id', userId)
      .in('category_id', PAYROLL_CATEGORY_IDS)
      .order('created_at', { ascending: true }),

    // Всего выдано авансов
    (supabase.from('transactions') as any)
      .select('amount')
      .eq('direction', 'expense')
      .eq('lifecycle_status', 'approved')
      .eq('category_id', ADVANCE_CATEGORY_ID)
      .eq('related_user_id', userId),

    // Уже зачтено авансов (через выплату ЗП)
    (supabase.from('transactions') as any)
      .select('amount')
      .eq('direction', 'income')
      .eq('lifecycle_status', 'approved')
      .eq('category_id', ADVANCE_CATEGORY_ID)
      .eq('related_user_id', userId),

    // Активные зафиксированные переносы подотчёта (holds)
    (supabase.from('transactions') as any)
      .select('amount')
      .eq('category_id', CASH_COLLECT_CAT)
      .eq('settlement_status', 'pending')
      .neq('lifecycle_status', 'cancelled')
      .eq('related_user_id', userId),
  ]);

  const holdsCash = ((activeHolds as any[]) ?? []).reduce(
    (s: number, h: any) => s + parseFloat(h.amount ?? '0'),
    0,
  );

  const uncollectedCash = holdsCash;

  const activePending = ((pendingPayroll as any[]) ?? []).filter(
    (t: any) => t.trip?.lifecycle_status !== 'cancelled',
  );

  const salaryTotal = activePending.reduce(
    (s: number, t: any) => s + parseFloat(t.amount ?? '0'),
    0,
  );
  const advanceTotal = ((advanceGiven as any[]) ?? []).reduce(
    (s: number, t: any) => s + parseFloat(t.amount ?? '0'),
    0,
  );
  const offsetTotal = ((advanceOffset as any[]) ?? []).reduce(
    (s: number, t: any) => s + parseFloat(t.amount ?? '0'),
    0,
  );

  const advanceBalance = Math.max(0, advanceTotal - offsetTotal);
  const offset = Math.min(salaryTotal, advanceBalance);
  const payout = salaryTotal - offset;

  return NextResponse.json({
    salary_total: salaryTotal.toFixed(2),
    advance_balance: advanceBalance.toFixed(2),
    offset: offset.toFixed(2),
    payout: payout.toFixed(2),
    uncollected_cash: uncollectedCash.toFixed(2),
    pending_transactions: activePending,
  });
}

const WALLET_LABELS: Record<string, string> = {
  '10000000-0000-0000-0000-000000000001': 'Р/С',
  '10000000-0000-0000-0000-000000000002': 'Касса (Наличные)',
  '10000000-0000-0000-0000-000000000003': 'Карта',
};

interface WalletSplit {
  wallet_id: string;
  amount: number;
}

function resolveSplits(
  body: {
    from_wallet_id?: string;
    wallet_splits?: Array<{ wallet_id: string; amount: number | string }>;
  },
  requiredAmount: number,
): { splits: WalletSplit[]; error?: string } {
  let splits: WalletSplit[] = [];
  if (Array.isArray(body.wallet_splits) && body.wallet_splits.length > 0) {
    splits = body.wallet_splits
      .map((s) => ({
        wallet_id: String(s.wallet_id || '').trim(),
        amount: Math.round((parseFloat(String(s.amount)) || 0) * 100) / 100,
      }))
      .filter((s) => s.amount > 0 && s.wallet_id);
  } else if (body.from_wallet_id) {
    splits = [{ wallet_id: body.from_wallet_id, amount: requiredAmount }];
  }

  if (requiredAmount > 0) {
    if (splits.length === 0) {
      return {
        splits: [],
        error: 'Укажите кошелёк (или распределение по кошелькам) для выплаты',
      };
    }
    const sum = Math.round(splits.reduce((acc, s) => acc + s.amount, 0) * 100) / 100;
    if (Math.abs(sum - requiredAmount) > 0.05) {
      return {
        splits,
        error: `Сумма по кошелькам (${sum.toFixed(2)} ₽) не совпадает с суммой к выплате (${requiredAmount.toFixed(2)} ₽)`,
      };
    }
  }

  return { splits };
}

/**
 * POST /api/staff/settle — выплатить ЗП сотруднику
 * Body: { user_id, from_wallet_id?, wallet_splits?, partial_offset?, partial_amount? }
 *
 * Логика:
 * 1. Берём все pending PAYROLL транзакции сотрудника
 * 2. Считаем остаток аванса (выдано − уже зачтено)
 * 3. offset = min(salary, advance_balance) → зачитывается без списания со счёта
 * 4. payout = salary − offset → списывается с указанных кошельков (from_wallet_id или wallet_splits)
 * 5. Все pending PAYROLL → settlement_status: completed
 * 6. Если offset > 0 → INSERT ADVANCE_PAYMENT income = запись о зачёте
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      user_id: string;
      from_wallet_id?: string;
      wallet_splits?: Array<{ wallet_id: string; amount: number | string }>;
      partial_offset?: string;
      partial_amount?: string; // если задано — платим только эту сумму, остальное остаётся pending
      selected_transaction_ids?: string[]; // 1C/SAP: явный список ID выбранных начислений из ведомости
      idempotency_key?: string;
      is_netting?: boolean;
      allow_uncollected?: boolean;
      collect_surplus?: boolean;
    };

    if (!body.user_id) {
      return NextResponse.json({ error: 'user_id обязателен' }, { status: 400 });
    }

    const supabase = createAdminClient();
    const [adminId, session] = await Promise.all([getAdminId(request), getVerifiedWebSession()]);
    const orgId = session?.oid || DEFAULT_ORGANIZATION_ID;

    if (body.idempotency_key) {
      const { data: existingTx } = await (supabase.from('transactions') as any)
        .select('id, amount, settlement_status')
        .eq('idempotency_key', body.idempotency_key)
        .maybeSingle();

      if (existingTx) {
        return NextResponse.json({
          ok: true,
          idempotent: true,
          payout: existingTx.amount,
          message: 'Выплата уже проведена (idempotent)',
        });
      }
    }

    const partialAmountRaw = body.partial_amount ?? (body as any).amount;

    if (partialAmountRaw && parseFloat(partialAmountRaw) > 0) {
      const requestedAmount = parseFloat(partialAmountRaw);
      const sixtySecAgo = new Date(Date.now() - 60000).toISOString();
      const { data: recentDuplicate } = await (supabase.from('transactions') as any)
        .select('id, amount, created_at')
        .eq('direction', 'expense')
        .eq('related_user_id', body.user_id)
        .eq('lifecycle_status', 'approved')
        .gte('created_at', sixtySecAgo)
        .limit(10);

      if (recentDuplicate && recentDuplicate.length > 0) {
        const match = recentDuplicate.find(
          (t: any) => Math.abs(parseFloat(t.amount ?? '0') - requestedAmount) < 0.01,
        );
        if (match) {
          return NextResponse.json({
            ok: true,
            duplicate_prevented: true,
            payout: requestedAmount.toFixed(2),
            message: 'Выплата на эту сумму уже была проведена несколько секунд назад',
          });
        }
      }
    }

    const [
      { data: pendingPayroll },
      { data: advanceGiven },
      { data: advanceOffset },
      { data: userRow },
      { data: activeHolds },
    ] = await Promise.all([
      (supabase.from('transactions') as any)
        .select(
          `
          id, amount, description, created_at, transaction_date, category_id, service_order_id, trip_id, direction, lifecycle_status, related_user_id, created_by,
          trip:trips(trip_number, started_at, lifecycle_status),
          service_order:service_orders(order_number, created_at)
        `,
        )
        .eq('direction', 'expense')
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'pending')
        .is('from_wallet_id', null)
        .not('description', 'ilike', 'Выплата зарплаты%')
        .eq('related_user_id', body.user_id)
        .in('category_id', PAYROLL_CATEGORY_IDS)
        .order('created_at', { ascending: true }),

      (supabase.from('transactions') as any)
        .select('amount')
        .eq('direction', 'expense')
        .eq('lifecycle_status', 'approved')
        .eq('category_id', ADVANCE_CATEGORY_ID)
        .eq('related_user_id', body.user_id),

      (supabase.from('transactions') as any)
        .select('amount')
        .eq('direction', 'income')
        .eq('lifecycle_status', 'approved')
        .eq('category_id', ADVANCE_CATEGORY_ID)
        .eq('related_user_id', body.user_id),

      (supabase.from('users') as any).select('name, roles').eq('id', body.user_id).single(),

      // Активные зафиксированные переносы подотчёта (holds)
      (supabase.from('transactions') as any)
        .select('id, amount, description')
        .eq('category_id', CASH_COLLECT_CAT)
        .eq('settlement_status', 'pending')
        .neq('lifecycle_status', 'cancelled')
        .eq('related_user_id', body.user_id),
    ]);

    const holdsCash = ((activeHolds as any[]) ?? []).reduce(
      (s: number, h: any) => s + parseFloat(h.amount ?? '0'),
      0,
    );

    const uncollectedCash = holdsCash;

    if (uncollectedCash > 0 && !body.is_netting && !body.allow_uncollected) {
      return NextResponse.json(
        {
          error: `У сотрудника числятся несданные наличные: ${uncollectedCash.toLocaleString('ru-RU')} ₽. Сначала примите деньги в кассу или проведите взаимозачёт.`,
          uncollected_cash: uncollectedCash,
        },
        { status: 400 },
      );
    }

    const employeeName = userRow?.name ?? 'Сотрудник';
    const dateLabel = new Date().toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    const advanceTotal = ((advanceGiven as any[]) ?? []).reduce(
      (s: number, t: any) => s + parseFloat(t.amount ?? '0'),
      0,
    );
    const offsetTotal = ((advanceOffset as any[]) ?? []).reduce(
      (s: number, t: any) => s + parseFloat(t.amount ?? '0'),
      0,
    );
    const advanceBalance = Math.max(0, advanceTotal - offsetTotal);

    const workshopRoles = [
      'mechanic',
      'mechanic_lead',
      'welder',
      'painter',
      'electrician',
      'handyman',
    ];
    const operationalRole = (userRow?.roles as string[] | undefined)?.find(
      (r: string) => r === 'driver' || r === 'loader' || workshopRoles.includes(r),
    );
    const categoryId =
      operationalRole === 'driver'
        ? 'd79213ee-3bc6-4433-b58a-ca7ea1040d00'
        : operationalRole === 'loader'
          ? '18792fa8-fda8-472d-8e04-e19d2c6c053c'
          : workshopRoles.includes(operationalRole ?? '')
            ? '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6'
            : 'df1022df-4ea6-46fc-b9aa-f3c9eb4e7f30';

    const activePendingPayroll = ((pendingPayroll as any[]) ?? []).filter((t: any) => {
      if (t.trip?.lifecycle_status === 'cancelled') {
        // Фоново аннулируем зависшую транзакцию отмененного рейса
        (supabase.from('transactions') as any)
          .update({
            lifecycle_status: 'cancelled',
            cancelled_reason: `Рейс №${t.trip?.trip_number || ''} отменён`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', t.id)
          .then(() => {});
        return false;
      }
      return true;
    });

    if (!activePendingPayroll || activePendingPayroll.length === 0) {
      if (partialAmountRaw && parseFloat(partialAmountRaw) > 0) {
        const directAmount = parseFloat(partialAmountRaw);
        const { splits, error: splitErr } = resolveSplits(body, directAmount);
        if (splitErr) {
          return NextResponse.json({ error: splitErr }, { status: 400 });
        }

        const baseKey =
          body.idempotency_key &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            body.idempotency_key,
          )
            ? body.idempotency_key
            : crypto.randomUUID();
        const insertOps = splits.map((s, idx) => {
          const wLabel = WALLET_LABELS[s.wallet_id] || `Кошелёк ${idx + 1}`;
          const desc =
            splits.length > 1
              ? `Выплата зарплаты (${wLabel}): ${employeeName} — ${dateLabel}`
              : `Выплата зарплаты: ${employeeName} — ${dateLabel}`;
          const idempKey = idx === 0 ? baseKey : crypto.randomUUID();

          return (supabase.from('transactions') as any).insert({
            organization_id: orgId,
            direction: 'expense',
            category_id: categoryId,
            amount: s.amount.toFixed(2),
            description: desc,
            transaction_date: new Date().toISOString(),
            lifecycle_status: 'approved',
            settlement_status: 'completed',
            related_user_id: body.user_id,
            from_wallet_id: s.wallet_id,
            created_by: adminId,
            idempotency_key: idempKey,
          });
        });

        const insResults = await Promise.all(insertOps);
        const insError = insResults.find((r) => r && r.error);
        if (insError) throw new Error(insError.error.message);
        invalidateWalletsCache(orgId);

        return NextResponse.json({
          ok: true,
          salary_total: directAmount.toFixed(2),
          advance_balance: advanceBalance.toFixed(2),
          offset: '0.00',
          payout: directAmount.toFixed(2),
          settled_count: 0,
          splits,
        });
      }
      return NextResponse.json({ error: 'Нет начисленной ЗП к выплате' }, { status: 400 });
    }

    const salaryTotal = activePendingPayroll.reduce(
      (s: number, t: any) => s + parseFloat(t.amount ?? '0'),
      0,
    );

    const maxOffset = Math.min(salaryTotal, advanceBalance);
    const hasExplicitOffset =
      body.partial_offset !== undefined &&
      body.partial_offset !== null &&
      body.partial_offset !== '';
    const offset = hasExplicitOffset
      ? Math.min(Math.max(0, parseFloat(body.partial_offset!)), maxOffset)
      : maxOffset;
    const payout = salaryTotal - offset;

    let idsToSettle: string[];
    let splitTxn: any = null;
    let splitNeeded = 0;
    let actualPayout: number;
    let actualOffset: number;

    // 1C / SAP / МойСклад: построчный выбор начислений из ведомости
    if (Array.isArray(body.selected_transaction_ids) && body.selected_transaction_ids.length > 0) {
      const selectedSet = new Set(body.selected_transaction_ids.map(String));
      idsToSettle = activePendingPayroll
        .filter((t: any) => selectedSet.has(t.id))
        .map((t: any) => t.id);

      if (idsToSettle.length === 0) {
        return NextResponse.json(
          { error: 'Ни одно из выбранных начислений не найдено среди ожидающих выплаты' },
          { status: 400 },
        );
      }

      const selectedTotal = activePendingPayroll
        .filter((t: any) => idsToSettle.includes(t.id))
        .reduce((s: number, t: any) => s + parseFloat(t.amount ?? '0'), 0);

      const maxOffsetForSelected = Math.min(selectedTotal, advanceBalance);
      actualOffset = hasExplicitOffset
        ? Math.min(Math.max(0, parseFloat(body.partial_offset!)), maxOffsetForSelected)
        : maxOffsetForSelected;
      actualPayout = Math.max(0, selectedTotal - actualOffset);
    } else if (partialAmountRaw !== undefined) {
      const requestedAmount = Math.min(Math.max(0, parseFloat(partialAmountRaw) || 0), salaryTotal);

      const sorted = [...activePendingPayroll].sort(
        (a, b) => new Date(a.created_at ?? 0).getTime() - new Date(b.created_at ?? 0).getTime(),
      );

      let accumulated = 0;
      idsToSettle = [];
      for (const t of sorted) {
        const amt = parseFloat(t.amount ?? '0');
        if (accumulated + amt <= requestedAmount + 0.001) {
          idsToSettle.push(t.id);
          accumulated += amt;
        } else if (accumulated < requestedAmount) {
          splitTxn = t;
          splitNeeded = requestedAmount - accumulated;
          accumulated += splitNeeded;
          break;
        }
      }
      if (idsToSettle.length === 0 && !splitTxn) {
        return NextResponse.json(
          {
            error: `Сумма выплаты слишком мала или равна нулю.`,
          },
          { status: 400 },
        );
      }

      const settledSalary = accumulated;
      const usedOffset = Math.min(offset, settledSalary);
      actualOffset = usedOffset;
      actualPayout = Math.max(0, settledSalary - usedOffset);
    } else {
      idsToSettle = activePendingPayroll.map((t: any) => t.id);
      actualOffset = offset;
      actualPayout = payout;
    }

    let nettedAmount = 0;
    if (body.is_netting && uncollectedCash > 0) {
      nettedAmount = Math.min(actualPayout, uncollectedCash);
      actualPayout = Math.max(0, Math.round((actualPayout - nettedAmount) * 100) / 100);
    }

    const { splits, error: splitErr } = resolveSplits(body, actualPayout);
    if (splitErr) {
      return NextResponse.json({ error: splitErr }, { status: 400 });
    }

    // Собираем детализацию по рейсам и нарядам для описания транзакции выплаты
    const settledTxns = activePendingPayroll.filter((t: any) => idsToSettle.includes(t.id)) ?? [];
    if (splitTxn) settledTxns.push(splitTxn);

    const tripItems = settledTxns
      .map((t: any) => {
        const tripNum = t.trip?.trip_number;
        const amt = parseFloat(t.amount ?? '0').toFixed(0);
        if (tripNum) return `Рейс №${tripNum} (${amt} ₽)`;
        if (t.service_order?.order_number)
          return `Наряд #${t.service_order.order_number} (${amt} ₽)`;
        const cleanDesc = (t.description || '')
          .replace(/^ЗП(?:\s+механика)?:\s*/i, '')
          .replace(/^[^\wа-яА-ЯёЁ]+/, '')
          .split('—')[0]
          .trim();
        return cleanDesc ? `${cleanDesc} (${amt} ₽)` : `${amt} ₽`;
      })
      .filter(Boolean);

    const breakdownText = tripItems.length > 0 ? ` (${tripItems.join(', ')})` : '';
    const payoutDescription = `Выплата зарплаты: ${employeeName}${breakdownText}`;

    const ops: Promise<any>[] = [];
    const baseBatchKey =
      body.idempotency_key &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.idempotency_key)
        ? body.idempotency_key
        : crypto.randomUUID();

    // Предварительно генерируем ключи всех транзакций пачки для точного отката при удалении
    const splitPayoutKeys =
      actualPayout > 0 && splits.length > 0
        ? splits.map((_, idx) => (idx === 0 ? baseBatchKey : crypto.randomUUID()))
        : [];
    const nettingKey = nettedAmount > 0 ? crypto.randomUUID() : null;
    const offsetKey = actualOffset > 0 ? crypto.randomUUID() : null;
    const relatedPayoutKeys = [
      ...splitPayoutKeys,
      ...(nettingKey ? [nettingKey] : []),
      ...(offsetKey ? [offsetKey] : []),
    ];

    const splitRemainder = splitTxn ? parseFloat(splitTxn.amount ?? '0') - splitNeeded : 0;
    const remainderIdempotencyKey = splitTxn && splitRemainder > 0.001 ? crypto.randomUUID() : null;
    const splitAccrualMeta: PayrollSplitAccrualMeta | undefined = splitTxn
      ? {
          id: String(splitTxn.id),
          original_amount: parseFloat(splitTxn.amount ?? '0').toFixed(2),
          remainder_idempotency_key: remainderIdempotencyKey ?? '',
        }
      : undefined;

    const settledHoldsMeta: PayrollSettledHoldMeta[] = [];
    if ((nettedAmount > 0 || body.collect_surplus) && ((activeHolds as any[]) ?? []).length > 0) {
      const holdList = (activeHolds as any[]) ?? [];
      let toDeduct =
        nettedAmount + (body.collect_surplus ? Math.max(0, uncollectedCash - nettedAmount) : 0);

      for (const h of holdList) {
        if (toDeduct <= 0) break;
        const hAmt = parseFloat(h.amount ?? '0');
        if (toDeduct >= hAmt - 0.001) {
          settledHoldsMeta.push({
            id: String(h.id),
            deducted_amount: hAmt.toFixed(2),
            was_full: true,
          });
          ops.push(
            (supabase.from('transactions') as any)
              .update({
                settlement_status: 'completed',
                updated_at: new Date().toISOString(),
              })
              .eq('id', h.id),
          );
          toDeduct -= hAmt;
        } else {
          const rest = Math.round((hAmt - toDeduct) * 100) / 100;
          settledHoldsMeta.push({
            id: String(h.id),
            deducted_amount: toDeduct.toFixed(2),
            was_full: false,
            original_description: h.description ?? null,
          });
          ops.push(
            (supabase.from('transactions') as any)
              .update({
                amount: rest.toFixed(2),
                description: `${(h.description || '').replace(/\s*\(остаток.*\)$/, '')} (остаток ${rest} ₽)`,
                updated_at: new Date().toISOString(),
              })
              .eq('id', h.id),
          );
          toDeduct = 0;
        }
      }
    }

    const settlementMetaJson = buildPayrollSettlementMeta({
      batch_id: baseBatchKey,
      user_id: body.user_id,
      settled_accrual_ids: idsToSettle,
      split_accrual: splitAccrualMeta,
      related_payout_keys: relatedPayoutKeys,
      settled_holds: settledHoldsMeta,
    });

    // 1. Создаём транзакции списания с кошельков на СЕГОДНЯШНЮЮ ДАТУ
    if (actualPayout > 0 && splits.length > 0) {
      splits.forEach((s, idx) => {
        const wLabel = WALLET_LABELS[s.wallet_id] || `Кошелёк ${idx + 1}`;
        const desc =
          splits.length > 1
            ? `Выплата зарплаты (${wLabel}): ${employeeName}${breakdownText}`
            : payoutDescription;
        const idempKey = splitPayoutKeys[idx]!;

        ops.push(
          (supabase.from('transactions') as any).insert({
            organization_id: orgId,
            direction: 'expense',
            category_id: categoryId,
            amount: s.amount.toFixed(2),
            from_wallet_id: s.wallet_id,
            description: desc,
            photo_url: settlementMetaJson,
            transaction_date: new Date().toISOString(),
            lifecycle_status: 'approved',
            settlement_status: 'completed',
            related_user_id: body.user_id,
            created_by: adminId,
            idempotency_key: idempKey,
          }),
        );
      });
    }

    // 2. Закрываем начисленные pending транзакции (списываем долг сотрудника), не вешая на них wallet_id
    if (idsToSettle.length > 0) {
      ops.push(
        (supabase.from('transactions') as any)
          .update({
            settlement_status: 'completed',
            employee_confirmed: true,
            updated_at: new Date().toISOString(),
          })
          .in('id', idsToSettle),
      );
    }

    if (splitTxn) {
      ops.push(
        (supabase.from('transactions') as any)
          .update({
            amount: splitNeeded.toFixed(2),
            settlement_status: 'completed',
            employee_confirmed: true,
            updated_at: new Date().toISOString(),
          })
          .eq('id', splitTxn.id),
      );

      if (splitRemainder > 0.001 && remainderIdempotencyKey) {
        const restFields = { ...splitTxn };
        delete restFields.id;
        delete restFields.created_at;
        delete restFields.updated_at;
        delete restFields.from_wallet_id;
        delete restFields.to_wallet_id;
        delete restFields.idempotency_key;
        delete restFields.settlement_status;
        delete restFields.amount;
        delete restFields.trip;
        delete restFields.service_order;
        ops.push(
          (supabase.from('transactions') as any).insert({
            ...restFields,
            organization_id: restFields.organization_id || orgId,
            created_by: splitTxn.created_by || adminId,
            amount: splitRemainder.toFixed(2),
            settlement_status: 'pending',
            idempotency_key: remainderIdempotencyKey,
          }),
        );
      }
    }

    const CASH_WALLET_ID = '10000000-0000-0000-0000-000000000002';

    // Взаимозачёт: деньги ЗП фактически остаются у сотрудника из наличной выручки рейса.
    // Записываем расход из кассы (CASH_WALLET_ID), чтобы уменьшить кассу и отразить ЗП в расходах дня,
    // но НЕ создаём запись в cash_collections (т.к. физической сдачи денег в сейф не происходит).
    if (nettedAmount > 0 && nettingKey) {
      ops.push(
        (supabase.from('transactions') as any).insert({
          organization_id: orgId,
          direction: 'expense',
          category_id: categoryId,
          amount: nettedAmount.toFixed(2),
          from_wallet_id: CASH_WALLET_ID,
          description: `Выплата зарплаты (взаимозачёт из наличных): ${employeeName}${breakdownText}`,
          photo_url: settlementMetaJson,
          transaction_date: new Date().toISOString(),
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          related_user_id: body.user_id,
          created_by: adminId,
          idempotency_key: nettingKey,
        }),
      );
    }

    // Если запрошена инкассация остатка выручки сверх взаимозачёта — это физическая сдача наличных в сейф
    if (body.collect_surplus && uncollectedCash > nettedAmount) {
      const surplus = Math.round((uncollectedCash - nettedAmount) * 100) / 100;
      ops.push(
        (supabase.from('cash_collections') as any).insert({
          organization_id: orgId,
          driver_id: body.user_id,
          amount: surplus.toFixed(2),
          collected_by: adminId,
          note: `Сдача остатка выручки после взаимозачёта: ${employeeName}`,
        }),
      );
    }

    if (actualOffset > 0 && offsetKey) {
      // Запись о зачёте аванса (income = уменьшает остаток долга сотрудника, но НЕ пополняет кошелёк, т.к. деньги уже были выданы ранее)
      ops.push(
        (supabase.from('transactions') as any).insert({
          organization_id: orgId,
          direction: 'income',
          category_id: ADVANCE_CATEGORY_ID,
          amount: actualOffset.toFixed(2),
          description: `Зачёт аванса в счёт ЗП: ${employeeName} — ${dateLabel}`,
          photo_url: settlementMetaJson,
          transaction_date: new Date().toISOString(),
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          to_wallet_id: null,
          related_user_id: body.user_id,
          created_by: adminId,
          idempotency_key: offsetKey,
        }),
      );
    }

    const results = await Promise.all(ops);
    const errors = results.filter((r) => r && r.error);
    if (errors.length > 0) {
      console.error('Errors in settle:', errors);
      throw new Error(`Transaction failed: ${errors[0].error.message}`);
    }
    invalidateWalletsCache(orgId);

    return NextResponse.json({
      ok: true,
      salary_total: salaryTotal.toFixed(2),
      advance_balance: advanceBalance.toFixed(2),
      offset: actualOffset.toFixed(2),
      payout: actualPayout.toFixed(2),
      netted: nettedAmount.toFixed(2),
      uncollected_cash: uncollectedCash.toFixed(2),
      settled_count: idsToSettle.length,
      splits,
      remaining: (
        salaryTotal -
        idsToSettle.reduce((s, id) => {
          const t = (pendingPayroll as any[]).find((x: any) => x.id === id);
          return s + parseFloat(t?.amount ?? '0');
        }, 0)
      ).toFixed(2),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
  }
}
