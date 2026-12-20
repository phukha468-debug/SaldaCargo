import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrganizationSettings } from '@saldacargo/shared';
import { invalidateWalletsCache } from '../finance/wallets';
import { resolveOrganizationFinanceIds } from '../organization';

export interface TripStatusLike {
  status?: string | null;
  lifecycle_status?: string | null;
}

/**
 * Trip is waiting for administrator review: completed by driver and still in draft lifecycle.
 * Returned trips must NOT appear in review — they belong to active/returned work until resubmitted.
 */
export function isTripPendingReview(trip: TripStatusLike): boolean {
  return trip.status === 'completed' && trip.lifecycle_status === 'draft';
}

/**
 * Trip was returned to the driver for revision.
 */
export function isTripReturned(trip: TripStatusLike): boolean {
  return trip.lifecycle_status === 'returned';
}

/**
 * Trip should appear in Active trips (including legacy stuck `completed + returned` rows before migration).
 */
export function isTripActiveOrReturned(trip: TripStatusLike): boolean {
  if (trip.lifecycle_status === 'cancelled') return false;
  return trip.status === 'in_progress' || trip.lifecycle_status === 'returned';
}

/**
 * Driver is allowed to finish / resubmit the trip to review.
 */
export function canDriverFinishTrip(trip: TripStatusLike): boolean {
  if (trip.lifecycle_status === 'cancelled') return false;
  return trip.status === 'in_progress' || trip.lifecycle_status === 'returned';
}

export interface ReturnTripParams {
  tripId: string;
  organizationId: string;
  orgSettings?: OrganizationSettings | null;
  note?: string | null;
}

export type ReturnTripResult =
  | { ok: true; tripId: string; tripNumber: number | null }
  | { ok: false; status: 404 | 500; error: string };

/**
 * Single source of truth for returning a trip to the driver for revision (Web + MiniApp).
 *
 * Invariants enforced:
 * 1. Unlinks `trip_expenses.linked_expense_tx_id` before deleting transactions to avoid duplicates on re-approve.
 * 2. Deletes associated trip transactions (and legacy payroll transactions without `trip_id`).
 * 3. Moves `trips` to `status = 'in_progress'`, `lifecycle_status = 'returned'`, clears `odometer_end` and `ended_at`.
 * 4. Rolls back non-cancelled `trip_orders` to `lifecycle_status = 'draft'`.
 * 5. Moves linked `orders` (`active_trip_id = tripId`) back to `status = 'in_progress'`.
 * 6. Invalidates organization wallets cache.
 */
export async function returnTripToRevision(
  supabase: SupabaseClient,
  params: ReturnTripParams,
): Promise<ReturnTripResult> {
  const { tripId, organizationId, orgSettings, note } = params;
  const ids = resolveOrganizationFinanceIds(orgSettings ?? undefined);

  const { data: tripData, error: fetchError } = await supabase
    .from('trips')
    .select('id, trip_number')
    .eq('id', tripId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (fetchError) {
    return { ok: false, status: 500, error: fetchError.message };
  }
  if (!tripData) {
    return { ok: false, status: 404, error: 'Рейс не найден' };
  }

  const tripNumber = typeof tripData.trip_number === 'number' ? tripData.trip_number : null;

  // 1. Unlink trip_expenses before deleting trip transactions to prevent duplicates on re-approval
  await supabase
    .from('trip_expenses')
    .update({ linked_expense_tx_id: null })
    .eq('trip_id', tripId)
    .eq('organization_id', organizationId);

  // 2. Delete trip transactions (and legacy payroll transactions without trip_id)
  const deleteTasks = [
    supabase
      .from('transactions')
      .delete()
      .eq('trip_id', tripId)
      .eq('organization_id', organizationId),
  ];

  if (tripNumber !== null) {
    deleteTasks.push(
      supabase
        .from('transactions')
        .delete()
        .eq('organization_id', organizationId)
        .ilike('description', `%рейс №${tripNumber}%`)
        .in('category_id', [ids.payrollDriverCat, ids.payrollLoaderCat])
        .is('trip_id', null),
    );
  }

  await Promise.all(deleteTasks);

  // 3. Move trip back to in_progress + returned and clear final odometer / end timestamp
  const tripUpdate: {
    status: 'in_progress';
    lifecycle_status: 'returned';
    odometer_end: null;
    ended_at: null;
    driver_note?: string | null;
  } = {
    status: 'in_progress',
    lifecycle_status: 'returned',
    odometer_end: null,
    ended_at: null,
  };

  if (note !== undefined) {
    tripUpdate.driver_note = note;
  }

  const { error: updateError } = await supabase
    .from('trips')
    .update(tripUpdate)
    .eq('id', tripId)
    .eq('organization_id', organizationId);

  if (updateError) {
    return { ok: false, status: 500, error: updateError.message };
  }

  // 4. Roll back trip_orders to draft so they are excluded from P&L until re-approved
  await supabase
    .from('trip_orders')
    .update({ lifecycle_status: 'draft' })
    .eq('trip_id', tripId)
    .eq('organization_id', organizationId)
    .neq('lifecycle_status', 'cancelled');

  // 5. Move linked pipeline orders back to in_progress (driver is actively revising the trip)
  await supabase
    .from('orders')
    .update({ status: 'in_progress', updated_at: new Date().toISOString() })
    .eq('active_trip_id', tripId)
    .eq('organization_id', organizationId);

  // 6. Invalidate wallets cache
  invalidateWalletsCache(organizationId);

  return { ok: true, tripId, tripNumber };
}
