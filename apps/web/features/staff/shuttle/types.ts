import type { ShuttleDirection, ShuttleInvoiceStatus } from '@saldacargo/shared';

export interface ShuttleStopDto {
  id: string;
  route_id: string;
  address: string;
  sort_order: number;
  is_active: boolean;
}

export interface ShuttleRouteDto {
  id: string;
  organization_id: string;
  name: string;
  origin_name: string;
  destination_name: string;
  is_internal: boolean;
  counterparty_id: string | null;
  counterparty_name: string | null;
  base_price: string;
  per_stop_price: string;
  included_stops_count: number;
  has_stops: boolean;
  sort_order: number;
  is_active: boolean;
  stops: ShuttleStopDto[];
}

export interface ShuttleLogDto {
  id: string;
  organization_id: string;
  driver_id: string;
  driver_name: string | null;
  route_id: string;
  route_name: string | null;
  route_origin_name: string | null;
  route_destination_name: string | null;
  counterparty_id: string | null;
  counterparty_name: string | null;
  is_internal: boolean;
  work_date: string;
  direction_type: ShuttleDirection;
  is_extra: boolean;
  stops: string[];
  stops_count: number;
  base_price_snapshot: string;
  per_stop_snapshot: string;
  included_stops_snapshot: number;
  client_amount: string;
  driver_amount: string;
  formatted_line: string;
  notes: string | null;
  lifecycle_status: 'draft' | 'approved' | 'cancelled';
  invoice_status: ShuttleInvoiceStatus;
  receivable_id: string | null;
  payroll_transaction_id: string | null;
  is_payroll_settled: boolean;
  created_at: string;
}

export interface CounterpartyOption {
  id: string;
  name: string;
  is_legal_entity: boolean;
}

export interface ShuttleBootstrapResponse {
  routes: ShuttleRouteDto[];
  counterparties: CounterpartyOption[];
  logs: ShuttleLogDto[];
  organization_name?: string;
}

export interface ShuttleReportResponse {
  date_from: string;
  date_to: string;
  total_runs: number;
  total_stops: number;
  total_client_amount: string;
  total_driver_amount: string;
  unbilled_runs_count: number;
  unbilled_client_amount: string;
  formatted_report_text: string;
  items: ShuttleLogDto[];
}

export function formatIsoDateShortRu(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function formatLogDirectionTitle(
  log: ShuttleLogDto,
  routeLookup?: Map<string, ShuttleRouteDto>,
): string {
  const rt = routeLookup?.get(log.route_id);
  const origin = log.route_origin_name || rt?.origin_name;
  const dest = log.route_destination_name || rt?.destination_name;

  if (origin && dest) {
    if (log.direction_type === 'single' || (rt && !rt.has_stops)) {
      return `${origin} ↔ ${dest}`;
    }
    return log.direction_type === 'from_destination'
      ? `${dest} → ${origin}`
      : `${origin} → ${dest}`;
  }

  return log.route_name || log.formatted_line;
}
