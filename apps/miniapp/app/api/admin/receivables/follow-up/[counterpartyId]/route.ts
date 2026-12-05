/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedMiniappSession } from '@/lib/auth/server';
import { DEFAULT_ORGANIZATION_ID } from '@saldacargo/shared';
import { NextResponse } from 'next/server';

/** PATCH /api/admin/receivables/follow-up/[counterpartyId] — upsert follow-up record */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ counterpartyId: string }> },
) {
  const { counterpartyId } = await params;

  const session = await getVerifiedMiniappSession();
  const adminId = session?.uid ?? null;
  if (!adminId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const organizationId = session?.oid || DEFAULT_ORGANIZATION_ID;

  const supabase = createAdminClient();
  const body = await req.json();
  const { status, promise_date, next_contact_at, notes } = body;

  const payload: Record<string, any> = {
    organization_id: organizationId,
    counterparty_id: counterpartyId,
    last_contact_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    updated_by: adminId,
  };

  if (status !== undefined) payload.status = status;
  if (promise_date !== undefined) payload.promise_date = promise_date || null;
  if (next_contact_at !== undefined) payload.next_contact_at = next_contact_at || null;
  if (notes !== undefined) payload.notes = notes?.trim() || null;

  const { data, error } = await (supabase as any)
    .from('receivable_follow_ups')
    .upsert(payload, { onConflict: 'counterparty_id' })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
