import { formatMoneyDisplayRu, parseMoneyToKopeks } from '@saldacargo/shared';

export interface ServiceActPartyDetails {
  name: string;
  inn?: string | null;
  kpp?: string | null;
  legalAddress?: string | null;
  phone?: string | null;
  logoUrl?: string | null;
  brandTitle?: string | null;
}

export interface ServiceActPrintInput {
  actNumber: string;
  actDate: string; // YYYY-MM-DD
  executor: ServiceActPartyDetails;
  customer: ServiceActPartyDetails;
  serviceTitle: string;
  quantity: number;
  unit: string;
  vatLabel: string;
  unitPrice: string; // DECIMAL(12,2) string
  totalAmount: string; // DECIMAL(12,2) string
}

const MONTHS_GENITIVE_RU = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
] as const;

function escapeHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatActDateLongRu(isoDate: string): string {
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-').map((p) => parseInt(p, 10));
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day || month < 1 || month > 12) {
    return clean;
  }
  return `${day} ${MONTHS_GENITIVE_RU[month - 1]} ${year} г.`;
}

function morphRu(n: number, form1: string, form2: string, form5: string): string {
  const n100 = Math.abs(n) % 100;
  const n10 = n100 % 10;
  if (n100 > 10 && n100 < 20) return form5;
  if (n10 > 1 && n10 < 5) return form2;
  if (n10 === 1) return form1;
  return form5;
}

/**
 * Переводит денежную сумму (строку DECIMAL(12,2), например "13000.00") в сумму прописью на русском языке.
 * Пример: "13000.00" -> "Тринадцать тысяч рублей", "5750.50" -> "Пять тысяч семьсот пятьдесят рублей 50 копеек".
 */
export function rublesInWords(moneyStr: string): string {
  const totalKopeks = Math.abs(parseMoneyToKopeks(moneyStr));
  const rub = Math.floor(totalKopeks / 100);
  const kop = totalKopeks % 100;

  const onesM = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  const onesF = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  const teens = [
    'десять',
    'одиннадцать',
    'двенадцать',
    'тринадцать',
    'четырнадцать',
    'пятнадцать',
    'шестнадцать',
    'семнадцать',
    'восемнадцать',
    'девятнадцать',
  ];
  const tens = [
    '',
    '',
    'двадцать',
    'тридцать',
    'сорок',
    'пятьдесят',
    'шестьдесят',
    'семьдесят',
    'восемьдесят',
    'девяносто',
  ];
  const hundreds = [
    '',
    'сто',
    'двести',
    'триста',
    'четыреста',
    'пятьсот',
    'шестьсот',
    'семьсот',
    'восемьсот',
    'девятьсот',
  ];

  function triadToWords(num: number, feminine: boolean): string[] {
    const out: string[] = [];
    const h = Math.floor(num / 100);
    const rem = num % 100;
    const t = Math.floor(rem / 10);
    const o = rem % 10;

    if (h > 0 && hundreds[h]) out.push(hundreds[h]!);
    if (rem >= 10 && rem < 20) {
      const teenWord = teens[rem - 10];
      if (teenWord) out.push(teenWord);
    } else {
      if (t >= 2 && tens[t]) out.push(tens[t]!);
      const oneWord = feminine ? onesF[o] : onesM[o];
      if (o > 0 && oneWord) out.push(oneWord);
    }
    return out;
  }

  const words: string[] = [];

  if (rub === 0) {
    words.push('ноль');
  } else {
    const billions = Math.floor(rub / 1_000_000_000);
    const millions = Math.floor((rub % 1_000_000_000) / 1_000_000);
    const thousands = Math.floor((rub % 1_000_000) / 1_000);
    const rest = rub % 1_000;

    if (billions > 0) {
      words.push(
        ...triadToWords(billions, false),
        morphRu(billions, 'миллиард', 'миллиарда', 'миллиардов'),
      );
    }
    if (millions > 0) {
      words.push(
        ...triadToWords(millions, false),
        morphRu(millions, 'миллион', 'миллиона', 'миллионов'),
      );
    }
    if (thousands > 0) {
      words.push(...triadToWords(thousands, true), morphRu(thousands, 'тысяча', 'тысячи', 'тысяч'));
    }
    if (rest > 0) {
      words.push(...triadToWords(rest, false));
    }
  }

  words.push(morphRu(rub, 'рубль', 'рубля', 'рублей'));

  if (kop > 0) {
    words.push(String(kop).padStart(2, '0'), morphRu(kop, 'копейка', 'копейки', 'копеек'));
  }

  const sentence = words.join(' ');
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export function buildPartyRequisitesLine(party: ServiceActPartyDetails): string {
  const chunks: string[] = [party.name.trim()];
  if (party.inn?.trim()) chunks.push(`ИНН ${party.inn.trim()}`);
  if (party.kpp?.trim()) chunks.push(`КПП ${party.kpp.trim()}`);
  if (party.legalAddress?.trim()) chunks.push(party.legalAddress.trim());
  return chunks.filter(Boolean).join(', ');
}

function formatMoneyTableRu(moneyStr: string): string {
  const kopeks = parseMoneyToKopeks(moneyStr);
  const absKop = Math.abs(kopeks);
  const rub = Math.floor(absKop / 100);
  const kop = absKop % 100;
  const rubFormatted = rub.toLocaleString('ru-RU');
  const sign = kopeks < 0 ? '-' : '';
  return `${sign}${rubFormatted},${String(kop).padStart(2, '0')}`;
}

/**
 * Генерирует самодостаточную A4 HTML-страницу закрывающего Акта выполненных работ.
 * Все реквизиты и брендинг передаются динамически из карточки организации и контрагента (без хардкода).
 */
export function generateServiceActHtml(input: ServiceActPrintInput): string {
  const dateLong = formatActDateLongRu(input.actDate);
  const executorLine = escapeHtml(buildPartyRequisitesLine(input.executor));
  const customerLine = escapeHtml(buildPartyRequisitesLine(input.customer));
  const unitPriceFmt = formatMoneyTableRu(input.unitPrice);
  const totalAmountFmt = formatMoneyTableRu(input.totalAmount);
  const wordsLine = escapeHtml(rublesInWords(input.totalAmount));
  const qtyDisplay = Number.isInteger(input.quantity)
    ? String(input.quantity)
    : input.quantity.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

  const brandBadgeHtml =
    input.executor.logoUrl || input.executor.phone || input.executor.brandTitle
      ? `
      <div class="brand-badge">
        ${
          input.executor.logoUrl
            ? `<img src="${escapeHtml(input.executor.logoUrl)}" alt="" class="brand-logo" />`
            : `<svg width="40" height="34" viewBox="0 0 48 40" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="8" y="4" width="32" height="26" rx="5" fill="#e59423"/>
                <rect x="12" y="9" width="24" height="10" rx="2" fill="#222"/>
                <rect x="6" y="24" width="36" height="8" rx="3" fill="#d17e13"/>
                <circle cx="13" cy="28" r="2.5" fill="#fff"/>
                <circle cx="35" cy="28" r="2.5" fill="#fff"/>
                <rect x="10" y="32" width="6" height="5" rx="1.5" fill="#111"/>
                <rect x="32" y="32" width="6" height="5" rx="1.5" fill="#111"/>
              </svg>`
        }
        <div class="brand-meta">
          <div class="brand-title">${escapeHtml(input.executor.brandTitle || 'ГРУЗОПЕРЕВОЗКИ')}</div>
          ${
            input.executor.phone
              ? `<div class="brand-phone">${escapeHtml(input.executor.phone)}</div>`
              : ''
          }
        </div>
      </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <title>Акт № ${escapeHtml(input.actNumber)} от ${escapeHtml(dateLong)} (${escapeHtml(formatMoneyDisplayRu(input.totalAmount))})</title>
  <style>
    @page { size: A4; margin: 18mm 18mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 12px;
      color: #111111;
      background: #f1f5f9;
      line-height: 1.45;
      padding: 20px;
    }
    .toolbar {
      max-width: 794px;
      margin: 0 auto 14px auto;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 16px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .toolbar-title { font-size: 13px; font-weight: 700; }
    .toolbar-actions { display: flex; gap: 8px; }
    .btn {
      border: none;
      border-radius: 7px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-primary { background: #f59e0b; color: #111111; }
    .btn-ghost { background: #1e293b; color: #e2e8f0; }
    .sheet {
      max-width: 794px;
      margin: 0 auto;
      background: #ffffff;
      padding: 40px 46px;
      border-radius: 8px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none !important; }
      .sheet { max-width: none; padding: 0; box-shadow: none; border-radius: 0; }
    }
    .doc-header {
      display: flex;
      align-items: center;
      gap: 24px;
      margin-bottom: 26px;
      flex-wrap: wrap;
    }
    .brand-badge {
      background: #1c1c1c;
      border: 2px solid #d98218;
      border-radius: 8px;
      padding: 8px 12px;
      display: inline-flex;
      align-items: center;
      gap: 10px;
    }
    .brand-logo { width: 40px; height: 40px; object-fit: cover; border-radius: 6px; }
    .brand-title {
      color: #e59423;
      font-weight: 800;
      font-size: 13px;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      line-height: 1.15;
    }
    .brand-phone {
      background: #e59423;
      color: #111111;
      font-weight: 900;
      font-size: 13px;
      padding: 1px 6px;
      border-radius: 3px;
      margin-top: 3px;
      display: inline-block;
      line-height: 1.2;
    }
    .doc-title {
      font-size: 21px;
      font-weight: 700;
      color: #111111;
    }
    .parties { margin-bottom: 20px; }
    .party-row {
      display: grid;
      grid-template-columns: 105px 1fr;
      gap: 10px;
      margin-bottom: 10px;
    }
    .party-label { color: #333333; }
    .party-value { font-weight: 700; color: #111111; text-transform: uppercase; }
    table.items {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 12px;
    }
    table.items th, table.items td {
      border: 1px solid #222222;
      padding: 6px 9px;
      vertical-align: top;
    }
    table.items th {
      text-align: center;
      font-weight: 700;
      background: #fafafa;
    }
    .col-num { width: 38px; text-align: center; }
    .col-qty { width: 64px; text-align: center; }
    .col-unit { width: 58px; text-align: center; }
    .col-vat { width: 76px; text-align: center; }
    .col-money { width: 98px; text-align: right; white-space: nowrap; }
    .totals-row {
      display: flex;
      justify-content: flex-end;
      gap: 24px;
      font-size: 13px;
      font-weight: 700;
      padding: 4px 6px 14px 0;
    }
    .summary-block {
      font-size: 12.5px;
      line-height: 1.55;
      border-bottom: 1.5px solid #222222;
      padding-bottom: 10px;
      margin-bottom: 34px;
    }
    .words-bold {
      font-weight: 700;
      margin: 2px 0 6px 0;
    }
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      font-size: 12.5px;
      font-weight: 700;
      padding: 0 20px 16px 20px;
    }
    .sig-line {
      display: inline-block;
      width: 145px;
      border-bottom: 1.5px solid #111111;
      margin-left: 6px;
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-title">Акт № ${escapeHtml(input.actNumber)} от ${escapeHtml(dateLong)} — ${escapeHtml(totalAmountFmt)} ₽</div>
    <div class="toolbar-actions">
      <button class="btn btn-primary" onclick="window.print()">Печать / Сохранить PDF</button>
      <button class="btn btn-ghost" onclick="window.close()">Закрыть</button>
    </div>
  </div>

  <div class="sheet">
    <div class="doc-header">
      ${brandBadgeHtml}
      <h1 class="doc-title">Акт № ${escapeHtml(input.actNumber)} от ${escapeHtml(dateLong)}</h1>
    </div>

    <div class="parties">
      <div class="party-row">
        <div class="party-label">Исполнитель:</div>
        <div class="party-value">${executorLine}</div>
      </div>
      <div class="party-row">
        <div class="party-label">Заказчик:</div>
        <div class="party-value">${customerLine}</div>
      </div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th class="col-num">№</th>
          <th>Услуга</th>
          <th class="col-qty">кол-во</th>
          <th class="col-unit">Ед.</th>
          <th class="col-vat">НДС</th>
          <th class="col-money">Цена</th>
          <th class="col-money">Сумма</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="col-num">1</td>
          <td>${escapeHtml(input.serviceTitle)}</td>
          <td class="col-qty">${escapeHtml(qtyDisplay)}</td>
          <td class="col-unit">${escapeHtml(input.unit)}</td>
          <td class="col-vat">${escapeHtml(input.vatLabel)}</td>
          <td class="col-money">${escapeHtml(unitPriceFmt)}</td>
          <td class="col-money">${escapeHtml(totalAmountFmt)}</td>
        </tr>
      </tbody>
    </table>

    <div class="totals-row">
      <span>Итого к оплате:</span>
      <span>${escapeHtml(totalAmountFmt)}</span>
    </div>

    <div class="summary-block">
      <div>Всего оказано услуг на сумму ${escapeHtml(totalAmountFmt)} руб.</div>
      <div class="words-bold">${wordsLine}</div>
      <div>Вышеперечисленные услуги оказаны в полном объеме и в установленный срок. Заказчик не имеет претензий по качеству, срокам и объемам оказанных услуг.</div>
    </div>

    <div class="signatures">
      <div>Исполнитель <span class="sig-line"></span></div>
      <div>Заказчик <span class="sig-line"></span></div>
    </div>
  </div>
</body>
</html>`;
}
