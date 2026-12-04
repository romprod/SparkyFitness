import { plannedDoseAt, tooltipLineKey } from '@/pages/Medications/levelsChart';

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
