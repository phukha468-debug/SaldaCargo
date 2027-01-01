import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { NextResponse } from 'next/server';
import { createWebApiHandler } from '@/lib/api';
import { getWalletsSummary, invalidateWalletsCache } from '@saldacargo/domain-service';

const ADVANCE_CATEGORY_ID = 'a0000000-0000-0000-0000-000000000001';

const advanceSchema = z.object({
  user_id: z.string().uuid('Некорректный user_id'),
  amount: z.union([z.string(), z.number()]).transform((v) => String(v)),
  from_wallet_id: z.string().uuid('Некорректный from_wallet_id'),
  note: z.string().max(500).optional(),
});

/** POST /api/staff/advance — выдать аванс сотруднику */
export const POST = createWebApiHandler(
  {
    routeName: 'web:/api/staff/advance',
    roles: ['admin', 'owner'],
    requiredModule: 'payroll',
    bodySchema: advanceSchema,
  },
  async ({ body, auth }) => {
    const amount = parseFloat(body.amount);
    if (isNaN(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Некорректная сумма' }, { status: 400 });
    }

    const supabase = createAdminClient();

    // Проверка достаточности средств в кошельке перед выдачей аванса.
    const walletsSummary = await getWalletsSummary(supabase, {
      forceRefresh: true,
      organizationId: auth.organizationId,
      orgSettings: auth.orgSettings,
    });
    const walletCandidates = [
      walletsSummary.bank,
      walletsSummary.cash,
      walletsSummary.garage,
      walletsSummary.fuel_card,
    ];
    const targetWallet = walletCandidates.find((w) => w.id === body.from_wallet_id);
    if (targetWallet) {
      const availK = Math.round((parseFloat(targetWallet.balance) || 0) * 100);
      const neededK = Math.round(amount * 100);
      if (availK < neededK) {
        const availRub = (availK / 100).toLocaleString('ru-RU', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const needRub = amount.toLocaleString('ru-RU', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        return NextResponse.json(
          {
            error: `Списание невозможно: в кошельке «${targetWallet.name}» недостаточно средств (доступно ${availRub} ₽, нужно ${needRub} ₽).`,
            code: 'INSUFFICIENT_FUNDS',
            wallet_id: targetWallet.id,
            available: (availK / 100).toFixed(2),
            requested: amount.toFixed(2),
          },
          { status: 400 },
        );
      }
    }

    const { data: user } = await supabase
      .from('users')
      .select('name')
      .eq('id', body.user_id)
      .single();

    if (!user) return NextResponse.json({ error: 'Сотрудник не найден' }, { status: 404 });

    const description =
      body.note?.trim() ||
      `Аванс: ${user.name} — ${new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}`;

    const { data, error } = await supabase
      .from('transactions')
      .insert({
        organization_id: auth.organizationId,
        direction: 'expense',
        category_id: ADVANCE_CATEGORY_ID,
        amount: amount.toFixed(2),
        description,
        lifecycle_status: 'approved',
        settlement_status: 'completed',
        related_user_id: body.user_id,
        from_wallet_id: body.from_wallet_id,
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
