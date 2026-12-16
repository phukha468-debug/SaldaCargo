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

export interface ServiceActLineItem {
  serviceTitle: string;
  quantity: number;
  unit: string;
  vatLabel: string;
  unitPrice: string; // DECIMAL(12,2) string
  totalAmount: string; // DECIMAL(12,2) string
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
  /** Опциональный список строк для сводного Акта (если не передан — строится 1 строка из полей выше). */
  items?: ServiceActLineItem[];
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

function formatPhoneDisplayRu(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Если номер записан через точки (например +7.963.0.501.501), заменяем их на пробелы
  if (trimmed.includes('.')) {
    return trimmed.replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
  }
  // Если уже отформатирован пробелами или дефисами — сохраняем формат пользователя
  if (/[\s\-()]/.test(trimmed)) {
    return trimmed;
  }
  // Слитный российский номер из 11 цифр (+7XXXXXXXXXX / 7XXXXXXXXXX / 8XXXXXXXXXX)
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return `+7 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9, 11)}`;
  }
  return trimmed;
}

const CARGO_VAN_SVG = `<svg class="brand-van-svg" viewBox="0 0 120 112" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <!-- Зеркала -->
  <rect x="6" y="42" width="12" height="17" rx="3.5" fill="#f29c17" stroke="#1b1f27" stroke-width="2.6"/>
  <path d="M18 47H24V54H18" fill="#f29c17" stroke="#1b1f27" stroke-width="2.4"/>
  <rect x="102" y="42" width="12" height="17" rx="3.5" fill="#f29c17" stroke="#1b1f27" stroke-width="2.6"/>
  <path d="M102 47H96V54H102" fill="#f29c17" stroke="#1b1f27" stroke-width="2.4"/>
  <!-- Колёса -->
  <rect x="23" y="92" width="17" height="15" rx="3" fill="#f29c17" stroke="#1b1f27" stroke-width="2.6"/>
  <rect x="80" y="92" width="17" height="15" rx="3" fill="#f29c17" stroke="#1b1f27" stroke-width="2.6"/>
  <!-- Основной кузов -->
  <path d="M27 12C27 7 31 5 60 5C89 5 93 7 93 12L99 42L101 66L100 92C100 95 97 97 93 97H27C23 97 20 95 20 92L19 66L21 42L27 12Z" fill="#f29c17" stroke="#1b1f27" stroke-width="2.8" stroke-linejoin="round"/>
  <!-- Выштамповка на крыше -->
  <path d="M38 7L41 18C41.5 20 43 21 45 21H75C77 21 78.5 20 79 18L82 7" stroke="#1b1f27" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M31 11L27 28" stroke="#1b1f27" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M89 11L93 28" stroke="#1b1f27" stroke-width="1.8" stroke-linecap="round"/>
  <!-- Лобовое стекло -->
  <path d="M27 32C27.5 29 30 27 34 27H86C90 27 92.5 29 93 32L95 51C95.3 53.5 93.5 55 91 55H29C26.5 55 24.7 53.5 25 51L27 32Z" fill="#f29c17" stroke="#1b1f27" stroke-width="3.2"/>
  <!-- Пассажирские сиденья слева -->
  <rect x="35" y="36" width="10" height="7.5" rx="3" fill="#1b1f27"/>
  <rect x="48" y="36" width="10" height="7.5" rx="3" fill="#1b1f27"/>
  <path d="M33 49C33 45.5 35.5 44 39 44H54C57.5 44 60 45.5 60 49V54H33V49Z" fill="#1b1f27"/>
  <!-- Водитель и руль справа -->
  <rect x="72" y="35" width="10" height="8.5" rx="3.8" fill="#1b1f27"/>
  <path d="M67 54C67.5 47.5 71 44.5 77 44.5C83 44.5 86.5 47.5 87 54H67Z" fill="#1b1f27"/>
  <path d="M69.5 53.5C70.8 49.5 73.5 47.8 77 47.8C80.5 47.8 83.2 49.5 84.5 53.5" stroke="#f29c17" stroke-width="2.1" stroke-linecap="round"/>
  <!-- Линии капота -->
  <path d="M33 59L38 69" stroke="#1b1f27" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M87 59L82 69" stroke="#1b1f27" stroke-width="2.2" stroke-linecap="round"/>
  <!-- Фары -->
  <path d="M22 68L31 64L37 77L23 76Z" fill="#f29c17" stroke="#1b1f27" stroke-width="2.4" stroke-linejoin="round"/>
  <circle cx="29" cy="71.5" r="3.4" stroke="#1b1f27" stroke-width="2"/>
  <path d="M98 68L89 64L83 77L97 76Z" fill="#f29c17" stroke="#1b1f27" stroke-width="2.4" stroke-linejoin="round"/>
  <circle cx="91" cy="71.5" r="3.4" stroke="#1b1f27" stroke-width="2"/>
  <!-- Решётка радиатора -->
  <path d="M40 69H80L76 85H44L40 69Z" fill="#1b1f27"/>
  <path d="M42 74H78M43.5 79H76.5" stroke="#f29c17" stroke-width="2"/>
  <path d="M51 69L52.5 85M69 69L67.5 85" stroke="#f29c17" stroke-width="1.8"/>
  <path d="M57 71H63L62.2 77.5L60 79.2L57.8 77.5L57 71Z" fill="#f29c17" stroke="#1b1f27" stroke-width="1.2"/>
  <!-- Нижний бампер и противотуманки -->
  <path d="M22 82C28 86 35 88 44 88H76C85 88 92 86 98 82" stroke="#1b1f27" stroke-width="2.2" stroke-linecap="round"/>
  <circle cx="30" cy="88.5" r="3.2" fill="#1b1f27"/>
  <circle cx="30" cy="88.5" r="1.4" fill="#f29c17"/>
  <circle cx="90" cy="88.5" r="3.2" fill="#1b1f27"/>
  <circle cx="90" cy="88.5" r="1.4" fill="#f29c17"/>
  <rect x="44" y="90.5" width="32" height="3.2" rx="1.5" fill="#1b1f27"/>
</svg>`;

/**
 * Генерирует самодостаточную A4 HTML-страницу закрывающего Акта выполненных работ.
 * Все реквизиты и брендинг передаются динамически из карточки организации и контрагента (без хардкода).
 */
export function generateServiceActHtml(input: ServiceActPrintInput): string {
  const dateLong = formatActDateLongRu(input.actDate);
  const executorLine = escapeHtml(buildPartyRequisitesLine(input.executor));
  const customerLine = escapeHtml(buildPartyRequisitesLine(input.customer));
  const totalAmountFmt = formatMoneyTableRu(input.totalAmount);
  const wordsLine = escapeHtml(rublesInWords(input.totalAmount));
  const phoneDisplay = formatPhoneDisplayRu(input.executor.phone);
  const lineItems: ServiceActLineItem[] =
    input.items && input.items.length > 0
      ? input.items
      : [
          {
            serviceTitle: input.serviceTitle,
            quantity: input.quantity,
            unit: input.unit,
            vatLabel: input.vatLabel,
            unitPrice: input.unitPrice,
            totalAmount: input.totalAmount,
          },
        ];

  const rowsHtml = lineItems
    .map((item, idx) => {
      const qtyDisplay = Number.isInteger(item.quantity)
        ? String(item.quantity)
        : item.quantity.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
      const itemUnitPriceFmt = formatMoneyTableRu(item.unitPrice);
      const itemTotalFmt = formatMoneyTableRu(item.totalAmount);
      return `        <tr>
          <td class="col-num">${idx + 1}</td>
          <td>${escapeHtml(item.serviceTitle)}</td>
          <td class="col-qty">${escapeHtml(qtyDisplay)}</td>
          <td class="col-unit">${escapeHtml(item.unit)}</td>
          <td class="col-vat">${escapeHtml(item.vatLabel)}</td>
          <td class="col-money">${escapeHtml(itemUnitPriceFmt)}</td>
          <td class="col-money">${escapeHtml(itemTotalFmt)}</td>
        </tr>`;
    })
    .join('\n');

  const brandBadgeHtml =
    input.executor.logoUrl || phoneDisplay || input.executor.brandTitle
      ? `
      <div class="brand-badge">
        ${
          input.executor.logoUrl
            ? `<img src="${escapeHtml(input.executor.logoUrl)}" alt="" class="brand-logo" />`
            : CARGO_VAN_SVG
        }
        <div class="brand-meta">
          <div class="brand-title">${escapeHtml(input.executor.brandTitle || 'ГРУЗОПЕРЕВОЗКИ')}</div>
          ${phoneDisplay ? `<div class="brand-phone">${escapeHtml(phoneDisplay)}</div>` : ''}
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
      * {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none !important; }
      .sheet { max-width: none; padding: 0; box-shadow: none; border-radius: 0; }
    }
    .doc-header {
      display: flex;
      align-items: center;
      gap: 34px;
      margin-bottom: 24px;
      flex-wrap: wrap;
    }
    .brand-badge {
      background: #1b1f27;
      border: 2.5px solid #e89b1c;
      border-radius: 7px;
      box-shadow: 0 0 0 1.5px #1b1f27;
      padding: 6px 12px 6px 10px;
      display: inline-flex;
      align-items: center;
      gap: 10px;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .brand-van-svg {
      width: 56px;
      height: 52px;
      flex-shrink: 0;
      display: block;
    }
    .brand-logo { width: 52px; height: 52px; object-fit: contain; border-radius: 4px; }
    .brand-meta {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      justify-content: center;
      gap: 4px;
    }
    .brand-title {
      color: #f29c17;
      font-family: 'Arial Narrow', 'Roboto Condensed', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 800;
      font-size: 16px;
      letter-spacing: 0.3px;
      text-transform: uppercase;
      line-height: 1.05;
      text-align: center;
    }
    .brand-phone {
      background: #f29c17;
      color: #1b1f27;
      font-family: 'Arial Narrow', 'Roboto Condensed', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 900;
      font-size: 16px;
      letter-spacing: 0.2px;
      padding: 2px 8px;
      border-radius: 4px;
      display: block;
      text-align: center;
      line-height: 1.15;
      white-space: nowrap;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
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
${rowsHtml}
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
