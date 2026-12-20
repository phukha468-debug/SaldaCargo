/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedMiniappSession } from '@/lib/auth/server';
import { NextResponse } from 'next/server';
import {
  DEFAULT_ORGANIZATION_ID,
  resolveKnownMasterCounterpartyId,
  cleanCounterpartySearchName,
  buildIlikeOrFilter,
  escapePostgrestValue,
  normalizePhoneOrNull,
} from '@saldacargo/shared';

/** GET /api/admin/counterparties?search= — поиск клиентов для привязки к машине */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const search = searchParams.get('search') ?? '';
  const supabase = createAdminClient();

  let query = (supabase.from('counterparties') as any)
    .select('id, name, phone')
    .in('type', ['client', 'both'])
    .eq('is_active', true)
    .order('name')
    .limit(20);

  const searchFilter = buildIlikeOrFilter(['name', 'phone'], search);
  if (searchFilter) {
    query = query.or(searchFilter);
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

/** POST /api/admin/counterparties — создать нового клиента */
export async function POST(request: Request) {
  const session = await getVerifiedMiniappSession();
  if (!session?.uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const organizationId = session.oid || DEFAULT_ORGANIZATION_ID;

  const body = await request.json();
  const { name, phone } = body;

  if (!name?.trim()) {
    return NextResponse.json({ error: 'Имя клиента обязательно' }, { status: 400 });
  }

  const cleanName = name.trim();
  const supabase = createAdminClient();

  // 1. Проверка мастер-контрагентов
  const masterId = resolveKnownMasterCounterpartyId(cleanName);
  if (masterId) {
    const { data: masterCp } = await (supabase.from('counterparties') as any)
      .select('id, name, phone')
      .eq('id', masterId)
      .maybeSingle();
    if (masterCp) return NextResponse.json(masterCp, { status: 200 });
  }

  // 2. Поиск существующих активных контрагентов
  const simplifiedName = cleanCounterpartySearchName(cleanName);
  const safeClean = escapePostgrestValue(cleanName);
  const safeSimplified = escapePostgrestValue(simplifiedName || cleanName);
  const { data: existingList } = safeClean
    ? await (supabase.from('counterparties') as any)
        .select('id, name, phone')
        .eq('is_active', true)
        .or(`name.ilike.%${safeClean}%,name.ilike.%${safeSimplified || safeClean}%`)
        .limit(5)
    : { data: [] };

  const existingMatch = (existingList || []).find((cp: any) => {
    const existingClean = cleanCounterpartySearchName(cp.name);
    return existingClean === simplifiedName || cp.name.toLowerCase() === cleanName.toLowerCase();
  });

  if (existingMatch) {
    return NextResponse.json(existingMatch, { status: 200 });
  }

  const isLegal = /\b(ооо|пао|зао|ао)\b/i.test(cleanName);
  const { data, error } = await (supabase.from('counterparties') as any)
    .insert({
      organization_id: organizationId,
      name: cleanName,
      phone: normalizePhoneOrNull(phone),
      type: 'client',
      is_active: true,
      is_regular: true,
      is_legal_entity: isLegal,
    })
    .select('id, name, phone')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}
