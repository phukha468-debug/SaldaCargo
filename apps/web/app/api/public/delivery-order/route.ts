/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  DEFAULT_ORGANIZATION_ID,
  getMaxBotEnv,
  getYandexMapsEnv,
  checkRateLimit,
  formatPhone,
  getClientIp,
} from '@saldacargo/shared';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rl = checkRateLimit(`public-delivery:${ip}`, { limit: 20, windowMs: 60 * 1000 });
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Слишком много запросов. Попробуйте через минуту.' },
        {
          status: 429,
          headers: { ...CORS_HEADERS, 'Retry-After': String(rl.retryAfterSeconds) },
        },
      );
    }

    const body = await request.json();

    if (body.action === 'verify_pin') {
      const pin = String(body.pin || '').trim();
      const STORE_PINS: Record<string, { storeKey: string; storeName: string; category: string }> =
        {
          '4141': {
            storeKey: 'tiles',
            storeName: 'Плитка (ул. Рабочей Молодёжи, 41)',
            category: 'build',
          },
          '2727': {
            storeKey: 'levsha',
            storeName: 'Левша (ул. Спортивная, 2, корп. 7)',
            category: 'build',
          },
          '2503': { storeKey: 'doors', storeName: 'Двери (ул. 25 Октября, 3)', category: 'build' },
          '8701': {
            storeKey: 'mebel_angela',
            storeName: 'Магазин «Лайм» (ул. Энгельса, 87, корп. 1)',
            category: 'furniture',
          },
          '0501': {
            storeKey: 'interier',
            storeName: 'Интерьер (ул. Парковая, 5, корп. 1)',
            category: 'furniture',
          },
          '0401': {
            storeKey: 'obstanovochka',
            storeName: 'Обстановочка (ул. Воронова, 4, корп. 1)',
            category: 'furniture',
          },
          '6600': { storeKey: 'admin', storeName: 'Диспетчер SaldaCargo', category: 'all' },
          '1111': {
            storeKey: 'tiles',
            storeName: 'Плитка (ул. Рабочей Молодёжи, 41)',
            category: 'build',
          },
          '2222': {
            storeKey: 'levsha',
            storeName: 'Левша (ул. Спортивная, 2, корп. 7)',
            category: 'build',
          },
          '3333': { storeKey: 'doors', storeName: 'Двери (ул. 25 Октября, 3)', category: 'build' },
          '4444': {
            storeKey: 'mebel_angela',
            storeName: 'Магазин «Лайм» (ул. Энгельса, 87, корп. 1)',
            category: 'furniture',
          },
          '5555': {
            storeKey: 'interier',
            storeName: 'Интерьер (ул. Парковая, 5, корп. 1)',
            category: 'furniture',
          },
          '6666': {
            storeKey: 'obstanovochka',
            storeName: 'Обстановочка (ул. Воронова, 4, корп. 1)',
            category: 'furniture',
          },
          '7777': { storeKey: 'admin', storeName: 'Диспетчер SaldaCargo', category: 'all' },
        };

      const matched = STORE_PINS[pin];
      if (!matched) {
        return NextResponse.json(
          { success: false, error: 'Неверный PIN-код магазина' },
          { status: 401, headers: CORS_HEADERS },
        );
      }

      const yandexApiKey = getYandexMapsEnv()?.apiKey ?? '';

      return NextResponse.json(
        {
          success: true,
          storeKey: matched.storeKey,
          storeName: matched.storeName,
          category: matched.category,
          yandexApiKey,
        },
        { status: 200, headers: CORS_HEADERS },
      );
    }

    const {
      storeName = 'Магазин-партнёр',
      storeCategory = '',
      pickupAddress = '',
      hasPickupCarry = true,
      deliveryAddress = '',
      hasExtraPoint = false,
      extraPointAddress = '',
      extraPointPrice = 0,
      extraDisposalCarry = false,
      distanceKm = 0,
      distanceKmLeg1 = 0,
      distanceKmLeg2 = 0,
      carPrice = 0,
      hasLoaders = false,
      loadersCount = 1,
      loadersCrewText = '',
      items = [],
      cargoCategory = 'standard',
      cargoName = '',
      cargoValue = 0,
      floor = 1,
      elevatorType = 'none',
      hasLongCarry = false,
      loadersPrice = 0,
      totalPrice = 0,
      managerName = '',
      managerPhone = '',
      clientName = '',
      clientPhone = '',
      preferredTime = '',
      deliveryDate = '',
      deliveryTime = '',
      notes = '',
    } = body;

    const rawDelivery = deliveryAddress || body.to || '';
    const rawPickup = pickupAddress || body.from || 'г. Верхняя Салда';
    const rawPhone = clientPhone || body.phone || '';
    const rawName = clientName || body.name || '';
    const isWebsiteOrder = Boolean(
      body.orderSource === 'website' ||
      body.source === 'website' ||
      storeName === 'Онлайн-заявка на рейс' ||
      (typeof storeName === 'string' && storeName.toLowerCase().includes('сайт')),
    );

    if (!rawPhone || (!rawDelivery && !isWebsiteOrder)) {
      return NextResponse.json(
        { error: 'Укажите контактный телефон и адрес' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    const finalDelivery = rawDelivery || 'г. Верхняя Салда';
    const finalPickup = rawPickup || 'г. Верхняя Салда';
    const finalPhone = rawPhone;
    const finalName = rawName || 'Клиент с сайта';

    const orderNumber = `№${Date.now().toString().slice(-4)}`;

    let categoryLabel = 'Стандартный (до 25 кг)';
    if (cargoCategory === 'oversized') categoryLabel = 'Негабаритный (диван, матрас 160+, шкаф)';
    if (cargoCategory === 'heavy') categoryLabel = 'Тяжёлый (> 45 кг: двери, сейф, ванна)';

    let elevatorLabel = 'Без лифта (пешком)';
    if (elevatorType === 'cargo') elevatorLabel = 'Грузовой лифт';
    if (elevatorType === 'passenger') elevatorLabel = 'Пассажирский лифт';

    const isLoaders = Boolean(hasLoaders && hasLoaders !== 'false' && hasLoaders !== '0');

    const crewLine = loadersCrewText
      ? loadersCrewText
      : loadersCount === 1
        ? '1 чел. (водитель один)'
        : loadersCount === 2
          ? '2 чел. (водитель + напарник)'
          : `${loadersCount} чел. (усиленная бригада)`;

    const itemsLines =
      items && Array.isArray(items) && items.length > 0
        ? items.map(
            (it: any) =>
              `  • ${it.name}: ${it.count} ${it.unit || 'шт'} (${(it.pricePerFloor || 0) * (it.count || 1)} ₽/эт)`,
          )
        : cargoName
          ? [`  • Номенклатура: ${cargoName}`, `  • Категория: ${categoryLabel}`]
          : [];

    const isDisposal =
      (body.extraPointMode === 'disposal' ||
        (extraPointAddress && extraPointAddress.toLowerCase().includes('выброс')) ||
        (extraPointAddress && extraPointAddress.toLowerCase().includes('утилизац'))) &&
      Boolean(hasExtraPoint);

    const routeHeaderLines =
      hasExtraPoint && extraPointAddress
        ? isDisposal
          ? [
              `📍 МАРШРУТ:`,
              `  1. Погрузка: ${finalPickup || storeName}`,
              `  2. Доставка: ${finalDelivery}`,
              `  🗑 ВЫБРОСИТЬ СТАРУЮ МЕБЕЛЬ (утилизация: +1 000 ₽ фикс)`,
              `     └ Внимание: выносится только мебель в объёме оплаченного подъёма`,
              `🛣 Дистанция доставки: ${distanceKm} км`,
            ]
          : [
              `📍 МАРШРУТ (через 2 точки):`,
              `  1. Погрузка: ${finalPickup || storeName}`,
              `  2. Точка А (доставка): ${finalDelivery}`,
              `  3. Точка Б (заезд): ${extraPointAddress}`,
              `🛣 Дистанция: ${distanceKm} км${distanceKmLeg1 && distanceKmLeg2 ? ` (Плечо 1: ${distanceKmLeg1} км + Плечо 2: ${distanceKmLeg2} км)` : ''}`,
            ]
        : [
            `📍 Откуда: ${finalPickup || storeName}`,
            `🏁 Куда: ${finalDelivery}`,
            `🛣 Дистанция: ${distanceKm} км`,
          ];

    const timeDisplay =
      deliveryDate || deliveryTime
        ? `${deliveryDate || 'Сегодня'}${deliveryTime ? ` (${deliveryTime})` : ''}`
        : preferredTime || 'Ближайшее время';

    const nowStr = new Date().toLocaleString('ru-RU', { timeZone: 'Asia/Yekaterinburg' });

    let messageText = '';
    if (isWebsiteOrder) {
      messageText = [
        `🚚 НОВАЯ ОНЛАЙН-ЗАЯВКА НА РЕЙС`,
        `━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `📦 Номер заявки: ${orderNumber}`,
        `👤 Клиент / Организация: ${finalName}`,
        `📞 Телефон для связи: ${formatPhone(finalPhone)}`,
        `📍 Маршрут:`,
        `   • Откуда (Пункт А): ${finalPickup}`,
        `   • Куда (Пункт Б): ${finalDelivery}`,
        notes ? `\n📋 Параметры груза и расчет:\n${notes}` : null,
        totalPrice ? `💰 Расчетная сумма: ~${Number(totalPrice).toLocaleString('ru-RU')} ₽` : null,
        ``,
        `⏰ Время заявки: ${nowStr} (Екб)`,
        `🌐 Источник: Сайт tk501.ru / ancargo66.ru`,
        `━━━━━━━━━━━━━━━━━━━━━━━━━`,
      ]
        .filter((line) => line !== null)
        .join('\n');
    } else {
      messageText = [
        `🚚 НОВЫЙ ЗАКАЗ ИЗ МАГАЗИНА: «${storeName.toUpperCase()}»`,
        `━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `🏬 Отправитель (магазин): ${storeName}`,
        `📦 Номер заявки: ${orderNumber}`,
        `📅 Дата и время доставки: ${timeDisplay}`,
        ...routeHeaderLines,
        ``,
        ...(isLoaders
          ? [
              `📦 ГРУЗ И ПРР:`,
              ...itemsLines,
              cargoValue > 0 ? `• Стоимость товара: ${cargoValue.toLocaleString('ru-RU')} ₽` : null,
              cargoValue > 30000 ? `  *(Ответственность: +100 ₽/эт за ценный груз)*` : null,
              `• Состав бригады: ${crewLine}`,
              `• Этаж доставки: ${floor} эт. (${elevatorLabel})`,
              hasLongCarry ? `• Пронос от машины: более 25 м (+1 этаж к заносу)` : null,
              hasPickupCarry === false
                ? `• Погрузка в магазине: силами магазина (без выноса)`
                : null,
              ``,
            ]
          : [`📦 УСЛУГА:`, `• Доставка автомобилем (без грузчиков / без ПРР)`, ``]),
        `💰 РАСЧЁТ СТОИМОСТИ:`,
        `• Автомобиль: ${Number(carPrice).toLocaleString('ru-RU')} ₽${
          hasExtraPoint
            ? isDisposal
              ? ` (вкл. утилизацию старой мебели +${extraPointPrice || 1000} ₽)`
              : ` (вкл. заезд во 2-ю точку +${extraPointPrice || 500} ₽)`
            : ''
        }`,
        isLoaders
          ? `• Погрузка и занос (ПРР): ${Number(loadersPrice).toLocaleString('ru-RU')} ₽`
          : null,
        `━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `ИТОГО К ОПЛАТЕ: ${Number(totalPrice).toLocaleString('ru-RU')} ₽`,
        ``,
        `👤 КОНТАКТЫ:`,
        `• Клиент: ${finalName || 'Получатель'} (${formatPhone(finalPhone)})`,
        managerName || managerPhone
          ? `• Менеджер магазина: ${managerName} (${formatPhone(managerPhone)})`
          : null,
        notes ? `• Примечание: ${notes}` : null,
      ]
        .filter((line) => line !== null)
        .join('\n');
    }

    const supabaseAdmin = createAdminClient();

    try {
      await (supabaseAdmin.from('audit_log') as any).insert({
        organization_id: DEFAULT_ORGANIZATION_ID,
        table_name: 'delivery_requests',
        record_id: '00000000-0000-0000-0000-000000000000',
        action: 'insert',
        new_values: {
          order_number: orderNumber,
          store_name: storeName,
          store_category: storeCategory,
          pickup_address: finalPickup,
          has_pickup_carry: hasPickupCarry,
          delivery_address: finalDelivery,
          has_extra_point: Boolean(hasExtraPoint),
          extra_point_address: extraPointAddress || '',
          extra_point_price: extraPointPrice || 0,
          extra_disposal_carry: Boolean(extraDisposalCarry),
          distance_km: distanceKm,
          distance_km_leg1: distanceKmLeg1 || 0,
          distance_km_leg2: distanceKmLeg2 || 0,
          car_price: carPrice,
          has_loaders: isLoaders,
          loaders_count: loadersCount,
          items: items || [],
          cargo_category: cargoCategory,
          cargo_name: cargoName,
          cargo_value: cargoValue,
          floor,
          elevator_type: elevatorType,
          has_long_carry: hasLongCarry,
          loaders_price: loadersPrice,
          total_price: totalPrice,
          client_name: finalName,
          client_phone: finalPhone,
          manager_name: managerName,
          manager_phone: managerPhone,
          preferred_time: timeDisplay,
          delivery_date: deliveryDate,
          delivery_time: deliveryTime,
          notes,
          is_website_order: isWebsiteOrder,
          created_at: new Date().toISOString(),
        },
      });
    } catch (dbErr) {
      console.error('Failed to log delivery order in database:', dbErr);
    }

    // 2. Отправляем в MAX Бот администраторам и диспетчеру
    const maxToken = getMaxBotEnv()?.token;
    if (maxToken) {
      try {
        const { data: adminUsers } = await (supabaseAdmin
          .from('users')
          .select('id, name, max_user_id, roles') as any);

        const recipients = (adminUsers ?? [])
          .filter(
            (u: any) =>
              u.max_user_id &&
              (u.roles?.includes('admin') ||
                u.roles?.includes('owner') ||
                u.roles?.includes('dispatcher')),
          )
          .map((u: any) => u.max_user_id);

        const uniqueRecipients = Array.from(new Set([...recipients, '56628256', '76489387']));

        await Promise.all(
          uniqueRecipients.map(async (userId) => {
            try {
              const res = await fetch(`https://botapi.max.ru/messages?user_id=${userId}`, {
                method: 'POST',
                headers: {
                  Authorization: maxToken,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ text: messageText }),
              });
              if (!res.ok) {
                const errText = await res.text();
                console.error(
                  `Failed to send MAX notification to ${userId}: HTTP ${res.status} - ${errText}`,
                );
              }
            } catch (e) {
              console.error(`Failed to send MAX notification to ${userId}:`, e);
            }
          }),
        );
      } catch (maxErr) {
        console.error('MAX Bot error:', maxErr);
      }
    }

    const tgToken = process.env.TELEGRAM_BOT_TOKEN;
    const tgChatId = process.env.TELEGRAM_CHAT_ID;
    if (tgToken && tgChatId) {
      try {
        await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgChatId,
            text: messageText,
          }),
        });
      } catch (tgErr) {
        console.error('Telegram notification error:', tgErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        orderNumber,
        message: 'Заявка успешно оформлена! Машина назначена.',
      },
      { status: 200, headers: CORS_HEADERS },
    );
  } catch (error: any) {
    console.error('Error handling public delivery order:', error);
    return NextResponse.json(
      { error: error?.message || 'Ошибка сервера при оформлении заявки' },
      { status: 500, headers: CORS_HEADERS },
    );
  }
}

/**
 * GET /api/public/delivery-order
 * Получение списка заявок из audit_log с фильтрацией по магазину и периоду
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const store = searchParams.get('store');
    const fromDate = searchParams.get('fromDate');
    const toDate = searchParams.get('toDate');

    const supabaseAdmin = createAdminClient();

    let query = (supabaseAdmin.from('audit_log') as any)
      .select('id, new_values, changed_at')
      .eq('table_name', 'delivery_requests')
      .order('changed_at', { ascending: false })
      .limit(200);

    if (fromDate) {
      query = query.gte('changed_at', fromDate);
    }
    if (toDate) {
      query = query.lte('changed_at', toDate);
    }

    const { data, error } = await query;
    if (error) throw error;

    let orders = (data || []).map((row: any) => ({
      id: row.id,
      createdAt: row.changed_at,
      ...row.new_values,
    }));

    if (store && store !== 'all') {
      const sLower = store.toLowerCase();
      orders = orders.filter(
        (o: any) =>
          (o.store_name && o.store_name.toLowerCase().includes(sLower)) ||
          (o.storeName && o.storeName.toLowerCase().includes(sLower)),
      );
    }

    // Подсчёт сводки по магазинам
    const storeStats: Record<string, { count: number; totalSum: number }> = {};
    for (const ord of orders) {
      const sName = ord.store_name || ord.storeName || 'Прочие магазины';
      if (!storeStats[sName]) {
        storeStats[sName] = { count: 0, totalSum: 0 };
      }
      storeStats[sName].count += 1;
      storeStats[sName].totalSum += Number(ord.total_price || ord.totalPrice || 0);
    }

    return NextResponse.json(
      {
        success: true,
        orders,
        storeStats,
        totalCount: orders.length,
        grandTotal: orders.reduce(
          (sum: number, o: any) => sum + Number(o.total_price || o.totalPrice || 0),
          0,
        ),
      },
      { status: 200, headers: CORS_HEADERS },
    );
  } catch (error: any) {
    console.error('Error fetching delivery orders:', error);
    return NextResponse.json(
      { error: error?.message || 'Ошибка получения заявок' },
      { status: 500, headers: CORS_HEADERS },
    );
  }
}
