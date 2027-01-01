/* eslint-disable @typescript-eslint/no-explicit-any */
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { createWebApiHandler } from '@/lib/api';
import { getWalletsSummary, invalidateWalletsCache } from '@saldacargo/domain-service';
import { NextResponse } from 'next/server';

const PAYROLL_CATEGORIES: Record<string, string> = {
  driver: 'd79213ee-3bc6-4433-b58a-ca7ea1040d00',
  loader: '18792fa8-fda8-472d-8e04-e19d2c6c053c',
  mechanic: '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6',
  mechanic_lead: '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6',
  welder: '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6',
  painter: '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6',
  electrician: '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6',
  handyman: '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6',
  cleaner: '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6',
};
const OTHER_EXPENSE = 'df1022df-4ea6-46fc-b9aa-f3c9eb4e7f30';

const paySalarySchema = z.object({
  user_id: z.string().uuid('Некорректный user_id'),
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => String(v))
    .optional(),
  from_wallet_id: z.string().uuid().optional(),
  wallet_splits: z
    .array(
      z.object({
        wallet_id: z.string().uuid(),
        amount: z.union([z.number(), z.string()]),
      }),
    )
    .optional(),
  note: z.string().max(500).optional(),
  is_transit: z.boolean().optional(),
});

/**
 * POST /api/staff/pay-salary
 * Ручная выплата ЗП — создаёт expense approved+completed транзакцию.
 */
export const POST = createWebApiHandler(
  {
    routeName: 'web:/api/staff/pay-salary',
    roles: ['admin', 'owner'],
    requiredModule: 'payroll',
    bodySchema: paySalarySchema,
  },
  async ({ body, auth }) => {
    const adminId = auth.userId;
    const supabase = createAdminClient();

    let totalAmount = parseFloat(body.amount ?? '0');
    let splits: Array<{ wallet_id: string; amount: number }> = [];

    if (Array.isArray(body.wallet_splits) && body.wallet_splits.length > 0) {
      splits = body.wallet_splits
        .map((s) => ({
          wallet_id: String(s.wallet_id || '').trim(),
          amount: Math.round((parseFloat(String(s.amount)) || 0) * 100) / 100,
        }))
        .filter((s) => s.amount > 0 && s.wallet_id);

      const splitSum = Math.round(splits.reduce((acc, s) => acc + s.amount, 0) * 100) / 100;
      if (!totalAmount || isNaN(totalAmount) || totalAmount <= 0) {
        totalAmount = splitSum;
      } else if (Math.abs(splitSum - totalAmount) > 0.05) {
        return NextResponse.json(
          {
            error: `Сумма по кошелькам (${splitSum.toFixed(2)} ₽) не совпадает с суммой выплаты (${totalAmount.toFixed(2)} ₽)`,
          },
          { status: 400 },
        );
      }
    } else if (body.from_wallet_id && totalAmount > 0) {
      splits = [{ wallet_id: body.from_wallet_id, amount: totalAmount }];
    }

    if (isNaN(totalAmount) || totalAmount <= 0 || splits.length === 0) {
      return NextResponse.json(
        { error: 'Укажите корректную сумму и источник списания (кошелёк)' },
        { status: 400 },
      );
    }

    // Проверка достаточности средств в выбранных кошельках (не уводим кассу/Р/С в минус).
    const walletsSummary = await getWalletsSummary(supabase, {
      forceRefresh: true,
      organizationId: auth.organizationId,
      orgSettings: auth.orgSettings,
    });
    const byWalletId = new Map<string, { name: string; balanceK: number }>([
      [
        walletsSummary.bank.id,
        {
          name: walletsSummary.bank.name,
          balanceK: Math.round((parseFloat(walletsSummary.bank.balance) || 0) * 100),
        },
      ],
      [
        walletsSummary.cash.id,
        {
          name: walletsSummary.cash.name,
          balanceK: Math.round((parseFloat(walletsSummary.cash.balance) || 0) * 100),
        },
      ],
      [
        walletsSummary.garage.id,
        {
          name: walletsSummary.garage.name,
          balanceK: Math.round((parseFloat(walletsSummary.garage.balance) || 0) * 100),
        },
      ],
      [
        walletsSummary.fuel_card.id,
        {
          name: walletsSummary.fuel_card.name,
          balanceK: Math.round((parseFloat(walletsSummary.fuel_card.balance) || 0) * 100),
        },
      ],
    ]);
    for (const s of splits) {
      const w = byWalletId.get(s.wallet_id);
      const neededK = Math.round(s.amount * 100);
      if (w && w.balanceK < neededK) {
        const availRub = (w.balanceK / 100).toLocaleString('ru-RU', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const needRub = s.amount.toLocaleString('ru-RU', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        return NextResponse.json(
          {
            error: `Списание невозможно: в кошельке «${w.name}» недостаточно средств (доступно ${availRub} ₽, нужно ${needRub} ₽).`,
            code: 'INSUFFICIENT_FUNDS',
            wallet_id: s.wallet_id,
            available: (w.balanceK / 100).toFixed(2),
            requested: s.amount.toFixed(2),
          },
          { status: 400 },
        );
      }
    }

    const { data: user } = await (supabase.from('users') as any)
      .select('name, roles')
      .eq('id', body.user_id)
      .single();

    if (!user) return NextResponse.json({ error: 'Сотрудник не найден' }, { status: 404 });

    // Проверка зафиксированного остатка подотчёта (holds) на руках
    const CASH_COLLECT_CAT = '72f677d4-84af-4d0d-a845-a1b63c7ae607';
    const { data: activeHolds } = await (supabase.from('transactions') as any)
      .select('amount')
      .eq('organization_id', auth.organizationId)
      .eq('category_id', CASH_COLLECT_CAT)
      .eq('settlement_status', 'pending')
      .neq('lifecycle_status', 'cancelled')
      .eq('related_user_id', body.user_id);

    const uncollectedCash = ((activeHolds as any[]) ?? []).reduce(
      (s: number, h: any) => s + parseFloat(h.amount ?? '0'),
      0,
    );

    if (uncollectedCash > 0 && !(body as any).allow_uncollected) {
      return NextResponse.json(
        {
          error: `У сотрудника числятся несданные наличные: ${uncollectedCash.toLocaleString('ru-RU')} ₽. Сначала примите деньги в кассу или проведите взаимозачёт.`,
          uncollected_cash: uncollectedCash,
        },
        { status: 400 },
      );
    }

    const operationalRole = (user.roles as string[]).find((r) => r in PAYROLL_CATEGORIES);
    const categoryId = operationalRole ? PAYROLL_CATEGORIES[operationalRole] : OTHER_EXPENSE;

    const rawDescription =
      body.note?.trim() ||
      `ЗП: ${user.name} — ${new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    const hasTransitTag = /\[транзит\]|\[pass_through\]/i.test(rawDescription);
    const baseDescription =
      body.is_transit && !hasTransitTag ? `[транзит] ${rawDescription}` : rawDescription;

    const WALLET_LABELS: Record<string, string> = {
      '10000000-0000-0000-0000-000000000001': 'Р/С',
      '10000000-0000-0000-0000-000000000002': 'Касса (Наличные)',
      '10000000-0000-0000-0000-000000000003': 'Карта',
    };

    const baseIdemp = crypto.randomUUID();
    const createdTransactions = [];

    for (let i = 0; i < splits.length; i++) {
      const s = splits[i]!;
      const wLabel = WALLET_LABELS[s.wallet_id] || `Кошелёк ${i + 1}`;
      const desc =
        splits.length > 1
          ? `${baseDescription} (${wLabel}: ${s.amount.toFixed(2)} ₽)`
          : baseDescription;
      const idempKey = i === 0 ? baseIdemp : crypto.randomUUID();

      const { data, error } = await (supabase.from('transactions') as any)
        .insert({
          organization_id: auth.organizationId,
          direction: 'expense',
          category_id: categoryId,
          amount: s.amount.toFixed(2),
          description: desc,
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          related_user_id: body.user_id,
          from_wallet_id: s.wallet_id,
          created_by: adminId,
          idempotency_key: idempKey,
        })
        .select()
        .single();

      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      createdTransactions.push(data);
    }

    invalidateWalletsCache(auth.organizationId);
    return NextResponse.json(
      splits.length === 1
        ? createdTransactions[0]
        : { ok: true, transactions: createdTransactions },
      { status: 201 },
    );
  },
);
