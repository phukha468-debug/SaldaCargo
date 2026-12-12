import { NextResponse } from 'next/server';
import {
  createCounterpartyServicePreset,
  createServicePresetSchema,
  deactivateCounterpartyServicePreset,
  deleteServicePresetSchema,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

export const POST = createWebApiHandler(
  {
    routeName: 'POST /api/prepayments/presets',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
    bodySchema: createServicePresetSchema,
  },
  async ({ auth, body }) => {
    const supabase = createAdminClient();
    const preset = await createCounterpartyServicePreset(supabase, auth.organizationId, body);
    return NextResponse.json({ preset }, { status: 201 });
  },
);

export const DELETE = createWebApiHandler(
  {
    routeName: 'DELETE /api/prepayments/presets',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
    querySchema: deleteServicePresetSchema,
  },
  async ({ auth, query }) => {
    const supabase = createAdminClient();
    await deactivateCounterpartyServicePreset(supabase, auth.organizationId, query.id);
    return NextResponse.json({ ok: true });
  },
);
