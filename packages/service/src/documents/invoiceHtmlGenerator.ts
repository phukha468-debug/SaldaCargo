import { parseMoneyToKopeks } from '@saldacargo/shared';
import { rublesInWords } from './serviceActHtmlGenerator';

export interface InvoicePartyDetails {
  name: string;
  address?: string | null;
  inn?: string | null;
  kpp?: string | null;
  bankAccount?: string | null;
  corrAccount?: string | null;
  bik?: string | null;
  bankName?: string | null;
}

export interface InvoiceLineItem {
  description: string;
  unit?: string | null;
  quantity: number;
  unitPrice: string; // DECIMAL(12,2) string
  amount: string; // DECIMAL(12,2) string
}

export interface InvoicePrintInput {
  invoiceNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  seller: InvoicePartyDetails;
  buyer: InvoicePartyDetails;
  items: InvoiceLineItem[];
  vatLabel?: string | null; // e.g. 'Без НДС.'
}

export interface DefaultInvoiceDescriptionInput {
  routeText?: string | null;
  waybillNumber?: string | null;
  vehicleBrand?: string | null;
  vehicleRegNumber?: string | null;
  driverName?: string | null;
  contractNumber?: string | null;
}

function escapeHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatInvoiceDateRu(isoDate: string): string {
  const clean = isoDate.trim().slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const [year, month, day] = parts;
  if (!year || !month || !day || year.length !== 4) return clean;
  return `${day.padStart(2, '0')}.${month.padStart(2, '0')}.${year}`;
}

export function formatInvoiceMoneyRu(moneyStr: string): string {
  const kopeks = parseMoneyToKopeks(moneyStr);
  const sign = kopeks < 0 ? '-' : '';
  const abs = Math.abs(kopeks);
  const rub = Math.floor(abs / 100);
  const kop = abs % 100;
  const intPart = String(rub).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${intPart},${String(kop).padStart(2, '0')}`;
}

export function formatInvoiceAmountInWords(
  moneyStr: string,
  vatLabel: string | null | undefined = 'Без НДС.',
): string {
  const kopeks = Math.abs(parseMoneyToKopeks(moneyStr));
  const kop = kopeks % 100;
  const baseWords = rublesInWords(moneyStr);
  const withKopeks = kop === 0 ? `${baseWords} 00 копеек` : baseWords;
  const cleanVat = vatLabel?.trim();
  if (!cleanVat) {
    return `${withKopeks}.`;
  }
  const normalizedVat = cleanVat.endsWith('.') ? cleanVat : `${cleanVat}.`;
  return `${withKopeks}. ${normalizedVat}`;
}

export function extractDriverSurname(fullName: string | null | undefined): string {
  const trimmed = fullName?.trim();
  if (!trimmed) return '';
  const firstToken = trimmed.split(/\s+/)[0];
  return firstToken || '';
}

export function extractShortVehicleBrand(rawBrand: string | null | undefined): string {
  const trimmed = rawBrand?.trim();
  if (!trimmed) return '';
  const inParens = trimmed.match(/\(([^)]+)\)/);
  if (inParens?.[1]?.trim()) {
    return inParens[1].trim();
  }
  return trimmed;
}

export function buildDefaultInvoiceDescription(input: DefaultInvoiceDescriptionInput): string {
  const route = input.routeText?.trim();
  const base = route ? `Транспортные услуги по маршруту ${route}.` : 'Транспортные услуги.';

  const details: string[] = [];
  const tn = input.waybillNumber?.trim();
  if (tn) {
    details.push(`ТН №${tn}`);
  }

  const brand = extractShortVehicleBrand(input.vehicleBrand);
  const reg = input.vehicleRegNumber?.trim();
  if (brand && reg) {
    details.push(`а/м ${brand} №${reg}`);
  } else if (reg) {
    details.push(`а/м №${reg}`);
  } else if (brand) {
    details.push(`а/м ${brand}`);
  }

  const surname = extractDriverSurname(input.driverName);
  if (surname) {
    details.push(`вод. ${surname}`);
  }

  const parts: string[] = [base];
  if (details.length > 0) {
    parts.push(`${details.join(', ')}.`);
  }

  const contract = input.contractNumber?.trim();
  if (contract) {
    parts.push(`Договор №${contract}`);
  }

  return parts.join(' ');
}

function renderPartyBlock(
  roleLabel: 'Продавец' | 'Покупатель',
  party: InvoicePartyDetails,
): string {
  const rows: Array<[string, string | null | undefined]> = [
    [roleLabel, party.name],
    ['Адрес', party.address],
    ['ИНН', party.inn],
    ['Расчетный счет', party.bankAccount],
    ['Кор. счет', party.corrAccount],
    ['БИК', party.bik],
    ['Банк', party.bankName],
  ];

  return rows
    .map(([label, value]) => {
      const safeVal = escapeHtml(value?.trim() || '');
      return `<div class="party-line">${label}: ${safeVal}</div>`;
    })
    .join('\n');
}

function formatQtyDisplay(qty: number): string {
  if (!Number.isFinite(qty) || qty === 0) return '';
  return Number.isInteger(qty) ? String(qty) : String(qty).replace('.', ',');
}

export function generateInvoiceHtml(input: InvoicePrintInput): string {
  const safeNumber = escapeHtml(input.invoiceNumber.trim() || '___');
  const formattedDate = escapeHtml(formatInvoiceDateRu(input.invoiceDate));
  const items =
    input.items.length > 0
      ? input.items
      : [
          {
            description: 'Транспортные услуги',
            unit: '',
            quantity: 1,
            unitPrice: '0.00',
            amount: '0.00',
          },
        ];

  let totalKopeks = 0;
  let totalQty = 0;
  for (const item of items) {
    totalKopeks += parseMoneyToKopeks(item.amount);
    totalQty += Number.isFinite(item.quantity) ? item.quantity : 0;
  }
  const totalAmountStr = (totalKopeks / 100).toFixed(2);

  const itemsHtml = items
    .map((item, idx) => {
      const desc = escapeHtml(item.description).replace(/\r?\n/g, '<br />');
      const unit = escapeHtml(item.unit?.trim() || '');
      const qtyStr = escapeHtml(formatQtyDisplay(item.quantity));
      const priceStr = escapeHtml(formatInvoiceMoneyRu(item.unitPrice));
      const amountStr = escapeHtml(formatInvoiceMoneyRu(item.amount));

      return `
        <tr>
          <td class="col-num">${idx + 1}</td>
          <td class="col-desc">${desc}</td>
          <td class="col-unit">${unit}</td>
          <td class="col-qty">${qtyStr}</td>
          <td class="col-price">${priceStr}</td>
          <td class="col-sum">${amountStr}</td>
        </tr>`;
    })
    .join('\n');

  const amountWords = escapeHtml(formatInvoiceAmountInWords(totalAmountStr, input.vatLabel));
  const totalAmountFormatted = escapeHtml(formatInvoiceMoneyRu(totalAmountStr));
  const totalQtyFormatted = escapeHtml(formatQtyDisplay(totalQty));

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Счет № ${safeNumber} от ${formattedDate}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 14mm 12mm 14mm 14mm;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #e5e7eb;
      color: #000000;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 10.5pt;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 18px;
      background: #0f172a;
      color: #ffffff;
      font-size: 13px;
    }
    .toolbar-title {
      font-weight: 700;
    }
    .toolbar-actions {
      display: flex;
      gap: 8px;
    }
    .btn-print {
      background: #10b981;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 7px 14px;
      font-weight: 700;
      font-size: 12.5px;
      cursor: pointer;
    }
    .btn-print:hover {
      background: #059669;
    }
    .btn-close {
      background: #334155;
      color: #f8fafc;
      border: none;
      border-radius: 8px;
      padding: 7px 12px;
      font-weight: 600;
      font-size: 12.5px;
      cursor: pointer;
    }
    .page {
      width: 210mm;
      min-height: 297mm;
      margin: 18px auto;
      padding: 14mm 12mm 14mm 14mm;
      background: #ffffff;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .party-block {
      margin-bottom: 12px;
    }
    .party-line {
      margin: 0;
      padding: 0;
      word-break: break-word;
    }
    .doc-title {
      text-align: center;
      font-size: 12.5pt;
      font-weight: 700;
      margin: 14px 0 10px 0;
    }
    table.items-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10pt;
    }
    table.items-table th,
    table.items-table td {
      border: 1px solid #000000;
      padding: 4px 6px;
      vertical-align: top;
    }
    table.items-table th {
      text-align: center;
      font-weight: 700;
      vertical-align: middle;
    }
    .col-num {
      width: 30px;
      text-align: right;
      white-space: nowrap;
    }
    .col-desc {
      text-align: left;
    }
    .col-unit {
      width: 54px;
      text-align: center;
    }
    .col-qty {
      width: 56px;
      text-align: right;
      white-space: nowrap;
    }
    .col-price {
      width: 88px;
      text-align: right;
      white-space: nowrap;
    }
    .col-sum {
      width: 92px;
      text-align: right;
      white-space: nowrap;
    }
    .total-label-empty {
      border-right: none !important;
    }
    .total-label {
      border-left: none !important;
      text-align: left;
    }
    .amount-words {
      margin-top: 8px;
      font-size: 10pt;
    }
    .signatures {
      margin-top: 44px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 24px;
      font-size: 10.5pt;
    }
    .sig-group {
      display: flex;
      align-items: flex-end;
      gap: 6px;
      white-space: nowrap;
    }
    .sig-line {
      display: inline-block;
      width: 155px;
      border-bottom: 1px solid #000000;
    }
    .page-footer {
      margin-top: 24px;
      text-align: right;
      font-size: 9pt;
    }
    @media print {
      html, body {
        background: #ffffff;
      }
      .toolbar {
        display: none !important;
      }
      .page {
        width: auto;
        min-height: 268mm;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-title">Счет № ${safeNumber} от ${formattedDate}</div>
    <div class="toolbar-actions">
      <button type="button" class="btn-print" onclick="window.print()">🖨️ Печать / Сохранить PDF</button>
      <button type="button" class="btn-close" onclick="window.close()">Закрыть</button>
    </div>
  </div>

  <main class="page">
    <div>
      <div class="party-block">
        ${renderPartyBlock('Продавец', input.seller)}
      </div>

      <div class="party-block">
        ${renderPartyBlock('Покупатель', input.buyer)}
      </div>

      <div class="doc-title">Счет № ${safeNumber} от ${formattedDate}</div>

      <table class="items-table">
        <thead>
          <tr>
            <th class="col-num">№</th>
            <th class="col-desc">Наименование</th>
            <th class="col-unit">Ед.<br />изм</th>
            <th class="col-qty">Кол-во</th>
            <th class="col-price">Цена</th>
            <th class="col-sum">Сумма</th>
          </tr>
        </thead>
        <tbody>
          ${itemsHtml}
          <tr>
            <td class="total-label-empty"></td>
            <td colspan="2" class="total-label">Итого:</td>
            <td class="col-qty">${totalQtyFormatted}</td>
            <td class="col-price"></td>
            <td class="col-sum">${totalAmountFormatted}</td>
          </tr>
        </tbody>
      </table>

      <div class="amount-words">Сумма прописью: ${amountWords}</div>

      <div class="signatures">
        <div class="sig-group">
          <span>Руководитель предприятия</span>
          <span class="sig-line"></span>
        </div>
        <div class="sig-group">
          <span>Бухгалтер</span>
          <span class="sig-line"></span>
        </div>
      </div>
    </div>

    <div class="page-footer">Страница № 1</div>
  </main>
</body>
</html>`;
}
