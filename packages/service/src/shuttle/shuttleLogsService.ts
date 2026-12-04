import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError, generateDeterministicUuid, type OrganizationSettings } from '@saldacargo/shared';
import {
  buildFormattedShuttleReportText,
  calculateShuttleAmounts,
  formatIsoDateRu,
  formatShuttleRouteLine,
  parseMoneyToKopeks,
  sumMoneyStrings,
} from './calculator';
import type {
  BillShuttleLogsInput,
  BulkCancelShuttleLogsInput,
  CancelShuttleLogInput,
  CreateShuttleLogInput,
  ShuttleDirection,
  ShuttleReportQuery,
  UpdateShuttleLogInput,
} from './schemas';
import {
  mapLogRow,
  parseStopsSnapshot,
  resolvePayrollDriverCategoryId,
  toMoneyStr,
  type RawShuttleLogRow,
  type RawShuttleRouteRow,
  type RouteLookupMeta,
  type ShuttleLogRecord,
} from './shuttleService';

export interface CreateShuttleLogResult {
  log: ShuttleLogRecord;
  isDuplicate: boolean;
}

export async function createShuttleLog(
  supabase: SupabaseClient,
  organizationId: string,
  actorUserId: string,
  input: CreateShuttleLogInput,
  orgSettings?: OrganizationSettings,
): Promise<CreateShuttleLogResult> {
  // 1. Проверка идемпотентности (повторная отправка возвращает существующую запись 200)
  const { data: existingDup } = await supabase
    .from('shuttle_logs')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('idempotency_key', input.idempotency_key)
    .maybeSingle();

  if (existingDup) {
    const row = existingDup as RawShuttleLogRow;
    return {
      log: mapLogRow(row, {
        routeNames: new Map(),
        driverNames: new Map(),
        counterpartyNames: new Map(),
        settledTxIds: new Set(),
      }),
      isDuplicate: true,
    };
  }

  // 2. Проверяем принадлежность водителя и маршрута к организации
  const [{ data: driver }, { data: routeData }] = await Promise.all([
    supabase
      .from('users')
      .select('id, name, default_organization_id')
      .eq('id', input.driver_id)
      .maybeSingle(),
    supabase
      .from('shuttle_routes')
      .select('*')
      .eq('id', input.route_id)
      .eq('organization_id', organizationId)
      .maybeSingle(),
  ]);

  if (
    !driver ||
    (driver.default_organization_id && driver.default_organization_id !== organizationId)
  ) {
    throw new ApiError(404, 'Водитель не найден в вашей организации');
  }
  if (!routeData) {
    throw new ApiError(404, 'Маршрут развозки не найден');
  }

  const route = routeData as RawShuttleRouteRow;
  const cleanStops = route.has_stops
    ? input.stops.map((s) => s.trim()).filter((s) => s.length > 0)
    : [];

  const includedStopsCount = route.has_stops ? (route.included_stops_count ?? 1) : 0;

  const { clientAmount, driverAmount } = calculateShuttleAmounts({
    basePrice: route.base_price,
    perStopPrice: route.per_stop_price,
    hasStops: route.has_stops,
    stopsCount: cleanStops.length,
    includedStopsCount,
    isInternal: route.is_internal,
    driverAmountOverride: input.driver_amount_override,
  });

  const formattedLine = formatShuttleRouteLine({
    originName: route.origin_name,
    destinationName: route.destination_name,
    directionType: input.direction_type,
    hasStops: route.has_stops,
    stops: cleanStops,
    isExtra: input.is_extra,
  });

  const invoiceStatus = route.is_internal ? 'not_billable' : 'unbilled';
  const payrollCategoryId = await resolvePayrollDriverCategoryId(
    supabase,
    organizationId,
    orgSettings,
  );

  // 3. Создаём 1-к-1 транзакцию начисления ЗП водителю (100% от тарифа или ручной ввод)
  const txIdempotencyKey = generateDeterministicUuid(`shuttle-payroll-${input.idempotency_key}`);
  const txDescription = `Развозка (${formatIsoDateRu(input.work_date)}): ${formattedLine}`;
  const txDateIso = `${input.work_date}T12:00:00.000Z`;

  let payrollTxId: string | null = null;
  if (parseMoneyToKopeks(driverAmount) > 0) {
    const { data: txInserted, error: txErr } = await supabase
      .from('transactions')
      .insert({
        organization_id: organizationId,
        direction: 'expense',
        amount: driverAmount,
        category_id: payrollCategoryId,
        lifecycle_status: 'approved',
        settlement_status: 'pending',
        from_wallet_id: null,
        to_wallet_id: null,
        related_user_id: input.driver_id,
        counterparty_id: route.is_internal ? null : route.counterparty_id,
        transaction_date: txDateIso,
        description: txDescription,
        idempotency_key: txIdempotencyKey,
        created_by: actorUserId,
      })
      .select('id')
      .single();

    if (txErr) {
      if (txErr.code === '23505') {
        const { data: existingTx } = await supabase
          .from('transactions')
          .select('id')
          .eq('organization_id', organizationId)
          .eq('idempotency_key', txIdempotencyKey)
          .maybeSingle();
        payrollTxId = typeof existingTx?.id === 'string' ? existingTx.id : null;
      } else {
        throw new ApiError(500, `Ошибка начисления ЗП водителю: ${txErr.message}`);
      }
    } else if (txInserted && typeof txInserted.id === 'string') {
      payrollTxId = txInserted.id;
    }
  }

  // 4. Записываем рейс в журнал shuttle_logs
  const { data: logInserted, error: logErr } = await supabase
    .from('shuttle_logs')
    .insert({
      organization_id: organizationId,
      driver_id: input.driver_id,
      route_id: route.id,
      counterparty_id: route.is_internal ? null : route.counterparty_id,
      is_internal: route.is_internal,
      work_date: input.work_date,
      direction_type: input.direction_type,
      is_extra: input.is_extra,
      stops_snapshot: cleanStops,
      stops_count: cleanStops.length,
      base_price_snapshot: toMoneyStr(route.base_price),
      per_stop_snapshot: route.has_stops ? toMoneyStr(route.per_stop_price) : '0.00',
      included_stops_snapshot: includedStopsCount,
      client_amount: clientAmount,
      driver_amount: driverAmount,
      formatted_line: formattedLine,
      notes: input.notes?.trim() || null,
      lifecycle_status: 'approved',
      invoice_status: invoiceStatus,
      payroll_transaction_id: payrollTxId,
      idempotency_key: input.idempotency_key,
      created_by: actorUserId,
    })
    .select('*')
    .single();

  if (logErr) {
    if (logErr.code === '23505') {
      const { data: raceRow } = await supabase
        .from('shuttle_logs')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('idempotency_key', input.idempotency_key)
        .single();
      return {
        log: mapLogRow(raceRow as RawShuttleLogRow, {
          routeNames: new Map([[route.id, route.name]]),
          driverNames: new Map([[String(driver.id), String(driver.name ?? '')]]),
          counterpartyNames: new Map(),
          settledTxIds: new Set(),
        }),
        isDuplicate: true,
      };
    }
    throw new ApiError(500, `Ошибка сохранения рейса развозки: ${logErr.message}`);
  }

  return {
    log: mapLogRow(logInserted as RawShuttleLogRow, {
      routeNames: new Map([[route.id, route.name]]),
      driverNames: new Map([[String(driver.id), String(driver.name ?? '')]]),
      counterpartyNames: new Map(),
      settledTxIds: new Set(),
    }),
    isDuplicate: false,
  };
}

export async function updateShuttleLog(
  supabase: SupabaseClient,
  organizationId: string,
  logId: string,
  input: UpdateShuttleLogInput,
): Promise<ShuttleLogRecord> {
  const { data: existingData } = await supabase
    .from('shuttle_logs')
    .select('*')
    .eq('id', logId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!existingData) {
    throw new ApiError(404, 'Запись рейса не найдена');
  }

  const existing = existingData as RawShuttleLogRow;
  if (existing.lifecycle_status === 'cancelled') {
    throw new ApiError(400, 'Нельзя редактировать отменённый рейс');
  }
  if (existing.invoice_status === 'billed' || existing.invoice_status === 'paid') {
    throw new ApiError(
      400,
      'По этому рейсу уже выставлен счёт заказчику. Редактирование заблокировано.',
    );
  }

  if (existing.payroll_transaction_id) {
    const { data: tx } = await supabase
      .from('transactions')
      .select('id, settlement_status')
      .eq('id', existing.payroll_transaction_id)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (tx?.settlement_status === 'completed') {
      throw new ApiError(
        400,
        'ЗП по этому рейсу уже выплачена водителю. Для правки сначала отмените выплату.',
      );
    }
  }

  const { data: routeData } = await supabase
    .from('shuttle_routes')
    .select('*')
    .eq('id', existing.route_id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!routeData) {
    throw new ApiError(404, 'Маршрут рейса не найден');
  }
  const route = routeData as RawShuttleRouteRow;

  const nextWorkDate = input.work_date ?? existing.work_date;
  const nextDir: ShuttleDirection =
    input.direction_type ??
    (existing.direction_type === 'from_destination' || existing.direction_type === 'single'
      ? existing.direction_type
      : 'to_destination');
  const nextIsExtra = input.is_extra ?? existing.is_extra;
  const nextStops = route.has_stops
    ? (input.stops ?? parseStopsSnapshot(existing.stops_snapshot))
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    : [];

  const { clientAmount, driverAmount } = calculateShuttleAmounts({
    basePrice: existing.base_price_snapshot,
    perStopPrice: existing.per_stop_snapshot,
    hasStops: route.has_stops,
    stopsCount: nextStops.length,
    includedStopsCount: existing.included_stops_snapshot ?? route.included_stops_count ?? 1,
    isInternal: existing.is_internal,
    driverAmountOverride: input.driver_amount_override,
  });

  const formattedLine = formatShuttleRouteLine({
    originName: route.origin_name,
    destinationName: route.destination_name,
    directionType: nextDir,
    hasStops: route.has_stops,
    stops: nextStops,
    isExtra: nextIsExtra,
  });

  const nowIso = new Date().toISOString();

  if (existing.payroll_transaction_id) {
    const { error: txUpdErr } = await supabase
      .from('transactions')
      .update({
        amount: driverAmount,
        transaction_date: `${nextWorkDate}T12:00:00.000Z`,
        description: `Развозка (${formatIsoDateRu(nextWorkDate)}): ${formattedLine}`,
        updated_at: nowIso,
      })
      .eq('id', existing.payroll_transaction_id)
      .eq('organization_id', organizationId);

    if (txUpdErr) {
      throw new ApiError(500, `Ошибка обновления начисления ЗП: ${txUpdErr.message}`);
    }
  }

  const { data: updatedRow, error: updErr } = await supabase
    .from('shuttle_logs')
    .update({
      work_date: nextWorkDate,
      direction_type: nextDir,
      is_extra: nextIsExtra,
      stops_snapshot: nextStops,
      stops_count: nextStops.length,
      client_amount: clientAmount,
      driver_amount: driverAmount,
      formatted_line: formattedLine,
      notes: input.notes !== undefined ? input.notes?.trim() || null : existing.notes,
      updated_at: nowIso,
    })
    .eq('id', logId)
    .eq('organization_id', organizationId)
    .select('*')
    .single();

  if (updErr || !updatedRow) {
    throw new ApiError(500, updErr?.message || 'Ошибка обновления рейса');
  }

  return mapLogRow(updatedRow as RawShuttleLogRow, {
    routeNames: new Map([[route.id, route.name]]),
    driverNames: new Map(),
    counterpartyNames: new Map(),
    settledTxIds: new Set(),
  });
}

export async function cancelShuttleLog(
  supabase: SupabaseClient,
  organizationId: string,
  logId: string,
  input: CancelShuttleLogInput,
): Promise<void> {
  const { data: existingData } = await supabase
    .from('shuttle_logs')
    .select('*')
    .eq('id', logId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!existingData) {
    throw new ApiError(404, 'Запись рейса не найдена');
  }

  const existing = existingData as RawShuttleLogRow;
  if (existing.lifecycle_status === 'cancelled') {
    return;
  }

  if (existing.invoice_status === 'billed' || existing.invoice_status === 'paid') {
    throw new ApiError(
      400,
      'По этому рейсу уже выставлен счёт в Дебиторку. Отмена невозможна без отзыва счёта.',
    );
  }

  if (existing.payroll_transaction_id) {
    const { data: tx } = await supabase
      .from('transactions')
      .select('id, settlement_status')
      .eq('id', existing.payroll_transaction_id)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (tx?.settlement_status === 'completed') {
      throw new ApiError(
        400,
        'Начисление ЗП по этому рейсу уже выплачено водителю. Отмена заблокирована.',
      );
    }

    await supabase
      .from('transactions')
      .update({
        lifecycle_status: 'cancelled',
        cancelled_reason: input.cancelled_reason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.payroll_transaction_id)
      .eq('organization_id', organizationId);
  }

  const { error } = await supabase
    .from('shuttle_logs')
    .update({
      lifecycle_status: 'cancelled',
      cancelled_reason: input.cancelled_reason,
      updated_at: new Date().toISOString(),
    })
    .eq('id', logId)
    .eq('organization_id', organizationId);

  if (error) {
    throw new ApiError(500, error.message);
  }
}

export async function getShuttleReport(
  supabase: SupabaseClient,
  organizationId: string,
  query: ShuttleReportQuery,
) {
  let q = supabase
    .from('shuttle_logs')
    .select('*')
    .eq('organization_id', organizationId)
    .neq('lifecycle_status', 'cancelled')
    .gte('work_date', query.date_from)
    .lte('work_date', query.date_to)
    .order('work_date', { ascending: true })
    .order('created_at', { ascending: true });

  if (query.driver_id) q = q.eq('driver_id', query.driver_id);
  if (query.route_id) q = q.eq('route_id', query.route_id);
  if (query.counterparty_id) q = q.eq('counterparty_id', query.counterparty_id);
  if (query.billing_filter === 'external_only') {
    q = q.eq('is_internal', false);
  } else if (query.billing_filter === 'internal_only') {
    q = q.eq('is_internal', true);
  } else if (query.billing_filter === 'unbilled_only') {
    q = q.eq('is_internal', false).eq('invoice_status', 'unbilled');
  }

  const [{ data: logsData, error }, { data: routesData }, { data: cpsData }] = await Promise.all([
    q,
    supabase
      .from('shuttle_routes')
      .select('id, name, origin_name, destination_name, counterparty_id')
      .eq('organization_id', organizationId),
    supabase.from('counterparties').select('id, name').eq('organization_id', organizationId),
  ]);

  if (error) throw new ApiError(500, error.message);

  const routeNames = new Map<string, string>();
  const routeMeta = new Map<string, RouteLookupMeta>();
  for (const r of routesData ?? []) {
    if (typeof r.id === 'string' && typeof r.name === 'string') {
      routeNames.set(r.id, r.name);
      routeMeta.set(r.id, {
        name: r.name,
        origin_name: typeof r.origin_name === 'string' ? r.origin_name : '',
        destination_name: typeof r.destination_name === 'string' ? r.destination_name : '',
        counterparty_id: typeof r.counterparty_id === 'string' ? r.counterparty_id : null,
      });
    }
  }
  const counterpartyNames = new Map<string, string>();
  for (const c of cpsData ?? []) {
    if (typeof c.id === 'string' && typeof c.name === 'string') counterpartyNames.set(c.id, c.name);
  }

  const items = ((logsData ?? []) as RawShuttleLogRow[]).map((row) =>
    mapLogRow(row, {
      routeNames,
      routeMeta,
      driverNames: new Map(),
      counterpartyNames,
      settledTxIds: new Set(),
    }),
  );

  const totalStops = items.reduce((acc, i) => acc + i.stops_count, 0);
  const totalClientAmount = sumMoneyStrings(items.map((i) => i.client_amount));
  const totalDriverAmount = sumMoneyStrings(items.map((i) => i.driver_amount));
  const unbilledItems = items.filter((i) => !i.is_internal && i.invoice_status === 'unbilled');
  const unbilledClientAmount = sumMoneyStrings(unbilledItems.map((i) => i.client_amount));

  const formattedReportText = buildFormattedShuttleReportText(
    items.map((i) => ({
      workDate: i.work_date,
      formattedLine: i.formatted_line,
      amount: i.is_internal ? i.driver_amount : i.client_amount,
      notes: i.notes,
    })),
  );

  return {
    date_from: query.date_from,
    date_to: query.date_to,
    total_runs: items.length,
    total_stops: totalStops,
    total_client_amount: totalClientAmount,
    total_driver_amount: totalDriverAmount,
    unbilled_runs_count: unbilledItems.length,
    unbilled_client_amount: unbilledClientAmount,
    formatted_report_text: formattedReportText,
    items,
  };
}

export async function billShuttleLogsToReceivable(
  supabase: SupabaseClient,
  organizationId: string,
  actorUserId: string,
  input: BillShuttleLogsInput,
) {
  const { data: cp } = await supabase
    .from('counterparties')
    .select('id, name')
    .eq('id', input.counterparty_id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!cp) {
    throw new ApiError(404, 'Контрагент не найден в вашей организации');
  }

  const { data: logsData, error: logsErr } = await supabase
    .from('shuttle_logs')
    .select('*')
    .eq('organization_id', organizationId)
    .in('id', input.log_ids)
    .order('work_date', { ascending: true });

  if (logsErr) throw new ApiError(500, logsErr.message);

  const rows = (logsData ?? []) as RawShuttleLogRow[];
  if (rows.length !== input.log_ids.length) {
    throw new ApiError(400, 'Часть выбранных рейсов не найдена');
  }

  for (const row of rows) {
    if (row.lifecycle_status === 'cancelled') {
      throw new ApiError(400, 'В выборке присутствует отменённый рейс');
    }
    if (row.is_internal) {
      throw new ApiError(
        400,
        'Внутренние рейсы собственной организации не выставляются во внешний счёт',
      );
    }
    if (row.invoice_status === 'billed' || row.invoice_status === 'paid') {
      throw new ApiError(
        400,
        `Рейс за ${formatIsoDateRu(row.work_date)} уже включён в ранее выставленный счёт`,
      );
    }
  }

  const totalAmount = sumMoneyStrings(rows.map((r) => toMoneyStr(r.client_amount)));
  if (parseMoneyToKopeks(totalAmount) <= 0) {
    throw new ApiError(400, 'Итоговая сумма счёта должна быть больше нуля');
  }

  const minDate = rows[0]?.work_date ?? input.invoice_date;
  const maxDate = rows[rows.length - 1]?.work_date ?? input.invoice_date;
  const periodLabel =
    minDate === maxDate
      ? formatIsoDateRu(minDate)
      : `${formatIsoDateRu(minDate)} – ${formatIsoDateRu(maxDate)}`;

  const description =
    input.description_override?.trim() ||
    `Развозка персонала за период ${periodLabel} (${rows.length} рейсов)`;

  const { data: recInserted, error: recErr } = await supabase
    .from('manual_receivables')
    .insert({
      organization_id: organizationId,
      counterparty_id: input.counterparty_id,
      amount: totalAmount,
      date: input.invoice_date,
      description,
      settled: false,
      created_by: actorUserId,
    })
    .select('id')
    .single();

  if (recErr || !recInserted || typeof recInserted.id !== 'string') {
    throw new ApiError(500, recErr?.message || 'Ошибка создания записи в Дебиторке');
  }

  const receivableId = recInserted.id;

  const { error: updErr } = await supabase
    .from('shuttle_logs')
    .update({
      invoice_status: 'billed',
      receivable_id: receivableId,
      counterparty_id: input.counterparty_id,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', organizationId)
    .in('id', input.log_ids);

  if (updErr) {
    throw new ApiError(500, updErr.message);
  }

  return {
    receivable_id: receivableId,
    counterparty_id: input.counterparty_id,
    counterparty_name: String(cp.name ?? ''),
    billed_runs_count: rows.length,
    total_amount: totalAmount,
    description,
  };
}

export interface UnbillShuttleLogResult {
  unbilled_count: number;
  deleted_receivable_id: string | null;
}

/**
 * Отозвать выставленный счёт по рейсу (и всем рейсам, привязанным к тому же счёту в manual_receivables).
 * Если долг в Дебиторке ещё не погашен (settled = false), запись удаляется из manual_receivables.
 * Если долг уже удалён ранее вручную, статус рейса всё равно сбрасывается на unbilled.
 */
export async function unbillShuttleLog(
  supabase: SupabaseClient,
  organizationId: string,
  logId: string,
): Promise<UnbillShuttleLogResult> {
  const { data: existingData } = await supabase
    .from('shuttle_logs')
    .select('*')
    .eq('id', logId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!existingData) {
    throw new ApiError(404, 'Запись рейса не найдена');
  }

  const existing = existingData as RawShuttleLogRow;
  if (existing.invoice_status !== 'billed' && existing.invoice_status !== 'paid') {
    return { unbilled_count: 0, deleted_receivable_id: null };
  }

  const nowIso = new Date().toISOString();
  let deletedReceivableId: string | null = null;

  if (existing.receivable_id) {
    const { data: rec } = await supabase
      .from('manual_receivables')
      .select('id, settled')
      .eq('id', existing.receivable_id)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (rec?.settled === true) {
      throw new ApiError(
        400,
        'Счёт по этому рейсу уже погашен в Дебиторке. Сначала отмените оплату в разделе «Дебиторка».',
      );
    }

    if (rec) {
      const { error: delErr } = await supabase
        .from('manual_receivables')
        .delete()
        .eq('id', existing.receivable_id)
        .eq('organization_id', organizationId)
        .eq('settled', false);

      if (delErr) {
        throw new ApiError(500, `Ошибка удаления счёта из Дебиторки: ${delErr.message}`);
      }
      deletedReceivableId = existing.receivable_id;
    }

    const { data: updatedRows, error: updErr } = await supabase
      .from('shuttle_logs')
      .update({
        invoice_status: 'unbilled',
        receivable_id: null,
        updated_at: nowIso,
      })
      .eq('organization_id', organizationId)
      .eq('receivable_id', existing.receivable_id)
      .select('id');

    if (updErr) {
      throw new ApiError(500, `Ошибка разблокировки рейсов: ${updErr.message}`);
    }

    return {
      unbilled_count: (updatedRows ?? []).length,
      deleted_receivable_id: deletedReceivableId,
    };
  }

  // receivable_id уже null (например, долг удалили ранее вручную в Дебиторке)
  const nextStatus = existing.is_internal ? 'not_billable' : 'unbilled';
  const { error: singleUpdErr } = await supabase
    .from('shuttle_logs')
    .update({
      invoice_status: nextStatus,
      receivable_id: null,
      updated_at: nowIso,
    })
    .eq('id', logId)
    .eq('organization_id', organizationId);

  if (singleUpdErr) {
    throw new ApiError(500, `Ошибка разблокировки рейса: ${singleUpdErr.message}`);
  }

  return {
    unbilled_count: 1,
    deleted_receivable_id: null,
  };
}

export interface BulkCancelShuttleLogsResult {
  cancelled_count: number;
  unbilled_receivables_count: number;
  skipped_count: number;
}

/**
 * Массовая мягкая отмена рейсов водителя за выбранный период (день или месяц).
 * Если include_billed = true — сначала безопасно отзывает неоплаченные счета в Дебиторке.
 * Рейсы с уже выплаченной ЗП или оплаченным счётом пропускаются (skipped_count).
 */
export async function bulkCancelShuttleLogs(
  supabase: SupabaseClient,
  organizationId: string,
  input: BulkCancelShuttleLogsInput,
): Promise<BulkCancelShuttleLogsResult> {
  const { data: logsData, error: fetchErr } = await supabase
    .from('shuttle_logs')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('driver_id', input.driver_id)
    .neq('lifecycle_status', 'cancelled')
    .gte('work_date', input.date_from)
    .lte('work_date', input.date_to);

  if (fetchErr) {
    throw new ApiError(500, fetchErr.message);
  }

  const rows = (logsData ?? []) as RawShuttleLogRow[];
  if (rows.length === 0) {
    return { cancelled_count: 0, unbilled_receivables_count: 0, skipped_count: 0 };
  }

  // 1. При необходимости отзываем неоплаченные счета по этим рейсам
  const unbilledReceivableIds = new Set<string>();
  const lockedReceivableIds = new Set<string>();
  const unbilledLogIds = new Set<string>();

  if (input.include_billed) {
    for (const row of rows) {
      if (row.invoice_status !== 'billed' && row.invoice_status !== 'paid') continue;
      if (row.receivable_id && unbilledReceivableIds.has(row.receivable_id)) {
        unbilledLogIds.add(row.id);
        continue;
      }
      if (row.receivable_id && lockedReceivableIds.has(row.receivable_id)) {
        continue;
      }
      try {
        const res = await unbillShuttleLog(supabase, organizationId, row.id);
        if (res.deleted_receivable_id) {
          unbilledReceivableIds.add(res.deleted_receivable_id);
        }
        unbilledLogIds.add(row.id);
      } catch {
        if (row.receivable_id) {
          lockedReceivableIds.add(row.receivable_id);
        }
      }
    }
  }

  // 2. Проверяем выплаченную ЗП одним запросом
  const txIds = rows
    .map((r) => r.payroll_transaction_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  const settledTxIds = new Set<string>();
  if (txIds.length > 0) {
    const { data: txRows } = await supabase
      .from('transactions')
      .select('id, settlement_status')
      .eq('organization_id', organizationId)
      .in('id', txIds);

    for (const t of txRows ?? []) {
      if (t.settlement_status === 'completed') {
        settledTxIds.add(String(t.id));
      }
    }
  }

  // 3. Фильтруем, какие рейсы можно мягко отменить
  const cancelLogIds: string[] = [];
  const cancelTxIds: string[] = [];
  let skippedCount = 0;

  for (const row of rows) {
    const stillBilled =
      (row.invoice_status === 'billed' || row.invoice_status === 'paid') &&
      !unbilledLogIds.has(row.id);
    const payrollSettled = Boolean(
      row.payroll_transaction_id && settledTxIds.has(row.payroll_transaction_id),
    );

    if (stillBilled || payrollSettled) {
      skippedCount += 1;
      continue;
    }

    cancelLogIds.push(row.id);
    if (row.payroll_transaction_id) {
      cancelTxIds.push(row.payroll_transaction_id);
    }
  }

  const nowIso = new Date().toISOString();

  if (cancelTxIds.length > 0) {
    const { error: txCancelErr } = await supabase
      .from('transactions')
      .update({
        lifecycle_status: 'cancelled',
        cancelled_reason: input.cancelled_reason,
        updated_at: nowIso,
      })
      .eq('organization_id', organizationId)
      .in('id', cancelTxIds);

    if (txCancelErr) {
      throw new ApiError(500, `Ошибка отмены начислений ЗП: ${txCancelErr.message}`);
    }
  }

  if (cancelLogIds.length > 0) {
    const { error: logCancelErr } = await supabase
      .from('shuttle_logs')
      .update({
        lifecycle_status: 'cancelled',
        cancelled_reason: input.cancelled_reason,
        updated_at: nowIso,
      })
      .eq('organization_id', organizationId)
      .in('id', cancelLogIds);

    if (logCancelErr) {
      throw new ApiError(500, `Ошибка отмены рейсов: ${logCancelErr.message}`);
    }
  }

  return {
    cancelled_count: cancelLogIds.length,
    unbilled_receivables_count: unbilledReceivableIds.size,
    skipped_count: skippedCount,
  };
}
