import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  canDriverFinishTrip,
  isTripActiveOrReturned,
  isTripPendingReview,
  isTripReturned,
  returnTripToRevision,
} from '../trips/returnTrip';

interface RecordedOp {
  table: string;
  action: 'select' | 'update' | 'delete';
  payload?: unknown;
  filters: Array<[string, unknown]>;
}

function createMockSupabase(options: {
  tripRow: { id: string; trip_number: number } | null;
  updateError?: string;
}) {
  const ops: RecordedOp[] = [];

  const from = vi.fn((table: string) => {
    const makeChain = (action: RecordedOp['action'], payload?: unknown) => {
      const op: RecordedOp = { table, action, payload, filters: [] };
      ops.push(op);

      const chain = {
        eq: (col: string, val: unknown) => {
          op.filters.push([`eq:${col}`, val]);
          return chain;
        },
        neq: (col: string, val: unknown) => {
          op.filters.push([`neq:${col}`, val]);
          return chain;
        },
        in: (col: string, val: unknown) => {
          op.filters.push([`in:${col}`, val]);
          return chain;
        },
        ilike: (col: string, val: unknown) => {
          op.filters.push([`ilike:${col}`, val]);
          return chain;
        },
        is: (col: string, val: unknown) => {
          op.filters.push([`is:${col}`, val]);
          return chain;
        },
        maybeSingle: async () => ({
          data: options.tripRow,
          error: null,
        }),
        then: (resolve: (val: { error: { message: string } | null }) => void) => {
          const err =
            table === 'trips' && action === 'update' && options.updateError
              ? { message: options.updateError }
              : null;
          return Promise.resolve({ error: err }).then(resolve);
        },
      };

      return chain;
    };

    return {
      select: () => makeChain('select'),
      update: (payload: unknown) => makeChain('update', payload),
      delete: () => makeChain('delete'),
    };
  });

  return {
    client: { from } as unknown as SupabaseClient,
    ops,
  };
}

describe('Trip status classification helpers', () => {
  it('only treats completed + draft trips as pending review', () => {
    expect(isTripPendingReview({ status: 'completed', lifecycle_status: 'draft' })).toBe(true);
    expect(isTripPendingReview({ status: 'completed', lifecycle_status: 'returned' })).toBe(false);
    expect(isTripPendingReview({ status: 'in_progress', lifecycle_status: 'returned' })).toBe(
      false,
    );
    expect(isTripPendingReview({ status: 'completed', lifecycle_status: 'approved' })).toBe(false);
    expect(isTripPendingReview({ status: 'in_progress', lifecycle_status: 'draft' })).toBe(false);
  });

  it('detects returned trips regardless of legacy status', () => {
    expect(isTripReturned({ status: 'in_progress', lifecycle_status: 'returned' })).toBe(true);
    expect(isTripReturned({ status: 'completed', lifecycle_status: 'returned' })).toBe(true);
    expect(isTripReturned({ status: 'completed', lifecycle_status: 'draft' })).toBe(false);
  });

  it('includes both in_progress and returned trips in active/resubmittable states, excluding cancelled', () => {
    expect(isTripActiveOrReturned({ status: 'in_progress', lifecycle_status: 'draft' })).toBe(true);
    expect(isTripActiveOrReturned({ status: 'in_progress', lifecycle_status: 'returned' })).toBe(
      true,
    );
    expect(isTripActiveOrReturned({ status: 'completed', lifecycle_status: 'returned' })).toBe(
      true,
    );
    expect(isTripActiveOrReturned({ status: 'in_progress', lifecycle_status: 'cancelled' })).toBe(
      false,
    );
    expect(isTripActiveOrReturned({ status: 'completed', lifecycle_status: 'draft' })).toBe(false);

    expect(canDriverFinishTrip({ status: 'in_progress', lifecycle_status: 'draft' })).toBe(true);
    expect(canDriverFinishTrip({ status: 'in_progress', lifecycle_status: 'returned' })).toBe(true);
    expect(canDriverFinishTrip({ status: 'completed', lifecycle_status: 'returned' })).toBe(true);
    expect(canDriverFinishTrip({ status: 'completed', lifecycle_status: 'draft' })).toBe(false);
    expect(canDriverFinishTrip({ status: 'in_progress', lifecycle_status: 'cancelled' })).toBe(
      false,
    );
  });
});

describe('returnTripToRevision', () => {
  const orgId = '00000000-0000-0000-0000-000000000001';
  const tripId = '11111111-1111-1111-1111-111111111219';

  it('returns 404 when trip is not found in organization', async () => {
    const { client, ops } = createMockSupabase({ tripRow: null });
    const res = await returnTripToRevision(client, { tripId, organizationId: orgId });

    expect(res).toEqual({ ok: false, status: 404, error: 'Рейс не найден' });
    expect(ops).toHaveLength(1);
    expect(ops[0]?.filters).toContainEqual(['eq:organization_id', orgId]);
  });

  it('moves trip to in_progress + returned, clears odometer/ended_at, unlinks expenses, rolls back trip_orders and orders', async () => {
    const { client, ops } = createMockSupabase({
      tripRow: { id: tripId, trip_number: 1219 },
    });

    const res = await returnTripToRevision(client, {
      tripId,
      organizationId: orgId,
      note: 'Проверьте одометр',
    });

    expect(res).toEqual({ ok: true, tripId, tripNumber: 1219 });

    const unlinkOp = ops.find((o) => o.table === 'trip_expenses' && o.action === 'update');
    expect(unlinkOp?.payload).toEqual({ linked_expense_tx_id: null });
    expect(unlinkOp?.filters).toContainEqual(['eq:organization_id', orgId]);

    const txDeletes = ops.filter((o) => o.table === 'transactions' && o.action === 'delete');
    expect(txDeletes).toHaveLength(2);
    expect(txDeletes[0]?.filters).toContainEqual(['eq:trip_id', tripId]);
    expect(txDeletes[1]?.filters).toContainEqual(['ilike:description', '%рейс №1219%']);

    const tripUpdateOp = ops.find((o) => o.table === 'trips' && o.action === 'update');
    expect(tripUpdateOp?.payload).toEqual({
      status: 'in_progress',
      lifecycle_status: 'returned',
      odometer_end: null,
      ended_at: null,
      driver_note: 'Проверьте одометр',
    });
    expect(tripUpdateOp?.filters).toContainEqual(['eq:organization_id', orgId]);

    const tripOrdersOp = ops.find((o) => o.table === 'trip_orders' && o.action === 'update');
    expect(tripOrdersOp?.payload).toEqual({ lifecycle_status: 'draft' });
    expect(tripOrdersOp?.filters).toContainEqual(['neq:lifecycle_status', 'cancelled']);

    const ordersOp = ops.find((o) => o.table === 'orders' && o.action === 'update');
    expect(ordersOp?.payload).toMatchObject({ status: 'in_progress' });
    expect(ordersOp?.filters).toContainEqual(['eq:active_trip_id', tripId]);
    expect(ordersOp?.filters).toContainEqual(['eq:organization_id', orgId]);
  });

  it('returns 500 if trip update fails', async () => {
    const { client } = createMockSupabase({
      tripRow: { id: tripId, trip_number: 1219 },
      updateError: 'DB error',
    });

    const res = await returnTripToRevision(client, { tripId, organizationId: orgId });
    expect(res).toEqual({ ok: false, status: 500, error: 'DB error' });
  });
});
