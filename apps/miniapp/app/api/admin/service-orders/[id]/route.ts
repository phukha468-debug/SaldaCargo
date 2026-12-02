/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedMiniappUserId } from '@/lib/auth/server';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  DEFAULT_ORGANIZATION_ID,
  isOilOrFilterWork,
  extractOrderDates,
  cleanOrderNotes,
  formatOrderDatesNote,
} from '@saldacargo/shared';

const PAYROLL_MECHANIC_CAT = '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6';

async function resolveAdminId(
  request: Request,
  cookieStore: any,
  supabase: any,
  bodyAdminId?: string,
): Promise<string | null> {
  const explicit = bodyAdminId || (await getVerifiedMiniappUserId()) || null;
  if (explicit) return explicit;

  const { data: adminUser } = await (supabase.from('users') as any)
    .select('id')
    .filter('roles', 'cs', '{"admin"}')
    .limit(1)
    .maybeSingle();
  return adminUser?.id ?? null;
}

/** GET /api/admin/service-orders/:id */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = createAdminClient();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const cleanNum = id.replace(/[^0-9]/g, '');

    let query = (supabase.from('service_orders') as any).select(
      `
        id, order_number, machine_type, status, lifecycle_status, priority, payment_received,
        problem_description, mechanic_note, admin_note, created_at, updated_at,
        mechanic_pay, second_mechanic_pay, odometer_start, odometer_end,
        asset_id, asset:assets(id, short_name, reg_number, odometer_current),
        assigned_mechanic_id, mechanic:users!service_orders_assigned_mechanic_id_fkey(id, name, mechanic_salary_pct),
        second_mechanic_id, second_mechanic:users!service_orders_second_mechanic_id_fkey(id, name, mechanic_salary_pct),
        client_vehicle_id, client_vehicle_brand, client_vehicle_model, client_vehicle_reg,
        client_name, client_phone,
        works:service_order_works(
          id, custom_work_name, work_description, status, salary_paid, actual_minutes, price_client, norm_minutes, quantity, mechanic_id, second_mechanic_id,
          work_catalog:work_catalog(id, name, norm_minutes)
        ),
        parts:service_order_parts(
          id, custom_part_name, quantity, unit_price, client_price, unit,
          part:parts(id, name, unit)
        )
      `,
    );

    if (isUuid) {
      query = query.eq('id', id);
    } else if (cleanNum) {
      query = query.or(`order_number.eq.${cleanNum},id.eq.${id}`);
    } else {
      query = query.eq('id', id);
    }

    const { data, error } = await query.maybeSingle();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Заказ-наряд не найден' }, { status: 404 });

    const orderDates = extractOrderDates(data);
    data.started_at = orderDates.started_at;
    data.completed_at = orderDates.completed_at;
    if (data.admin_note) data.admin_note = cleanOrderNotes(data.admin_note);
    if (data.mechanic_note) data.mechanic_note = cleanOrderNotes(data.mechanic_note);

    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
  }
}

/** PATCH /api/admin/service-orders/:id */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cookieStore = await cookies();
  const body = (await request.json()) as {
    action?:
      | 'approve'
      | 'approve_works'
      | 'return'
      | 'cancel'
      | 'edit_note'
      | 'edit_order'
      | 'edit_work'
      | 'cancel_work'
      | 'approve_extra_work'
      | 'reject_extra_work';
    lifecycle_status?: string;
    admin_id?: string;
    admin_note?: string;
    mechanic_note?: string;
    adjusted_norm_minutes?: number;
    mechanic_pay?: number | string;
    work_id?: string;
    name?: string;
    minutes?: number | string;
    price_client?: number | string;
    mechanic_id?: string | null;
    second_mechanic_id?: string | null;
    extra_works?: Array<{
      name: string;
      minutes: number | string;
      price_client?: number | string;
      mechanic_id?: string | null;
      second_mechanic_id?: string | null;
    }>;
    odometer_start?: number | string | null;
    odometer_end?: number | string | null;
    client_vehicle_model?: string;
    client_vehicle_reg?: string;
    started_at?: string;
    completed_at?: string;
    works?: Array<{
      id?: string;
      name: string;
      minutes: number | string;
      price_client?: number | string;
      notes?: string | null;
      mechanic_id?: string | null;
      second_mechanic_id?: string | null;
    }>;
    parts?: Array<{
      id?: string;
      name?: string;
      custom_part_name?: string;
      quantity: number | string;
      unit?: string;
      unit_price?: number | string;
      client_price?: number | string;
    }>;
  };

  const supabase = createAdminClient();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  const cleanNum = id.replace(/[^0-9]/g, '');
  let targetId = id;
  if (!isUuid) {
    let q = (supabase.from('service_orders') as any).select('id');
    if (cleanNum) {
      q = q.or(`order_number.eq.${cleanNum},id.eq.${id}`);
    } else {
      q = q.eq('id', id);
    }
    const { data: found } = await q.maybeSingle();
    if (!found) {
      return NextResponse.json({ error: 'Заказ-наряд не найден' }, { status: 404 });
    }
    targetId = found.id;
  }

  const adminId = await resolveAdminId(request, cookieStore, supabase, body.admin_id);
  const action =
    body.action ||
    (body.lifecycle_status === 'approved'
      ? 'approve'
      : body.lifecycle_status === 'returned'
        ? 'return'
        : body.lifecycle_status === 'cancelled'
          ? 'cancel'
          : undefined);

  // ── Редактирование заказ-наряда на ревью ──────────────────────────────
  if (action === 'edit_order') {
    const { data: ord, error: ordErr } = await (supabase.from('service_orders') as any)
      .select(
        'id, organization_id, machine_type, assigned_mechanic_id, second_mechanic_id, admin_note, mechanic_note',
      )
      .eq('id', targetId)
      .single();
    if (ordErr || !ord) {
      return NextResponse.json({ error: ordErr?.message ?? 'Наряд не найден' }, { status: 404 });
    }

    const { data: sto } = await (supabase.from('sto_settings') as any)
      .select('hourly_rate, hourly_rate_own')
      .limit(1)
      .maybeSingle();
    const hourlyRate =
      ord.machine_type === 'client'
        ? parseFloat(sto?.hourly_rate ?? '2000') || 2000
        : parseFloat(sto?.hourly_rate_own ?? '1600') || 1600;

    const updates: Record<string, any> = { updated_at: new Date().toISOString() };
    if (body.odometer_start !== undefined) {
      updates.odometer_start =
        body.odometer_start != null && String(body.odometer_start).trim() !== ''
          ? Number(body.odometer_start)
          : null;
      updates.odometer_end = updates.odometer_start;
    }
    if (body.odometer_end !== undefined) {
      updates.odometer_end =
        body.odometer_end != null && String(body.odometer_end).trim() !== ''
          ? Number(body.odometer_end)
          : null;
    }
    if (body.client_vehicle_model !== undefined) {
      updates.client_vehicle_model = body.client_vehicle_model.trim() || null;
      updates.client_vehicle_brand = updates.client_vehicle_model;
    }
    if (body.client_vehicle_reg !== undefined) {
      updates.client_vehicle_reg = body.client_vehicle_reg.trim().toUpperCase() || null;
    }
    if (body.admin_note !== undefined) {
      updates.admin_note = body.admin_note.trim() || null;
    }
    if (body.mechanic_pay !== undefined) {
      const mp = parseFloat(String(body.mechanic_pay));
      updates.mechanic_pay = !isNaN(mp) && mp >= 0 ? mp.toFixed(2) : null;
    }
    if (body.second_mechanic_id !== undefined) {
      updates.second_mechanic_id = body.second_mechanic_id || null;
    }
    if (body.started_at !== undefined) {
      const sVal = body.started_at ? String(body.started_at).trim() : null;
      updates.started_at = sVal ? (sVal.includes('T') ? sVal : `${sVal}T08:00:00.000Z`) : null;
    }
    if (body.completed_at !== undefined) {
      const cVal = body.completed_at ? String(body.completed_at).trim() : null;
      updates.completed_at = cVal ? (cVal.includes('T') ? cVal : `${cVal}T17:00:00.000Z`) : null;
    }
    if (updates.started_at !== undefined || updates.completed_at !== undefined) {
      const currDates = extractOrderDates(ord ?? {});
      const effectiveStarted =
        updates.started_at !== undefined ? updates.started_at : currDates.started_at;
      const effectiveCompleted =
        updates.completed_at !== undefined ? updates.completed_at : currDates.completed_at;
      const baseNote =
        typeof updates.admin_note === 'string' ? updates.admin_note : (ord?.admin_note ?? '');
      updates.admin_note = formatOrderDatesNote(baseNote, {
        started_at: effectiveStarted as string | null,
        completed_at: effectiveCompleted as string | null,
      });
      delete updates.started_at;
      delete updates.completed_at;
    }

    if (Array.isArray(body.works)) {
      const validWorks = body.works
        .map((w) => ({
          name: (w.name || '').trim(),
          minutes: Math.max(1, Math.round(Number(w.minutes) || 0)),
          notes: typeof w.notes === 'string' && w.notes.trim() ? w.notes.trim() : null,
          mechanic_id:
            w.mechanic_id !== undefined ? w.mechanic_id || null : ord.assigned_mechanic_id,
          second_mechanic_id:
            w.second_mechanic_id !== undefined
              ? w.second_mechanic_id || null
              : !w.mechanic_id
                ? (ord.second_mechanic_id ?? null)
                : null,
          price_client:
            w.price_client != null && !isNaN(Number(w.price_client)) && Number(w.price_client) > 0
              ? Number(w.price_client).toFixed(2)
              : ((Math.max(1, Math.round(Number(w.minutes) || 0)) / 60) * hourlyRate).toFixed(2),
        }))
        .filter((w) => w.name.length > 0);

      await (supabase.from('service_order_works') as any).delete().eq('service_order_id', targetId);
      if (validWorks.length > 0) {
        await (supabase.from('service_order_works') as any).insert(
          validWorks.map((w) => ({
            organization_id: ord.organization_id || DEFAULT_ORGANIZATION_ID,
            service_order_id: targetId,
            custom_work_name: w.name,
            norm_minutes: w.minutes,
            actual_minutes: w.minutes,
            price_client: w.price_client,
            notes: w.notes,
            quantity: 1,
            status: 'completed',
            mechanic_id: w.mechanic_id,
            second_mechanic_id: w.second_mechanic_id,
          })),
        );
        updates.problem_description = validWorks.map((w) => w.name).join('; ');
      }
    }

    if (Array.isArray(body.parts)) {
      const validParts = body.parts
        .map((p) => {
          const qty = Math.max(0.1, parseFloat(String(p.quantity ?? 1)) || 1);
          const unitPriceNum = parseFloat(String(p.unit_price ?? 0)) || 0;
          const clientPriceNum =
            p.client_price !== undefined &&
            p.client_price !== null &&
            String(p.client_price).trim() !== ''
              ? parseFloat(String(p.client_price)) || 0
              : unitPriceNum;
          return {
            name: (p.name || p.custom_part_name || '').trim(),
            quantity: qty,
            unit: (p.unit || 'шт').trim() || 'шт',
            unit_price: unitPriceNum.toFixed(2),
            client_price: clientPriceNum.toFixed(2),
          };
        })
        .filter((p) => p.name.length > 0);

      await (supabase.from('service_order_parts') as any).delete().eq('service_order_id', targetId);
      if (validParts.length > 0) {
        await (supabase.from('service_order_parts') as any).insert(
          validParts.map((p) => ({
            organization_id: ord.organization_id || DEFAULT_ORGANIZATION_ID,
            service_order_id: targetId,
            custom_part_name: p.name,
            quantity: p.quantity,
            unit: p.unit,
            unit_price: p.unit_price,
            client_price: p.client_price,
            status: 'reserved',
          })),
        );
      }
    }

    const { error: updErr } = await (supabase.from('service_orders') as any)
      .update(updates)
      .eq('id', targetId);
    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });
    return NextResponse.json({ ok: true, action: 'edited', id: targetId });
  }

  // ── Точечное редактирование одной конкретной работы на ревью ──────────
  if (action === 'edit_work') {
    if (!body.work_id) {
      return NextResponse.json({ error: 'Не указан work_id' }, { status: 400 });
    }
    const workName = (body.name || '').trim();
    if (!workName) {
      return NextResponse.json({ error: 'Введите наименование работы' }, { status: 400 });
    }

    const { data: ord, error: ordErr } = await (supabase.from('service_orders') as any)
      .select('id, organization_id, machine_type')
      .eq('id', targetId)
      .single();
    if (ordErr || !ord) {
      return NextResponse.json({ error: ordErr?.message ?? 'Наряд не найден' }, { status: 404 });
    }

    const { data: sto } = await (supabase.from('sto_settings') as any)
      .select('hourly_rate, hourly_rate_own')
      .limit(1)
      .maybeSingle();
    const hourlyRate =
      ord.machine_type === 'client'
        ? parseFloat(sto?.hourly_rate ?? '2000') || 2000
        : parseFloat(sto?.hourly_rate_own ?? '1600') || 1600;

    const minutes = Math.max(1, Math.round(Number(body.minutes) || 0));
    const explicitPrice =
      body.price_client != null &&
      !isNaN(Number(body.price_client)) &&
      Number(body.price_client) >= 0
        ? Number(body.price_client)
        : (minutes / 60) * hourlyRate;

    const { data: existingWork } = await (supabase.from('service_order_works') as any)
      .select('notes')
      .eq('id', body.work_id)
      .eq('service_order_id', targetId)
      .maybeSingle();

    const currNotes = String(existingWork?.notes || '');
    const nextNotes =
      currNotes.includes('[reviewed]') || currNotes.includes('[pending_review]')
        ? currNotes || null
        : currNotes
          ? `${currNotes.trim()} [pending_review]`
          : '[pending_review]';

    const workUpdate: Record<string, any> = {
      custom_work_name: workName,
      actual_minutes: minutes,
      norm_minutes: minutes,
      price_client: explicitPrice.toFixed(2),
      mechanic_id: body.mechanic_id || null,
      second_mechanic_id: body.second_mechanic_id || null,
      notes: nextNotes,
      updated_at: new Date().toISOString(),
    };

    const { error: workErr } = await (supabase.from('service_order_works') as any)
      .update(workUpdate)
      .eq('id', body.work_id)
      .eq('service_order_id', targetId);

    if (workErr) {
      return NextResponse.json({ error: workErr.message }, { status: 500 });
    }

    if (Array.isArray(body.extra_works) && body.extra_works.length > 0) {
      const toInsert = body.extra_works
        .map((ew) => {
          const ewName = (ew.name || '').trim();
          const ewMinutes = Math.max(1, Math.round(Number(ew.minutes) || 0));
          const ewPrice =
            ew.price_client != null &&
            !isNaN(Number(ew.price_client)) &&
            Number(ew.price_client) >= 0
              ? Number(ew.price_client)
              : (ewMinutes / 60) * hourlyRate;
          return {
            organization_id: ord.organization_id || DEFAULT_ORGANIZATION_ID,
            service_order_id: targetId,
            custom_work_name: ewName,
            actual_minutes: ewMinutes,
            norm_minutes: ewMinutes,
            price_client: ewPrice.toFixed(2),
            quantity: 1,
            status: 'completed',
            mechanic_id: ew.mechanic_id || null,
            second_mechanic_id: ew.second_mechanic_id || null,
            notes: '[pending_review]',
          };
        })
        .filter((ew) => ew.custom_work_name.length > 0);

      if (toInsert.length > 0) {
        const { error: insErr } = await (supabase.from('service_order_works') as any).insert(
          toInsert,
        );
        if (insErr) {
          return NextResponse.json({ error: insErr.message }, { status: 500 });
        }
      }
    }

    if (body.admin_note !== undefined) {
      await (supabase.from('service_orders') as any)
        .update({
          admin_note: body.admin_note.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetId);
    }

    return NextResponse.json({
      ok: true,
      action: 'work_edited',
      id: targetId,
      work_id: body.work_id,
    });
  }

  if (action === 'cancel_work') {
    const workId = typeof body.work_id === 'string' ? body.work_id.trim() : '';
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!workId || !uuidRegex.test(workId)) {
      return NextResponse.json({ error: 'Некорректный work_id' }, { status: 400 });
    }

    const { data: existingWork, error: findErr } = await (
      supabase.from('service_order_works') as any
    )
      .select('id, notes')
      .eq('id', workId)
      .eq('service_order_id', targetId)
      .maybeSingle();

    if (findErr) {
      return NextResponse.json({ error: findErr.message }, { status: 500 });
    }
    if (!existingWork) {
      return NextResponse.json({ error: 'Работа не найдена в этом заказ-наряде' }, { status: 404 });
    }

    const cleanedNotes = String(existingWork.notes || '')
      .replace(/\[pending_review\]/g, '')
      .trim();

    const { error: cancelErr } = await (supabase.from('service_order_works') as any)
      .update({
        status: 'cancelled',
        notes: cleanedNotes || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', workId)
      .eq('service_order_id', targetId);

    if (cancelErr) {
      return NextResponse.json({ error: cancelErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      action: 'work_cancelled',
      id: targetId,
      work_id: workId,
    });
  }

  // ── Утверждение наряда + начисление ЗП ────────────────────────────────
  // Шаг 4: Оценка работ в открытом наряде — фиксируем проверку [reviewed], ЗП начисляется позже при закрытии/выдаче авто
  if (action === 'approve_works') {
    const { data: worksRows, error: worksErr } = await (supabase.from('service_order_works') as any)
      .select('id, status, salary_paid, extra_work_status, notes')
      .eq('service_order_id', targetId);

    if (worksErr) {
      return NextResponse.json({ error: worksErr.message }, { status: 500 });
    }

    const pendingWorks = (worksRows ?? []).filter(
      (w: any) =>
        (!body.work_id || w.id === body.work_id) &&
        w.status === 'completed' &&
        !w.salary_paid &&
        w.extra_work_status !== 'rejected' &&
        !String(w.notes || '').includes('[reviewed]'),
    );

    if (pendingWorks.length === 0) {
      return NextResponse.json({ ok: true, action: 'no_pending_works' });
    }

    await Promise.all(
      pendingWorks.map((w: any) => {
        const cleaned = String(w.notes || '')
          .replace(/\[pending_review\]/g, '')
          .trim();
        const nextNotes = cleaned ? `${cleaned} [reviewed]` : '[reviewed]';
        return (supabase.from('service_order_works') as any)
          .update({ notes: nextNotes })
          .eq('id', w.id);
      }),
    );

    return NextResponse.json({
      ok: true,
      action: 'works_reviewed',
      works_reviewed: pendingWorks.length,
    });
  }

  if (action === 'approve') {
    if (body.mechanic_id !== undefined || body.second_mechanic_id !== undefined) {
      await (supabase.from('service_orders') as any)
        .update({
          assigned_mechanic_id: body.mechanic_id || null,
          second_mechanic_id: body.second_mechanic_id || null,
        })
        .eq('id', targetId);
    }

    const { data: order, error: orderErr } = await (supabase.from('service_orders') as any)
      .select(
        `
        id, organization_id, order_number, asset_id, client_vehicle_id, machine_type, odometer_start, odometer_end,
        lifecycle_status, mechanic_pay,
        mechanic:users!service_orders_assigned_mechanic_id_fkey(id, name, mechanic_salary_pct),
        second_mechanic:users!service_orders_second_mechanic_id_fkey(id, name, mechanic_salary_pct),
        service_order_works(id, norm_minutes, actual_minutes, price_client, quantity, status, salary_paid, extra_work_status, mechanic_id, second_mechanic_id, notes, custom_work_name, work_description, work_catalog:work_catalog(name))
      `,
      )
      .eq('id', targetId)
      .single();

    if (orderErr) return NextResponse.json({ error: orderErr.message }, { status: 500 });
    if (order.lifecycle_status === 'approved') {
      return NextResponse.json({ ok: true, action: 'already_approved' });
    }

    // Проверка обязательности одометра при замене масла/фильтров
    const hasOilWork = (order.service_order_works ?? []).some(
      (w: any) =>
        isOilOrFilterWork(w.work_catalog?.name) ||
        isOilOrFilterWork(w.custom_work_name) ||
        isOilOrFilterWork(w.work_description),
    );

    const finalOdo =
      body.odometer_end != null &&
      !isNaN(Number(body.odometer_end)) &&
      Number(body.odometer_end) > 0
        ? Number(body.odometer_end)
        : body.odometer_start != null &&
            !isNaN(Number(body.odometer_start)) &&
            Number(body.odometer_start) > 0
          ? Number(body.odometer_start)
          : order.odometer_end || order.odometer_start || null;

    if (hasOilWork && (!finalOdo || finalOdo <= 0)) {
      return NextResponse.json(
        {
          error:
            'В заказ-наряде присутствует замена масла/фильтров. Ввод показаний одометра обязателен!',
        },
        { status: 400 },
      );
    }

    const approvedNm = body.adjusted_norm_minutes ?? null;
    const works = (order.service_order_works ?? []).filter(
      (w: any) => w.status !== 'cancelled' && w.extra_work_status !== 'rejected',
    );
    const unpaidWorks = works.filter((w: any) => !w.salary_paid);

    const [{ data: settings }, { data: existingPayrollTx }] = await Promise.all([
      (supabase.from('sto_settings') as any)
        .select('hourly_rate, hourly_rate_own')
        .limit(1)
        .maybeSingle(),
      (supabase.from('transactions') as any)
        .select('id')
        .eq('service_order_id', targetId)
        .eq('category_id', PAYROLL_MECHANIC_CAT)
        .neq('lifecycle_status', 'cancelled')
        .limit(1)
        .maybeSingle(),
    ]);

    const hourlyRate =
      order.machine_type === 'client'
        ? parseFloat(settings?.hourly_rate ?? '2000') || 2000
        : parseFloat(settings?.hourly_rate_own ?? '1600') || 1600;

    const accruals: string[] = [];
    const bodyPayNum =
      body.mechanic_pay != null &&
      !isNaN(Number(body.mechanic_pay)) &&
      Number(body.mechanic_pay) > 0
        ? Number(body.mechanic_pay)
        : null;
    const storedOrderPayNum =
      order.mechanic_pay != null &&
      !isNaN(Number(order.mechanic_pay)) &&
      Number(order.mechanic_pay) > 0
        ? Number(order.mechanic_pay)
        : null;
    const manualOverridePay = bodyPayNum ?? storedOrderPayNum;

    let primaryMechanicPay: string | null = null;
    let secondMechanicPay: string | null = null;

    // Шаг 5: При закрытии/выдаче машины начисляем ЗП всем механикам, выполнявшим работы в наряде
    if (unpaidWorks.length > 0 || !existingPayrollTx) {
      const targetWorks = !existingPayrollTx && unpaidWorks.length === 0 ? works : unpaidWorks;
      const mechInfoMap = new Map<string, { id: string; name: string; pct: number }>();
      if (order.mechanic?.id) {
        mechInfoMap.set(order.mechanic.id, {
          id: order.mechanic.id,
          name: order.mechanic.name || '',
          pct: parseFloat(order.mechanic.mechanic_salary_pct ?? '50') || 50,
        });
      }
      if (order.second_mechanic?.id) {
        mechInfoMap.set(order.second_mechanic.id, {
          id: order.second_mechanic.id,
          name: order.second_mechanic.name || '',
          pct: parseFloat(order.second_mechanic.mechanic_salary_pct ?? '50') || 50,
        });
      }

      const workMechIds = new Set<string>();
      for (const w of targetWorks) {
        const m1 = w.mechanic_id || order.mechanic?.id;
        const m2 = w.second_mechanic_id || (!w.mechanic_id ? order.second_mechanic?.id : null);
        if (m1) workMechIds.add(m1);
        if (m2) workMechIds.add(m2);
      }
      const missingIds = [...workMechIds].filter((mid) => !mechInfoMap.has(mid));
      if (missingIds.length > 0) {
        const { data: extraMechs } = await (supabase.from('users') as any)
          .select('id, name, mechanic_salary_pct')
          .in('id', missingIds);
        for (const m of extraMechs ?? []) {
          mechInfoMap.set(m.id, {
            id: m.id,
            name: m.name || '',
            pct: parseFloat(m.mechanic_salary_pct ?? '50') || 50,
          });
        }
      }

      const salaryByMech = new Map<string, number>();
      if (approvedNm != null) {
        // Если директор явно задал общее adjusted_norm_minutes
        const orderMechs = [order.mechanic, order.second_mechanic].filter(Boolean);
        const hoursPerMech = orderMechs.length === 2 ? approvedNm / 60 / 2 : approvedNm / 60;
        for (const mech of orderMechs) {
          if (!mech?.id) continue;
          const pct = mechInfoMap.get(mech.id)?.pct ?? 50;
          salaryByMech.set(mech.id, (hoursPerMech * hourlyRate * pct) / 100);
        }
      } else {
        for (const w of targetWorks) {
          const qty = Math.max(1, Number(w.quantity ?? 1));
          const normMin = Number(w.norm_minutes || 0);
          const actualMin = Number(w.actual_minutes || 0);
          const mins =
            (order.machine_type === 'own'
              ? normMin > 0
                ? normMin
                : actualMin
              : actualMin > 0
                ? actualMin
                : normMin) * qty;
          const explicitPrice = parseFloat(w.price_client ?? '0') || 0;
          const workPrice = explicitPrice > 0 ? explicitPrice : (mins / 60) * hourlyRate;

          const customPctMatch = w.notes
            ? String(w.notes).match(/\[salary_pct:(\d+(?:\.\d+)?)\]/)
            : null;
          const customPct = customPctMatch?.[1] ? parseFloat(customPctMatch[1]) : null;

          const m1 = w.mechanic_id || order.mechanic?.id || null;
          const m2Raw = w.second_mechanic_id || (!w.mechanic_id ? order.second_mechanic?.id : null);
          const m2 = m2Raw && m2Raw !== m1 ? m2Raw : null;

          if (m1 && m2) {
            const half = workPrice / 2;
            const p1 = customPct ?? mechInfoMap.get(m1)?.pct ?? 50;
            const p2 = customPct ?? mechInfoMap.get(m2)?.pct ?? 50;
            salaryByMech.set(m1, (salaryByMech.get(m1) ?? 0) + (half * p1) / 100);
            salaryByMech.set(m2, (salaryByMech.get(m2) ?? 0) + (half * p2) / 100);
          } else if (m1) {
            const p1 = customPct ?? mechInfoMap.get(m1)?.pct ?? 50;
            salaryByMech.set(m1, (salaryByMech.get(m1) ?? 0) + (workPrice * p1) / 100);
          }
        }
      }

      // Если передан/сохранён ручной оверрайд ЗП и ранее ЗП не начислялась
      if (manualOverridePay != null && !existingPayrollTx) {
        if (salaryByMech.size === 0) {
          if (order.mechanic?.id && order.second_mechanic?.id) {
            salaryByMech.set(order.mechanic.id, manualOverridePay / 2);
            salaryByMech.set(order.second_mechanic.id, manualOverridePay / 2);
          } else if (order.mechanic?.id) {
            salaryByMech.set(order.mechanic.id, manualOverridePay);
          }
        } else if (salaryByMech.size === 1) {
          const onlyMechId = [...salaryByMech.keys()][0];
          if (onlyMechId) {
            salaryByMech.set(onlyMechId, manualOverridePay);
          }
        }
      }

      let idx = 0;
      for (const [mid, calcSalary] of salaryByMech.entries()) {
        const info = mechInfoMap.get(mid);
        const salary = calcSalary.toFixed(2);
        if (idx === 0) primaryMechanicPay = salary;
        else if (idx === 1) secondMechanicPay = salary;
        idx += 1;
        accruals.push(`${info?.name || mid}: ${salary} ₽`);

        if (calcSalary > 0) {
          const { error: txErr } = await (supabase.from('transactions') as any).insert({
            organization_id: order.organization_id || DEFAULT_ORGANIZATION_ID,
            direction: 'expense',
            category_id: PAYROLL_MECHANIC_CAT,
            amount: salary,
            service_order_id: targetId,
            related_user_id: mid,
            lifecycle_status: 'approved',
            settlement_status: 'pending',
            from_wallet_id: null,
            employee_confirmed: true,
            description:
              `ЗП механика ${info?.name || ''}: наряд #${order.order_number || targetId.slice(0, 6)}`.trim(),
            created_by: adminId,
            idempotency_key: crypto.randomUUID(),
          });
          if (txErr) {
            return NextResponse.json(
              { error: `Ошибка начисления ЗП механику: ${txErr.message}` },
              { status: 500 },
            );
          }
        }
      }
    }

    const updatePayload: Record<string, unknown> = {
      status: 'completed',
      lifecycle_status: 'approved',
      payment_received: order.machine_type === 'own',
      approved_by: adminId,
      approved_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      admin_note: body.admin_note ?? null,
    };
    if (primaryMechanicPay) {
      updatePayload.mechanic_pay = primaryMechanicPay;
    }
    if (secondMechanicPay) {
      updatePayload.second_mechanic_pay = secondMechanicPay;
    }
    if (body.odometer_start != null && !isNaN(Number(body.odometer_start))) {
      updatePayload.odometer_start = Number(body.odometer_start);
    }
    if (body.odometer_end != null && !isNaN(Number(body.odometer_end))) {
      updatePayload.odometer_end = Number(body.odometer_end);
    }

    const [{ error }] = await Promise.all([
      (supabase.from('service_orders') as any).update(updatePayload).eq('id', targetId),
      (supabase.from('service_order_works') as any)
        .update({ status: 'completed', salary_paid: true })
        .eq('service_order_id', targetId)
        .neq('status', 'cancelled'),
    ]);

    // Обновляем одометр в карточке авто
    if (finalOdo && finalOdo > 0) {
      if (order.client_vehicle_id) {
        await (supabase.from('client_vehicles') as any)
          .update({ odometer_last: finalOdo, odometer_updated_at: new Date().toISOString() })
          .eq('id', order.client_vehicle_id);
      } else if (order.asset_id) {
        if (hasOilWork) {
          const { data: assetData } = await (supabase.from('assets') as any)
            .select('notes')
            .eq('id', order.asset_id)
            .single();

          let docsObj: Record<string, any> = {};
          const existingNotes = assetData?.notes || '';
          const match = existingNotes.match(/\[DOCS_DATA:(.*?)\]/s);
          if (match && match[1]) {
            try {
              docsObj = JSON.parse(match[1]);
            } catch {}
          } else if (existingNotes.trim().startsWith('{') && existingNotes.trim().endsWith('}')) {
            try {
              docsObj = JSON.parse(existingNotes.trim());
            } catch {}
          }

          docsObj.oil_last_km = finalOdo;
          docsObj.oil_last_date = new Date().toISOString().split('T')[0];

          const cleanUserNote = existingNotes.replace(/\[DOCS_DATA:.*?\]/s, '').trim();
          const updatedNotes = cleanUserNote
            ? `${cleanUserNote}\n[DOCS_DATA:${JSON.stringify(docsObj)}]`
            : `[DOCS_DATA:${JSON.stringify(docsObj)}]`;

          await (supabase.from('assets') as any)
            .update({
              odometer_current: finalOdo,
              notes: updatedNotes,
              updated_at: new Date().toISOString(),
            })
            .eq('id', order.asset_id);
        } else {
          await (supabase.from('assets') as any)
            .update({ odometer_current: finalOdo, updated_at: new Date().toISOString() })
            .eq('id', order.asset_id);
        }
      }
    }

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, action: 'approved', accruals });
  }

  // ── Возврат на доработку ───────────────────────────────────────────────
  if (action === 'return') {
    await (supabase.from('transactions') as any).delete().eq('service_order_id', targetId);
    await (supabase.from('service_order_works') as any)
      .update({ salary_paid: false })
      .eq('service_order_id', targetId);

    const { error } = await (supabase.from('service_orders') as any)
      .update({
        lifecycle_status: 'returned',
        status: 'in_progress',
        admin_note: body.admin_note ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, action: 'returned' });
  }

  // ── Отмена ────────────────────────────────────────────────────────────
  if (action === 'cancel') {
    await (supabase.from('transactions') as any).delete().eq('service_order_id', targetId);
    const { error } = await (supabase.from('service_orders') as any)
      .update({
        lifecycle_status: 'cancelled',
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, action: 'cancelled' });
  }

  // ── Заметка администратора ────────────────────────────────────────────
  if (action === 'edit_note') {
    const { error } = await (supabase.from('service_orders') as any)
      .update({ admin_note: body.admin_note?.trim() ?? null })
      .eq('id', targetId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  // ── Одобрить доп. работу механика ────────────────────────────────────
  if (action === 'approve_extra_work') {
    if (!body.work_id) return NextResponse.json({ error: 'work_id required' }, { status: 400 });
    const { error } = await (supabase.from('service_order_works') as any)
      .update({
        extra_work_status: 'approved',
        extra_work_approved_by: adminId,
        extra_work_approved_at: new Date().toISOString(),
      })
      .eq('id', body.work_id)
      .eq('service_order_id', id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, action: 'extra_work_approved' });
  }

  // ── Отклонить доп. работу механика ───────────────────────────────────
  if (action === 'reject_extra_work') {
    if (!body.work_id) return NextResponse.json({ error: 'work_id required' }, { status: 400 });
    const { error } = await (supabase.from('service_order_works') as any)
      .update({
        extra_work_status: 'rejected',
        extra_work_approved_by: adminId,
        extra_work_approved_at: new Date().toISOString(),
        status: 'cancelled',
      })
      .eq('id', body.work_id)
      .eq('service_order_id', id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, action: 'extra_work_rejected' });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}

/** DELETE /api/admin/service-orders/:id */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = createAdminClient();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const cleanNum = id.replace(/[^0-9]/g, '');
    let targetId = id;
    if (!isUuid) {
      let q = (supabase.from('service_orders') as any).select('id');
      if (cleanNum) {
        q = q.or(`order_number.eq.${cleanNum},id.eq.${id}`);
      } else {
        q = q.eq('id', id);
      }
      const { data: found } = await q.maybeSingle();
      if (!found) {
        return NextResponse.json({ error: 'Заказ-наряд не найден' }, { status: 404 });
      }
      targetId = found.id;
    }

    const { data: workIds } = await (supabase.from('service_order_works') as any)
      .select('id')
      .eq('service_order_id', targetId);
    if (workIds?.length) {
      await (supabase.from('work_time_logs') as any).delete().in(
        'service_order_work_id',
        workIds.map((w: any) => w.id),
      );
    }

    await Promise.all([
      (supabase.from('service_order_parts') as any).delete().eq('service_order_id', targetId),
      (supabase.from('service_order_works') as any).delete().eq('service_order_id', targetId),
      (supabase.from('transactions') as any).delete().eq('service_order_id', targetId),
      (supabase.from('purchase_requests') as any).delete().eq('service_order_id', targetId),
      (supabase.from('repair_requests') as any)
        .update({ service_order_id: null })
        .eq('service_order_id', targetId),
    ]);

    const { error } = await (supabase.from('service_orders') as any).delete().eq('id', targetId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? 'Ошибка удаления' }, { status: 500 });
  }
}
