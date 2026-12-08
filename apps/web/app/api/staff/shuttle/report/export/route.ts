import ExcelJS from 'exceljs';
import { NextResponse } from 'next/server';
import { getShuttleReport, shuttleReportQuerySchema } from '@saldacargo/domain-service';
import { parseMoneyToKopeks } from '@saldacargo/shared';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

function kopeksToRublesNumber(kopeks: number): number {
  return Math.round(kopeks) / 100;
}

function formatDateRu(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function sanitizeFilenamePart(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const MEDIUM_BOTTOM_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'medium', color: { argb: 'FF64748B' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

export const GET = createWebApiHandler(
  {
    routeName: 'GET /api/staff/shuttle/report/export',
    roles: ['owner', 'admin'],
    requiredModule: 'payroll',
    querySchema: shuttleReportQuerySchema,
  },
  async ({ auth, query }) => {
    const supabase = createAdminClient();
    const report = await getShuttleReport(supabase, auth.organizationId, query);

    const items = report.items;
    const firstItem = items[0];

    let routeTitle = 'Развозка персонала';
    let basePriceRub = 0;
    let perStopPriceRub = 0;
    let includedStops = 1;

    if (query.route_id) {
      const { data: routeRow } = await supabase
        .from('shuttle_routes')
        .select(
          'name, origin_name, destination_name, base_price, per_stop_price, included_stops_count',
        )
        .eq('organization_id', auth.organizationId)
        .eq('id', query.route_id)
        .maybeSingle();

      if (routeRow) {
        const origin = String(routeRow.origin_name ?? '').trim();
        const dest = String(routeRow.destination_name ?? '').trim();
        routeTitle = origin && dest ? `${origin} - ${dest}` : String(routeRow.name ?? routeTitle);
        basePriceRub = kopeksToRublesNumber(parseMoneyToKopeks(String(routeRow.base_price ?? '0')));
        perStopPriceRub = kopeksToRublesNumber(
          parseMoneyToKopeks(String(routeRow.per_stop_price ?? '0')),
        );
        includedStops = Number(routeRow.included_stops_count ?? 1);
      }
    } else if (firstItem) {
      const origin = firstItem.route_origin_name?.trim() || '';
      const dest = firstItem.route_destination_name?.trim() || '';
      routeTitle = origin && dest ? `${origin} - ${dest}` : firstItem.route_name || routeTitle;
      basePriceRub = kopeksToRublesNumber(parseMoneyToKopeks(firstItem.base_price_snapshot));
      perStopPriceRub = kopeksToRublesNumber(parseMoneyToKopeks(firstItem.per_stop_snapshot));
      includedStops = firstItem.included_stops_snapshot;
    }

    const workbook = new ExcelJS.Workbook();
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Отчёт', {
      views: [{ state: 'frozen', ySplit: 4 }],
    });

    sheet.columns = [
      { key: 'num', width: 8 },
      { key: 'date', width: 14 },
      { key: 'pickup', width: 32 },
      { key: 'dropoff', width: 32 },
      { key: 'stop_cost', width: 16 },
      { key: 'extra_sum', width: 15 },
      { key: 'total', width: 16 },
      { key: 'note', width: 30 },
    ];

    // Строка 1: базовая стоимость поездки
    sheet.mergeCells('A1:D1');
    const r1Label = sheet.getCell('A1');
    r1Label.value = `Стоимость поездки по маршруту: ${routeTitle}, руб.`;
    r1Label.font = { name: 'Calibri', size: 11, bold: true };
    r1Label.alignment = { vertical: 'middle', horizontal: 'left' };
    const r1Val = sheet.getCell('E1');
    r1Val.value = basePriceRub;
    r1Val.font = { name: 'Calibri', size: 11, bold: true };
    r1Val.alignment = { vertical: 'middle', horizontal: 'center' };
    r1Val.numFmt = '#,##0';
    sheet.getRow(1).height = 22;

    // Строка 2: стоимость доп. адреса
    sheet.mergeCells('A2:D2');
    const r2Label = sheet.getCell('A2');
    const includedText =
      includedStops === 1
        ? ' (1-й адрес входит в базу)'
        : includedStops > 1
          ? ` (первые ${includedStops} адреса входят в базу)`
          : '';
    r2Label.value = `Стоимость дополнительного адреса посадки-высадки, руб.${includedText}`;
    r2Label.font = { name: 'Calibri', size: 11, bold: true };
    r2Label.alignment = { vertical: 'middle', horizontal: 'left' };
    const r2Val = sheet.getCell('E2');
    r2Val.value = perStopPriceRub;
    r2Val.font = { name: 'Calibri', size: 11, bold: true };
    r2Val.alignment = { vertical: 'middle', horizontal: 'center' };
    r2Val.numFmt = '#,##0';
    sheet.getRow(2).height = 22;

    // Строка 3: пустая разделительная
    sheet.getRow(3).height = 10;

    // Строка 4: заголовки таблицы
    const headerRow = sheet.getRow(4);
    headerRow.values = [
      '№ п/п',
      'Дата поездки',
      'Адреса посадки',
      'Адреса высадки',
      'Стоимость, руб.',
      'Сумма, руб.',
      'ИТОГО, руб.',
      'Примечание',
    ];
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 11, bold: true };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE2E8F0' },
      };
      cell.border = MEDIUM_BOTTOM_BORDER;
    });

    let currentRow = 5;
    let grandExtraKopeks = 0;
    let grandTotalKopeks = 0;

    items.forEach((item, idx) => {
      const origin = item.route_origin_name?.trim() || 'Пункт А';
      const destination = item.route_destination_name?.trim() || 'Пункт Б';
      const baseKopeks = parseMoneyToKopeks(item.base_price_snapshot);
      const perStopKopeks = parseMoneyToKopeks(item.per_stop_snapshot);
      const itemIncluded = Math.max(0, item.included_stops_snapshot);
      const stops = item.stops.length > 0 ? item.stops : [];

      const extraStopsCount = Math.max(0, stops.length - itemIncluded);
      const extraKopeks = extraStopsCount * perStopKopeks;
      const totalKopeks = parseMoneyToKopeks(
        item.is_internal ? item.driver_amount : item.client_amount,
      );
      const effectiveTotalKopeks = totalKopeks > 0 ? totalKopeks : baseKopeks + extraKopeks;

      grandExtraKopeks += extraKopeks;
      grandTotalKopeks += effectiveTotalKopeks;

      const noteParts: string[] = [];
      if (item.is_extra) noteParts.push('Доп. рейс');
      if (item.notes?.trim()) noteParts.push(item.notes.trim());
      const noteText = noteParts.join(': ');

      const rowCount = Math.max(1, stops.length);
      const startRow = currentRow;
      const endRow = startRow + rowCount - 1;
      const isToDest = item.direction_type === 'to_destination';
      const isSingle = item.direction_type === 'single' || stops.length === 0;

      for (let sIdx = 0; sIdx < rowCount; sIdx++) {
        const row = sheet.getRow(currentRow);
        const isFirst = sIdx === 0;
        const isLast = sIdx === rowCount - 1;

        let pickup = '';
        let dropoff = '';
        let stopCostKopeks = 0;

        if (isSingle) {
          pickup = origin;
          dropoff = destination;
          stopCostKopeks = 0;
        } else {
          const stopAddr = stops[sIdx] ?? '';
          pickup = isToDest ? stopAddr : isFirst ? destination : '';
          dropoff = isToDest ? (isFirst ? destination : '') : stopAddr;
          stopCostKopeks = sIdx < itemIncluded ? 0 : perStopKopeks;
        }

        row.values = [
          isFirst ? idx + 1 : null,
          isFirst ? formatDateRu(item.work_date) : null,
          pickup,
          dropoff,
          kopeksToRublesNumber(stopCostKopeks),
          isFirst ? kopeksToRublesNumber(extraKopeks) : null,
          isFirst ? kopeksToRublesNumber(effectiveTotalKopeks) : null,
          isFirst ? noteText : null,
        ];
        row.height = 20;

        const rowBorder = isLast ? MEDIUM_BOTTOM_BORDER : THIN_BORDER;

        for (let col = 1; col <= 8; col++) {
          const cell = row.getCell(col);
          cell.font = { name: 'Calibri', size: 11 };
          cell.border = rowBorder;

          if (col === 1 || col === 2) {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
          } else if (col === 3 || col === 4) {
            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          } else if (col === 5) {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.numFmt = '#,##0';
          } else if (col === 6 || col === 7) {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.numFmt = '#,##0';
            if (col === 7) {
              cell.font = { name: 'Calibri', size: 11, bold: true };
            }
          } else if (col === 8) {
            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          }
        }

        currentRow++;
      }

      if (rowCount > 1) {
        sheet.mergeCells(startRow, 1, endRow, 1);
        sheet.mergeCells(startRow, 2, endRow, 2);
        sheet.mergeCells(startRow, 6, endRow, 6);
        sheet.mergeCells(startRow, 7, endRow, 7);
        sheet.mergeCells(startRow, 8, endRow, 8);
      }
    });

    // Итоговая строка
    const totalRow = sheet.getRow(currentRow);
    sheet.mergeCells(currentRow, 1, currentRow, 4);
    totalRow.getCell(1).value = `ИТОГО за период (${items.length} рейсов):`;
    totalRow.getCell(5).value = kopeksToRublesNumber(grandExtraKopeks);
    totalRow.getCell(6).value = kopeksToRublesNumber(grandExtraKopeks);
    totalRow.getCell(7).value = kopeksToRublesNumber(grandTotalKopeks);
    totalRow.getCell(8).value = '';
    totalRow.height = 24;

    for (let col = 1; col <= 8; col++) {
      const cell = totalRow.getCell(col);
      cell.font = { name: 'Calibri', size: 11, bold: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF1F5F9' },
      };
      cell.border = MEDIUM_BOTTOM_BORDER;
      if (col === 1) {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else if (col >= 5 && col <= 7) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.numFmt = '#,##0';
      }
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const safeName = sanitizeFilenamePart(routeTitle) || 'Развозка';
    const fileName = `Отчёт_${safeName}_${formatDateRu(query.date_from)}-${formatDateRu(query.date_to)}.xlsx`;
    const encodedFileName = encodeURIComponent(fileName);

    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="shuttle-report.xlsx"; filename*=UTF-8''${encodedFileName}`,
        'Cache-Control': 'no-store',
      },
    });
  },
);
