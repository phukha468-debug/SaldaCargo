/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { requireSession } from '@/lib/auth/server';
import { NextResponse } from 'next/server';
import { calculateOrderPayroll } from '@saldacargo/domain-payroll';
import {
  isNoCashCounterparty,
  isTerritoryCounterparty,
  isGeostroyCounterparty,
  isGeostroyOrderValid,
  isInternalCounterparty,
  isDebtPaymentMethod,
  isStrictDocCounterparty,
  validateTripOrderInput,
} from '@saldacargo/shared';
import { syncTripFinancials } from '@/lib/tripFinancials';

/**
 * POST /api/trips/prr
 * Создание рейса и заказа «Погрузо-разгрузочные работы (без авто)»
 * Доступно для: водителя, механика, администратора
 */
export async function POST(request: Request) {
  try {
    const auth = await requireSession();
    if (auth instanceof NextResponse) return auth;
    const currentUserId = auth.userId;
    const organizationId = auth.organizationId;

    const body = (await request.json()) as {
      counterparty_id?: string;
      amount: number | string;
      payment_method?: 'cash' | 'qr' | 'debt_cash' | 'bank_invoice' | string;
      loaders: Array<{ id: string; name?: string; pay?: string | number }>;
      description?: string;
      creator_note?: string;
      user_id?: string;
      auto_approve?: boolean;
    };

    const effectiveUserId = body.user_id || currentUserId;
    if (!effectiveUserId) {
      return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });
    }

    const loaders = Array.isArray(body.loaders) ? body.loaders : [];
    if (loaders.length === 0) {
      return NextResponse.json({ error: 'Выберите хотя бы одного грузчика' }, { status: 400 });
    }

    const supabase = createAdminClient();

    // 1. Проверка контрагента (запрет наличных, внутренние хоз. работы, обязательные поля)
    let paymentMethod = body.payment_method || 'cash';
    let isInternal = false;
    let cpName: string | undefined;
    if (body.counterparty_id) {
      const { data: cp } = await (supabase.from('counterparties') as any)
        .select('name')
        .eq('id', body.counterparty_id)
        .maybeSingle();

      cpName = cp?.name;
      isInternal = isInternalCounterparty(cpName);
      if (isInternal) {
        paymentMethod = 'cash';
      } else {
        const isNoCash = isNoCashCounterparty(cpName) || isStrictDocCounterparty(cpName);
        if (isNoCash && (paymentMethod === 'cash' || paymentMethod === 'qr')) {
          paymentMethod = 'bank_invoice';
        }
      }
      if (isTerritoryCounterparty(cpName)) {
        if (!body.description?.trim()) {
          return NextResponse.json(
            {
              error:
                'Для контрагента «Территория» обязательно укажите адрес (улица + дом) и описание работы',
            },
            { status: 400 },
          );
        }
      }
      if (isGeostroyCounterparty(cpName)) {
        if (!isGeostroyOrderValid(body.description)) {
          return NextResponse.json(
            {
              error:
                'Для контрагента «ООО Геостройиндустрия» обязательно укажите маршрут и дату начала маршрута по маске (ДД.ММ.ГГГГ)',
            },
            { status: 400 },
          );
        }
      }
    }

    const orderValidation = validateTripOrderInput({
      counterpartyId: body.counterparty_id,
      counterpartyName: cpName,
      amount: body.amount,
      description: body.description,
    });
    if (!orderValidation.valid) {
      return NextResponse.json({ error: orderValidation.error }, { status: 400 });
    }

    let numAmount = Number(body.amount) || 0;
    const hasLoaderPay = loaders.some((l) => Number(l.pay) > 0);
    if (!isInternal && numAmount <= 0) {
      return NextResponse.json({ error: 'Укажите корректную сумму заказа' }, { status: 400 });
    }
    if (isInternal && numAmount <= 0 && !hasLoaderPay) {
      return NextResponse.json(
        { error: 'Укажите сумму оплаты назначенным грузчикам/разнорабочим' },
        { status: 400 },
      );
    }

    // 2. Находим виртуальный объект "Без авто (ПРР)"
    let { data: asset } = await (supabase
      .from('assets')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('reg_number', 'БЕЗ АВТО')
      .maybeSingle() as any);

    if (!asset) {
      const { data: createdAsset, error: assetErr } = await (supabase
        .from('assets')
        .insert({
          organization_id: organizationId,
          reg_number: 'БЕЗ АВТО',
          short_name: 'Без авто (ПРР)',
          year: 2026,
          status: 'active',
          odometer_current: 0,
          current_book_value: 0,
          remaining_depreciation_months: 0,
          notes: 'Виртуальный объект для погрузо-разгрузочных работ без авто',
        })
        .select('id')
        .single() as any);

      if (assetErr) {
        return NextResponse.json(
          { error: 'Не удалось подготовить объект "Без авто": ' + assetErr.message },
          { status: 500 },
        );
      }
      asset = createdAsset;
    }

    // 3. Расчет ЗП грузчиков и компании
    // Для клиентов: Общая сумма делится на кол-во грузчиков, 30% компании, 70% грузчику
    // Для собственных нужд ТК501: 100% начисление рабочим без удержания компании, выручка клиента = 0
    const rawTotalBudget = Number(body.amount) || 0;
    const payroll = isInternal
      ? {
          loaderPayEach: loaders.length > 0 ? Math.round(rawTotalBudget / loaders.length) : 0,
          totalLoadersPay: rawTotalBudget,
          companyShare: 0,
        }
      : calculateOrderPayroll({
          direction: 'loaders_only',
          amount: numAmount,
          isDriverLoader: false,
          loadersCount: loaders.length,
        });

    if (isInternal) {
      numAmount = 0;
    }

    const loadersData = loaders.map((l) => ({
      id: l.id,
      name: l.name || 'Грузчик',
      pay:
        l.pay !== undefined && l.pay !== '' && !isNaN(Number(l.pay))
          ? String(l.pay)
          : String(payroll.loaderPayEach),
    }));

    const settlementStatus =
      !isInternal && isDebtPaymentMethod(paymentMethod) ? 'pending' : 'completed';

    const orderDescription = body.description?.trim() || 'Погрузо-разгрузочные работы (без авто)';
    const tripNote = body.creator_note?.trim() || orderDescription;

    // 3. Создаем рейс "Погрузо-разгрузочные работы (без авто)"
    const tripStatus = 'completed';
    const lifecycleStatus = body.auto_approve ? 'approved' : 'draft';

    const { data: newTrip, error: tripError } = await (supabase
      .from('trips')
      .insert({
        organization_id: organizationId,
        driver_id: effectiveUserId,
        asset_id: asset.id,
        loaders_count: loaders.length,
        trip_type: 'hourly',
        odometer_start: 0,
        odometer_end: 0,
        status: tripStatus,
        lifecycle_status: lifecycleStatus,
        driver_note: tripNote,
        started_at: new Date().toISOString(),
        ended_at: new Date().toISOString(),
      })
      .select()
      .single() as any);

    if (tripError) {
      console.error('[API Trips PRR] Trip insert error:', tripError);
      return NextResponse.json({ error: tripError.message }, { status: 500 });
    }

    // 4. Создаем заказ внутри рейса
    const driverLoader = loadersData.find((l) => l.id === effectiveUserId);
    const otherLoaders = loadersData.filter((l) => l.id !== effectiveUserId);

    const isDriverLoader = Boolean(driverLoader);
    const driverLoaderPay = driverLoader?.pay ? String(driverLoader.pay) : '0';
    const driverPay = driverLoaderPay;

    const loader1 = otherLoaders[0] || null;
    const loader2 = otherLoaders[1] || null;

    const { data: newOrder, error: orderError } = await (supabase
      .from('trip_orders')
      .insert({
        organization_id: organizationId,
        trip_id: newTrip.id,
        direction: 'loaders_only',
        is_driver_loader: isDriverLoader,
        counterparty_id: body.counterparty_id || null,
        description: orderDescription,
        amount: numAmount,
        driver_car_pay: '0',
        driver_loader_pay: driverLoaderPay,
        driver_pay: driverPay,
        loaders_data: otherLoaders,
        loader_id: loader1?.id || null,
        loader_pay: loader1?.pay ? String(loader1.pay) : '0',
        loader2_id: loader2?.id || null,
        loader2_pay: loader2?.pay ? String(loader2.pay) : '0',
        payment_method: paymentMethod,
        settlement_status: settlementStatus,
        lifecycle_status: lifecycleStatus,
        idempotency_key: crypto.randomUUID(),
      })
      .select()
      .single() as any);

    if (orderError) {
      console.error('[API Trips PRR] Order insert error:', orderError);
      return NextResponse.json({ error: orderError.message }, { status: 500 });
    }

    // 5. Если auto_approve, сразу синхронизируем финансы
    if (body.auto_approve) {
      try {
        await syncTripFinancials(supabase, newTrip.id, effectiveUserId);
      } catch (finErr) {
        console.error('[API Trips PRR] Financial sync error:', finErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        trip: newTrip,
        order: newOrder,
        payroll,
      },
      { status: 201 },
    );
  } catch (err: any) {
    console.error('[API Trips PRR] Fatal error:', err);
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}
