import { NextResponse } from 'next/server';
import { createWebApiHandler } from '@/lib/api';

export const POST = createWebApiHandler(
  {
    routeName: 'web:POST /api/ati-expeditor/purge',
    roles: ['owner', 'admin'],
  },
  async () => {
    return NextResponse.json({
      success: true,
      purged_count: 0,
      message:
        'Экспедиторские рейсы перенесены в отдельную таблицу expeditor_orders — лимита 500 записей больше нет, авто-очистка не требуется.',
    });
  },
);
