import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  renderCombinedGarageOrderHtml,
  type CombinedGarageOrderItem,
  type CombinedGarageOrderPart,
  type CombinedGarageOrderWork,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const printCombinedQuerySchema = z.object({
  ids: z
    .string()
    .min(1, 'Укажите хотя бы один заказ-наряд')
    .transform((raw) =>
      Array.from(
        new Set(
          raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ),
    )
    .refine((arr) => arr.length >= 1 && arr.length <= 30, {
      message: 'Можно объединить от 1 до 30 заказ-нарядов',
    })
    .refine((arr) => arr.every((id) => UUID_RE.test(id)), {
      message: 'Некорректный формат идентификатора заказ-наряда',
    }),
  doc: z.enum(['works', 'agreement', 'parts']).default('works'),
  clientName: z.string().max(200).optional(),
  vehicle: z.string().max(200).optional(),
  clientPhone: z.string().max(60).optional(),
});

interface RawWorkRow {
  id: string;
  status: string;
  quantity: number | null;
  norm_minutes: number | null;
  actual_minutes: number | null;
  price_client: string | null;
  work_description: string | null;
  custom_work_name: string | null;
  mechanic_id: string | null;
  second_mechanic_id: string | null;
  work_catalog: { name: string } | null;
}

interface RawOrderRow {
  id: string;
  order_number: number;
  created_at: string;
  machine_type: string;
  problem_description: string | null;
  admin_note: string | null;
  mechanic_note: string | null;
  odometer_start: number | null;
  odometer_end: number | null;
  client_name: string | null;
  client_phone: string | null;
  client_vehicle_brand: string | null;
  client_vehicle_model: string | null;
  client_vehicle_reg: string | null;
  asset: { short_name: string; reg_number: string } | null;
  mechanic: { name: string } | null;
  second_mechanic: { name: string } | null;
  works: RawWorkRow[] | null;
  parts: CombinedGarageOrderPart[] | null;
}

interface StoSettingsRow {
  hourly_rate: string | null;
  hourly_rate_own: string | null;
  company_name: string | null;
  company_address: string | null;
  company_phone: string | null;
}

interface UserNameRow {
  id: string;
  name: string;
}

export const GET = createWebApiHandler(
  {
    routeName: 'GET /api/garage/orders/print-combined',
    requireAuth: true,
    requiredModule: 'garage',
    querySchema: printCombinedQuerySchema,
  },
  async ({ auth, query }) => {
    const supabase = createAdminClient();

    const { data: rawOrders, error } = await supabase
      .from('service_orders')
      .select(
        `
        id, order_number, created_at, machine_type,
        problem_description, admin_note, mechanic_note,
        odometer_start, odometer_end,
        client_name, client_phone, client_vehicle_brand, client_vehicle_model, client_vehicle_reg,
        asset:assets(short_name, reg_number),
        mechanic:users!service_orders_assigned_mechanic_id_fkey(name),
        second_mechanic:users!service_orders_second_mechanic_id_fkey(name),
        works:service_order_works(
          id, status, quantity, norm_minutes, actual_minutes, price_client,
          work_description, custom_work_name, mechanic_id, second_mechanic_id,
          work_catalog:work_catalog(name)
        ),
        parts:service_order_parts(
          id, quantity, unit_price, client_price, custom_part_name, unit,
          part:parts(name, unit)
        )
      `,
      )
      .eq('organization_id', auth.organizationId)
      .in('id', query.ids);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const ordersList = (rawOrders ?? []) as unknown as RawOrderRow[];
    if (ordersList.length === 0) {
      return NextResponse.json({ error: 'Заказ-наряды не найдены' }, { status: 404 });
    }

    // Подгружаем имена механиков, назначенных на отдельные работы
    const workMechanicIds = new Set<string>();
    for (const o of ordersList) {
      for (const w of o.works ?? []) {
        if (w.mechanic_id) workMechanicIds.add(w.mechanic_id);
        if (w.second_mechanic_id) workMechanicIds.add(w.second_mechanic_id);
      }
    }

    const userNameMap = new Map<string, string>();
    if (workMechanicIds.size > 0) {
      const { data: usersData } = await supabase
        .from('users')
        .select('id, name')
        .eq('organization_id', auth.organizationId)
        .in('id', Array.from(workMechanicIds));
      for (const u of (usersData ?? []) as unknown as UserNameRow[]) {
        userNameMap.set(u.id, u.name);
      }
    }

    const normalizedOrders: CombinedGarageOrderItem[] = ordersList.map((o) => {
      const works: CombinedGarageOrderWork[] = (o.works ?? []).map((w) => ({
        id: w.id,
        status: w.status,
        quantity: w.quantity,
        norm_minutes: w.norm_minutes,
        actual_minutes: w.actual_minutes,
        price_client: w.price_client,
        work_description: w.work_description,
        custom_work_name: w.custom_work_name,
        work_catalog: w.work_catalog,
        mechanic_name: w.mechanic_id ? (userNameMap.get(w.mechanic_id) ?? null) : null,
        second_mechanic_name: w.second_mechanic_id
          ? (userNameMap.get(w.second_mechanic_id) ?? null)
          : null,
      }));

      return {
        id: o.id,
        order_number: o.order_number,
        created_at: o.created_at,
        machine_type: o.machine_type,
        problem_description: o.problem_description,
        admin_note: o.admin_note,
        mechanic_note: o.mechanic_note,
        odometer_start: o.odometer_start,
        odometer_end: o.odometer_end,
        client_name: o.client_name,
        client_phone: o.client_phone,
        client_vehicle_brand: o.client_vehicle_brand,
        client_vehicle_model: o.client_vehicle_model,
        client_vehicle_reg: o.client_vehicle_reg,
        asset: o.asset,
        mechanic: o.mechanic,
        second_mechanic: o.second_mechanic,
        works,
        parts: o.parts ?? [],
      };
    });

    const { data: stoData } = await supabase
      .from('sto_settings')
      .select('hourly_rate, hourly_rate_own, company_name, company_address, company_phone')
      .eq('organization_id', auth.organizationId)
      .limit(1)
      .maybeSingle();

    const sto = stoData as unknown as StoSettingsRow | null;
    const hourlyRate = Number.parseFloat(sto?.hourly_rate ?? '2000') || 2000;
    const hourlyRateOwn = Number.parseFloat(sto?.hourly_rate_own ?? '1600') || 1600;

    const html = renderCombinedGarageOrderHtml({
      orders: normalizedOrders,
      doc: query.doc,
      settings: {
        hourlyRate,
        hourlyRateOwn,
        companyName: sto?.company_name || auth.organizationName || 'СТО',
        companyAddress: sto?.company_address || '',
        companyPhone: sto?.company_phone || '',
      },
      overrides: {
        clientName: query.clientName,
        vehicle: query.vehicle,
        clientPhone: query.clientPhone,
      },
    });

    return new Response(html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  },
);
