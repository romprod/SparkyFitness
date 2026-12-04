import { addDays } from '@workspace/shared';

/** Days in the trailing average, the reading's own day included. */
export const WEIGHT_AVERAGE_DAYS = 7;

/** The slice of a check-in the weight overlay reads: its calendar day and weight in kg. */
export interface LevelsWeightReading {
  entry_date: string;
  weight?: number | null;
}

export interface LevelsWeightPoint {
  /** The reading's calendar day, as logged. */
  day: string;
  /**
   * Midday UTC of the reading's calendar day, in epoch milliseconds. A check-in has a day, not a
   * time, and midday keeps the point inside that day for any timezone within eleven hours of UTC.
   */
  t: number;
  /** The reading, in the display unit. */
  weight: number;
  /** Mean of the readings on this day and the six days before it, in the display unit. */
  average: number;
}

export interface LevelsWeightSeries {
  /** One point per day with a reading in the window, earliest first. */
  points: LevelsWeightPoint[];
  /** The newest reading in the window, in the display unit; null when there is none. */
  latest: number | null;
  /**
   * How far the 7-day average moved from the first reading in the window to the last, in the
   * display unit; null with fewer than two readings, since one reading has no trend.
   */
  change: number | null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The check-in weights to draw beside the modeled levels: each day's reading as logged, with a
 * trailing 7-day average so the day-to-day swing of a scale does not hide the trend. Readings
 * before `from_date` are only used for the average of the first days, never drawn. Nothing is
 * smoothed away or dropped as an outlier: a reading is shown as it was saved.
 */
export function buildLevelsWeight(input: {
  readings: readonly LevelsWeightReading[];
  from_date: string;
  to_date: string;
  /** From kg to the unit the person reads weights in. */
  convert: (kg: number) => number;
}): LevelsWeightSeries {
  const byDay = new Map<string, number>();
  for (const reading of input.readings) {
    const kg = reading.weight;
    if (
      typeof kg !== 'number' ||
      !Number.isFinite(kg) ||
      !(kg > 0) ||
      !DAY_RE.test(reading.entry_date)
    )
      continue;
    // One check-in a day; should a day come twice, the later row is the one kept.
    byDay.set(reading.entry_date, kg);
  }
  const days = [...byDay.keys()].sort();
  const points: LevelsWeightPoint[] = [];
  for (const day of days) {
    if (day < input.from_date || day > input.to_date) continue;
    const windowStart = addDays(day, -(WEIGHT_AVERAGE_DAYS - 1));
    const recent = days.filter((d) => d >= windowStart && d <= day);
    const mean =
      recent.reduce((sum, d) => sum + byDay.get(d)!, 0) / recent.length;
    points.push({
      day,
      t: Date.parse(`${day}T12:00:00.000Z`),
      weight: round2(input.convert(byDay.get(day)!)),
      average: round2(input.convert(mean)),
    });
  }
  const first = points[0];
  const last = points.at(-1);
  return {
    points,
    latest: last?.weight ?? null,
    change:
      first && last && points.length > 1
        ? round2(last.average - first.average)
        : null,
  };
}

/** The first day to read check-ins from, so the first day drawn has a full week behind it. */
export function weightReadFrom(fromDate: string): string {
  return addDays(fromDate, -(WEIGHT_AVERAGE_DAYS - 1));
}
