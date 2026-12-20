/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth } from '@/lib/auth';
import {
  isInternalCounterparty,
  validateTripOdometer,
  validateTripOrderInput,
} from '@saldacargo/shared';
import { NextResponse } from 'next/server';

/** GET /api/trips — рейсы для ревью или истории */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tripNumberParam = searchParams.get('trip_number') || searchParams.get('search');
  const cleanTripNum = tripNumberParam ? tripNumberParam.replace(/[^0-9]/g, '') : null;
  const lifecycle = searchParams.get('lifecycle') ?? 'draft';
  const status = searchParams.get('status');
  const date = searchParams.get('date'); // YYYY-MM-DD
  const month = searchParams.get('month'); // YYYY-MM
  const weekStart = searchParams.get('weekStart'); // YYYY-MM-DD
  const weekEnd = searchParams.get('weekEnd'); // YYYY-MM-DD

  const supabase = createAdminClient();

  // Если указан номер рейса — ищем рейс напрямую без фильтрации по датам
  if (cleanTripNum) {
    const { data, error } = await (supabase
      .from('trips')
      .select(
        `
        id, trip_number, status, lifecycle_status, started_at, ended_at,
        approved_by, approved_at,
        trip_type, odometer_start, odometer_end, driver_note, admin_note,
        asset:assets(id, short_name, reg_number, notes, asset_type:asset_types(code, name)),
        driver:users!trips_driver_id_fkey(id, name),
        loader:users!trips_loader_id_fkey(id, name),
        approver:users!trips_approved_by_fkey(id, name),
        trip_orders(
          id, amount, driver_pay, loader_pay, loader2_pay,
          loader_id, loader2_id, description,
          direction, is_driver_loader, driver_car_pay, driver_loader_pay, loaders_data,
          loader:users!trip_orders_loader_id_fkey(id, name),
          loader2:users!trip_orders_loader2_id_fkey(id, name),
          payment_method, settlement_status, lifecycle_status, invoice_paid_at, updated_at,
          counterparty_id,
          counterparty:counterparties(name)
        ),
        trip_expenses(
          id, amount, payment_method, description,
          category:transaction_categories(name)
        )
      `,
      )
      .eq('trip_number', parseInt(cleanTripNum, 10))
      .order('started_at', { ascending: false }) as any);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data ?? []);
  }

  let query = supabase
    .from('trips')
    .select(
      `
      id, trip_number, status, lifecycle_status, started_at, ended_at,
      approved_by, approved_at,
      trip_type, odometer_start, odometer_end, driver_note, admin_note,
      asset:assets(id, short_name, reg_number, notes, asset_type:asset_types(code, name)),
      driver:users!trips_driver_id_fkey(id, name),
      loader:users!trips_loader_id_fkey(id, name),
      approver:users!trips_approved_by_fkey(id, name),
      trip_orders(
        id, amount, driver_pay, loader_pay, loader2_pay,
        loader_id, loader2_id, description,
        direction, is_driver_loader, driver_car_pay, driver_loader_pay, loaders_data,
        loader:users!trip_orders_loader_id_fkey(id, name),
        loader2:users!trip_orders_loader2_id_fkey(id, name),
        payment_method, settlement_status, lifecycle_status, invoice_paid_at, updated_at,
        counterparty_id,
        counterparty:counterparties(name)
      ),
      trip_expenses(
        id, amount, payment_method, description,
        category:transaction_categories(name)
      )
    `,
    )
    .order('started_at', { ascending: false });

  // Если запрашиваем черновики для ревью — показываем строго завершённые в статусе draft
  // Возвращённые на доработку (returned) уходят в «Активные» до повторной сдачи водителем.
  // Защита от всплывания старых архивных хвостов: на ревью выводятся только свежие рейсы (за последние 60 дней)
  if (lifecycle === 'draft' && !status) {
    query = query.eq('lifecycle_status', 'draft').eq('status', 'completed');
    if (!date && !month && !weekStart) {
      const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
      query = query.gte('created_at', sixtyDaysAgo);
    }
  } else if (lifecycle) {
    query = query.eq('lifecycle_status', lifecycle);
    if (status) {
      query = query.eq('status', status);
    }
  } else if (status === 'in_progress') {
    query = query
      .neq('lifecycle_status', 'cancelled')
      .or('status.eq.in_progress,lifecycle_status.eq.returned');
  } else if (status) {
    query = query.eq('status', status);
  }

  if (month) {
    const parts = month.split('-');
    const y = parseInt(parts[0]!, 10);
    const m = parseInt(parts[1]!, 10);
    const start = new Date(Date.UTC(y, m - 1, 1)).toISOString();
    const end = new Date(Date.UTC(y, m, 1)).toISOString();
    query = query.gte('started_at', start).lt('started_at', end);
  } else if (weekStart && weekEnd) {
    const start = `${weekStart}T00:00:00Z`;
    const end = `${weekEnd}T23:59:59Z`;
    query = query.gte('started_at', start).lte('started_at', end);
  } else if (date) {
    const start = `${date}T00:00:00Z`;
    const end = `${date}T23:59:59Z`;
    query = query.gte('started_at', start).lte('started_at', end);
  }

  const { data, error } = await (query as any);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

/** POST /api/trips — ручной ввод рейса (ретро) */
export async function POST(request: Request) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const organizationId = auth.organizationId;

  const body = (await request.json()) as {
    driver_id: string;
    asset_id: string;
    loader_id?: string;
    loader2_id?: string;
    trip_type: string;
    odometer_start: number;
    odometer_end: number;
    started_at: string;
    ended_at: string;
    driver_note?: string;
    orders: Array<{
      amount: string;
      driver_pay: string;
      loader_pay: string;
      loader2_pay?: string;
      payment_method: string;
      counterparty_id?: string;
      description?: string;
    }>;
    expenses?: Array<{
      amount: string;
      payment_method: string;
      description?: string;
      category_id?: string;
    }>;
  };

  const supabase = createAdminClient();

  // Валидация заказов до создания рейса
  if (!Array.isArray(body.orders) || body.orders.length === 0) {
    return NextResponse.json(
      { error: 'Добавьте хотя бы один заказ с клиентом и суммой' },
      { status: 400 },
    );
  }

  const cpIds = Array.from(
    new Set(body.orders.map((o) => o.counterparty_id).filter(Boolean)),
  ) as string[];
  const cpMap = new Map<string, string>();
  if (cpIds.length > 0) {
    const { data: cps } = await supabase.from('counterparties').select('id, name').in('id', cpIds);
    (cps || []).forEach((c: any) => cpMap.set(c.id, c.name));
  }

  for (let i = 0; i < body.orders.length; i++) {
    const o = body.orders[i]!;
    const cpName = o.counterparty_id ? cpMap.get(o.counterparty_id) : undefined;
    const validation = validateTripOrderInput({
      counterpartyId: o.counterparty_id,
      counterpartyName: cpName,
      amount: o.amount,
      description: o.description,
    });
    if (!validation.valid) {
      const prefix = body.orders.length > 1 ? `Заказ #${i + 1}: ` : '';
      return NextResponse.json({ error: `${prefix}${validation.error}` }, { status: 400 });
    }
  }

  const loadersCount = (body.loader_id ? 1 : 0) + (body.loader2_id ? 1 : 0);

  // Валидация одометра
  let finalOdoStart = body.odometer_start;
  if (body.asset_id) {
    const { data: asset } = await (supabase.from('assets') as any)
      .select('id, short_name, reg_number, odometer_current, asset_type:asset_types(code)')
      .eq('id', body.asset_id)
      .maybeSingle();

    const { data: lastTrip } = await (supabase.from('trips') as any)
      .select('odometer_end')
      .eq('asset_id', body.asset_id)
      .neq('lifecycle_status', 'cancelled')
      .not('odometer_end', 'is', null)
      .order('trip_number', { ascending: false })
      .limit(1)
      .maybeSingle();

    finalOdoStart = Math.max(
      Number(body.odometer_start) || 0,
      Number(asset?.odometer_current) || 0,
      Number(lastTrip?.odometer_end) || 0,
    );

    if (body.odometer_end != null && Number(body.odometer_end) > 0) {
      const minOdo = finalOdoStart || asset?.odometer_current || 0;
      const odoValidation = validateTripOdometer(asset, minOdo, body.odometer_end);
      if (!odoValidation.valid) {
        return NextResponse.json({ error: odoValidation.error }, { status: 400 });
      }
    }
  }

  // Создаём рейс
  const { data: trip, error: tripError } = await supabase
    .from('trips')
    .insert({
      organization_id: organizationId,
      driver_id: body.driver_id,
      asset_id: body.asset_id,
      loader_id: body.loader_id || null,
      loader2_id: body.loader2_id || null,
      loaders_count: loadersCount,
      trip_type: body.trip_type,
      odometer_start: finalOdoStart,
      odometer_end: body.odometer_end,
      started_at: body.started_at,
      ended_at: body.ended_at,
      status: 'completed',
      lifecycle_status: 'draft', // сразу на ревью
      driver_note: body.driver_note || null,
    })
    .select()
    .single();

  if (tripError) return NextResponse.json({ error: tripError.message }, { status: 500 });

  // Создаём заказы
  if (body.orders && body.orders.length > 0) {
    const ordersToInsert = body.orders.map((o) => {
      const isInternal = isInternalCounterparty(
        o.counterparty_id ? cpMap.get(o.counterparty_id) : undefined,
      );
      return {
        organization_id: organizationId,
        trip_id: trip.id,
        amount: isInternal ? '0.00' : o.amount,
        driver_pay: o.driver_pay,
        loader_pay: o.loader_pay || '0',
        loader2_pay: o.loader2_pay || '0',
        loader_id: body.loader_id || null,
        loader2_id: body.loader2_id || null,
        payment_method: o.payment_method === 'card_driver' ? 'qr' : o.payment_method,
        counterparty_id: o.counterparty_id || null,
        settlement_status:
          isInternal || !['debt_cash', 'debt', 'debt_bank'].includes(o.payment_method)
            ? 'completed'
            : 'pending',
        lifecycle_status: 'draft',
        description: o.description || null,
        idempotency_key: crypto.randomUUID(),
      };
    });

    const { error: ordersError } = await supabase.from('trip_orders').insert(ordersToInsert);
    if (ordersError) return NextResponse.json({ error: ordersError.message }, { status: 500 });
  }

  // Создаём путевые расходы (ГСМ и прочие)
  if (body.expenses && body.expenses.length > 0) {
    const defaultFuelCat = '62cebf3f-9982-4cc6-904b-48c6169cf5e4';
    const expensesToInsert = body.expenses.map((e) => ({
      organization_id: organizationId,
      trip_id: trip.id,
      amount: e.amount,
      payment_method: e.payment_method || 'fuel_card',
      category_id: e.category_id || defaultFuelCat,
      description: e.description || 'ГСМ / Топливо',
      idempotency_key: crypto.randomUUID(),
    }));

    const { error: expensesError } = await supabase.from('trip_expenses').insert(expensesToInsert);
    if (expensesError) return NextResponse.json({ error: expensesError.message }, { status: 500 });
  }

  // Обновляем текущий одометр машины если он больше
  if (body.asset_id && body.odometer_end > 0) {
    await (supabase.from('assets') as any)
      .update({ odometer_current: body.odometer_end })
      .eq('id', body.asset_id)
      .lt('odometer_current', body.odometer_end);
  }

  return NextResponse.json(trip, { status: 201 });
}
