import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { createMiniappApiHandler } from '@/lib/api';
import {
  findRecentDuplicateExpense,
  invalidateWalletsCache,
  isBalanceAdjustmentTx,
  isCompanyCashExpense,
  isFuelPoolWallet,
  resolveOrganizationFinanceIds,
} from '@saldacargo/domain-service';
import { NextResponse } from 'next/server';

const getTransactionsQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Некорректный формат даты')
    .optional(),
});

const createTransactionSchema = z.object({
  direction: z.enum(['income', 'expense']),
  category_id: z.string().uuid('Выберите категорию'),
  amount: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  description: z.string().max(1000).optional().nullable(),
  payment_method: z.enum(['cash', 'bank_transfer']).optional().default('cash'),
  target_pool: z.enum(['none', 'fuel_cube', 'fuel_card']).optional().default('none'),
  allow_duplicate: z.boolean().optional().default(false),
});

/** GET /api/admin/transactions?date=YYYY-MM-DD — реальные транзакции за день (без дублей Кубика и ТК) */
export const GET = createMiniappApiHandler(
  {
    routeName: 'miniapp:/api/admin/transactions',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
    querySchema: getTransactionsQuerySchema,
  },
  async ({ query, auth }) => {
    const supabase = createAdminClient();
    const ids = resolveOrganizationFinanceIds(auth.orgSettings);

    let q = supabase
      .from('transactions')
      .select(
        'id, amount, direction, description, category_id, from_wallet_id, to_wallet_id, trip_id, created_at, lifecycle_status, settlement_status, category:transaction_categories(name, code), to_wallet:wallets!to_wallet_id(name), from_wallet:wallets!from_wallet_id(name), counterparty:counterparties(name), related_user:users!transactions_related_user_id_fkey(name)',
      )
      .eq('organization_id', auth.organizationId)
      .eq('lifecycle_status', 'approved')
      .eq('settlement_status', 'completed')
      .order('created_at', { ascending: false });

    if (query.date) {
      q = q
        .gte('created_at', `${query.date}T00:00:00.000Z`)
        .lte('created_at', `${query.date}T23:59:59.999Z`);
    } else {
      q = q.limit(100);
    }

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const cleanRows = (data ?? []).filter((t) => {
      if (isBalanceAdjustmentTx(t.description)) return false;
      // Внутренние списания водителей из Кубика и ТК не являются расходом денег компании
      if (isFuelPoolWallet(t.from_wallet_id, ids)) return false;
      if (t.direction === 'income') {
        return Boolean(t.to_wallet_id) && !isFuelPoolWallet(t.to_wallet_id, ids);
      }
      return isCompanyCashExpense(t, ids);
    });

    return NextResponse.json(query.date ? cleanRows : cleanRows.slice(0, 50));
  },
);

/** POST /api/admin/transactions — добавить доход или расход (в т.ч. покупка Кубика или пополнение ТК) */
export const POST = createMiniappApiHandler(
  {
    routeName: 'miniapp:/api/admin/transactions',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
    bodySchema: createTransactionSchema,
  },
  async ({ body, auth }) => {
    const parsedAmount = parseFloat(body.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return NextResponse.json({ error: 'Введите корректную сумму' }, { status: 400 });
    }

    const ids = resolveOrganizationFinanceIds(auth.orgSettings);
    const walletId = body.payment_method === 'cash' ? ids.cashId : ids.bankId;
    const poolTargetWalletId =
      body.direction === 'expense'
        ? body.target_pool === 'fuel_cube'
          ? ids.fuelCubeId
          : body.target_pool === 'fuel_card'
            ? ids.fuelCardId
            : null
        : null;
    const supabase = createAdminClient();

    // Антидубль при ручном создании расхода с любого реального кошелька (Р/С, Сейф, Карта, включая пулы ГСМ):
    // блокируем повторную запись на ту же сумму за ±96ч.
    if (
      body.direction === 'expense' &&
      walletId &&
      walletId !== ids.fuelCardId &&
      walletId !== ids.fuelCubeId &&
      !body.allow_duplicate
    ) {
      const dup = await findRecentDuplicateExpense(supabase, {
        organizationId: auth.organizationId,
        walletId,
        amount: parsedAmount,
        txDateIso: new Date().toISOString(),
      });
      if (dup) {
        return NextResponse.json(
          {
            error: `Расход на ${parsedAmount.toLocaleString('ru-RU')} ₽ с этого кошелька уже проведён («${dup.description}»). Чтобы избежать задвоения, операция заблокирована.`,
            code: 'DUPLICATE_EXPENSE_FOUND',
            duplicate_candidate: dup,
          },
          { status: 409 },
        );
      }
    }

    const { data, error } = await supabase
      .from('transactions')
      .insert({
        organization_id: auth.organizationId,
        direction: body.direction,
        category_id: body.category_id,
        amount: parsedAmount.toFixed(2),
        description: body.description?.trim() || null,
        // Для расхода на Кубик / ТК: деньги уходят из реального кошелька (from_wallet_id) И пополняют пул (to_wallet_id)
        to_wallet_id: body.direction === 'income' ? walletId : poolTargetWalletId,
        from_wallet_id: body.direction === 'expense' ? walletId : null,
        lifecycle_status: 'approved',
        settlement_status: 'completed',
        created_by: auth.userId,
        idempotency_key: crypto.randomUUID(),
      })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    invalidateWalletsCache(auth.organizationId);
    return NextResponse.json(data, { status: 201 });
  },
);
