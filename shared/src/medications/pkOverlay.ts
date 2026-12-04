import { resolveGlp1Profile, serumLevelAt, type DoseEvent } from './glp1.ts';
import { expandBlendDose, type BlendComponentRatio } from './blends.ts';

/**
 * Modeled levels of several medications on one chart, as Pitstop's overlay does. The model is the
 * same one-compartment curve the single-medication chart uses: an estimate from published
 * half-lives, never a measured level. Each medication is scaled to its own peak in the window,
 * because medications with different half-lives and doses cannot share one absolute axis.
 */

export interface PkProfile {
  halfLifeDays: number;
  tMaxDays: number;
}

/** Longest half-life accepted for a medication's own figure: a year, in hours. */
export const MAX_HALF_LIFE_HOURS = 8760;
/**
 * How quickly a medication with only a half-life is assumed to be absorbed after an injection:
 * its modeled level peaks about an hour after the dose, then decays by the half-life. Capped at
 * half the half-life for a compound that clears in under two hours.
 */
export const GENERIC_ABSORPTION_HOURS = 1;

/**
 * The half-life in hours the person entered for a medication, whatever the compound, or null when
 * none is saved or it is not a positive number. Their own figure, never an assumed one.
 */
export function readHalfLifeHours(customFields: unknown): number | null {
  const fields =
    customFields && typeof customFields === 'object'
      ? (customFields as Record<string, unknown>)
      : {};
  const raw = fields['half_life_hours'];
  const hours =
    typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(hours) && hours > 0
    ? Math.min(hours, MAX_HALF_LIFE_HOURS)
    : null;
}

/**
 * A medication's modeled profile, or null when none can be resolved or its parameters are invalid.
 * A half-life the person entered for the medication wins; otherwise the GLP-1 catalogue or the
 * custom GLP-1 figures are used.
 */
export function resolveMedicationPkProfile(med: {
  name: string;
  custom_fields?: Record<string, unknown> | null;
}): PkProfile | null {
  const fields = med.custom_fields ?? {};
  const ownHours = readHalfLifeHours(fields);
  if (ownHours !== null) {
    const halfLifeDays = ownHours / 24;
    return {
      halfLifeDays,
      tMaxDays: Math.min(GENERIC_ABSORPTION_HOURS / 24, halfLifeDays / 2),
    };
  }
  const drug =
    typeof fields['glp1_drug'] === 'string'
      ? (fields['glp1_drug'] as string)
      : undefined;
  const profile =
    resolveGlp1Profile(med.name) ??
    (drug ? resolveGlp1Profile(drug) : undefined) ??
    (drug === 'custom'
      ? {
          halfLifeDays: Number(fields['custom_half_life_days']) || 7,
          tMaxDays: Number(fields['custom_t_max_days']) || 1.5,
        }
      : undefined);
  if (
    !profile ||
    !Number.isFinite(profile.halfLifeDays) ||
    !(profile.halfLifeDays > 0) ||
    !Number.isFinite(profile.tMaxDays) ||
    !(profile.tMaxDays > 0)
  )
    return null;
  return { halfLifeDays: profile.halfLifeDays, tMaxDays: profile.tMaxDays };
}

/** A medication's half-life in hours, from its own figure or its GLP-1 profile; null when none. */
export function medicationHalfLifeHours(med: {
  name: string;
  custom_fields?: Record<string, unknown> | null;
}): number | null {
  const profile = resolveMedicationPkProfile(med);
  return profile ? profile.halfLifeDays * 24 : null;
}

/** One line on the chart: a compound, and which medications' logged doses feed it and how much of each. */
export interface PkLevelTarget {
  /** The compound's medication id: a blend is drawn as its components, each under its own id. */
  id: string;
  name: string;
  profile: PkProfile;
  sources: { medication_id: string; fraction: number }[];
}

/** The slice of a medication the chart reads. */
export interface PkLevelMedication {
  id: string;
  name: string;
  display_name?: string | null;
  is_active?: boolean | null;
  is_supplement?: boolean | null;
  is_glp1?: boolean | null;
  type_id: string | null;
  custom_fields?: Record<string, unknown> | null;
}

/**
 * What the Modeled levels chart draws: one line per compound, and which compounds have no curve.
 * An active injectable with a half-life is drawn as itself. A blend with components is drawn as
 * its components, as Pitstop's chart does, each by its share of every dose of the blend, added to
 * that compound's own doses when it is also taken alone. A compound with no half-life is listed
 * by name; one flagged as GLP-1 takes its figures from its drug, so it is never asked for one.
 */
export function planLevelTargets(input: {
  medications: readonly PkLevelMedication[];
  blends: readonly {
    blend_medication_id: string;
    components: readonly (BlendComponentRatio & {
      component_medication_id: string;
    })[];
  }[];
}): { targets: PkLevelTarget[]; missing: string[] } {
  const byId = new Map(input.medications.map((med) => [med.id, med]));
  const blendOf = new Map(
    input.blends
      .filter((blend) => blend.components.length > 0)
      .map((blend) => [blend.blend_medication_id, blend.components])
  );
  const label = (med: PkLevelMedication) => med.display_name || med.name;
  const targets = new Map<string, PkLevelTarget>();
  const missing = new Set<string>();
  const add = (
    med: PkLevelMedication,
    from: string,
    fraction: number
  ): void => {
    const profile = resolveMedicationPkProfile(med);
    if (!profile) {
      if (!med.is_glp1) missing.add(label(med));
      return;
    }
    const target = targets.get(med.id) ?? {
      id: med.id,
      name: label(med),
      profile,
      sources: [],
    };
    target.sources.push({ medication_id: from, fraction });
    targets.set(med.id, target);
  };

  for (const med of input.medications) {
    if (
      med.is_active === false ||
      med.is_supplement ||
      med.type_id !== 'injection'
    )
      continue;
    const components = blendOf.get(med.id);
    if (!components) {
      add(med, med.id, 1);
      continue;
    }
    for (const part of expandBlendDose(1, components)) {
      const component = byId.get(part.component_medication_id);
      if (component) add(component, med.id, Number(part.fraction));
      else missing.add(part.name);
    }
  }
  return { targets: [...targets.values()], missing: [...missing] };
}

export interface PkOverlayDose {
  at: Date | string;
  dose_mg: number;
}
export interface PkOverlaySeries {
  id: string;
  name: string;
  profile: PkProfile;
  /** Doses recorded as taken; those after `now` are ignored. */
  taken: readonly PkOverlayDose[];
  /** Doses planned ahead; those at or before `now` are ignored. */
  planned: readonly PkOverlayDose[];
}
export interface PkOverlayPoint {
  /** Epoch milliseconds. */
  t: number;
  /** Fraction of this medication's own peak in the window, 0 to 1. */
  level: number;
}
export interface PkOverlayLine {
  id: string;
  name: string;
  /** From the start of the window up to now, from doses taken. */
  historical: PkOverlayPoint[];
  /**
   * From now to the end of the window: doses already taken keep acting (a recent dose still rises
   * for a day or two), and planned doses are added when there are any.
   */
  forecast: PkOverlayPoint[];
  /** The modeled level now as a fraction of the window peak. */
  now_level: number;
  /** Whether the forecast includes doses planned ahead, not only doses already taken. */
  includes_planned: boolean;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** The finest step the chart is sampled at, so a short half-life still shows its peaks. */
const MIN_STEP_MS = 30 * 60_000;

const usable = (dose: PkOverlayDose): number | null => {
  const at = new Date(dose.at).getTime();
  return Number.isFinite(at) &&
    Number.isFinite(dose.dose_mg) &&
    dose.dose_mg > 0
    ? at
    : null;
};

/**
 * The lines for every series that has at least one usable dose, from `window_days` before now to
 * `ahead_days` after it (the same span either side when that is not given). Doses taken before the
 * window still count, since they have not cleared. A series with no level in the window is left out
 * rather than drawn flat.
 */
export function buildPkOverlay(input: {
  series: readonly PkOverlaySeries[];
  now: Date | string;
  window_days: number;
  /** Days drawn after now; a long look back need not project as far ahead. */
  ahead_days?: number;
  step_hours?: number;
}): PkOverlayLine[] {
  const nowMs = new Date(input.now).getTime();
  const aheadDays = input.ahead_days ?? input.window_days;
  if (!Number.isFinite(nowMs) || !(input.window_days > 0) || !(aheadDays > 0))
    return [];
  const stepMs = (input.step_hours ?? 6) * HOUR_MS;
  const fromMs = nowMs - input.window_days * DAY_MS;
  const toMs = nowMs + aheadDays * DAY_MS;
  const events = (doses: readonly PkOverlayDose[]): DoseEvent[] =>
    doses.flatMap((dose) => {
      const at = usable(dose);
      return at === null
        ? []
        : [{ day: (at - nowMs) / DAY_MS, doseMg: dose.dose_mg }];
    });
  const drawn = input.series.flatMap((series) => {
    const takenEvents = events(series.taken).filter((e) => e.day <= 0);
    const plannedEvents = events(series.planned).filter(
      (e) => e.day > 0 && e.day * DAY_MS <= toMs - nowMs
    );
    return takenEvents.length || plannedEvents.length
      ? [{ series, takenEvents, plannedEvents }]
      : [];
  });
  // A quarter of the half-life at most, so a compound that clears in hours is not aliased. Every
  // line is sampled at the times the finest one needs, so each time on the chart has a level for
  // every line (a hover finds them all) and a slow line is drawn smoothly where it meets a fast one.
  const gridStepMs = drawn.reduce(
    (step, { series }) =>
      Math.min(
        step,
        Math.max(MIN_STEP_MS, (series.profile.halfLifeDays * DAY_MS) / 4)
      ),
    stepMs
  );
  const grid = new Set<number>([nowMs]);
  for (let t = fromMs; t <= toMs; t += gridStepMs) grid.add(t);
  const times = [...grid].sort((a, b) => a - b);
  const lines: PkOverlayLine[] = [];
  for (const { series, takenEvents, plannedEvents } of drawn) {
    const withPlanned = [...takenEvents, ...plannedEvents];
    const raw = times.map((t) => ({
      t,
      level: serumLevelAt(
        (t - nowMs) / DAY_MS,
        t <= nowMs ? takenEvents : withPlanned,
        series.profile
      ),
    }));
    const peak = raw.reduce((max, point) => Math.max(max, point.level), 0);
    if (!(peak > 1e-12)) continue;
    const points = raw.map((point) => ({
      t: point.t,
      level: point.level / peak,
    }));
    lines.push({
      id: series.id,
      name: series.name,
      historical: points.filter((point) => point.t <= nowMs),
      forecast: points.filter((point) => point.t >= nowMs),
      now_level: points.find((point) => point.t === nowMs)?.level ?? 0,
      includes_planned: plannedEvents.length > 0,
    });
  }
  return lines.sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  );
}

/** The slice of a planned dose the missed-dose markers read. */
export interface PkMissedSlot {
  medication_id: string | null;
  status: string;
  scheduled_for: string | null;
}

/**
 * When planned doses of the given medications were missed within `window_days` before now, as
 * epoch milliseconds, earliest first, one per instant. These mark where a level fell because a dose
 * was not taken, as Pitstop's chart marks them. Doses still ahead are never missed.
 */
export function missedDoseTimes(input: {
  slots: readonly PkMissedSlot[];
  medication_ids: ReadonlySet<string>;
  now: Date | string;
  window_days: number;
}): number[] {
  const nowMs = new Date(input.now).getTime();
  if (!Number.isFinite(nowMs) || !(input.window_days > 0)) return [];
  const from = nowMs - input.window_days * DAY_MS;
  const times = new Set<number>();
  for (const slot of input.slots) {
    if (
      slot.status !== 'missed' ||
      !slot.medication_id ||
      !input.medication_ids.has(slot.medication_id) ||
      !slot.scheduled_for
    )
      continue;
    const at = Date.parse(slot.scheduled_for);
    if (Number.isFinite(at) && at >= from && at <= nowMs) times.add(at);
  }
  return [...times].sort((a, b) => a - b);
}
