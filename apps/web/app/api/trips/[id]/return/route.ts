import { createAdminClient } from '@/lib/supabase/admin';
import { NextResponse } from 'next/server';
import { createWebApiHandler } from '@/lib/api';
import { isUuid } from '@saldacargo/shared';
import { returnTripToRevision } from '@saldacargo/domain-service';

/** POST /api/trips/:id/return — вернуть рейс водителю на доработку */
export const POST = createWebApiHandler<undefined, Record<string, string>, { id: string }>(
  {
    routeName: 'web:/api/trips/[id]/return',
    roles: ['admin', 'owner'],
    requiredModule: 'transport',
  },
  async ({ request, params, auth }) => {
    const { id } = params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Некорректный ID рейса' }, { status: 400 });
    }

    let note: string | null | undefined = undefined;
    try {
      const text = await request.text();
      if (text) {
        const parsed = JSON.parse(text) as { note?: unknown };
        if (typeof parsed.note === 'string') {
          note = parsed.note.trim() || null;
        }
      }
    } catch {
      // Optional JSON body; ignore malformed/empty body
    }

    const supabase = createAdminClient();
    const result = await returnTripToRevision(supabase, {
      tripId: id,
      organizationId: auth.organizationId,
      orgSettings: auth.orgSettings,
      note,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true });
  },
);
