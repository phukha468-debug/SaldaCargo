import { z } from 'zod';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createWebApiHandler } from '@/lib/api';
import { fetchPeriodBusinessReport } from '@saldacargo/domain-service';

const querySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  weekStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  weekEnd: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
});

function resolveRangeFromQuery(q: z.infer<typeof querySchema>): {
  startIso: string;
  endIso: string;
} {
  // Часовой пояс Asia/Yekaterinburg (+05:00)
  if (q.date) {
    return {
      startIso: new Date(`${q.date}T00:00:00+05:00`).toISOString(),
      endIso: new Date(`${q.date}T23:59:59.999+05:00`).toISOString(),
    };
  }
  if (q.weekStart && q.weekEnd) {
    return {
      startIso: new Date(`${q.weekStart}T00:00:00+05:00`).toISOString(),
      endIso: new Date(`${q.weekEnd}T23:59:59.999+05:00`).toISOString(),
    };
  }
  if (q.month) {
    const [yStr, mStr] = q.month.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const lastDay = new Date(year, monthIdx + 1, 0).getDate();
    const lastDayStr = String(lastDay).padStart(2, '0');
    return {
      startIso: new Date(`${q.month}-01T00:00:00+05:00`).toISOString(),
      endIso: new Date(`${q.month}-${lastDayStr}T23:59:59.999+05:00`).toISOString(),
    };
  }

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = String(new Date(y, now.getMonth() + 1, 0).getDate()).padStart(2, '0');
  return {
    startIso: new Date(`${y}-${m}-01T00:00:00+05:00`).toISOString(),
    endIso: new Date(`${y}-${m}-${lastDay}T23:59:59.999+05:00`).toISOString(),
  };
}

/**
 * GET /api/finance/business-report
 * Единый отчёт доходов, кассовых расходов, топливного баланса и сопутствующих расходов бизнеса (OPEX).
 */
export const GET = createWebApiHandler(
  {
    routeName: 'web:/api/finance/business-report',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
    querySchema,
  },
  async ({ query, auth }) => {
    const supabase = createAdminClient();
    const { startIso, endIso } = resolveRangeFromQuery(query);

    const report = await fetchPeriodBusinessReport(supabase, {
      startIso,
      endIso,
      organizationId: auth.organizationId,
      orgSettings: auth.orgSettings,
      includeGarage: auth.enabledModules.includes('garage'),
    });

    return NextResponse.json(report);
  },
);
