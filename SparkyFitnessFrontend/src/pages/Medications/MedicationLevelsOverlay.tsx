import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, Scale } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  addDays,
  buildPkOverlay,
  daysBetween,
  instantToDay,
  medicationWeekStart,
  missedDoseTimes,
  planLevelTargets,
  type PkOverlayDose,
} from '@workspace/shared';
import type { Medication } from '@/types/medications';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useMedicationInjectionsFor,
  useMedications,
} from '@/hooks/useMedications';
import { useMedicationLogWeek } from '@/hooks/Medications/useMedicationLogWeek';
import { useMedicationBlends } from '@/hooks/Medications/useMedicationBlends';
import { useLevelsWeight } from '@/hooks/Medications/useLevelsWeight';
import { formatTimeInZone } from '@/utils/timeFormatters';
import { buildLevelsWeight, weightReadFrom } from './levelsWeight';
import { addWeightToRows, plannedDoseAt, tooltipLineKey } from './levelsChart';

type WindowDays = 7 | 14 | 30 | 90;
const WINDOWS: readonly WindowDays[] = [7, 14, 30, 90];
/** How far ahead of now the chart projects: a 90-day look back still shows the coming month. */
const MAX_AHEAD_DAYS = 30;
const DAY_MS = 86_400_000;
/** Remembers, for this viewer only, whether weight is shown on the chart. */
const SHOW_WEIGHT_KEY = 'medications.levels.showWeight';
const readShowWeight = () => {
  try {
    return window.localStorage.getItem(SHOW_WEIGHT_KEY) === '1';
  } catch {
    return false;
  }
};
const saveShowWeight = (show: boolean) => {
  try {
    window.localStorage.setItem(SHOW_WEIGHT_KEY, show ? '1' : '0');
  } catch {
    /* Private windows may refuse storage; the choice then lasts for this visit only. */
  }
};
/** Okabe-Ito colours: distinct for colour-blind readers, and readable in light and dark themes. */
const PALETTE = [
  '#0072B2',
  '#D55E00',
  '#009E73',
  '#CC79A7',
  '#E69F00',
  '#56B4E9',
];

const mgOf = (amount: string | null, unit: string | null): number | null => {
  const value = Number(amount);
  if (amount === null || !Number.isFinite(value) || !(value > 0)) return null;
  const u = unit?.trim().toLowerCase();
  if (u === 'mg') return value;
  if (u === 'mcg' || u === 'ug' || u === 'µg' || u === 'μg')
    return value / 1000;
  return null;
};

/**
 * Modeled levels of every injectable with a known half-life on one chart, as Pitstop's overlay
 * does: each scaled to its own peak, solid for doses taken and dashed ahead of now, where planned
 * doses are added. It is an estimate from published half-lives, never a measured level.
 */
export default function MedicationLevelsOverlay({
  medications,
  today,
}: {
  medications: Medication[];
  today: string;
}) {
  const { t, i18n } = useTranslation();
  const { timezone, timeFormat, weightUnit, convertWeight } = usePreferences();
  const [windowDays, setWindowDays] = useState<WindowDays>(14);
  const aheadDays = Math.min(windowDays, MAX_AHEAD_DAYS);
  const [showWeight, setShowWeight] = useState(readShowWeight);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  // Every active injectable is either drawn (it has a half-life) or listed as having no curve; a
  // blend is drawn as its components. One flagged as GLP-1 takes its figures from the drug it was
  // set up with, so it is not asked for one.
  const blends = useMedicationBlends().data;
  // The page lists active medications only, but a blend's ingredient is often stopped as a
  // medication of its own. Its half-life is still needed, so stopped ones are read when a listed
  // blend names an ingredient that is not here. A stopped medication never gets its own line.
  const needsStopped = useMemo(() => {
    const listed = new Set(medications.map((med) => med.id));
    return (blends ?? []).some(
      (blend) =>
        listed.has(blend.blend_medication_id) &&
        blend.components.some(
          (part) => !listed.has(part.component_medication_id)
        )
    );
  }, [medications, blends]);
  const { data: allMedications, isLoading: loadingStopped } = useMedications(
    { activeOnly: false },
    { enabled: needsStopped }
  );
  const { targets, missing } = useMemo(
    () =>
      planLevelTargets({
        medications: [
          ...medications,
          ...(needsStopped ? (allMedications ?? []) : []).filter(
            (med) => !med.is_active
          ),
        ].map((med) => ({
          id: med.id,
          name: med.name,
          display_name: med.display_name,
          is_active: med.is_active,
          is_supplement: med.is_supplement,
          is_glp1: med.is_glp1,
          type_id: med.type_id,
          custom_fields: med.custom_fields as Record<string, unknown> | null,
        })),
        blends: blends ?? [],
      }),
    [medications, blends, needsStopped, allMedications]
  );
  const injections = useMedicationInjectionsFor([
    ...new Set(
      targets.flatMap((target) => target.sources.map((s) => s.medication_id))
    ),
  ]);
  // Planned doses ahead come from the weekly plan the calendar uses, read only as far as the window.
  const first = medicationWeekStart(today);
  const weeksNeeded = aheadDays <= 7 ? 2 : aheadDays <= 14 ? 3 : 5;
  const enabled = targets.length > 0;
  const w0 = useMedicationLogWeek(first, enabled);
  const w1 = useMedicationLogWeek(
    addDays(first, 7),
    enabled && weeksNeeded > 1
  );
  const w2 = useMedicationLogWeek(
    addDays(first, 14),
    enabled && weeksNeeded > 2
  );
  const w3 = useMedicationLogWeek(
    addDays(first, 21),
    enabled && weeksNeeded > 3
  );
  const w4 = useMedicationLogWeek(
    addDays(first, 28),
    enabled && weeksNeeded > 4
  );
  // Planned doses already past in the window say which were missed. A week is read back only as
  // far as the window reaches into it.
  const weeksBack = Math.ceil((windowDays - daysBetween(first, today)) / 7);
  const p1 = useMedicationLogWeek(
    addDays(first, -7),
    enabled && weeksBack >= 1
  );
  const p2 = useMedicationLogWeek(
    addDays(first, -14),
    enabled && weeksBack >= 2
  );
  const p3 = useMedicationLogWeek(
    addDays(first, -21),
    enabled && weeksBack >= 3
  );
  const p4 = useMedicationLogWeek(
    addDays(first, -28),
    enabled && weeksBack >= 4
  );
  const p5 = useMedicationLogWeek(
    addDays(first, -35),
    enabled && weeksBack >= 5
  );
  // The 90-day window reaches back thirteen weeks.
  const p6 = useMedicationLogWeek(
    addDays(first, -42),
    enabled && weeksBack >= 6
  );
  const p7 = useMedicationLogWeek(
    addDays(first, -49),
    enabled && weeksBack >= 7
  );
  const p8 = useMedicationLogWeek(
    addDays(first, -56),
    enabled && weeksBack >= 8
  );
  const p9 = useMedicationLogWeek(
    addDays(first, -63),
    enabled && weeksBack >= 9
  );
  const p10 = useMedicationLogWeek(
    addDays(first, -70),
    enabled && weeksBack >= 10
  );
  const p11 = useMedicationLogWeek(
    addDays(first, -77),
    enabled && weeksBack >= 11
  );
  const p12 = useMedicationLogWeek(
    addDays(first, -84),
    enabled && weeksBack >= 12
  );
  const p13 = useMedicationLogWeek(
    addDays(first, -91),
    enabled && weeksBack >= 13
  );
  const plannedSlots = [w0, w1, w2, w3, w4].flatMap(
    (week) => week.data?.planned_slots ?? []
  );
  const pastSlots = [
    w0,
    p1,
    p2,
    p3,
    p4,
    p5,
    p6,
    p7,
    p8,
    p9,
    p10,
    p11,
    p12,
    p13,
  ].flatMap((week) => week.data?.planned_slots ?? []);
  // Logged check-in weights over the same days as the look back, read only while weight is shown.
  const weightFrom = addDays(today, -windowDays);
  const weightQuery = useLevelsWeight(
    weightReadFrom(weightFrom),
    today,
    enabled && showWeight
  );
  const unit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;
  const weight = useMemo(
    () =>
      showWeight && weightQuery.data
        ? buildLevelsWeight({
            readings: weightQuery.data,
            from_date: weightFrom,
            to_date: today,
            convert: (kg) => convertWeight(kg, 'kg', unit),
          })
        : null,
    [showWeight, weightQuery.data, weightFrom, today, convertWeight, unit]
  );
  const toggleWeight = () => {
    const next = !showWeight;
    setShowWeight(next);
    saveShowWeight(next);
  };

  // A planned dose with no time of day is drawn at the time the medication was last taken.
  const lastTakenAt = (medicationId: string): string | null =>
    (injections.data[medicationId] ?? []).reduce<string | null>(
      (latest, injection) =>
        injection.injected_at &&
        (latest === null ||
          Date.parse(injection.injected_at) > Date.parse(latest))
          ? injection.injected_at
          : latest,
      null
    );
  const aheadEndMs = now.getTime() + aheadDays * DAY_MS;
  let drawsUntimedPlanned = false;
  // Cheap to compute (a few hundred points per medication), so it follows every render.
  const lines = buildPkOverlay({
    now,
    window_days: windowDays,
    ahead_days: aheadDays,
    series: targets.map((target) => ({
      id: target.id,
      name: target.name,
      profile: target.profile,
      // Each source feeds the line by its share of the dose: all of it for a medication drawn as
      // itself, a component's part of a blend dose otherwise.
      taken: target.sources.flatMap(({ medication_id, fraction }) =>
        (injections.data[medication_id] ?? []).flatMap(
          (injection): PkOverlayDose[] => {
            const dose = Number(injection.dose_mg);
            return injection.injected_at && Number.isFinite(dose)
              ? [{ at: injection.injected_at, dose_mg: dose * fraction }]
              : [];
          }
        )
      ),
      planned: target.sources.flatMap(({ medication_id, fraction }) =>
        plannedSlots.flatMap((slot): PkOverlayDose[] => {
          const dose = mgOf(slot.dose_amount, slot.dose_unit);
          if (
            slot.medication_id !== medication_id ||
            (slot.status !== 'planned' && slot.status !== 'pending') ||
            dose === null
          )
            return [];
          const when = plannedDoseAt({
            scheduled_for: slot.scheduled_for,
            scheduled_day: slot.scheduled_day,
            timezone: slot.timezone,
            last_taken_at: lastTakenAt(medication_id),
          });
          if (!when) return [];
          const atMs = Date.parse(when.at);
          if (when.untimed && atMs > now.getTime() && atMs <= aheadEndMs)
            drawsUntimedPlanned = true;
          return [{ at: when.at, dose_mg: dose * fraction }];
        })
      ),
    })),
  });
  // Where a planned dose of a drawn medication was missed, so a fall in a line has its reason.
  const missed = missedDoseTimes({
    slots: pastSlots,
    medication_ids: new Set(
      targets
        .filter((target) => lines.some((line) => line.id === target.id))
        .flatMap((target) =>
          target.sources.map((source) => source.medication_id)
        )
    ),
    now,
    window_days: windowDays,
  });
  const noCurve =
    missing.length > 0 && !loadingStopped ? (
      <p className="text-xs text-muted-foreground">
        {t(
          'medications.levels.noCurve',
          'No curve for {{names}}: add its half-life when editing the medication to draw it.',
          {
            names: missing.join(', '),
          }
        )}
      </p>
    ) : null;
  if (lines.length === 0) {
    if (!noCurve) return null;
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4" />
            {t('medications.levels.title', 'Modeled levels')}
          </CardTitle>
        </CardHeader>
        <CardContent>{noCurve}</CardContent>
      </Card>
    );
  }

  const nowMs = now.getTime();
  const colour = new Map(
    lines.map((line, index) => [line.id, PALETTE[index % PALETTE.length]!])
  );
  const rows = new Map<number, Record<string, number>>();
  for (const line of lines)
    for (const [key, points] of [
      [`${line.id}_taken`, line.historical],
      [`${line.id}_ahead`, line.forecast],
    ] as const)
      for (const point of points) {
        const row = rows.get(point.t) ?? { t: point.t };
        row[key] = Number((point.level * 100).toFixed(1));
        rows.set(point.t, row);
      }
  const weightPoints = weight?.points ?? [];
  const drawWeight = weightPoints.length > 0;
  const data = addWeightToRows(
    [...rows.keys()].sort((a, b) => a - b).map((time) => rows.get(time)!),
    weightPoints
  );
  // The tooltip names the day's logged weight beside the date, wherever in the day the hover is.
  const readingOn = new Map(weightPoints.map((p) => [p.day, p.weight]));
  const dayLabel = (ms: number) =>
    new Intl.DateTimeFormat(i18n.language, {
      day: 'numeric',
      month: 'short',
      timeZone: timezone,
    }).format(new Date(ms));
  const fromMs = nowMs - windowDays * DAY_MS;
  const toMs = nowMs + aheadDays * DAY_MS;
  const ticks = Array.from(
    { length: 5 },
    (_, i) => fromMs + (i * (toMs - fromMs)) / 4
  );
  const formatWeight = (value: number) => `${Number(value.toFixed(1))} ${unit}`;
  // The tooltip's heading: the date and time under the cursor, in the person's own time format.
  const tooltipLabel = (ms: number) => {
    const when = t('medications.levels.tooltipWhen', '{{day}}, {{time}}', {
      day: dayLabel(ms),
      time: formatTimeInZone(ms, { kind: 'tz', tz: timezone }, timeFormat),
    });
    const reading = drawWeight
      ? readingOn.get(instantToDay(ms, timezone))
      : undefined;
    return reading === undefined
      ? when
      : t('medications.levels.tooltipWeighed', '{{day}} · weighed {{weight}}', {
          day: when,
          weight: formatWeight(reading),
        });
  };
  const includesPlanned = lines.some((line) => line.includes_planned);
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4" />
            {t('medications.levels.title', 'Modeled levels')}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={showWeight ? 'default' : 'outline'}
              aria-pressed={showWeight}
              onClick={toggleWeight}
            >
              <Scale className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              {t('medications.levels.weightToggle', 'Weight')}
            </Button>
            <div
              className="flex gap-1"
              role="group"
              aria-label={t('medications.levels.window', 'Time window')}
            >
              {WINDOWS.map((days) => (
                <Button
                  key={days}
                  size="sm"
                  variant={windowDays === days ? 'default' : 'outline'}
                  aria-pressed={windowDays === days}
                  onClick={() => setWindowDays(days)}
                >
                  {t('medications.levels.days', '{{count}} days', {
                    count: days,
                  })}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div
          className="h-48 w-full"
          role="img"
          aria-label={[
            aheadDays === windowDays
              ? t(
                  'medications.levels.chartLabel',
                  'Modeled levels of {{names}} over {{count}} days either side of today, each as a percentage of its own peak',
                  {
                    names: lines.map((line) => line.name).join(', '),
                    count: windowDays,
                  }
                )
              : t(
                  'medications.levels.chartLabelLong',
                  'Modeled levels of {{names}} from {{back}} days before today to {{ahead}} days after, each as a percentage of its own peak',
                  {
                    names: lines.map((line) => line.name).join(', '),
                    back: windowDays,
                    ahead: aheadDays,
                  }
                ),
            drawWeight
              ? t(
                  'medications.levels.chartWeightLabel',
                  'with logged weight on a second scale'
                )
              : null,
          ]
            .filter(Boolean)
            .join(', ')}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{
                top: 8,
                right: drawWeight ? 0 : 12,
                bottom: 0,
                left: 0,
              }}
            >
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.3} />
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={[fromMs, toMs]}
                ticks={ticks}
                tickFormatter={dayLabel}
                tick={{ fontSize: 11 }}
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 50, 100]}
                tickFormatter={(value: number) => `${value}%`}
                width={40}
                tick={{ fontSize: 11 }}
              />
              {drawWeight && (
                <YAxis
                  yAxisId="weight"
                  orientation="right"
                  domain={[
                    (min: number) => Math.floor(min - 0.5),
                    (max: number) => Math.ceil(max + 0.5),
                  ]}
                  allowDecimals={false}
                  tickFormatter={(value: number) => `${value}`}
                  width={40}
                  tick={{ fontSize: 11 }}
                  label={{
                    value: unit,
                    angle: 90,
                    position: 'insideRight',
                    fontSize: 11,
                  }}
                />
              )}
              <Tooltip
                // Solid and dashed lines meet at now; list each medication there once.
                payloadUniqBy={(entry) => tooltipLineKey(entry.dataKey)}
                labelFormatter={(value) => tooltipLabel(Number(value))}
                formatter={(value, name) =>
                  name === 'weight_avg'
                    ? [
                        formatWeight(Number(value)),
                        t(
                          'medications.levels.weightAverage',
                          'Weight, 7-day average'
                        ),
                      ]
                    : [
                        `${value}%`,
                        lines.find((line) => String(name).startsWith(line.id))
                          ?.name ?? String(name),
                      ]
                }
              />
              <ReferenceLine
                x={nowMs}
                stroke="currentColor"
                strokeOpacity={0.6}
                label={{
                  value: t('medications.levels.now', 'Now'),
                  position: 'insideTopRight',
                  fontSize: 11,
                }}
              />
              {missed.map((time) => (
                <ReferenceLine
                  key={`missed-${time}`}
                  x={time}
                  stroke="#dc2626"
                  strokeOpacity={0.7}
                  strokeDasharray="2 3"
                />
              ))}
              {lines.map((line) => (
                <Line
                  key={`${line.id}_taken`}
                  dataKey={`${line.id}_taken`}
                  stroke={colour.get(line.id)}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls
                />
              ))}
              {lines.map((line) => (
                <Line
                  key={`${line.id}_ahead`}
                  dataKey={`${line.id}_ahead`}
                  stroke={colour.get(line.id)}
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={false}
                  isAnimationActive={false}
                  connectNulls
                />
              ))}
              {drawWeight && (
                <Line
                  yAxisId="weight"
                  dataKey="weight"
                  name="weight"
                  // The day's reading is named in the tooltip's heading instead.
                  tooltipType="none"
                  stroke="currentColor"
                  strokeOpacity={0}
                  dot={{
                    r: 2.5,
                    fill: 'currentColor',
                    fillOpacity: 0.45,
                    strokeWidth: 0,
                  }}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                  connectNulls
                />
              )}
              {drawWeight && (
                <Line
                  yAxisId="weight"
                  dataKey="weight_avg"
                  name="weight_avg"
                  stroke="currentColor"
                  strokeOpacity={0.75}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {lines.map((line) => (
            <li key={line.id} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-4 rounded-sm"
                style={{ backgroundColor: colour.get(line.id) }}
              />
              <span className="font-medium">{line.name}</span>
              <span className="text-muted-foreground">
                {t('medications.levels.nowLevel', '{{percent}}% of peak now', {
                  percent: Math.round(line.now_level * 100),
                })}
              </span>
            </li>
          ))}
          {drawWeight && weight && (
            <li className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-0.5 w-4 rounded-sm bg-current opacity-75"
              />
              <span className="font-medium">
                {t('medications.levels.weightReading', 'Weight')}
              </span>
              <span className="text-muted-foreground">
                {weight.change === null
                  ? t('medications.levels.weightLatest', '{{weight}} latest', {
                      weight: formatWeight(weight.latest ?? 0),
                    })
                  : t(
                      'medications.levels.weightLatestChange',
                      '{{weight}} latest · 7-day average {{change}} over {{count}} days',
                      {
                        weight: formatWeight(weight.latest ?? 0),
                        change: `${weight.change > 0 ? '+' : ''}${formatWeight(weight.change)}`,
                        count: windowDays,
                      }
                    )}
              </span>
            </li>
          )}
        </ul>
        <p className="text-xs text-muted-foreground">
          {t(
            'medications.levels.note',
            'A model from published half-lives, not a measured blood level. Each medication is scaled to its own peak in this window, so lines compare timing, not amounts. Solid: doses taken. Dashed: ahead of now, {{ahead}}.',
            {
              ahead: includesPlanned
                ? t(
                    'medications.levels.aheadPlanned',
                    'from doses taken plus doses planned'
                  )
                : t(
                    'medications.levels.aheadTaken',
                    'from doses already taken'
                  ),
            }
          )}
        </p>
        {drawsUntimedPlanned && (
          <p className="text-xs text-muted-foreground">
            {t(
              'medications.levels.untimedPlanned',
              'A planned dose with no time of day is drawn at the time you last took that medication.'
            )}
          </p>
        )}
        {showWeight &&
          (drawWeight ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'medications.levels.weightNote',
                'Weight: each dot is a logged check-in, the line is the 7-day average, read on the right-hand scale in {{unit}}.',
                { unit }
              )}
            </p>
          ) : weightQuery.isError ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'medications.levels.weightError',
                'Could not load your logged weights.'
              )}
            </p>
          ) : weightQuery.data ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'medications.levels.weightNone',
                'No weight logged in the last {{count}} days.',
                { count: windowDays }
              )}
            </p>
          ) : null)}
        {missed.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('medications.levels.missedNote', {
              defaultValue:
                'Red dotted lines mark {{count}} planned dose that was missed in this window.',
              defaultValue_other:
                'Red dotted lines mark {{count}} planned doses that were missed in this window.',
              count: missed.length,
            })}
          </p>
        )}
        {noCurve}
      </CardContent>
    </Card>
  );
}
