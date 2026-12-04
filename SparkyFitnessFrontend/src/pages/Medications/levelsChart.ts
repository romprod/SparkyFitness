import { localDateTimeToUtc, utcToLocalDateTimeInput } from '@workspace/shared';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Where an untimed planned dose goes when the medication has no dose taken to take a time from. */
const MIDDAY = '12:00';

/**
 * When to draw a planned dose. A dose planned for a time is drawn then. A plan with no time of day
 * plans a dose for its day only, so that dose is drawn on its day at the time of day the medication
 * was last taken, the best guess at when it will be, or at midday when it has never been taken.
 * Returns null when there is no day to draw it on.
 */
export function plannedDoseAt(input: {
  scheduled_for: string | null;
  scheduled_day: string;
  /** The plan's own timezone, in which the day and the time of day are read. */
  timezone: string;
  /** The latest dose taken of this medication, if any. */
  last_taken_at: string | null;
}): { at: string; untimed: boolean } | null {
  if (input.scheduled_for) return { at: input.scheduled_for, untimed: false };
  if (!DAY_RE.test(input.scheduled_day)) return null;
  const lastTime = input.last_taken_at
    ? utcToLocalDateTimeInput(input.last_taken_at, input.timezone).slice(11, 16)
    : '';
  const time = TIME_RE.test(lastTime) ? lastTime : MIDDAY;
  const at = localDateTimeToUtc(
    `${input.scheduled_day}T${time}`,
    input.timezone
  );
  return Number.isFinite(at.getTime())
    ? { at: at.toISOString(), untimed: true }
    : null;
}

const LINE_SUFFIX = /_(taken|ahead)$/;

/**
 * The tooltip's key for a line: a medication is drawn as two lines, solid up to now and dashed from
 * now, and both have a value at now, so both share the medication's key and it is listed once.
 */
export function tooltipLineKey(dataKey: unknown): string {
  return String(dataKey ?? '').replace(LINE_SUFFIX, '');
}
