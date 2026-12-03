import {
  buildLevelsWeight,
  weightReadFrom,
} from '@/pages/Medications/levelsWeight';

const kg = (value: number) => value;
const build = (
  readings: { entry_date: string; weight?: number | null }[],
  from_date = '2026-11-20',
  to_date = '2026-11-30',
  convert = kg
) => buildLevelsWeight({ readings, from_date, to_date, convert });

describe('weight beside the modeled levels', () => {
  it('draws each day’s reading at midday of its day, earliest first, with the newest as latest', () => {
    const series = build([
      { entry_date: '2026-11-22', weight: 79.15 },
      { entry_date: '2026-11-21', weight: 80 },
    ]);
    expect(series.points.map((p) => p.t)).toEqual([
      Date.parse('2026-11-21T12:00:00.000Z'),
      Date.parse('2026-11-22T12:00:00.000Z'),
    ]);
    expect(series.points.map((p) => p.weight)).toEqual([80, 79.15]);
    expect(series.latest).toBe(79.15);
  });

  it('averages the reading’s day and the six before it, using readings from before the window', () => {
    const series = build([
      { entry_date: '2026-11-13', weight: 90 }, // eight days before 21 Nov: not in its week
      { entry_date: '2026-11-15', weight: 82 }, // in the week of 21 Nov, though not drawn
      { entry_date: '2026-11-21', weight: 80 },
      { entry_date: '2026-11-22', weight: 78 },
    ]);
    expect(series.points).toHaveLength(2);
    expect(series.points[0]!.average).toBe(81);
    // 22 Nov's week starts on 16 Nov, so 15 Nov drops out.
    expect(series.points[1]!.average).toBe(79);
  });

  it('gives the change in the average across the window, and none from a single reading', () => {
    const series = build([
      { entry_date: '2026-11-20', weight: 82 },
      { entry_date: '2026-11-30', weight: 78 },
    ]);
    expect(series.change).toBe(-4);
    expect(build([{ entry_date: '2026-11-25', weight: 80 }]).change).toBeNull();
    expect(build([])).toEqual({ points: [], latest: null, change: null });
  });

  it('keeps a reading as saved, however far it sits from the days around it', () => {
    const series = build([
      { entry_date: '2026-11-21', weight: 82 },
      { entry_date: '2026-11-22', weight: 76.9 },
      { entry_date: '2026-11-23', weight: 82 },
    ]);
    expect(series.points.map((p) => p.weight)).toEqual([82, 76.9, 82]);
  });

  it('skips days with no weight, nonsense values and days after the window', () => {
    const series = build([
      { entry_date: '2026-11-21', weight: null },
      { entry_date: '2026-11-22' },
      { entry_date: '2026-11-23', weight: 0 },
      { entry_date: '2026-11-24', weight: Number.NaN },
      { entry_date: 'not a day', weight: 80 },
      { entry_date: '2026-12-01', weight: 80 },
    ]);
    expect(series.points).toEqual([]);
  });

  it('converts readings and averages to the display unit, to two decimals', () => {
    const series = build(
      [{ entry_date: '2026-11-25', weight: 80 }],
      '2026-11-20',
      '2026-11-30',
      (value) => value * 2.20462
    );
    expect(series.points[0]!.weight).toBe(176.37);
    expect(series.points[0]!.average).toBe(176.37);
  });

  it('reads check-ins from six days before the first day drawn', () => {
    expect(weightReadFrom('2026-12-01')).toBe('2026-11-25');
  });
});
