/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeExpeditorRow } from '../route';
import { calculateVatIncluded, updateExpeditorOrderSchema } from '../schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PATCH = createWebApiHandler(
  {
    routeName: 'web:PATCH /api/ati-expeditor/[id]',
    roles: ['owner', 'admin'],
    bodySchema: updateExpeditorOrderSchema,
  },
  async ({ body, auth, params }) => {
    const id = params.id;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Некорректный ID заявки' }, { status: 400 });
    }

    const supabase = createAdminClient();
    const { data: current, error: getErr } = await (supabase.from('expeditor_orders') as any)
      .select('*')
      .eq('id', id)
      .eq('organization_id', auth.organizationId)
      .is('deleted_at', null)
      .maybeSingle();

    if (getErr || !current) {
      return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 });
    }

    const patch: Record<string, any> = {
      ...body,
      updated_at: new Date().toISOString(),
    };

    if (patch.client_id !== undefined) {
      patch.client_id = patch.client_id && UUID_RE.test(patch.client_id) ? patch.client_id : null;
    }
    if (patch.carrier_id !== undefined) {
      patch.carrier_id =
        patch.carrier_id && UUID_RE.test(patch.carrier_id) ? patch.carrier_id : null;
    }
    if (patch.contract_date === '') {
      patch.contract_date = null;
    }
    if (patch.total_client_price !== undefined) {
      patch.total_client_price = Number(patch.total_client_price).toFixed(2);
    }
    if (patch.carrier_freight_price !== undefined) {
      patch.carrier_freight_price = Number(patch.carrier_freight_price).toFixed(2);
    }
    if (patch.vat_rate !== undefined || patch.total_client_price !== undefined) {
      const effectiveTotal =
        body.total_client_price !== undefined
          ? body.total_client_price
          : Number(current.total_client_price ?? 0);
      const effectiveRate = body.vat_rate ?? current.vat_rate ?? 'none';
      if (body.vat_amount === undefined) {
        patch.vat_amount = calculateVatIncluded(effectiveTotal, effectiveRate).toFixed(2);
      }
    }

    const { data: updated, error: updateErr } = await (supabase.from('expeditor_orders') as any)
      .update(patch)
      .eq('id', id)
      .eq('organization_id', auth.organizationId)
      .select('*')
      .single();

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      order: normalizeExpeditorRow(updated),
    });
  },
);

export const DELETE = createWebApiHandler(
  {
    routeName: 'web:DELETE /api/ati-expeditor/[id]',
    roles: ['owner', 'admin'],
  },
  async ({ auth, params }) => {
    const id = params.id;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Некорректный ID заявки' }, { status: 400 });
    }

    const supabase = createAdminClient();
    const { data: current } = await (supabase.from('expeditor_orders') as any)
      .select('id, posted_at')
      .eq('id', id)
      .eq('organization_id', auth.organizationId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!current) {
      return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 });
    }

    if (current.posted_at) {
      return NextResponse.json(
        { error: 'Нельзя удалить проведённую заявку — сначала отмените проводку по базе' },
        { status: 409 },
      );
    }

    const { error } = await (supabase.from('expeditor_orders') as any)
      .update({
        deleted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('organization_id', auth.organizationId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  },
);
