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

/** One time on the chart: `t` in epoch milliseconds and a value for each line drawn there. */
export type LevelsRow = Record<string, number>;

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The chart's rows with the logged weights added. A reading is put on the row nearest its day's
 * midday rather than a row of its own, and the 7-day average is filled in on every row between the
 * first reading and the last, along the straight line the chart draws between readings. So a hover
 * anywhere finds every medication and, within the readings, the average too.
 */
export function addWeightToRows(
  rows: readonly LevelsRow[],
  points: readonly { t: number; weight: number; average: number }[]
): LevelsRow[] {
  const out = rows.map((row) => ({ ...row }));
  if (out.length === 0)
    return points.map((p) => ({
      t: p.t,
      weight: p.weight,
      weight_avg: p.average,
    }));
  const nearest = (t: number) => {
    let lo = 0;
    let hi = out.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (out[mid]!['t']! < t) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && t - out[lo - 1]!['t']! <= out[lo]!['t']! - t ? lo - 1 : lo;
  };
  const anchors: { index: number; average: number }[] = [];
  for (const point of points) {
    const index = nearest(point.t);
    out[index]!['weight'] = point.weight;
    out[index]!['weight_avg'] = point.average;
    if (anchors.at(-1)?.index === index) anchors.pop();
    anchors.push({ index, average: point.average });
  }
  for (let a = 1; a < anchors.length; a++) {
    const from = anchors[a - 1]!;
    const to = anchors[a]!;
    const t0 = out[from.index]!['t']!;
    const t1 = out[to.index]!['t']!;
    for (let i = from.index + 1; i < to.index; i++) {
      const share = (out[i]!['t']! - t0) / (t1 - t0);
      out[i]!['weight_avg'] = round2(
        from.average + share * (to.average - from.average)
      );
    }
  }
  return out;
}
