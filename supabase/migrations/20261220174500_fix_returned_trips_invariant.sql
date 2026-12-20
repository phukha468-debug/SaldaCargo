-- Rollback:
-- ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_returned_not_completed_check;

-- 1. Normalize any stuck returned trips that were left with status = 'completed'
--    (moves them back to in_progress and clears final odometer/end timestamp so drivers can revise and resubmit).
UPDATE public.orders
SET status = 'in_progress',
    updated_at = now()
WHERE active_trip_id IN (
  SELECT id
  FROM public.trips
  WHERE status = 'completed'
    AND lifecycle_status = 'returned'
)
AND status = 'pending_review';

UPDATE public.trips
SET status = 'in_progress',
    odometer_end = NULL,
    ended_at = NULL
WHERE status = 'completed'
  AND lifecycle_status = 'returned';

-- 2. Enforce invariant at DB level: a returned trip cannot simultaneously have status = 'completed'.
ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS trips_returned_not_completed_check;

ALTER TABLE public.trips
  ADD CONSTRAINT trips_returned_not_completed_check
  CHECK (NOT (status = 'completed' AND lifecycle_status = 'returned'));
