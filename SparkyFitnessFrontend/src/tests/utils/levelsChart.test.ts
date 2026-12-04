import {
  addWeightToRows,
  plannedDoseAt,
  tooltipLineKey,
} from '@/pages/Medications/levelsChart';

const at = (
  scheduled_day: string,
  last_taken_at: string | null,
  scheduled_for: string | null = null
) =>
  plannedDoseAt({
    scheduled_for,
    scheduled_day,
    timezone: 'Europe/London',
    last_taken_at,
  });

describe('when a planned dose is drawn', () => {
  it('is drawn at its own time when the plan gives one', () => {
    expect(
      at('2026-12-10', '2026-12-03T21:00:00.000Z', '2026-12-10T19:00:00.000Z')
    ).toEqual({ at: '2026-12-10T19:00:00.000Z', untimed: false });
  });

  it('with no time of day, is drawn on its day at the time the medication was last taken', () => {
    expect(at('2026-12-05', '2026-12-03T21:00:00.000Z')).toEqual({
      at: '2026-12-05T21:00:00.000Z',
      untimed: true,
    });
  });

  it('takes the last dose’s local time, so a summer evening dose stays an evening dose in winter', () => {
    // 20:00 UTC in July is 21:00 in London; in December 21:00 in London is 21:00 UTC.
    expect(at('2026-12-05', '2026-07-01T20:00:00.000Z')?.at).toBe(
      '2026-12-05T21:00:00.000Z'
    );
  });

  it('is drawn at midday when the medication has never been taken', () => {
    expect(at('2026-12-05', null)).toEqual({
      at: '2026-12-05T12:00:00.000Z',
      untimed: true,
    });
  });

  it('is not drawn without a day to put it on', () => {
    expect(at('', '2026-12-03T21:00:00.000Z')).toBeNull();
  });
});

describe('the tooltip at now', () => {
  it('gives a medication’s solid and dashed lines one key, so it is listed once, and keeps the rest apart', () => {
    expect(tooltipLineKey('reta_taken')).toBe('reta');
    expect(tooltipLineKey('reta_ahead')).toBe('reta');
    expect(tooltipLineKey('cagri_ahead')).toBe('cagri');
    expect(tooltipLineKey('weight')).toBe('weight');
    expect(tooltipLineKey('weight_avg')).toBe('weight_avg');
    expect(tooltipLineKey(undefined)).toBe('');
  });
});

describe('weight on the chart’s rows', () => {
  const HOUR = 3_600_000;
  // A medication sampled every six hours, from 0 to 48 hours.
  const rows = Array.from({ length: 9 }, (_, i) => ({
    t: i * 6 * HOUR,
    reta: i,
  }));

  it('puts each reading on the nearest row and fills the average in between, along a straight line', () => {
    const out = addWeightToRows(rows, [
      { t: 11 * HOUR, weight: 80, average: 81 },
      { t: 35 * HOUR, weight: 78, average: 79 },
    ]);
    expect(out.map((row) => row['weight'])).toEqual([
      undefined,
      undefined,
      80,
      undefined,
      undefined,
      undefined,
      78,
      undefined,
      undefined,
    ]);
    // 12 h to 36 h: 81 down to 79, a quarter of the way at each six-hour row.
    expect(out.map((row) => row['weight_avg'])).toEqual([
      undefined,
      undefined,
      81,
      80.5,
      80,
      79.5,
      79,
      undefined,
      undefined,
    ]);
    // Every medication value stays on its row, and the rows given are left as they were.
    expect(out.map((row) => row['reta'])).toEqual(rows.map((row) => row.reta));
    expect(rows[2]).toEqual({ t: 12 * HOUR, reta: 2 });
  });

  it('keeps the later reading when two fall on one row', () => {
    const out = addWeightToRows(rows, [
      { t: 11 * HOUR, weight: 80, average: 81 },
      { t: 13 * HOUR, weight: 79, average: 80 },
    ]);
    expect(out[2]).toMatchObject({ weight: 79, weight_avg: 80 });
  });

  it('draws the readings on their own when there are no rows', () => {
    expect(addWeightToRows([], [{ t: 5, weight: 80, average: 81 }])).toEqual([
      { t: 5, weight: 80, weight_avg: 81 },
    ]);
  });
});
