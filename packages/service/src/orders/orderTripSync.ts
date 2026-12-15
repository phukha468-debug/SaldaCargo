/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  DEFAULT_ORGANIZATION_ID,
  isStrictDocCounterparty,
  resolveKnownMasterCounterpartyId,
  type OrganizationSettings,
} from '@saldacargo/shared';

export interface SyncStrictOrdersOptions {
  organizationId?: string;
  orgSettings?: OrganizationSettings;
}

export interface BackfillStrictOrdersOptions extends SyncStrictOrdersOptions {
  sinceDays?: number;
  /** Пропустить 30-секундный TTL-кэш (используется в тестах и при явном ручном запуске) */
  force?: boolean;
}

const BACKFILL_TTL_MS = 30_000;
const inFlightBackfills = new Map<
  string,
  Promise<{ syncedTrips: number; created: number; updated: number }>
>();
const lastBackfillAt = new Map<string, number>();

/** Сброс in-memory кэша/single-flight состояния backfill (для unit-тестов). */
export function resetBackfillStrictDocOrdersState(): void {
  inFlightBackfills.clear();
  lastBackfillAt.clear();
}

function isUniqueViolationError(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  if (err.code === '23505') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('duplicate key') || msg.includes('unique constraint');
}

function buildClientSyncFields(order: any, nextCpId: string | null): Record<string, any> {
  const fields: Record<string, any> = {};
  if (!nextCpId) return fields;
  fields.client_id = nextCpId;
  if (order.client_id && order.client_id !== nextCpId) {
    if (order.shipper_id === order.client_id) fields.shipper_id = nextCpId;
    if (order.consignee_id === order.client_id) fields.consignee_id = nextCpId;
    if (order.loading_org_name) fields.loading_org_name = null;
  }
  return fields;
}

export interface SyncStrictOrdersResult {
  created: number;
  updated: number;
  cancelled: number;
}

/**
 * Синхронизирует заказы рейса со статусом сбора документов (docs_collection) в таблице orders.
 *
 * Единый источник истины для Web и MiniApp:
 * если рейс утверждён (approved) и в нём есть заказы контрагентов со строгим
 * сбором документов (ВСМПО, АВИСМА, Геостройиндустрия — или паттерны из orgSettings),
 * то для КАЖДОГО такого заказа ОБЯЗАТЕЛЬНО существует заявка в таблице orders
 * со статусом 'docs_collection' (если документы ещё не приняты клиентом в ЭДО).
 */
export async function syncStrictOrdersForTrip(
  supabase: any,
  tripId: string,
  options?: SyncStrictOrdersOptions,
): Promise<SyncStrictOrdersResult> {
  const result: SyncStrictOrdersResult = { created: 0, updated: 0, cancelled: 0 };

  try {
    let tripQuery = (supabase.from('trips') as any)
      .select(
        `
        id, organization_id, trip_number, lifecycle_status, started_at, ended_at, asset_id, driver_id,
        asset:assets(id, reg_number, short_name),
        driver:users!trips_driver_id_fkey(id, name),
        trip_orders(
          id, counterparty_id, amount, payment_method, settlement_status, lifecycle_status, description,
          invoice_number, invoice_date, invoice_status,
          counterparty:counterparties(id, name, is_legal_entity)
        )
      `,
      )
      .eq('id', tripId);

    if (options?.organizationId) {
      tripQuery = tripQuery.eq('organization_id', options.organizationId);
    }

    const { data: trip, error: tripErr } = await tripQuery.maybeSingle();

    if (tripErr || !trip || trip.lifecycle_status !== 'approved') return result;

    const orgId: string | undefined = trip.organization_id || options?.organizationId;

    const validTripOrders = ((trip.trip_orders as any[]) || []).filter(
      (to: any) =>
        to.lifecycle_status !== 'cancelled' &&
        to.counterparty_id &&
        isStrictDocCounterparty(to.counterparty?.name, options?.orgSettings),
    );

    let existingQuery = (supabase.from('orders') as any).select('*').eq('active_trip_id', tripId);
    if (orgId) {
      existingQuery = existingQuery.eq('organization_id', orgId);
    }

    const { data: existingByTrip, error: ordersErr } = await existingQuery;

    if (ordersErr) {
      console.error('Ошибка выборки существующих заявок для рейса:', ordersErr.message);
      return result;
    }

    // Дополнительно ищем уже привязанные по trip_order_id заявки (даже если active_trip_id
    // указывает на другой рейс), чтобы не плодить дубли уже существующих/закрытых заявок.
    const existingById = new Map<string, any>();
    for (const o of existingByTrip || []) {
      existingById.set(String(o.id), o);
    }

    if (validTripOrders.length > 0) {
      const validToIdList = validTripOrders.map((to: any) => String(to.id));
      let byToQuery = (supabase.from('orders') as any)
        .select('*')
        .in('raw_parser_payload->>trip_order_id', validToIdList)
        .neq('status', 'cancelled');
      if (orgId) {
        byToQuery = byToQuery.eq('organization_id', orgId);
      }
      const { data: existingByTo } = await byToQuery;
      for (const o of existingByTo || []) {
        existingById.set(String(o.id), o);
      }
    }

    const existingOrders = Array.from(existingById.values());

    const assignedOrderIds = new Set<string>();
    const validTripOrderIds = new Set<string>(validTripOrders.map((to: any) => to.id));

    for (const to of validTripOrders) {
      const cpName = to.counterparty?.name || '';
      const cpId = resolveKnownMasterCounterpartyId(cpName) || to.counterparty_id;

      // Ищем привязанную заявку:
      // 1. По точному trip_order_id в raw_parser_payload
      let match = (existingOrders || []).find(
        (o: any) =>
          o.status !== 'cancelled' &&
          !assignedOrderIds.has(o.id) &&
          o.raw_parser_payload?.trip_order_id === to.id,
      );

      // 2. Либо по совпадению client_id (только для заявок без привязки к другому trip_order_id)
      if (!match) {
        match = (existingOrders || []).find(
          (o: any) =>
            o.status !== 'cancelled' &&
            !assignedOrderIds.has(o.id) &&
            !o.raw_parser_payload?.trip_order_id &&
            (o.client_id === cpId || o.client_id === to.counterparty_id),
        );
      }

      // 3. Либо по текстовому совпадению в loading_org_name, если client_id был null
      if (!match) {
        match = (existingOrders || []).find(
          (o: any) =>
            o.status !== 'cancelled' &&
            !assignedOrderIds.has(o.id) &&
            !o.raw_parser_payload?.trip_order_id &&
            !o.client_id &&
            o.loading_org_name &&
            isStrictDocCounterparty(o.loading_org_name, options?.orgSettings) &&
            (o.loading_org_name.toLowerCase().includes('геострой') ===
              cpName.toLowerCase().includes('геострой') ||
              o.loading_org_name.toLowerCase().includes('всмпо') ===
                cpName.toLowerCase().includes('всмпо') ||
              o.loading_org_name.toLowerCase().includes('ависма') ===
                cpName.toLowerCase().includes('ависма')),
        );
      }

      // 4. Либо автопилотная заявка «ВЫЕЗД БЕЗ ЗАЯВКИ» на этом же рейсе без заполненного client_id,
      // чтобы не создавать дубль без маршрута при утверждении рейса.
      if (!match) {
        match = (existingOrders || []).find(
          (o: any) =>
            o.status !== 'cancelled' &&
            !assignedOrderIds.has(o.id) &&
            o.active_trip_id === tripId &&
            !o.raw_parser_payload?.trip_order_id &&
            !o.client_id &&
            (Boolean(o.raw_parser_payload?.autopilot_v2) ||
              String(o.base_doc_name || '').includes('ВЫЕЗД БЕЗ ЗАЯВКИ')),
        );
      }

      if (match) {
        assignedOrderIds.add(match.id);
        const payload = match.raw_parser_payload || {};
        const billingDocs = payload.billing_docs || {};
        const isAccepted = Boolean(
          billingDocs.client_accepted_edo || billingDocs.status === 'accepted',
        );

        const updatedPayload = {
          ...payload,
          trip_order_id: to.id,
          billing_docs: {
            ...billingDocs,
            waybill_type: billingDocs.waybill_type || 'paper',
            status: isAccepted ? 'accepted' : 'in_progress',
            invoice_issued: Boolean(to.invoice_number || billingDocs.invoice_issued),
            invoice_number: to.invoice_number || billingDocs.invoice_number || null,
            invoice_date: to.invoice_date || billingDocs.invoice_date || null,
            tn_driver_delivered: Boolean(billingDocs.tn_driver_delivered),
            etrn_signed_edo: Boolean(billingDocs.etrn_signed_edo),
            epe_received_edo: Boolean(billingDocs.epe_received_edo),
            docs_sent_edo: Boolean(billingDocs.docs_sent_edo),
            client_accepted_edo: isAccepted,
          },
        };

        const updateFields: Record<string, any> = {
          ...buildClientSyncFields(match, cpId),
          status: isAccepted ? 'completed' : 'docs_collection',
          price_without_vat: Number(to.amount) || match.price_without_vat,
          assigned_vehicle_id: trip.asset_id || match.assigned_vehicle_id,
          assigned_driver_id: trip.driver_id || match.assigned_driver_id,
          raw_parser_payload: updatedPayload,
          updated_at: new Date().toISOString(),
        };

        const { error: updateErr } = await (supabase.from('orders') as any)
          .update(updateFields)
          .eq('id', match.id);

        if (!updateErr) {
          result.updated += 1;
        } else {
          console.error('Ошибка обновления заявки docs_collection для рейса:', updateErr.message);
        }
      } else {
        // Создаем новую заявку под этот заказ рейса со статусом 'docs_collection'
        const finalDocNumber = String(trip.trip_number || 'б/н');
        const tripDate = trip.started_at
          ? String(trip.started_at).slice(0, 10)
          : new Date().toISOString().slice(0, 10);

        const newOrderPayload: Record<string, any> = {
          organization_id: orgId || DEFAULT_ORGANIZATION_ID,
          source_type: 'direct_ad',
          status: 'docs_collection',
          base_doc_name: 'Поручение экспедитору',
          base_doc_number: finalDocNumber,
          base_doc_date: tripDate,
          internal_order_number: finalDocNumber,
          client_id: cpId,
          shipper_id: cpId,
          consignee_id: cpId,
          cargo_name: to.description || 'Металлопрокат / продукция',
          cargo_condition: 'без повреждений',
          packaging_type: 'паллеты',
          package_code: '00',
          places_count: 1,
          weight_gross_kg: 0,
          weight_net_kg: 0,
          cargo_declared_value: 0,
          loading_address_json: {},
          unloading_address_json: {},
          price_without_vat: Number(to.amount) || 0,
          vat_rate: 'без НДС',
          payment_terms: 'Безналичный расчет (Дебиторская задолженность)',
          assigned_vehicle_id: trip.asset_id || null,
          assigned_driver_id: trip.driver_id || null,
          active_trip_id: trip.id,
          raw_parser_payload: {
            trip_order_id: to.id,
            auto_synced_from_trip: true,
            billing_docs: {
              waybill_type: 'paper',
              status: 'in_progress',
              invoice_issued: Boolean(to.invoice_number),
              invoice_number: to.invoice_number || null,
              invoice_date: to.invoice_date || null,
              tn_driver_delivered: false,
              etrn_signed_edo: false,
              epe_received_edo: false,
              docs_sent_edo: false,
              client_accepted_edo: false,
            },
          },
        };

        const { data: inserted, error: insertErr } = await (supabase.from('orders') as any)
          .insert(newOrderPayload)
          .select('id')
          .single();

        if (inserted?.id) {
          assignedOrderIds.add(inserted.id);
          result.created += 1;
        } else if (isUniqueViolationError(insertErr)) {
          // Идемпотентность при гонке параллельных запросов: другой запрос уже создал заявку
          // с этим trip_order_id (уникальный индекс idx_orders_unique_active_trip_order_id).
          continue;
        } else if (insertErr) {
          console.error('Ошибка создания заявки docs_collection для рейса:', insertErr.message);
        }
      }
    }

    // Если в рейсе удалили trip_order строгого контрагента или сменили клиента на нестрогого,
    // синхронизируем оставшиеся заявки (как с trip_order_id, так и привязанные только по active_trip_id):
    // обновляем клиента/сумму/ТС/водителя и переводим docs_collection -> completed (или cancelled).
    const activeTripOrders = ((trip.trip_orders as any[]) || []).filter(
      (to: any) => to.lifecycle_status !== 'cancelled',
    );
    const nonStrictTripOrders = activeTripOrders.filter((to: any) => !validTripOrderIds.has(to.id));

    for (const o of existingOrders || []) {
      if (assignedOrderIds.has(o.id) || o.status === 'cancelled') continue;

      const linkedToId = o.raw_parser_payload?.trip_order_id;
      const isEdoAccepted = Boolean(
        o.raw_parser_payload?.billing_docs?.client_accepted_edo ||
        o.raw_parser_payload?.billing_docs?.status === 'accepted',
      );

      if (linkedToId && !validTripOrderIds.has(linkedToId)) {
        const linkedTo = activeTripOrders.find((to: any) => to.id === linkedToId);

        if (linkedTo) {
          const nextCpId = linkedTo.counterparty_id
            ? resolveKnownMasterCounterpartyId(linkedTo.counterparty?.name || '') ||
              linkedTo.counterparty_id
            : null;
          const nextPrice =
            linkedTo.amount !== null && linkedTo.amount !== undefined && Number(linkedTo.amount) > 0
              ? Number(linkedTo.amount)
              : o.price_without_vat;
          const nextVehicleId = trip.asset_id || o.assigned_vehicle_id;
          const nextDriverId = trip.driver_id || o.assigned_driver_id;
          const shouldCompleteFromDocs = o.status === 'docs_collection' && !isEdoAccepted;
          const hasDataDrift =
            (nextCpId && o.client_id !== nextCpId) ||
            (nextPrice !== undefined && Number(o.price_without_vat || 0) !== Number(nextPrice)) ||
            (nextVehicleId && o.assigned_vehicle_id !== nextVehicleId) ||
            (nextDriverId && o.assigned_driver_id !== nextDriverId);

          if (shouldCompleteFromDocs || hasDataDrift) {
            const cleanupUpdate: Record<string, any> = {
              ...buildClientSyncFields(o, nextCpId),
              price_without_vat: nextPrice,
              assigned_vehicle_id: nextVehicleId,
              assigned_driver_id: nextDriverId,
              updated_at: new Date().toISOString(),
            };
            if (shouldCompleteFromDocs) {
              cleanupUpdate.status = 'completed';
            }

            const { error: cleanupErr } = await (supabase.from('orders') as any)
              .update(cleanupUpdate)
              .eq('id', o.id);
            if (!cleanupErr) {
              if (shouldCompleteFromDocs) {
                result.cancelled += 1;
              } else {
                result.updated += 1;
              }
            }
          }
        } else if (o.status === 'docs_collection' && !isEdoAccepted) {
          const { error: cleanupErr } = await (supabase.from('orders') as any)
            .update({
              status: 'cancelled',
              updated_at: new Date().toISOString(),
            })
            .eq('id', o.id);
          if (!cleanupErr) {
            result.cancelled += 1;
          }
        }
      } else if (
        !linkedToId &&
        o.active_trip_id === tripId &&
        o.status === 'docs_collection' &&
        !isEdoAccepted
      ) {
        // Легаси/автопилотная заявка в docs_collection без trip_order_id, для которой в рейсе
        // больше нет соответствующего строгого заказа (например, клиента сменили на нестрогого).
        const fallbackTo =
          activeTripOrders.length === 1
            ? activeTripOrders[0]
            : nonStrictTripOrders.length === 1
              ? nonStrictTripOrders[0]
              : nonStrictTripOrders[0] || null;

        if (fallbackTo) {
          const nextCpId = fallbackTo.counterparty_id
            ? resolveKnownMasterCounterpartyId(fallbackTo.counterparty?.name || '') ||
              fallbackTo.counterparty_id
            : null;
          const cleanupUpdate: Record<string, any> = {
            ...buildClientSyncFields(o, nextCpId),
            status: 'completed',
            price_without_vat:
              fallbackTo.amount !== null &&
              fallbackTo.amount !== undefined &&
              Number(fallbackTo.amount) > 0
                ? Number(fallbackTo.amount)
                : o.price_without_vat,
            assigned_vehicle_id: trip.asset_id || o.assigned_vehicle_id,
            assigned_driver_id: trip.driver_id || o.assigned_driver_id,
            updated_at: new Date().toISOString(),
          };
          if (activeTripOrders.length === 1) {
            cleanupUpdate.raw_parser_payload = {
              ...(o.raw_parser_payload || {}),
              trip_order_id: fallbackTo.id,
            };
          }

          const { error: cleanupErr } = await (supabase.from('orders') as any)
            .update(cleanupUpdate)
            .eq('id', o.id);
          if (!cleanupErr) {
            result.cancelled += 1;
          }
        } else if (activeTripOrders.length === 0) {
          const { error: cleanupErr } = await (supabase.from('orders') as any)
            .update({
              status: 'cancelled',
              updated_at: new Date().toISOString(),
            })
            .eq('id', o.id);
          if (!cleanupErr) {
            result.cancelled += 1;
          }
        }
      }
    }
  } catch (err: any) {
    console.error('Ошибка в syncStrictOrdersForTrip:', err?.message || err);
  }

  return result;
}

/**
 * Универсальная синхронизация заявок в таблице orders с данными рейса (trips + trip_orders).
 * Работает для рейсов в ЛЮБОМ статусе (draft, returned, approved):
 * - Для approved рейсов делегирует в syncStrictOrdersForTrip (полная синхронизация «Сбора документов» и архива).
 * - Для draft/returned рейсов синхронизирует client_id, сумму, ТС и водителя в существующих связанных заявках.
 */
export async function syncOrdersWithTrip(
  supabase: any,
  tripId: string,
  options?: SyncStrictOrdersOptions,
): Promise<SyncStrictOrdersResult> {
  const result: SyncStrictOrdersResult = { created: 0, updated: 0, cancelled: 0 };

  try {
    let tripQuery = (supabase.from('trips') as any)
      .select(
        `
        id, organization_id, lifecycle_status, asset_id, driver_id,
        trip_orders(
          id, counterparty_id, amount, lifecycle_status,
          counterparty:counterparties(id, name)
        )
      `,
      )
      .eq('id', tripId);

    if (options?.organizationId) {
      tripQuery = tripQuery.eq('organization_id', options.organizationId);
    }

    const { data: trip, error: tripErr } = await tripQuery.maybeSingle();
    if (tripErr || !trip) return result;

    if (trip.lifecycle_status === 'approved') {
      return syncStrictOrdersForTrip(supabase, tripId, options);
    }

    if (trip.lifecycle_status === 'cancelled') {
      return result;
    }

    const orgId: string | undefined = trip.organization_id || options?.organizationId;
    const activeTripOrders = ((trip.trip_orders as any[]) || []).filter(
      (to: any) => to.lifecycle_status !== 'cancelled',
    );

    let ordersQuery = (supabase.from('orders') as any)
      .select('*')
      .eq('active_trip_id', tripId)
      .neq('status', 'cancelled');
    if (orgId) {
      ordersQuery = ordersQuery.eq('organization_id', orgId);
    }

    const { data: linkedOrders, error: ordersErr } = await ordersQuery;
    if (ordersErr || !linkedOrders?.length) return result;

    for (const o of linkedOrders) {
      const linkedToId = o.raw_parser_payload?.trip_order_id;
      const matchedTo = linkedToId
        ? activeTripOrders.find((to: any) => to.id === linkedToId)
        : activeTripOrders.length === 1
          ? activeTripOrders[0]
          : activeTripOrders.find((to: any) => to.counterparty_id) || null;

      if (!matchedTo) continue;

      const nextCpId = matchedTo.counterparty_id
        ? resolveKnownMasterCounterpartyId(matchedTo.counterparty?.name || '') ||
          matchedTo.counterparty_id
        : null;
      const nextPrice =
        matchedTo.amount !== null && matchedTo.amount !== undefined && Number(matchedTo.amount) > 0
          ? Number(matchedTo.amount)
          : o.price_without_vat;
      const nextVehicleId = trip.asset_id || o.assigned_vehicle_id;
      const nextDriverId = trip.driver_id || o.assigned_driver_id;

      const hasChange =
        (nextCpId && o.client_id !== nextCpId) ||
        (nextPrice !== undefined && Number(o.price_without_vat || 0) !== Number(nextPrice)) ||
        (nextVehicleId && o.assigned_vehicle_id !== nextVehicleId) ||
        (nextDriverId && o.assigned_driver_id !== nextDriverId);

      if (!hasChange) continue;

      const updateFields: Record<string, any> = {
        ...buildClientSyncFields(o, nextCpId),
        price_without_vat: nextPrice,
        assigned_vehicle_id: nextVehicleId,
        assigned_driver_id: nextDriverId,
        updated_at: new Date().toISOString(),
      };

      const { error: updErr } = await (supabase.from('orders') as any)
        .update(updateFields)
        .eq('id', o.id);

      if (!updErr) {
        result.updated += 1;
      }
    }
  } catch (err: any) {
    console.error('Ошибка в syncOrdersWithTrip:', err?.message || err);
  }

  return result;
}

/**
 * Автоподтягивание недостающих заявок в «Сбор документов» (docs_collection)
 * для всех утверждённых заказов рейсов строгих контрагентов, которых ещё нет в таблице orders.
 *
 * Закрывает разрыв для старых рейсов, рейсов утверждённых через MiniApp,
 * и рейсов, в которые заказы добавлялись/редактировались после утверждения.
 */
export async function backfillStrictDocOrders(
  supabase: any,
  options?: BackfillStrictOrdersOptions,
): Promise<{ syncedTrips: number; created: number; updated: number }> {
  const cacheKey = options?.organizationId || '__all__';

  // Single-flight: если backfill для этой организации уже выполняется в параллельном запросе,
  // возвращаем его Promise вместо запуска дублирующего прохода.
  const existingInFlight = inFlightBackfills.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  // Короткий TTL: защищает от лишней нагрузки и гонок при 10-секундном polling'е GET /api/orders.
  const lastRun = lastBackfillAt.get(cacheKey) || 0;
  if (!options?.force && Date.now() - lastRun < BACKFILL_TTL_MS) {
    return { syncedTrips: 0, created: 0, updated: 0 };
  }

  const runPromise = (async () => {
    const summary = { syncedTrips: 0, created: 0, updated: 0 };

    try {
      let toQuery = (supabase.from('trip_orders') as any)
        .select(
          `
          id, trip_id, organization_id, settlement_status, lifecycle_status,
          counterparty:counterparties(id, name),
          trip:trips!inner(id, lifecycle_status, started_at)
        `,
        )
        .eq('lifecycle_status', 'approved')
        .eq('trip.lifecycle_status', 'approved')
        .eq('settlement_status', 'pending');

      if (options?.organizationId) {
        toQuery = toQuery.eq('organization_id', options.organizationId);
      }

      const { data: pendingTripOrders, error: toErr } = await toQuery;
      if (toErr) return summary;

      const tripsNeedingSync = new Set<string>();

      const strictTripOrders = (pendingTripOrders || []).filter(
        (to: any) =>
          to.trip_id &&
          to.counterparty?.name &&
          isStrictDocCounterparty(to.counterparty.name, options?.orgSettings),
      );

      if (strictTripOrders.length > 0) {
        const tripIds = Array.from(new Set(strictTripOrders.map((to: any) => String(to.trip_id))));
        const strictTripOrderIds = Array.from(
          new Set(strictTripOrders.map((to: any) => String(to.id))),
        );

        let ordQuery = (supabase.from('orders') as any)
          .select('id, active_trip_id, status, raw_parser_payload')
          .in('active_trip_id', tripIds)
          .neq('status', 'cancelled');

        if (options?.organizationId) {
          ordQuery = ordQuery.eq('organization_id', options.organizationId);
        }

        const { data: existingByTrip } = await ordQuery;

        // Дополнительно проверяем покрытие по trip_order_id независимо от active_trip_id
        let ordByToQuery = (supabase.from('orders') as any)
          .select('id, active_trip_id, status, raw_parser_payload')
          .in('raw_parser_payload->>trip_order_id', strictTripOrderIds)
          .neq('status', 'cancelled');

        if (options?.organizationId) {
          ordByToQuery = ordByToQuery.eq('organization_id', options.organizationId);
        }

        const { data: existingByTo } = await ordByToQuery;

        const existingMap = new Map<string, any>();
        for (const o of existingByTrip || []) {
          existingMap.set(String(o.id), o);
        }
        for (const o of existingByTo || []) {
          existingMap.set(String(o.id), o);
        }
        const existingOrders = Array.from(existingMap.values());

        // Для каждого trip_id проверяем, покрыты ли все его strict trip_orders заявками в orders
        const coveredByTripOrderId = new Set<string>();
        const orderCountByTripId = new Map<string, number>();

        for (const o of existingOrders) {
          const linkedToId = o.raw_parser_payload?.trip_order_id;
          if (linkedToId) {
            coveredByTripOrderId.add(String(linkedToId));
          }
          if (o.active_trip_id) {
            const key = String(o.active_trip_id);
            orderCountByTripId.set(key, (orderCountByTripId.get(key) || 0) + 1);
          }
        }

        const strictCountByTripId = new Map<string, number>();
        for (const to of strictTripOrders) {
          const tid = String(to.trip_id);
          strictCountByTripId.set(tid, (strictCountByTripId.get(tid) || 0) + 1);
        }

        for (const to of strictTripOrders) {
          const tid = String(to.trip_id);
          const hasExactLink = coveredByTripOrderId.has(String(to.id));
          const existingCount = orderCountByTripId.get(tid) || 0;
          const requiredCount = strictCountByTripId.get(tid) || 0;

          if (!hasExactLink && existingCount < requiredCount) {
            tripsNeedingSync.add(tid);
          }
        }
      }

      // Drift-check: проверяем существующие заявки в docs_collection на расхождение с trip_orders/trips
      // (например, если клиента или сумму исправили напрямую в БД или через другой модуль).
      let docsOrdersQuery = (supabase.from('orders') as any)
        .select(
          `
          id, active_trip_id, client_id, price_without_vat, assigned_vehicle_id, assigned_driver_id,
          status, raw_parser_payload,
          trip:trips(
            id, lifecycle_status, asset_id, driver_id,
            trip_orders(id, counterparty_id, amount, lifecycle_status, counterparty:counterparties(id, name))
          )
        `,
        )
        .eq('status', 'docs_collection');

      if (options?.organizationId) {
        docsOrdersQuery = docsOrdersQuery.eq('organization_id', options.organizationId);
      }

      const { data: docsOrders } = await docsOrdersQuery;

      for (const ord of docsOrders || []) {
        if (!ord.active_trip_id || !ord.trip || ord.trip.lifecycle_status !== 'approved') continue;
        const isEdoAccepted = Boolean(
          ord.raw_parser_payload?.billing_docs?.client_accepted_edo ||
          ord.raw_parser_payload?.billing_docs?.status === 'accepted',
        );
        if (isEdoAccepted) continue;

        const allTripOrders: any[] = ord.trip.trip_orders || [];
        const activeTos = allTripOrders.filter((to: any) => to.lifecycle_status !== 'cancelled');
        const linkedToId = ord.raw_parser_payload?.trip_order_id;
        const matchedTo = linkedToId
          ? allTripOrders.find((to: any) => to.id === linkedToId)
          : activeTos.length === 1
            ? activeTos[0]
            : activeTos.find((to: any) => to.counterparty_id === ord.client_id) || null;

        if (!matchedTo || matchedTo.lifecycle_status === 'cancelled') {
          tripsNeedingSync.add(String(ord.active_trip_id));
          continue;
        }

        const expectedCpId = matchedTo.counterparty_id
          ? resolveKnownMasterCounterpartyId(matchedTo.counterparty?.name || '') ||
            matchedTo.counterparty_id
          : null;
        const stillStrict = isStrictDocCounterparty(
          matchedTo.counterparty?.name,
          options?.orgSettings,
        );
        const expectedPrice =
          matchedTo.amount !== null && matchedTo.amount !== undefined
            ? Number(matchedTo.amount)
            : null;

        const hasDrift =
          !stillStrict ||
          (expectedCpId && ord.client_id !== expectedCpId) ||
          (expectedPrice !== null &&
            expectedPrice > 0 &&
            Number(ord.price_without_vat || 0) !== expectedPrice) ||
          (ord.trip.asset_id && ord.assigned_vehicle_id !== ord.trip.asset_id) ||
          (ord.trip.driver_id && ord.assigned_driver_id !== ord.trip.driver_id);

        if (hasDrift) {
          tripsNeedingSync.add(String(ord.active_trip_id));
        }
      }

      for (const tid of tripsNeedingSync) {
        const res = await syncStrictOrdersForTrip(supabase, tid, {
          organizationId: options?.organizationId,
          orgSettings: options?.orgSettings,
        });
        summary.syncedTrips += 1;
        summary.created += res.created;
        summary.updated += res.updated + res.cancelled;
      }

      lastBackfillAt.set(cacheKey, Date.now());
    } catch (err: any) {
      console.error('Ошибка в backfillStrictDocOrders:', err?.message || err);
    } finally {
      inFlightBackfills.delete(cacheKey);
    }

    return summary;
  })();

  inFlightBackfills.set(cacheKey, runPromise);
  return runPromise;
}

/**
 * Синхронизирует выставленный в Дебиторке номер/дату счёта обратно в таблицу orders
 * (raw_parser_payload.billing_docs), чтобы «Сбор документов» сразу видел выставленный счёт.
 */
export async function syncInvoiceToOrder(
  supabase: any,
  tripOrderId: string,
  invoice: {
    invoice_number: string;
    invoice_date: string;
    trip_id?: string | null;
    counterparty_id?: string | null;
    organization_id?: string | null;
  },
): Promise<boolean> {
  try {
    // 1. Сначала ищем точное совпадение по raw_parser_payload->>trip_order_id
    let query = (supabase.from('orders') as any)
      .select('id, raw_parser_payload')
      .eq('raw_parser_payload->>trip_order_id', tripOrderId)
      .neq('status', 'cancelled');

    if (invoice.organization_id) {
      query = query.eq('organization_id', invoice.organization_id);
    }

    let { data: matchedOrders } = await query;

    // 2. Fallback: если привязки по trip_order_id ещё нет, ищем по active_trip_id + client_id
    if ((!matchedOrders || matchedOrders.length === 0) && invoice.trip_id) {
      let fallbackQuery = (supabase.from('orders') as any)
        .select('id, raw_parser_payload')
        .eq('active_trip_id', invoice.trip_id)
        .neq('status', 'cancelled');

      if (invoice.counterparty_id) {
        fallbackQuery = fallbackQuery.eq('client_id', invoice.counterparty_id);
      }
      if (invoice.organization_id) {
        fallbackQuery = fallbackQuery.eq('organization_id', invoice.organization_id);
      }

      const { data: fallbackOrders } = await fallbackQuery.limit(1);
      matchedOrders = fallbackOrders;
    }

    if (!matchedOrders || matchedOrders.length === 0) return false;

    const now = new Date().toISOString();
    for (const ord of matchedOrders) {
      const payload = ord.raw_parser_payload || {};
      const billingDocs = payload.billing_docs || {};
      const updatedPayload = {
        ...payload,
        trip_order_id: payload.trip_order_id || tripOrderId,
        billing_docs: {
          ...billingDocs,
          invoice_issued: true,
          invoice_number: invoice.invoice_number,
          invoice_date: invoice.invoice_date,
        },
      };

      await (supabase.from('orders') as any)
        .update({
          raw_parser_payload: updatedPayload,
          updated_at: now,
        })
        .eq('id', ord.id);
    }

    return true;
  } catch (err: any) {
    console.error('Ошибка в syncInvoiceToOrder:', err?.message || err);
    return false;
  }
}
