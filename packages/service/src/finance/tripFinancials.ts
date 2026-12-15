/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  DEFAULT_ORGANIZATION_ID,
  generateDeterministicUuid,
  isInternalCounterparty,
  type OrganizationSettings,
} from '@saldacargo/shared';
import { resolveOrganizationFinanceIds } from '../organization';

export interface SyncTripFinancialsOptions {
  organizationId?: string;
  orgSettings?: OrganizationSettings;
}

export async function syncTripFinancials(
  supabase: any,
  tripId: string,
  adminId: string | null = null,
  options?: SyncTripFinancialsOptions,
) {
  const orgSettings = options?.orgSettings;
  const ids = resolveOrganizationFinanceIds(orgSettings);
  const TRIP_REVENUE_CATEGORY = ids.tripRevenueCat;
  const CASH_ID = ids.cashId;
  const BANK_ID = ids.bankId;
  const FUEL_CARD_ID = ids.fuelCardId;
  const FUEL_CUBE_ID = ids.fuelCubeId;
  const PAYROLL_DRIVER_CAT = ids.payrollDriverCat;
  const PAYROLL_LOADER_CAT = ids.payrollLoaderCat;
  const CAT_FUEL = ids.fuelCat;
  const CAT_OTHER = ids.otherCat;
  const CASH_COLLECT_CAT = ids.cashCollectCat;

  // 1. Fetch trip and all active orders
  let tripQuery = (supabase.from('trips') as any)
    .select(
      `
      id, organization_id, trip_number, asset_id, driver_id, loader_id, admin_note, driver_note, started_at, created_at, lifecycle_status,
      driver:users!trips_driver_id_fkey(id, name),
      trip_orders(
        id, amount, payment_method, settlement_status, lifecycle_status, description,
        direction, is_driver_loader, driver_car_pay, driver_loader_pay, driver_pay,
        loaders_data, loader_id, loader_pay, loader2_id, loader2_pay,
        counterparty:counterparties(name),
        loader:users!trip_orders_loader_id_fkey(id, name),
        loader2:users!trip_orders_loader2_id_fkey(id, name)
      )
      `,
    )
    .eq('id', tripId);

  if (options?.organizationId) {
    tripQuery = tripQuery.eq('organization_id', options.organizationId);
  }

  const { data: trip, error: fetchErr } = await tripQuery.single();

  if (fetchErr || !trip) return;

  // Кросс-тенантная защита: если передан organizationId, он должен совпадать с рейсом
  if (
    options?.organizationId &&
    trip.organization_id &&
    trip.organization_id !== options.organizationId
  ) {
    return;
  }

  const orgId: string = options?.organizationId || trip.organization_id || DEFAULT_ORGANIZATION_ID;

  if (trip.lifecycle_status === 'cancelled') {
    // Рейс отменён — аннулируем все связанные транзакции рейса
    await (supabase.from('transactions') as any)
      .update({
        lifecycle_status: 'cancelled',
        cancelled_reason: `Рейс №${trip.trip_number} отменён`,
        updated_at: new Date().toISOString(),
      })
      .eq('trip_id', tripId)
      .eq('organization_id', orgId)
      .neq('lifecycle_status', 'cancelled');
    return;
  }

  // Only approved trips participate in financial balances, wallets and receivables
  if (trip.lifecycle_status !== 'approved') return;

  const orders = ((trip.trip_orders as any[]) ?? []).filter(
    (o: any) => o.lifecycle_status !== 'cancelled',
  );

  // 2. Synchronize settlement_status of each order based on payment_method
  for (const o of orders) {
    let expectedSettlement: 'pending' | 'completed' = 'completed';
    const isInternal = isInternalCounterparty((o.counterparty as any)?.name, orgSettings);
    if (isInternal) {
      expectedSettlement = 'completed';
    } else if (
      o.payment_method === 'debt_cash' ||
      o.payment_method === 'debt' ||
      o.payment_method === 'debt_bank' ||
      o.payment_method === 'bank_invoice'
    ) {
      expectedSettlement = 'pending';
    } else if (
      o.payment_method === 'cash' ||
      o.payment_method === 'card_driver' ||
      o.payment_method === 'qr'
    ) {
      expectedSettlement = 'completed';
    }
    if (o.settlement_status !== expectedSettlement) {
      await (supabase.from('trip_orders') as any)
        .update({ settlement_status: expectedSettlement })
        .eq('id', o.id)
        .eq('organization_id', orgId);
      o.settlement_status = expectedSettlement;
    }
  }

  function buildOrderDescription(ordersList: any[], label: string) {
    const names = [
      ...new Set(
        ordersList
          .map((o: any) => (o.counterparty as any)?.name ?? o.description ?? null)
          .filter(Boolean),
      ),
    ] as string[];
    return [
      `Рейс №${trip.trip_number}`,
      (trip.driver as any)?.name ?? null,
      names.length > 0 ? names.join(', ') : null,
      label,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  // 3. Sync Cash Income (strictly cash, excluding internal company orders)
  const cashOrders = orders.filter(
    (o: any) =>
      o.payment_method === 'cash' &&
      !isInternalCounterparty((o.counterparty as any)?.name, orgSettings),
  );
  const cashTotal = cashOrders.reduce((s: number, o: any) => s + parseFloat(o.amount ?? '0'), 0);

  // Вычитаем расходы наличными (например, заправка за наличные), оплаченные водителем из выручки рейса
  const { data: tripCashExpensesData } = await (supabase.from('trip_expenses') as any)
    .select('amount')
    .eq('trip_id', tripId)
    .eq('organization_id', orgId)
    .eq('payment_method', 'cash');
  const cashExpensesTotal = (tripCashExpensesData ?? []).reduce(
    (s: number, e: any) => s + parseFloat(e.amount ?? '0'),
    0,
  );
  const netCashHold = Math.max(0, cashTotal - cashExpensesTotal);

  const cashIdempotency = generateDeterministicUuid(`trip-income-cash-${tripId}`);
  const holdIdempotency = generateDeterministicUuid(`trip-cash-hold-${tripId}`);

  const isCashNotSurrendered =
    (trip.admin_note ?? '').includes('[CASH_NOT_SURRENDERED]') ||
    (trip.driver_note ?? '').includes('[CASH_NOT_COLLECTED]') ||
    (trip.driver_note ?? '').includes('[НЕ СДАНО В КАССУ') ||
    (trip.driver_note ?? '').includes('[ПЕРЕНОС НАЛИЧНЫХ') ||
    (trip.driver_note ?? '').includes('[CARRYOVER]');

  const { data: existingCashTx } = await (supabase.from('transactions') as any)
    .select('id')
    .eq('organization_id', orgId)
    .eq('trip_id', tripId)
    .eq('category_id', TRIP_REVENUE_CATEGORY)
    .eq('to_wallet_id', CASH_ID)
    .maybeSingle();

  const { data: existingHoldTx } = await (supabase.from('transactions') as any)
    .select('id, settlement_status')
    .eq('organization_id', orgId)
    .eq('trip_id', tripId)
    .eq('category_id', CASH_COLLECT_CAT)
    .maybeSingle();

  const isHoldAlreadyCollected = existingHoldTx?.settlement_status === 'completed';

  const tripDate = trip.started_at || trip.created_at || new Date().toISOString();
  let accountableWalletId: string | null = null;

  if (cashTotal > 0) {
    if (isCashNotSurrendered) {
      // Наличные НЕ сданы в кассу/сейф: удаляем доход сейфа, если он был
      if (existingCashTx) {
        await (supabase.from('transactions') as any)
          .delete()
          .eq('id', existingCashTx.id)
          .eq('organization_id', orgId);
      }

      // Создаём или обновляем подотчёт сотрудника (водителя или грузчика)
      const responsibleUserId =
        trip.driver_id ||
        trip.loader_id ||
        orders.find((o: any) => o.loader_id)?.loader_id ||
        orders.find((o: any) => o.loaders_data?.[0]?.loader_id)?.loaders_data?.[0]?.loader_id ||
        null;

      const { data: userWallet } = responsibleUserId
        ? await (supabase.from('wallets') as any)
            .select('id')
            .eq('organization_id', orgId)
            .eq('owner_user_id', responsibleUserId)
            .in('type', ['driver_accountable', 'staff_accountable', 'employee'])
            .limit(1)
            .maybeSingle()
        : { data: null };

      accountableWalletId = userWallet?.id ?? null;

      const holdDescription = `[CARRYOVER] Рейс №${trip.trip_number} · Наличные на руках (не сданы в кассу)`;

      if (existingHoldTx) {
        // Если подотчёт уже инкассирован в кассу (cash_collections), не откатываем его обратно в pending
        if (!isHoldAlreadyCollected) {
          await (supabase.from('transactions') as any)
            .update({
              amount: netCashHold.toFixed(2),
              direction: 'transfer',
              category_id: CASH_COLLECT_CAT,
              from_wallet_id: userWallet?.id ?? null,
              to_wallet_id: CASH_ID,
              related_user_id: responsibleUserId,
              description: holdDescription,
              lifecycle_status: 'approved',
              settlement_status: 'pending',
              transaction_date: tripDate,
            })
            .eq('id', existingHoldTx.id)
            .eq('organization_id', orgId);
        }
      } else {
        await (supabase.from('transactions') as any).insert({
          organization_id: orgId,
          direction: 'transfer',
          category_id: CASH_COLLECT_CAT,
          amount: netCashHold.toFixed(2),
          from_wallet_id: userWallet?.id ?? null,
          to_wallet_id: CASH_ID,
          trip_id: tripId,
          related_user_id: responsibleUserId,
          description: holdDescription,
          lifecycle_status: 'approved',
          settlement_status: 'pending',
          transaction_date: tripDate,
          created_at: tripDate,
          created_by: adminId || responsibleUserId,
          idempotency_key: holdIdempotency,
        });
      }
    } else if (isHoldAlreadyCollected) {
      // Деньги уже сданы в кассу через инкассацию подотчёта (cash_collections) — не создаём дубль TRIP_REVENUE в сейф
      if (existingCashTx) {
        await (supabase.from('transactions') as any)
          .delete()
          .eq('id', existingCashTx.id)
          .eq('organization_id', orgId);
      }
    } else {
      // Наличные сданы: удаляем незакрытый подотчёт рейса, если он был
      if (existingHoldTx) {
        await (supabase.from('transactions') as any)
          .delete()
          .eq('id', existingHoldTx.id)
          .eq('organization_id', orgId);
      }

      // Создаём или обновляем доход в сейф
      if (existingCashTx) {
        await (supabase.from('transactions') as any)
          .update({
            amount: cashTotal.toFixed(2),
            description: buildOrderDescription(cashOrders, 'Нал'),
            lifecycle_status: 'approved',
            settlement_status: 'completed',
            transaction_date: tripDate,
            created_at: tripDate,
          })
          .eq('id', existingCashTx.id)
          .eq('organization_id', orgId);
      } else {
        await (supabase.from('transactions') as any).insert({
          organization_id: orgId,
          direction: 'income',
          category_id: TRIP_REVENUE_CATEGORY,
          amount: cashTotal.toFixed(2),
          to_wallet_id: CASH_ID,
          trip_id: tripId,
          description: buildOrderDescription(cashOrders, 'Нал'),
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          transaction_date: tripDate,
          created_at: tripDate,
          created_by: adminId,
          idempotency_key: cashIdempotency,
        });
      }
    }
  } else {
    if (existingCashTx) {
      await (supabase.from('transactions') as any)
        .delete()
        .eq('id', existingCashTx.id)
        .eq('organization_id', orgId);
    }
    if (existingHoldTx) {
      await (supabase.from('transactions') as any)
        .delete()
        .eq('id', existingHoldTx.id)
        .eq('organization_id', orgId);
    }
  }

  // 4. Sync QR / Bank Income (qr + legacy card_driver, excluding internal company orders)
  const qrOrders = orders.filter(
    (o: any) =>
      (o.payment_method === 'qr' || o.payment_method === 'card_driver') &&
      !isInternalCounterparty((o.counterparty as any)?.name, orgSettings),
  );
  const qrTotal = qrOrders.reduce((s: number, o: any) => s + parseFloat(o.amount ?? '0'), 0);
  const qrIdempotency = generateDeterministicUuid(`trip-income-qr-${tripId}`);

  const { data: existingQrTx } = await (supabase.from('transactions') as any)
    .select('id')
    .eq('organization_id', orgId)
    .eq('trip_id', tripId)
    .eq('category_id', TRIP_REVENUE_CATEGORY)
    .eq('to_wallet_id', BANK_ID)
    .maybeSingle();

  if (qrTotal > 0) {
    const qrTripDate = trip.started_at || trip.created_at;
    if (existingQrTx) {
      await (supabase.from('transactions') as any)
        .update({
          amount: qrTotal.toFixed(2),
          description: buildOrderDescription(qrOrders, 'QR/Безнал'),
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          transaction_date: qrTripDate,
          created_at: qrTripDate,
        })
        .eq('id', existingQrTx.id)
        .eq('organization_id', orgId);
    } else {
      await (supabase.from('transactions') as any).insert({
        organization_id: orgId,
        direction: 'income',
        category_id: TRIP_REVENUE_CATEGORY,
        amount: qrTotal.toFixed(2),
        to_wallet_id: BANK_ID,
        trip_id: tripId,
        description: buildOrderDescription(qrOrders, 'QR/Безнал'),
        lifecycle_status: 'approved',
        settlement_status: 'completed',
        transaction_date: qrTripDate,
        created_at: qrTripDate,
        created_by: adminId,
        idempotency_key: qrIdempotency,
      });
    }
  } else if (existingQrTx) {
    await (supabase.from('transactions') as any)
      .delete()
      .eq('id', existingQrTx.id)
      .eq('organization_id', orgId);
  }

  // 5. Sync Driver Payroll
  if (trip.driver_id) {
    const driverPay = orders.reduce(
      (s: number, o: any) => s + (parseFloat(o.driver_pay ?? '0') || 0),
      0,
    );
    const driverIdempotency = generateDeterministicUuid(
      `trip-payroll-driver-${tripId}-${trip.driver_id}`,
    );
    const { data: existingDriverTx } = await (supabase.from('transactions') as any)
      .select('id')
      .eq('organization_id', orgId)
      .eq('trip_id', tripId)
      .eq('category_id', PAYROLL_DRIVER_CAT)
      .eq('related_user_id', trip.driver_id)
      .neq('lifecycle_status', 'cancelled')
      .limit(1)
      .maybeSingle();

    if (driverPay > 0) {
      if (existingDriverTx) {
        await (supabase.from('transactions') as any)
          .update({
            amount: driverPay.toFixed(2),
            lifecycle_status: 'approved',
            related_user_id: trip.driver_id,
            transaction_date: trip.started_at,
          })
          .eq('id', existingDriverTx.id)
          .eq('organization_id', orgId);
      } else {
        const { data: idempDriverTx } = await (supabase.from('transactions') as any)
          .select('id')
          .eq('organization_id', orgId)
          .eq('idempotency_key', driverIdempotency)
          .limit(1)
          .maybeSingle();

        if (idempDriverTx) {
          await (supabase.from('transactions') as any)
            .update({
              amount: driverPay.toFixed(2),
              lifecycle_status: 'approved',
              settlement_status: 'pending',
              employee_confirmed: true,
              related_user_id: trip.driver_id,
              cancelled_reason: null,
              transaction_date: trip.started_at,
            })
            .eq('id', idempDriverTx.id)
            .eq('organization_id', orgId);
        } else {
          await (supabase.from('transactions') as any).insert({
            organization_id: orgId,
            direction: 'expense',
            category_id: PAYROLL_DRIVER_CAT,
            amount: driverPay.toFixed(2),
            description: `ЗП: ${(trip.driver as any)?.name ?? 'Водитель'} — рейс №${trip.trip_number}`,
            lifecycle_status: 'approved',
            settlement_status: 'pending',
            employee_confirmed: true,
            related_user_id: trip.driver_id,
            trip_id: tripId,
            transaction_date: trip.started_at,
            created_by: adminId,
            idempotency_key: driverIdempotency,
          });
        }
      }
    } else if (existingDriverTx) {
      await (supabase.from('transactions') as any)
        .delete()
        .eq('id', existingDriverTx.id)
        .eq('organization_id', orgId);
    }
  }

  // 6. Sync Loader Payroll (поддержка динамического loaders_data + fallback на loader_id / loader2_id / trip.loader_id)
  const loaderPayMap = new Map<string, { name: string; pay: number }>();
  for (const o of orders) {
    if (Array.isArray(o.loaders_data) && o.loaders_data.length > 0) {
      for (const item of o.loaders_data) {
        const lid = item?.id || item?.loader_id;
        const payVal = parseFloat(item?.pay ?? '0') || 0;
        if (lid && payVal > 0) {
          const prev = loaderPayMap.get(lid) ?? { name: item.name ?? 'Грузчик', pay: 0 };
          loaderPayMap.set(lid, { ...prev, pay: prev.pay + payVal });
        }
      }
    } else {
      const primaryLoaderId = o.loader_id || trip.loader_id || null;
      const primaryLoaderPay = parseFloat(o.loader_pay ?? '0') || 0;
      if (primaryLoaderId && primaryLoaderPay > 0) {
        const prev = loaderPayMap.get(primaryLoaderId) ?? {
          name: o.loader?.name ?? 'Грузчик',
          pay: 0,
        };
        loaderPayMap.set(primaryLoaderId, { ...prev, pay: prev.pay + primaryLoaderPay });
      }
      const secondLoaderPay = parseFloat(o.loader2_pay ?? '0') || 0;
      if (o.loader2_id && secondLoaderPay > 0) {
        const prev = loaderPayMap.get(o.loader2_id) ?? {
          name: o.loader2?.name ?? 'Грузчик',
          pay: 0,
        };
        loaderPayMap.set(o.loader2_id, { ...prev, pay: prev.pay + secondLoaderPay });
      }
    }
  }

  // Получаем все активные существующие транзакции грузчиков для рейса
  const { data: existingLoaderTxs } = await (supabase.from('transactions') as any)
    .select('id, related_user_id')
    .eq('organization_id', orgId)
    .eq('trip_id', tripId)
    .eq('category_id', PAYROLL_LOADER_CAT)
    .neq('lifecycle_status', 'cancelled');

  const processedUserIds = new Set<string>();

  for (const [userId, { name, pay }] of loaderPayMap) {
    processedUserIds.add(userId);
    const loaderIdempotency = generateDeterministicUuid(`trip-payroll-loader-${tripId}-${userId}`);
    const existingLoaderTx = (existingLoaderTxs ?? []).find(
      (t: any) => t.related_user_id === userId,
    );

    if (pay > 0) {
      if (existingLoaderTx) {
        await (supabase.from('transactions') as any)
          .update({
            amount: pay.toFixed(2),
            lifecycle_status: 'approved',
            related_user_id: userId,
            transaction_date: trip.started_at,
          })
          .eq('id', existingLoaderTx.id)
          .eq('organization_id', orgId);
      } else {
        const { data: idempLoaderTx } = await (supabase.from('transactions') as any)
          .select('id')
          .eq('organization_id', orgId)
          .eq('idempotency_key', loaderIdempotency)
          .limit(1)
          .maybeSingle();

        if (idempLoaderTx) {
          await (supabase.from('transactions') as any)
            .update({
              amount: pay.toFixed(2),
              lifecycle_status: 'approved',
              settlement_status: 'pending',
              employee_confirmed: true,
              related_user_id: userId,
              cancelled_reason: null,
              transaction_date: trip.started_at,
            })
            .eq('id', idempLoaderTx.id)
            .eq('organization_id', orgId);
        } else {
          await (supabase.from('transactions') as any).insert({
            organization_id: orgId,
            direction: 'expense',
            category_id: PAYROLL_LOADER_CAT,
            amount: pay.toFixed(2),
            description: `ЗП: ${name} — рейс №${trip.trip_number}`,
            lifecycle_status: 'approved',
            settlement_status: 'pending',
            employee_confirmed: true,
            related_user_id: userId,
            trip_id: tripId,
            transaction_date: trip.started_at,
            created_by: adminId,
            idempotency_key: loaderIdempotency,
          });
        }
      }
    }
  }

  // Удаляем транзакции грузчиков, которые были удалены из заказа
  for (const tx of existingLoaderTxs ?? []) {
    if (!processedUserIds.has(tx.related_user_id)) {
      await (supabase.from('transactions') as any)
        .delete()
        .eq('id', tx.id)
        .eq('organization_id', orgId);
    }
  }

  // 7. Sync Trip Expenses (Fuel Card, Cash, etc.)
  const { data: tripExpenses } = await (supabase.from('trip_expenses') as any)
    .select('id, amount, payment_method, category_id, description, linked_expense_tx_id')
    .eq('organization_id', orgId)
    .eq('trip_id', tripId);

  const activeTxIds = new Set<string>();

  for (const exp of tripExpenses ?? []) {
    const amountNum = parseFloat(exp.amount ?? '0');
    if (amountNum <= 0) continue;

    let walletId: string | null = null;
    let shouldPersistTx = false;

    if (exp.payment_method === 'fuel_card') {
      // Списание из предоплаченного пула ТК (0 ₽ в кассовых расходах компании, уменьшает баланс ТК)
      walletId = FUEL_CARD_ID;
      shouldPersistTx = true;
    } else if (exp.payment_method === 'cube') {
      // Списание из предоплаченного пула Кубика ДТ (0 ₽ в кассовых расходах компании, уменьшает литры/баланс Кубика)
      walletId = FUEL_CUBE_ID;
      shouldPersistTx = true;
    } else if (exp.payment_method === 'cash') {
      // Если наличная выручка рейса НЕ сдана в сейф — водитель потратил деньги из кармана (подотчёта),
      // поэтому физический сейф офиса (CASH_ID) уменьшать нельзя (сумма уже вычтена из netCashHold).
      walletId = isCashNotSurrendered && cashTotal > 0 ? accountableWalletId : CASH_ID;
      shouldPersistTx = true;
    } else if (exp.payment_method === 'driver_personal') {
      // Личные деньги водителя — возмещаются из реальной кассы (1 раз)
      walletId = CASH_ID;
      shouldPersistTx = true;
    }

    if (!shouldPersistTx) continue;

    const catId =
      exp.category_id ||
      (exp.payment_method === 'fuel_card' || exp.payment_method === 'cube' ? CAT_FUEL : CAT_OTHER);
    const methodLabel =
      exp.payment_method === 'cube'
        ? 'Кубик ДТ'
        : exp.payment_method === 'fuel_card'
          ? 'Топливная карта'
          : exp.payment_method === 'driver_personal'
            ? 'Личные наличные водителя'
            : 'Наличные';
    const desc = exp.description
      ? `Расход рейса №${trip.trip_number}: ${exp.description}`
      : `Расход рейса №${trip.trip_number} (${methodLabel})`;

    const txIdemp = generateDeterministicUuid(`trip-expense-${exp.id}`);

    let existingExpTx: any = null;
    if (exp.linked_expense_tx_id) {
      const { data } = await (supabase.from('transactions') as any)
        .select('id')
        .eq('organization_id', orgId)
        .eq('id', exp.linked_expense_tx_id)
        .maybeSingle();
      existingExpTx = data;
    }
    if (!existingExpTx) {
      const { data } = await (supabase.from('transactions') as any)
        .select('id')
        .eq('organization_id', orgId)
        .eq('idempotency_key', txIdemp)
        .maybeSingle();
      existingExpTx = data;
    }

    if (existingExpTx) {
      activeTxIds.add(existingExpTx.id);
      activeTxIds.add(txIdemp);
      await (supabase.from('transactions') as any)
        .update({
          amount: amountNum.toFixed(2),
          description: desc,
          category_id: catId,
          from_wallet_id: walletId,
          asset_id: trip.asset_id ?? null,
          related_user_id: trip.driver_id ?? null,
          transaction_date: tripDate,
          lifecycle_status: 'approved',
          settlement_status: 'completed',
        })
        .eq('id', existingExpTx.id)
        .eq('organization_id', orgId);

      await (supabase.from('trip_expenses') as any)
        .update({ linked_expense_tx_id: existingExpTx.id })
        .eq('id', exp.id)
        .eq('organization_id', orgId);
    } else {
      const { data: insertedTx } = await (supabase.from('transactions') as any)
        .insert({
          organization_id: orgId,
          direction: 'expense',
          category_id: catId,
          amount: amountNum.toFixed(2),
          from_wallet_id: walletId,
          asset_id: trip.asset_id ?? null,
          related_user_id: trip.driver_id ?? null,
          trip_id: tripId,
          description: desc,
          transaction_date: tripDate,
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          created_by: adminId,
          idempotency_key: txIdemp,
        })
        .select('id')
        .single();

      if (insertedTx?.id) {
        activeTxIds.add(insertedTx.id);
        activeTxIds.add(txIdemp);
        await (supabase.from('trip_expenses') as any)
          .update({ linked_expense_tx_id: insertedTx.id })
          .eq('id', exp.id)
          .eq('organization_id', orgId);
      }
    }
  }

  // Cleanup orphaned expense transactions for this trip
  const { data: allTripExpenseTxs } = await (supabase.from('transactions') as any)
    .select('id, idempotency_key')
    .eq('organization_id', orgId)
    .eq('trip_id', tripId)
    .eq('direction', 'expense')
    .in('category_id', [CAT_FUEL, CAT_OTHER]);

  for (const tx of allTripExpenseTxs ?? []) {
    if (!activeTxIds.has(tx.id) && !activeTxIds.has(tx.idempotency_key)) {
      await (supabase.from('trip_expenses') as any)
        .update({ linked_expense_tx_id: null })
        .eq('linked_expense_tx_id', tx.id)
        .eq('organization_id', orgId);
      await (supabase.from('transactions') as any)
        .delete()
        .eq('id', tx.id)
        .eq('organization_id', orgId);
    }
  }
}

/**
 * Снимает маркеры непогашенного подотчёта ([CASH_NOT_SURRENDERED], [CARRYOVER], и т.д.)
 * с рейса после того, как его наличный подотчёт полностью инкассирован в кассу.
 */
export async function clearTripCashNotSurrenderedTag(
  supabase: any,
  tripId: string | null | undefined,
  organizationId?: string,
): Promise<void> {
  if (!tripId) return;

  let query = (supabase.from('trips') as any)
    .select('id, admin_note, driver_note')
    .eq('id', tripId);

  if (organizationId) {
    query = query.eq('organization_id', organizationId);
  }

  const { data: tripRow } = await query.maybeSingle();
  if (!tripRow) return;

  const cleanAdminNote = (tripRow.admin_note ?? '')
    .replace(/\[CASH_NOT_SURRENDERED\]/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();

  const cleanDriverNote = (tripRow.driver_note ?? '')
    .replace(/\[НЕ СДАНО В КАССУ:[^\]]+\]/g, '')
    .replace(/\[ПЕРЕНОС НАЛИЧНЫХ[^\]]*\]/g, '')
    .replace(/\[CARRYOVER[^\]]*\]/g, '')
    .replace(/\[CASH_NOT_COLLECTED\]/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();

  const nextAdmin = cleanAdminNote || null;
  const nextDriver = cleanDriverNote || null;

  if (nextAdmin === (tripRow.admin_note ?? null) && nextDriver === (tripRow.driver_note ?? null)) {
    return;
  }

  let updateQuery = (supabase.from('trips') as any)
    .update({
      admin_note: nextAdmin,
      driver_note: nextDriver,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tripId);

  if (organizationId) {
    updateQuery = updateQuery.eq('organization_id', organizationId);
  }

  await updateQuery;
}
