import { z } from 'zod';
import { ApiError } from '@saldacargo/shared';
import { generateServiceActHtml, getServiceActPrintPayload } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const idParamSchema = z.string().uuid();

export const GET = createWebApiHandler<undefined, Record<string, string>, { id: string }>(
  {
    routeName: 'GET /api/prepayments/acts/[id]/print',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
  },
  async ({ auth, params }) => {
    const parsedId = idParamSchema.safeParse(params.id);
    if (!parsedId.success) {
      throw new ApiError(400, 'Некорректный идентификатор Акта');
    }
    const supabase = createAdminClient();
    const payload = await getServiceActPrintPayload(supabase, auth.organizationId, parsedId.data);
    const html = generateServiceActHtml(payload);

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  },
);
