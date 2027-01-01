/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { generateWaybill4cHtml } from '@saldacargo/domain-service';
import { normalizePlate } from '../../../../document-templates/route';

function parseFuelLiters(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const normalized = String(raw).replace(',', '.').trim();
  if (!normalized) return undefined;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const isEmpty = searchParams.get('empty') === '1' || searchParams.get('empty') === 'true';
    const templateParam = searchParams.get('template')?.trim() || '';

    const supabase = createAdminClient();

    let order: any = null;
    let trip: any = null;

    if (id === 'blank' || id === 'new') {
      order = {
        id: 'blank',
        order_number: '______',
        created_at: new Date().toISOString(),
        status: 'planned',
        cargo_name: '',
      };
    } else {
      const { data: dbOrder, error } = await (supabase.from('orders') as any)
        .select(
          `
          *,
          client:counterparties!orders_client_id_fkey(*),
          vehicle:assets(*),
          driver:users!orders_assigned_driver_id_fkey(*),
          loading_point:loading_points_directory(*),
          trip:trips(*)
        `,
        )
        .eq('id', id)
        .single();

      if (error || !dbOrder) {
        return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 });
      }
      order = dbOrder;
      trip = order.trip;
    }
    let phase: 'planned' | 'departed' | 'completed' = 'planned';
    if (order.status === 'in_progress') phase = 'departed';
    else if (
      order.status === 'pending_review' ||
      order.status === 'completed' ||
      trip?.status === 'completed'
    )
      phase = 'completed';

    const odoStart = trip?.odometer_start || order.vehicle?.odometer_current || 120500;
    const odoEnd = trip?.odometer_end || (phase === 'completed' ? odoStart + 350 : undefined);

    const driverFullName = (() => {
      if (order.driver?.notes) {
        try {
          const parsed =
            typeof order.driver.notes === 'string'
              ? JSON.parse(order.driver.notes)
              : order.driver.notes;
          if (parsed?.full_name) return parsed.full_name;
        } catch {
          // ignore
        }
      }
      return order.driver?.name || 'Никифоров Д.В.';
    })();

    const normVehiclePlate = normalizePlate(order.vehicle?.reg_number);
    let vehicleTemplateFields: Record<string, string> = {};
    let explicitTemplateFields: Record<string, string> | undefined;

    if (templateParam) {
      const { data: tplPresets } = await (supabase.from('order_presets') as any)
        .select('id, title, carrier_settings, updated_at')
        .eq('is_active', true)
        .ilike('title', '[ПЛ]%')
        .order('updated_at', { ascending: false });
      const normTplParam = normalizePlate(templateParam);
      const matchedTpl = (tplPresets || []).find((p: any) => {
        if (String(p.id) === templateParam) return true;
        const rawReg = p.carrier_settings?.vehicle_reg || p.title?.replace(/^\[ПЛ\]\s*/, '').trim();
        return normalizePlate(rawReg) === normTplParam;
      });
      if (matchedTpl?.carrier_settings?.fields) {
        explicitTemplateFields = matchedTpl.carrier_settings.fields;
        vehicleTemplateFields = matchedTpl.carrier_settings.fields;
      }
    } else if (normVehiclePlate && order.id !== 'blank') {
      let presetQuery = (supabase.from('order_presets') as any)
        .select('title, carrier_settings, updated_at')
        .eq('is_active', true)
        .ilike('title', '[ПЛ]%')
        .order('updated_at', { ascending: false });
      if (order.organization_id) {
        presetQuery = presetQuery.eq('organization_id', order.organization_id);
      }
      const { data: presets } = await presetQuery;
      const matchedPreset = (presets || []).find((p: any) => {
        const rawReg = p.carrier_settings?.vehicle_reg || p.title?.replace(/^\[ПЛ\]\s*/, '').trim();
        return normalizePlate(rawReg) === normVehiclePlate;
      });
      if (matchedPreset?.carrier_settings?.fields) {
        vehicleTemplateFields = matchedPreset.carrier_settings.fields;
      }
    }

    const vehicleBrandText =
      order.vehicle?.brand_name ||
      order.vehicle?.short_name ||
      vehicleTemplateFields.vehBrand ||
      'ГАЗ 2834-LM (Валдай)';
    const isValdai = /валдай|valdai|3010|2834|33106/i.test(
      `${order.vehicle?.brand_name || ''} ${order.vehicle?.short_name || ''} ${vehicleTemplateFields.vehBrand || ''}`,
    );
    const waybillSeries = String(vehicleTemplateFields.docSeries || '').trim() || '26';
    const fuelGivenLiters = parseFuelLiters(vehicleTemplateFields.t2_fuelGiven) ?? 150;
    const fuelStartLiters =
      parseFuelLiters(vehicleTemplateFields.t2_fuelStart) ?? (isValdai ? fuelGivenLiters : 45);

    const html = generateWaybill4cHtml(
      {
        series: waybillSeries,
        number: order.waybill_number?.replace('ПЛ-', '') || String(order.order_number),
        date: order.base_doc_date || order.created_at.slice(0, 10),
        organization: {
          name: 'ИП Нигамедьянов Александр Сергеевич',
          inn: '660704814106',
          ogrnip: '321665800053976',
          okpo: '32166580',
          address: '624760, Свердловская область, г. Верхняя Салда, ул. 25 Октября, д. 11, кв. 22',
          phone: '+7 (922) 180-09-11',
        },
        vehicle: {
          brand: vehicleBrandText,
          regNumber: order.vehicle?.reg_number || 'О 188 ТА 196',
          garageNumber: order.vehicle?.garage_number || '096',
          fuelType: order.vehicle?.fuel_type || 'ДТ',
          fuelCode: '03',
          fuelNorm: order.vehicle?.fuel_norm_liters || 150,
        },
        driver: {
          fio: driverFullName,
          tabNumber: order.driver?.tab_number || '096',
          licenseSeries: order.driver?.license_series || '99 45',
          licenseNumber: order.driver?.license_number || '273350',
          licenseClass: order.driver?.license_class || 'B, C, CE',
          licenseCard: 'Стандартная',
        },
        assignment: {
          clientName: order.client?.name || 'ПАО «Корпорация ВСМПО-АВИСМА»',
          loadingAddress: order.loading_address_json?.raw || 'г. Заречный, ул. Промзона БЗСК, д 2',
          unloadingAddress:
            order.unloading_address_json?.raw || 'г. Верхняя Салда, ул. Парковая, д 1',
          cargoName: order.cargo_name || 'Металлопрокат',
          weightTons: (order.weight_gross_kg || 3100) / 1000,
          tripsCount: 1,
          distanceKm: odoEnd && odoStart ? odoEnd - odoStart : 350,
        },
        routes: (
          (order.routes_json && Array.isArray(order.routes_json) && order.routes_json.length > 0
            ? order.routes_json
            : order.raw_parser_payload?.routes && Array.isArray(order.raw_parser_payload.routes)
              ? order.raw_parser_payload.routes
              : undefined) as any[] | undefined
        )?.map((r: any) => ({
          clientName:
            r.clientName || r.client_name || order.client?.name || 'ПАО «Корпорация ВСМПО-АВИСМА»',
          arrivalTime: r.arrivalTime || r.arrival_time || '09:30',
          loadingAddress: r.loadingAddress || r.loading_address || 'г. Заречный',
          unloadingAddress: r.unloadingAddress || r.unloading_address || 'г. Верхняя Салда',
          cargoName: r.cargoName || r.cargo_name || order.cargo_name || 'Металлопрокат',
          tripsCount: Number(r.tripsCount || r.trips_count || 1),
          distanceKm: Number(r.distanceKm || r.distance_km || 350),
          weightTons:
            r.weightTons !== undefined
              ? Number(r.weightTons)
              : r.weight_gross_kg !== undefined
                ? Number(r.weight_gross_kg) / 1000
                : (order.weight_gross_kg || 3100) / 1000,
        })),
        execution: {
          phase,
          odometerStart: odoStart,
          odometerEnd: odoEnd,
          plannedDeparture: '08:00',
          plannedArrival: '18:00',
          actualDeparture:
            trip?.started_at || order.actual_loading_arrival_at || '2026-11-04T08:00:00+05:00',
          actualArrival:
            trip?.ended_at || order.actual_loading_departure_at || '2026-11-04T17:35:00+05:00',
          fuelStartLiters,
          fuelGivenLiters,
          fuelEndLiters: 65,
          fuelConsumedNorm: 135,
          fuelConsumedActual: 130,
          fuelSaved: 5,
        },
        dispatchAndControl: {
          dispatcherFio: 'Шахмаев А.О.',
          mechanicFio: 'Нигомедьянов Р.Р.',
          medicName: 'Шахмаев А.О.',
        },
        salary: {
          timePay: '1 500 ₽',
          mileagePay: '4 200 ₽',
          forwardingPay: '800 ₽',
          dailyPay: '1 000 ₽',
          totalPay: '7 500 ₽',
          calculatorFio: 'Шахмаев А.О.',
          accountantFio: 'Нигамедьянов А.С.',
        },
      },
      { isEmpty: explicitTemplateFields ? false : isEmpty, initialFields: explicitTemplateFields },
    );

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
      },
    });
  } catch (err: any) {
    console.error('Ошибка генерации Путевого листа:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
