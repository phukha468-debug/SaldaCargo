import { cleanOrderNotes, formatPhone } from '@saldacargo/shared';

export type CombinedGarageOrderDocType = 'works' | 'agreement' | 'parts';

export interface CombinedGarageOrderWork {
  id: string;
  status: string;
  quantity: number | null;
  norm_minutes: number | null;
  actual_minutes: number | null;
  price_client: string | null;
  work_description: string | null;
  custom_work_name: string | null;
  work_catalog: { name: string } | null;
  mechanic_name?: string | null;
  second_mechanic_name?: string | null;
}

export interface CombinedGarageOrderPart {
  id: string;
  quantity: number | null;
  unit_price: string | null;
  client_price: string | null;
  custom_part_name: string | null;
  unit: string | null;
  part: { name: string; unit: string } | null;
}

export interface CombinedGarageOrderItem {
  id: string;
  order_number: number;
  created_at: string;
  machine_type: 'own' | 'client' | string;
  problem_description: string | null;
  admin_note: string | null;
  mechanic_note: string | null;
  odometer_start: number | null;
  odometer_end: number | null;
  client_name: string | null;
  client_phone: string | null;
  client_vehicle_brand: string | null;
  client_vehicle_model: string | null;
  client_vehicle_reg: string | null;
  asset: { short_name: string; reg_number: string } | null;
  mechanic: { name: string } | null;
  second_mechanic: { name: string } | null;
  works: CombinedGarageOrderWork[];
  parts: CombinedGarageOrderPart[];
}

export interface CombinedGaragePrintSettings {
  hourlyRate: number;
  hourlyRateOwn: number;
  companyName: string;
  companyAddress: string;
  companyPhone: string;
}

export interface CombinedGaragePrintOverrides {
  clientName?: string;
  vehicle?: string;
  clientPhone?: string;
}

export interface CombinedGaragePrintInput {
  orders: CombinedGarageOrderItem[];
  doc: CombinedGarageOrderDocType;
  settings: CombinedGaragePrintSettings;
  overrides?: CombinedGaragePrintOverrides;
}

export interface CombinedGarageTotals {
  worksTotalKopecks: number;
  partsTotalKopecks: number;
  grandTotalKopecks: number;
  worksTotal: number;
  partsTotal: number;
  grandTotal: number;
  activeWorksCount: number;
  partsCount: number;
}

function escapeHtml(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toKopecks(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const num = typeof raw === 'number' ? raw : Number.parseFloat(String(raw));
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function formatRublesFromKopecks(kopecks: number): string {
  const rubles = kopecks / 100;
  const hasKopecks = kopecks % 100 !== 0;
  return rubles.toLocaleString('ru-RU', {
    minimumFractionDigits: hasKopecks ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

function formatDateRu(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function resolveOrderVehicle(order: CombinedGarageOrderItem): string {
  if (order.machine_type === 'own') {
    const shortName = order.asset?.short_name?.trim() ?? '';
    const reg = order.asset?.reg_number?.trim() ?? '';
    if (shortName && reg) return `${shortName} (${reg})`;
    return shortName || reg;
  }
  return [order.client_vehicle_brand, order.client_vehicle_model, order.client_vehicle_reg]
    .map((s) => s?.trim())
    .filter((s): s is string => Boolean(s))
    .join(' ');
}

function pickBestString(values: Array<string | null | undefined>): string {
  const cleaned = values.map((v) => v?.trim() ?? '').filter((v) => v.length > 0);
  if (cleaned.length === 0) return '';
  // Prefer the first non-empty value (orders are sorted by order_number asc or latest)
  return cleaned[0] ?? '';
}

export function calculateCombinedGarageTotals(
  orders: CombinedGarageOrderItem[],
): CombinedGarageTotals {
  let worksTotalKopecks = 0;
  let partsTotalKopecks = 0;
  let activeWorksCount = 0;
  let partsCount = 0;

  for (const order of orders) {
    for (const w of order.works ?? []) {
      if (w.status === 'cancelled') continue;
      activeWorksCount += 1;
      worksTotalKopecks += toKopecks(w.price_client);
    }
    for (const p of order.parts ?? []) {
      partsCount += 1;
      const qty = p.quantity ?? 1;
      const unitKopecks = toKopecks(p.client_price ?? p.unit_price);
      partsTotalKopecks += Math.round(unitKopecks * qty);
    }
  }

  const grandTotalKopecks = worksTotalKopecks + partsTotalKopecks;

  return {
    worksTotalKopecks,
    partsTotalKopecks,
    grandTotalKopecks,
    worksTotal: worksTotalKopecks / 100,
    partsTotal: partsTotalKopecks / 100,
    grandTotal: grandTotalKopecks / 100,
    activeWorksCount,
    partsCount,
  };
}

export function renderCombinedGarageOrderHtml(input: CombinedGaragePrintInput): string {
  const sortedOrders = [...input.orders].sort((a, b) => a.order_number - b.order_number);
  const { doc, settings, overrides } = input;

  const totals = calculateCombinedGarageTotals(sortedOrders);
  const allOwn = sortedOrders.length > 0 && sortedOrders.every((o) => o.machine_type === 'own');
  const hourlyRate = allOwn ? settings.hourlyRateOwn : settings.hourlyRate;

  const orderNumbersLabel = sortedOrders.map((o) => `НЗ-${o.order_number}`).join(', ');

  const validTimestamps = sortedOrders
    .map((o) => new Date(o.created_at).getTime())
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => a - b);

  let dateLabel = '—';
  if (validTimestamps.length > 0) {
    const firstDate = formatDateRu(new Date(validTimestamps[0]!).toISOString());
    const lastDate = formatDateRu(
      new Date(validTimestamps[validTimestamps.length - 1]!).toISOString(),
    );
    dateLabel = firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`;
  }

  const vehicle =
    overrides?.vehicle?.trim() ||
    pickBestString(sortedOrders.map((o) => resolveOrderVehicle(o))) ||
    '—';

  const clientName =
    overrides?.clientName?.trim() ||
    pickBestString(sortedOrders.map((o) => o.client_name)) ||
    (allOwn ? 'Собственный ТС' : '—');

  const clientPhone =
    overrides?.clientPhone?.trim() ||
    pickBestString(sortedOrders.map((o) => o.client_phone)) ||
    '—';

  const mechanicSet = new Set<string>();
  for (const order of sortedOrders) {
    if (order.mechanic?.name) mechanicSet.add(order.mechanic.name.trim());
    if (order.second_mechanic?.name) mechanicSet.add(order.second_mechanic.name.trim());
    for (const w of order.works ?? []) {
      if (w.status === 'cancelled') continue;
      if (w.mechanic_name) mechanicSet.add(w.mechanic_name.trim());
      if (w.second_mechanic_name) mechanicSet.add(w.second_mechanic_name.trim());
    }
  }
  const mechanicsLabel = Array.from(mechanicSet).filter(Boolean).join(', ') || '—';

  const odoStarts = sortedOrders
    .map((o) => o.odometer_start)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  const odoEnds = sortedOrders
    .map((o) => o.odometer_end)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  const odoStart = odoStarts.length > 0 ? Math.min(...odoStarts) : null;
  const odoEnd = odoEnds.length > 0 ? Math.max(...odoEnds) : null;
  const odometerLabel =
    [
      odoStart ? `Заезд: ${odoStart.toLocaleString('ru-RU')} км` : null,
      odoEnd ? `Выезд: ${odoEnd.toLocaleString('ru-RU')} км` : null,
    ]
      .filter(Boolean)
      .join(' → ') || '—';

  const flatWorks: Array<{ orderNumber: number; work: CombinedGarageOrderWork }> = [];
  const flatParts: Array<{ orderNumber: number; part: CombinedGarageOrderPart }> = [];
  for (const order of sortedOrders) {
    for (const w of order.works ?? []) {
      if (w.status === 'cancelled') continue;
      flatWorks.push({ orderNumber: order.order_number, work: w });
    }
    for (const p of order.parts ?? []) {
      flatParts.push({ orderNumber: order.order_number, part: p });
    }
  }

  const baseStyles = `
  @page { size: A4; margin: 20mm 18mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #111; line-height: 1.4; max-width: 780px; margin: 0 auto; padding: 24px 28px; }
  @media print { body { padding: 0; max-width: none; } .no-print { display: none !important; } }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 12px; gap: 16px; }
  .company-name { font-size: 16px; font-weight: 700; }
  .company-sub { font-size: 10px; color: #555; margin-top: 2px; }
  .doc-title { text-align: right; }
  .doc-title h1 { font-size: 16px; font-weight: 700; }
  .doc-title .doc-num { font-size: 11px; color: #333; margin-top: 3px; }
  .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; border: 1px solid #ddd; border-radius: 4px; padding: 10px 12px; margin-bottom: 12px; background: #fafafa; }
  .info-row { display: flex; gap: 6px; align-items: baseline; }
  .info-label { font-size: 10px; color: #888; white-space: nowrap; min-width: 90px; }
  .info-value { font-size: 11px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  th { background: #1e293b; color: #fff; padding: 5px 6px; font-size: 10px; font-weight: 600; text-align: left; }
  td { padding: 5px 6px; border-bottom: 1px solid #eee; vertical-align: top; font-size: 11px; }
  tr:last-child td { border-bottom: none; }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  .section-title { font-size: 12px; font-weight: 700; color: #1e293b; margin: 14px 0 6px; border-left: 3px solid #1e293b; padding-left: 8px; }
  .muted { color: #666; font-size: 10px; margin-top: 2px; }
  .nz-tag { display: inline-block; font-size: 9px; font-weight: 700; color: #475569; background: #e2e8f0; border-radius: 3px; padding: 1px 4px; margin-right: 4px; font-family: monospace; }
  .bold { font-weight: 600; }
  .center { text-align: center; }
  .right { text-align: right; }
  .totals { display: flex; justify-content: flex-end; margin-bottom: 14px; }
  .totals-table { width: 290px; }
  .totals-table td { border: none; padding: 3px 6px; }
  .totals-table .grand { font-size: 13px; font-weight: 700; border-top: 2px solid #111; padding-top: 5px; }
  .note-box { border: 1px solid #ddd; border-radius: 4px; padding: 8px 10px; margin-bottom: 10px; background: #fffbf0; }
  .note-box .note-label { font-size: 10px; color: #888; margin-bottom: 3px; }
  .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 20px; }
  .sig-line { border-top: 1px solid #333; padding-top: 4px; font-size: 10px; color: #555; }`;

  const renderHeader = (title: string, subtitle: string) => `
<div class="no-print" style="background:#1e293b;color:#fff;padding:10px 16px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;border-radius:6px;gap:12px">
  <span style="font-size:13px;font-weight:600">${escapeHtml(subtitle)} (${escapeHtml(orderNumbersLabel)})</span>
  <button onclick="window.print()" style="background:#fff;color:#1e293b;border:none;padding:6px 16px;border-radius:4px;font-weight:700;cursor:pointer;font-size:12px;white-space:nowrap">🖨 Печать / PDF</button>
</div>
<div class="header">
  <div>
    <div class="company-name">${escapeHtml(settings.companyName)}</div>
    <div class="company-sub">${escapeHtml(settings.companyAddress)}${settings.companyPhone ? ' · ' + escapeHtml(formatPhone(settings.companyPhone)) : ''}</div>
  </div>
  <div class="doc-title">
    <h1>${escapeHtml(title)}</h1>
    <div class="doc-num">${escapeHtml(orderNumbersLabel)} &nbsp;от&nbsp; ${escapeHtml(dateLabel)}</div>
  </div>
</div>
<div class="info-grid">
  <div class="info-row"><span class="info-label">Транспортное средство:</span><span class="info-value">${escapeHtml(vehicle)}</span></div>
  <div class="info-row"><span class="info-label">Заказчик:</span><span class="info-value">${escapeHtml(clientName)}</span></div>
  <div class="info-row"><span class="info-label">Пробег (вход / выход):</span><span class="info-value">${escapeHtml(odometerLabel)}</span></div>
  <div class="info-row"><span class="info-label">Телефон:</span><span class="info-value">${escapeHtml(clientPhone ? formatPhone(clientPhone) : '—')}</span></div>
  <div class="info-row"><span class="info-label">Исполнитель(и):</span><span class="info-value">${escapeHtml(mechanicsLabel)}</span></div>
  <div class="info-row"><span class="info-label">Ставка нормачаса:</span><span class="info-value">${hourlyRate.toLocaleString('ru-RU')} ₽/н·ч</span></div>
</div>`;

  const renderPartsRows = () =>
    flatParts
      .map(({ orderNumber, part }, idx) => {
        const partName = part.part?.name ?? part.custom_part_name ?? '—';
        const partUnit = part.part?.unit ?? part.unit ?? 'шт';
        const qty = part.quantity ?? 1;
        const unitKopecks = toKopecks(part.client_price ?? part.unit_price);
        const rowKopecks = Math.round(unitKopecks * qty);
        return `<tr>
        <td class="center">${idx + 1}</td>
        <td><span class="nz-tag">НЗ-${orderNumber}</span>${escapeHtml(partName)}</td>
        <td class="center">${qty}</td>
        <td class="center">${escapeHtml(partUnit)}</td>
        <td class="right">${unitKopecks > 0 ? formatRublesFromKopecks(unitKopecks) + ' ₽' : '—'}</td>
        <td class="right bold">${rowKopecks > 0 ? formatRublesFromKopecks(rowKopecks) + ' ₽' : '—'}</td>
      </tr>`;
      })
      .join('');

  if (doc === 'parts') {
    const partsRows = renderPartsRows();
    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8"/>
<title>Сводный перечень запчастей (${escapeHtml(orderNumbersLabel)})</title>
<style>${baseStyles}
  th { background: #7c3aed; }
</style>
</head>
<body>
${renderHeader('СВОДНЫЙ ПЕРЕЧЕНЬ ЗАПЧАСТЕЙ', 'Запчасти')}
<div class="section-title">Запасные части и материалы</div>
<table>
  <thead><tr>
    <th style="width:28px">№</th>
    <th>Наименование запчасти / материала</th>
    <th class="center" style="width:50px">Кол-во</th>
    <th class="center" style="width:36px">Ед.</th>
    <th class="right" style="width:90px">Цена за ед.</th>
    <th class="right" style="width:90px">Сумма</th>
  </tr></thead>
  <tbody>${partsRows || '<tr><td colspan="6" style="color:#aaa;font-style:italic;text-align:center;padding:12px">Запчасти не указаны</td></tr>'}</tbody>
</table>
<div class="totals">
  <table class="totals-table">
    <tr><td class="grand">ИТОГО запчасти:</td><td class="right grand">${formatRublesFromKopecks(totals.partsTotalKopecks)} ₽</td></tr>
  </table>
</div>
<div class="signatures" style="margin-top:24px">
  <div>
    <div class="sig-line">Выдал запчасти: _______________________</div>
    <div style="font-size:10px;color:#888;margin-top:2px">&nbsp;</div>
  </div>
  <div>
    <div class="sig-line">Принял мастер: ________________________</div>
    <div style="font-size:10px;color:#888;margin-top:2px">${escapeHtml(mechanicsLabel)}</div>
  </div>
</div>
</body>
</html>`;
  }

  if (doc === 'agreement') {
    const agreementRows = flatWorks
      .map(({ orderNumber, work }, idx) => {
        const name = work.work_catalog?.name ?? work.custom_work_name ?? '—';
        const qty = work.quantity ?? 1;
        const minutes = (work.norm_minutes ?? 0) * qty;
        const hours = (minutes / 60).toFixed(2);
        const priceKopecks = toKopecks(work.price_client);
        return `<tr>
        <td class="center">${idx + 1}</td>
        <td><span class="nz-tag">НЗ-${orderNumber}</span><span class="bold">${escapeHtml(name)}</span></td>
        <td class="center">${qty}</td>
        <td class="center">${hours} н/ч</td>
        <td class="right">${hourlyRate.toLocaleString('ru-RU')}</td>
        <td class="right bold">${priceKopecks > 0 ? formatRublesFromKopecks(priceKopecks) + ' ₽' : '—'}</td>
      </tr>`;
      })
      .join('');

    const partsSection =
      flatParts.length > 0
        ? `<div class="section-title">Запасные части и материалы</div>
<table>
  <thead><tr>
    <th style="width:28px">№</th>
    <th>Наименование запчасти / материала</th>
    <th class="center" style="width:50px">Кол-во</th>
    <th class="center" style="width:36px">Ед.</th>
    <th class="right" style="width:90px">Цена за ед.</th>
    <th class="right" style="width:90px">Сумма</th>
  </tr></thead>
  <tbody>${renderPartsRows()}</tbody>
</table>`
        : '';

    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8"/>
<title>Сводный заказ-наряд на согласование (${escapeHtml(orderNumbersLabel)})</title>
<style>${baseStyles}
  th { background: #d97706; }
</style>
</head>
<body>
${renderHeader('СВОДНЫЙ ЗАКАЗ-НАРЯД НА СОГЛАСОВАНИЕ', 'Предварительный документ')}

<div class="section-title">Планируемый перечень работ</div>
<table>
  <thead><tr>
    <th style="width:28px">№</th>
    <th>Наименование работы</th>
    <th class="center" style="width:40px">Кол-во</th>
    <th class="center" style="width:56px">Н/ч всего</th>
    <th class="right" style="width:70px">Ставка</th>
    <th class="right" style="width:90px">Предв. сумма</th>
  </tr></thead>
  <tbody>${agreementRows || '<tr><td colspan="6" style="color:#aaa;font-style:italic;text-align:center;padding:12px">Работы не указаны</td></tr>'}</tbody>
</table>

${partsSection}

<div class="totals">
  <table class="totals-table">
    <tr><td>Работы:</td><td class="right bold">${formatRublesFromKopecks(totals.worksTotalKopecks)} ₽</td></tr>
    ${totals.partsTotalKopecks > 0 ? `<tr><td>Запчасти и материалы:</td><td class="right bold">${formatRublesFromKopecks(totals.partsTotalKopecks)} ₽</td></tr>` : ''}
    <tr><td class="grand">ПРЕДВАРИТЕЛЬНО к оплате:</td><td class="right grand">${formatRublesFromKopecks(totals.grandTotalKopecks)} ₽</td></tr>
  </table>
</div>

<div class="note-box" style="background:#fffbe0;border:1px solid #fde047;margin-top:14px;padding:10px 12px;font-size:10px;line-height:1.45;color:#713f12;">
  <div style="font-weight:700;color:#854d0e;margin-bottom:4px;font-size:10.5px;">Согласование условий выполнения работ:</div>
  <div>С планируемым объемом, перечнем и предварительной стоимостью работ ознакомлен и согласен. Настоящим Клиент дает согласие на то, что возникшие в процессе дефектовки и ремонта попутные (сопутствующие) и дополнительные работы подлежат устному согласованию с Клиентом (в том числе по телефону).</div>
</div>

<div class="signatures" style="margin-top:20px">
  <div>
    <div class="sig-line">Согласовано (Подпись заказчика): _______________________</div>
    <div style="font-size:10px;color:#888;margin-top:2px">${escapeHtml(clientName)}</div>
  </div>
  <div>
    <div class="sig-line">Заказ-наряд оформил (Мастер / Исполнитель): ________________________</div>
    <div style="font-size:10px;color:#888;margin-top:2px">${escapeHtml(mechanicsLabel)}</div>
  </div>
</div>
</body>
</html>`;
  }

  // doc === 'works': Сводный Акт выполненных работ (работы + запчасти)
  const worksRows = flatWorks
    .map(({ orderNumber, work }, idx) => {
      const name = work.work_catalog?.name ?? work.custom_work_name ?? '—';
      const desc = work.work_description?.trim() ?? '';
      const qty = work.quantity ?? 1;
      const minutes = work.actual_minutes ?? (work.norm_minutes ?? 0) * qty;
      const hours = (minutes / 60).toFixed(2);
      const priceKopecks = toKopecks(work.price_client);
      const status = work.status === 'completed' ? '✓' : '—';
      return `<tr>
        <td class="center">${idx + 1}</td>
        <td>
          <div class="bold"><span class="nz-tag">НЗ-${orderNumber}</span>${escapeHtml(name)}</div>
          ${desc ? `<div class="muted" style="color:#475569;margin-top:3px">${escapeHtml(desc)}</div>` : ''}
        </td>
        <td class="center">${qty}</td>
        <td class="center">${hours} н/ч</td>
        <td class="right">${hourlyRate.toLocaleString('ru-RU')}</td>
        <td class="right bold">${priceKopecks > 0 ? formatRublesFromKopecks(priceKopecks) + ' ₽' : '—'}</td>
        <td class="center">${status}</td>
      </tr>`;
    })
    .join('');

  const partsSection =
    flatParts.length > 0
      ? `<div class="section-title">Запасные части и материалы</div>
<table>
  <thead><tr>
    <th style="width:28px">№</th>
    <th>Наименование запчасти / материала</th>
    <th class="center" style="width:50px">Кол-во</th>
    <th class="center" style="width:36px">Ед.</th>
    <th class="right" style="width:90px">Цена за ед.</th>
    <th class="right" style="width:90px">Сумма</th>
  </tr></thead>
  <tbody>${renderPartsRows()}</tbody>
</table>`
      : '';

  const problemNotes = sortedOrders
    .map((o) => ({ orderNumber: o.order_number, text: cleanOrderNotes(o.problem_description) }))
    .filter((item) => item.text.length > 0)
    .map(
      (item) =>
        `<div><span class="nz-tag">НЗ-${item.orderNumber}</span>${escapeHtml(item.text)}</div>`,
    )
    .join('');

  const mechanicNotes = sortedOrders
    .map((o) => ({ orderNumber: o.order_number, text: cleanOrderNotes(o.mechanic_note) }))
    .filter((item) => item.text.length > 0)
    .map(
      (item) =>
        `<div><span class="nz-tag">НЗ-${item.orderNumber}</span>${escapeHtml(item.text)}</div>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8"/>
<title>Сводный акт выполненных работ (${escapeHtml(orderNumbersLabel)})</title>
<style>${baseStyles}</style>
</head>
<body>
${renderHeader('СВОДНЫЙ АКТ ВЫПОЛНЕННЫХ РАБОТ', 'Сводный заказ-наряд')}

<div class="section-title">Выполненные работы</div>
<table>
  <thead><tr>
    <th style="width:28px">№</th>
    <th>Наименование работы / Подробное описание выполненных работ</th>
    <th class="center" style="width:40px">Кол-во</th>
    <th class="center" style="width:56px">Н/ч всего</th>
    <th class="right" style="width:70px">Ставка</th>
    <th class="right" style="width:80px">Сумма</th>
    <th class="center" style="width:28px">Вып.</th>
  </tr></thead>
  <tbody>${worksRows || '<tr><td colspan="7" style="color:#aaa;font-style:italic;text-align:center;padding:12px">Работы не указаны</td></tr>'}</tbody>
</table>

${partsSection}

<div class="totals">
  <table class="totals-table">
    <tr><td>Работы:</td><td class="right bold">${formatRublesFromKopecks(totals.worksTotalKopecks)} ₽</td></tr>
    ${totals.partsTotalKopecks > 0 ? `<tr><td>Запчасти и материалы:</td><td class="right bold">${formatRublesFromKopecks(totals.partsTotalKopecks)} ₽</td></tr>` : ''}
    <tr><td class="grand">ИТОГО к оплате:</td><td class="right grand">${formatRublesFromKopecks(totals.grandTotalKopecks)} ₽</td></tr>
  </table>
</div>

${problemNotes ? `<div class="note-box"><div class="note-label">Заявленная неисправность:</div>${problemNotes}</div>` : ''}
${mechanicNotes ? `<div class="note-box"><div class="note-label">Детали выполнения (заметки мастера):</div>${mechanicNotes}</div>` : ''}

<div class="note-box" style="background:#f8fafc;border:1px solid #cbd5e1;margin-top:14px;padding:10px 12px;font-size:10px;line-height:1.45;color:#334155;">
  <div style="font-weight:700;color:#0f172a;margin-bottom:4px;font-size:10.5px;">Приемка выполненных работ:</div>
  <div>Работы выполнены в полном объеме, в установленные сроки и с надлежащим качеством. Претензий по объему, качеству и стоимости выполненных работ Клиент не имеет.</div>
</div>

<div class="signatures" style="margin-top:20px">
  <div>
    <div class="sig-line">Работы принял (Подпись заказчика): _______________________</div>
    <div style="font-size:10px;color:#888;margin-top:2px">${escapeHtml(clientName)}</div>
  </div>
  <div>
    <div class="sig-line">Работы сдал (Мастер / Исполнитель): ________________________</div>
    <div style="font-size:10px;color:#888;margin-top:2px">${escapeHtml(mechanicsLabel)}</div>
  </div>
</div>

</body>
</html>`;
}
