/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedWebSession } from '@/lib/auth';
import { DEFAULT_ORGANIZATION_ID, isStrictDocCounterparty } from '@saldacargo/shared';
import { backfillStrictDocOrders } from '@/lib/orderTripSync';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');

    const supabase = createAdminClient();

    // Автосинхронизация «Сбора документов»: подтягиваем утверждённые неоплаченные заказы рейсов
    // строгих контрагентов (ВСМПО, АВИСМА, Геостройиндустрия), которых ещё нет в таблице orders
    if (!status || status === 'docs_collection') {
      await backfillStrictDocOrders(supabase);
    }
    let query = (supabase.from('orders') as any)
      .select(
        `
        *,
        client:counterparties!orders_client_id_fkey(*),
        forwarder:counterparties!orders_forwarder_id_fkey(*),
        shipper:counterparties!orders_shipper_id_fkey(*),
        consignee:counterparties!orders_consignee_id_fkey(*),
        vehicle:assets(*),
        driver:users!orders_assigned_driver_id_fkey(*),
        loading_point:loading_points_directory(*),
        trip:trips(*, trip_orders(*, counterparty:counterparties(*)))
      `,
      )
      .order('created_at', { ascending: false });

    if (status) {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const enriched = (data || []).map((o: any) => {
      let currentStatus = o.status;

      // Авто-синхронизация контрагента и статуса со связанным рейсом (trip_orders — единый источник истины)
      const allTripOrders: any[] = (o.trip?.trip_orders as any[]) || [];
      const activeTripOrders = allTripOrders.filter(
        (to: any) => to.lifecycle_status !== 'cancelled',
      );
      const targetTripOrderId = o.raw_parser_payload?.trip_order_id;
      const matchedTripOrder = targetTripOrderId
        ? allTripOrders.find((to: any) => to.id === targetTripOrderId)
        : null;

      const authoritativeTripOrder =
        (matchedTripOrder && matchedTripOrder.lifecycle_status !== 'cancelled'
          ? matchedTripOrder
          : null) || (activeTripOrders.length === 1 ? activeTripOrders[0] : null);

      const fallbackTripOrder =
        authoritativeTripOrder ||
        activeTripOrders.find((to: any) => to.counterparty_id) ||
        allTripOrders[0];

      const effectiveTripOrder = authoritativeTripOrder || (!o.client ? fallbackTripOrder : null);

      if (
        effectiveTripOrder?.counterparty &&
        effectiveTripOrder.counterparty_id &&
        o.client_id !== effectiveTripOrder.counterparty_id
      ) {
        const prevClientId = o.client_id;
        o.client = effectiveTripOrder.counterparty;
        o.client_id = effectiveTripOrder.counterparty_id;
        const clientSyncPatch: Record<string, any> = {
          client_id: effectiveTripOrder.counterparty_id,
          updated_at: new Date().toISOString(),
        };
        if (prevClientId && prevClientId !== effectiveTripOrder.counterparty_id) {
          if (o.shipper_id === prevClientId) {
            clientSyncPatch.shipper_id = effectiveTripOrder.counterparty_id;
            o.shipper_id = effectiveTripOrder.counterparty_id;
          }
          if (o.consignee_id === prevClientId) {
            clientSyncPatch.consignee_id = effectiveTripOrder.counterparty_id;
            o.consignee_id = effectiveTripOrder.counterparty_id;
          }
          if (o.loading_org_name) {
            clientSyncPatch.loading_org_name = null;
            o.loading_org_name = null;
          }
        }
        (supabase.from('orders') as any).update(clientSyncPatch).eq('id', o.id).then();
      }

      const effectiveName = o.client?.name || o.loading_org_name || '';

      // Автоматическая фоновая синхронизация со связанным рейсом (trips)
      if (o.trip) {
        if (
          o.trip.lifecycle_status === 'cancelled' ||
          (matchedTripOrder && matchedTripOrder.lifecycle_status === 'cancelled')
        ) {
          if (currentStatus !== 'cancelled') {
            currentStatus = 'cancelled';
            (supabase.from('orders') as any)
              .update({ status: 'cancelled', updated_at: new Date().toISOString() })
              .eq('id', o.id)
              .then();
          }
        } else if (o.trip.lifecycle_status === 'approved') {
          const isStrict = isStrictDocCounterparty(effectiveName);
          const targetStatus = isStrict ? 'docs_collection' : 'completed';
          const isEdoAccepted = Boolean(o.raw_parser_payload?.billing_docs?.client_accepted_edo);

          if (
            currentStatus === 'in_progress' ||
            currentStatus === 'pending_review' ||
            (currentStatus === 'completed' && isStrict && !isEdoAccepted) ||
            (currentStatus === 'docs_collection' && !isStrict && !isEdoAccepted)
          ) {
            currentStatus = targetStatus;
            (supabase.from('orders') as any)
              .update({ status: targetStatus, updated_at: new Date().toISOString() })
              .eq('id', o.id)
              .then();
          }
        } else if (o.trip.status === 'completed' && o.trip.lifecycle_status === 'draft') {
          if (currentStatus !== 'pending_review') {
            currentStatus = 'pending_review';
            (supabase.from('orders') as any)
              .update({ status: 'pending_review', updated_at: new Date().toISOString() })
              .eq('id', o.id)
              .then();
          }
        } else if (
          (o.trip.status === 'in_progress' || o.trip.lifecycle_status === 'returned') &&
          o.trip.lifecycle_status !== 'cancelled'
        ) {
          // Если рейс физически ещё выполняется, заказ обязан быть «В пути»
          if (currentStatus !== 'in_progress') {
            currentStatus = 'in_progress';
            (supabase.from('orders') as any)
              .update({ status: 'in_progress', updated_at: new Date().toISOString() })
              .eq('id', o.id)
              .then();
          }
        }
      } else if (!o.active_trip_id && o.base_doc_name?.includes('ВЫЕЗД БЕЗ ЗАЯВКИ')) {
        if (currentStatus === 'pending_review') {
          currentStatus = 'cancelled';
          (supabase.from('orders') as any)
            .update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('id', o.id)
            .then();
        }
      }

      return {
        ...o,
        status: currentStatus,
        routes_json: o.routes_json || o.raw_parser_payload?.routes || [],
        client_orders: o.raw_parser_payload?.client_orders || [],
        prevent_salda_auto_finish: Boolean(
          o.prevent_salda_auto_finish || o.raw_parser_payload?.prevent_salda_auto_finish,
        ),
        salda_transit_count: Number(
          o.salda_transit_count || o.raw_parser_payload?.salda_transit_count || 0,
        ),
        billing_docs: o.raw_parser_payload?.billing_docs || null,
      };
    });

    // Синхронизация с разделом «Ревью»: подтягиваем рейсы на ревью из trips,
    // которые созданы водителем без предварительной заявки в orders
    if (!status || status === 'pending_review') {
      const linkedTripIds = new Set(enriched.map((o: any) => o.active_trip_id).filter(Boolean));
      const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
      const { data: reviewTrips } = await (supabase.from('trips') as any)
        .select(
          `
          id, trip_number, status, lifecycle_status, started_at, ended_at, created_at,
          odometer_start, odometer_end, driver_note, admin_note, trip_type,
          asset:assets(id, short_name, reg_number),
          driver:users!trips_driver_id_fkey(id, full_name, phone),
          trip_orders(id, amount, driver_pay, description, lifecycle_status, counterparty:counterparties(id, name, inn))
        `,
        )
        .eq('status', 'completed')
        .eq('lifecycle_status', 'draft')
        .gte('created_at', sixtyDaysAgo)
        .order('created_at', { ascending: false });

      for (const t of reviewTrips || []) {
        if (linkedTripIds.has(t.id)) continue;
        const activeTo = (t.trip_orders || []).filter(
          (x: any) => x.lifecycle_status !== 'cancelled',
        );
        const totalAmount = activeTo.reduce(
          (sum: number, x: any) => sum + Number(x.amount || 0),
          0,
        );
        const firstCp = activeTo.find((x: any) => x.counterparty)?.counterparty || null;
        enriched.push({
          id: `trip-review-${t.id}`,
          order_number: t.trip_number,
          base_doc_number: String(t.trip_number || ''),
          base_doc_name: 'Рейс на ревью',
          status: 'pending_review',
          active_trip_id: t.id,
          assigned_vehicle_id: t.asset?.id || null,
          assigned_driver_id: t.driver?.id || null,
          client_id: firstCp?.id || null,
          client: firstCp,
          vehicle: t.asset || null,
          driver: t.driver || null,
          cargo_name: activeTo[0]?.description || '',
          price_without_vat: totalAmount || null,
          loading_address_json: {
            raw: t.trip_type === 'intercity' ? 'Межгород' : 'В.Салда',
            city: '',
          },
          unloading_address_json: { raw: '', city: '' },
          created_at: t.started_at || t.created_at,
          routes_json: [],
          client_orders: [],
          prevent_salda_auto_finish: false,
          salda_transit_count: 0,
          billing_docs: null,
          trip: t,
          is_trip_only_review: true,
        });
      }
    }

    return NextResponse.json({ orders: enriched });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const supabase = createAdminClient();

    let finalDocNumber = body.base_doc_number;
    if (!finalDocNumber || finalDocNumber === '1') {
      const { data: maxTrip } = await (supabase.from('trips') as any)
        .select('trip_number')
        .order('trip_number', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { data: recentOrders } = await (supabase.from('orders') as any)
        .select('base_doc_number, internal_order_number')
        .order('created_at', { ascending: false })
        .limit(50);

      let maxOrderNum = 0;
      for (const o of recentOrders || []) {
        const clean1 = String(o.base_doc_number || '')
          .replace(/^№\s*/, '')
          .replace(/^Заявка\s*№?\s*/i, '');
        const num1 = parseInt((clean1.split('/')[0] || '').trim(), 10);
        if (!isNaN(num1) && num1 > maxOrderNum && num1 < 100000) maxOrderNum = num1;

        const clean2 = String(o.internal_order_number || '')
          .replace(/^№\s*/, '')
          .replace(/^Заявка\s*№?\s*/i, '');
        const num2 = parseInt((clean2.split('/')[0] || '').trim(), 10);
        if (!isNaN(num2) && num2 > maxOrderNum && num2 < 100000) maxOrderNum = num2;
      }
      const nextNum = Math.max(maxTrip?.trip_number || 0, maxOrderNum) + 1;
      finalDocNumber = String(nextNum);
    }

    const session = await getVerifiedWebSession();
    const organizationId = session?.oid || DEFAULT_ORGANIZATION_ID;

    const insertPayload: any = {
      organization_id: organizationId,
      source_type: body.source_type || 'direct_ad',
      status:
        body.assigned_vehicle_id && body.assigned_driver_id
          ? 'assigned'
          : body.status || 'waiting_vehicle',
      base_doc_name: body.base_doc_name || 'Поручение экспедитору',
      base_doc_number: finalDocNumber,
      base_doc_date: body.base_doc_date || new Date().toISOString().slice(0, 10),
      internal_order_number: body.internal_order_number || finalDocNumber,

      client_id: body.client_id || null,
      forwarder_id: body.forwarder_id || null,
      shipper_id: body.shipper_id || body.client_id || null,
      consignee_id: body.consignee_id || body.client_id || null,
      preset_id: body.preset_id || null,

      loading_point_id: body.loading_point_id || null,
      loading_org_name: body.loading_org_name || null,
      loading_org_inn: body.loading_org_inn || null,
      loading_org_kpp: body.loading_org_kpp || null,
      loading_contact_fio: body.loading_contact_fio || null,
      loading_contact_phone: body.loading_contact_phone || null,

      cargo_name: body.cargo_name || 'Металлопрокат',
      cargo_condition: body.cargo_condition || 'без повреждений',
      packaging_type: body.packaging_type || 'палетты',
      package_code: body.package_code || '00',
      places_count: body.places_count ? Number(body.places_count) : 1,
      weight_gross_kg: body.weight_gross_kg ? Number(body.weight_gross_kg) : 0,
      weight_net_kg: body.weight_net_kg ? Number(body.weight_net_kg) : 0,
      dimensions_text: body.dimensions_text || null,
      cargo_declared_value: body.cargo_declared_value ? Number(body.cargo_declared_value) : 0,

      loading_address_json: body.loading_address_json || {},
      unloading_address_json: body.unloading_address_json || {},
      planned_loading_at: body.planned_loading_at || null,
      planned_delivery_at: body.planned_delivery_at || null,

      price_without_vat: body.price_without_vat ? Number(body.price_without_vat) : 0,
      vat_rate: body.vat_rate || 'без НДС',
      payment_terms: body.payment_terms || 'По факту доставки и оригиналов документов',

      assigned_vehicle_id: body.assigned_vehicle_id || null,
      assigned_driver_id: body.assigned_driver_id || null,

      // Сохраняем составные маршруты, мульти-заказы клиентов и флаги транзита внутри jsonb raw_parser_payload
      raw_parser_payload: {
        ...(body.raw_parser_payload || {}),
        routes: body.routes_json || body.raw_parser_payload?.routes || [],
        client_orders: body.client_orders || body.raw_parser_payload?.client_orders || [],
        prevent_salda_auto_finish: Boolean(body.prevent_salda_auto_finish),
        salda_transit_count: Number(body.salda_transit_count) || 0,
      },
    };

    if (insertPayload.assigned_vehicle_id && !insertPayload.waybill_number) {
      const year = String(new Date().getFullYear()).slice(-2);
      insertPayload.waybill_number = `ПЛ-${year}/${finalDocNumber}`;
    }

    const { data: created, error } = await (supabase.from('orders') as any)
      .insert(insertPayload)
      .select(
        `
        *,
        client:counterparties!orders_client_id_fkey(*),
        forwarder:counterparties!orders_forwarder_id_fkey(*),
        vehicle:assets(*),
        driver:users!orders_assigned_driver_id_fkey(*)
      `,
      )
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const enriched = {
      ...created,
      routes_json: created.raw_parser_payload?.routes || [],
      client_orders: created.raw_parser_payload?.client_orders || [],
      prevent_salda_auto_finish: Boolean(created.raw_parser_payload?.prevent_salda_auto_finish),
      salda_transit_count: Number(created.raw_parser_payload?.salda_transit_count || 0),
    };

    return NextResponse.json({ order: enriched });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
