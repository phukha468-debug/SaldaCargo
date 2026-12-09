/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedWebSession } from '@/lib/auth';
import { DEFAULT_ORGANIZATION_ID } from '@saldacargo/shared';
import { invalidateWalletsCache, resolveOrganizationFinanceIds } from '@saldacargo/domain-service';
import { invalidateDailyBalanceCache } from '../daily-balance/route';

const AssignFuelSchema = z
  .object({
    transaction_id: z.string().uuid(),
    target: z.enum(['fuel_cube', 'fuel_card', 'trip']),
    trip_id: z.string().uuid().optional(),
    add_trip_expense: z.boolean().optional().default(true),
  })
  .refine((d) => d.target !== 'trip' || Boolean(d.trip_id), {
    message: 'Для привязки к рейсу укажите trip_id',
    path: ['trip_id'],
  });

/**
 * POST /api/finance/assign-fuel
 * Систематизирует «бесхозное» списание за топливо с Р/С:
 * - в пул Кубика (to_wallet_id = FUEL_CUBE)
 * - в пул Т-Авто / ТК (to_wallet_id = FUEL_CARD)
 * - к конкретному рейсу (trip_id + при отсутствии чека в рейсе добавляет строку в trip_expenses)
 */
export async function POST(req: Request) {
  try {
    const session = await getVerifiedWebSession();
    const roles = session?.roles ?? [];
    if (session && !roles.includes('admin') && !roles.includes('owner')) {
      return NextResponse.json({ error: 'Недостаточно прав' }, { status: 403 });
    }

    const rawBody = await req.json();
    const parsed = AssignFuelSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Некорректные данные запроса', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const body = parsed.data;
    const organizationId = session?.oid || DEFAULT_ORGANIZATION_ID;
    const supabase = createAdminClient();
    const ids = resolveOrganizationFinanceIds();

    const { data: tx, error: txErr } = await (supabase.from('transactions') as any)
      .select('id, amount, description, from_wallet_id, to_wallet_id, trip_id')
      .eq('id', body.transaction_id)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (txErr || !tx) {
      return NextResponse.json({ error: 'Транзакция не найдена' }, { status: 404 });
    }

    const txAmount = parseFloat(String(tx.amount ?? '0')) || 0;

    if (body.target === 'fuel_cube' || body.target === 'fuel_card') {
      const targetWalletId = body.target === 'fuel_cube' ? ids.fuelCubeId : ids.fuelCardId;
      const { error: updErr } = await (supabase.from('transactions') as any)
        .update({
          to_wallet_id: targetWalletId,
          trip_id: null,
          category_id: ids.fuelCat,
        })
        .eq('id', tx.id)
        .eq('organization_id', organizationId);

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 500 });
      }

      invalidateWalletsCache(organizationId);
      invalidateDailyBalanceCache();
      return NextResponse.json({
        success: true,
        target: body.target,
        transaction_id: tx.id,
      });
    }

    // target === 'trip'
    const tripId = body.trip_id!;
    const { data: trip, error: tripErr } = await (supabase.from('trips') as any)
      .select('id, number, trip_expenses(id, amount, payment_method)')
      .eq('id', tripId)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (tripErr || !trip) {
      return NextResponse.json({ error: 'Рейс не найден' }, { status: 404 });
    }

    const { error: updErr } = await (supabase.from('transactions') as any)
      .update({
        trip_id: tripId,
        to_wallet_id: null,
        category_id: ids.fuelCat,
      })
      .eq('id', tx.id)
      .eq('organization_id', organizationId);

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    let createdTripExpense = false;
    if (body.add_trip_expense && txAmount > 0) {
      const existingExps = (trip.trip_expenses ?? []) as Array<{
        id: string;
        amount: string | number;
        payment_method?: string | null;
      }>;
      const tolerance = Math.max(100, txAmount * 0.03);
      const alreadyHasMatch = existingExps.some((e) => {
        const amt = parseFloat(String(e.amount ?? '0')) || 0;
        return e.payment_method !== 'cube' && Math.abs(amt - txAmount) <= tolerance;
      });

      if (!alreadyHasMatch) {
        const { error: insErr } = await (supabase.from('trip_expenses') as any).insert({
          organization_id: organizationId,
          trip_id: tripId,
          category_id: ids.fuelCat,
          amount: txAmount.toFixed(2),
          payment_method: 'fuel_card',
          description: (tx.description || 'Топливо (Т-Авто)').trim(),
        });
        if (!insErr) createdTripExpense = true;
      }
    }

    invalidateWalletsCache(organizationId);
    invalidateDailyBalanceCache();
    return NextResponse.json({
      success: true,
      target: 'trip',
      transaction_id: tx.id,
      trip_id: tripId,
      created_trip_expense: createdTripExpense,
    });
  } catch (err: any) {
    console.error('Error in POST /api/finance/assign-fuel:', err);
    return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
  }
}
