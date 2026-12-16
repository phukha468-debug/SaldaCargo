import { z } from 'zod';
import {
  generateServiceActHtml,
  getCombinedServiceActPrintPayload,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const printCombinedActsQuerySchema = z.object({
  ids: z
    .string()
    .min(1, 'Укажите хотя бы один Акт')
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
    .refine((arr) => arr.length >= 1 && arr.length <= 50, {
      message: 'Можно объединить от 1 до 50 Актов',
    })
    .refine((arr) => arr.every((id) => UUID_RE.test(id)), {
      message: 'Некорректный формат идентификатора Акта',
    }),
  actNumber: z.string().trim().max(64).optional(),
  actDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата должна быть в формате YYYY-MM-DD')
    .optional(),
});

export const GET = createWebApiHandler(
  {
    routeName: 'GET /api/prepayments/acts/print-combined',
    roles: ['owner', 'admin', 'accountant'],
    requiredModule: 'finance',
    querySchema: printCombinedActsQuerySchema,
  },
  async ({ auth, query }) => {
    const supabase = createAdminClient();
    const payload = await getCombinedServiceActPrintPayload(
      supabase,
      auth.organizationId,
      query.ids,
      {
        actNumber: query.actNumber,
        actDate: query.actDate,
      },
    );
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
