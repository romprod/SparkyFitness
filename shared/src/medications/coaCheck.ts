/**
 * How a certificate of analysis reads against the vial's label. These are flags to look at, not
 * verdicts: a lab's net content has its own error, and a batch can be fine a few percent off.
 * Nothing here changes a vial's strength or any dose; the vial keeps the mass you gave it.
 */

/** Measured content further than this from the label, either way, is flagged. */
export const COA_CONTENT_TOLERANCE_PCT = 10;
/** Purity below this is flagged. */
export const COA_MIN_PURITY_PCT = 98;

export type CoaContentCheck = 'ok' | 'under' | 'over' | 'unknown';
export type CoaPurityCheck = 'ok' | 'low' | 'unknown';

export interface CoaComponentFigures {
  label_mg: number | null;
  measured_mg: number | null;
  purity_pct: number | null;
}

export interface CoaComponentCheck {
  /** Measured against label, in percent (+5 means 5% more than the label); null when either is missing. */
  deviation_pct: number | null;
  content: CoaContentCheck;
  purity: CoaPurityCheck;
}

export function checkCoaComponent(c: CoaComponentFigures): CoaComponentCheck {
  let deviation_pct: number | null = null;
  let content: CoaContentCheck = 'unknown';
  if (
    c.label_mg != null &&
    c.label_mg > 0 &&
    c.measured_mg != null &&
    Number.isFinite(c.measured_mg)
  ) {
    deviation_pct =
      Math.round(((c.measured_mg - c.label_mg) / c.label_mg) * 1000) / 10;
    content =
      deviation_pct < -COA_CONTENT_TOLERANCE_PCT
        ? 'under'
        : deviation_pct > COA_CONTENT_TOLERANCE_PCT
          ? 'over'
          : 'ok';
  }
  const purity: CoaPurityCheck =
    c.purity_pct == null
      ? 'unknown'
      : c.purity_pct < COA_MIN_PURITY_PCT
        ? 'low'
        : 'ok';
  return { deviation_pct, content, purity };
}

/** True when the printed endotoxin result says it failed. */
export function endotoxinFailed(endotoxin: string | null | undefined): boolean {
  return !!endotoxin && /\bfail(ed|s)?\b/i.test(endotoxin);
}

export interface CoaFigures {
  endotoxin: string | null;
  components: CoaComponentFigures[];
}

/** A COA needs a look when a compound is off its label or low in purity, or endotoxin failed. */
export function coaNeedsAttention(coa: CoaFigures): boolean {
  if (endotoxinFailed(coa.endotoxin)) return true;
  return coa.components.some((c) => {
    const check = checkCoaComponent(c);
    return (
      check.content === 'under' ||
      check.content === 'over' ||
      check.purity === 'low'
    );
  });
}

/**
 * How one COA reads: something to look at, at least one result that was checked and is fine, or
 * nothing Sparky can check (no figures against a label, no purity, no endotoxin pass or fail).
 */
export function coaVerdict(coa: CoaFigures): 'ok' | 'attention' | 'unchecked' {
  if (coaNeedsAttention(coa)) return 'attention';
  const checked =
    /\bpass(ed|es)?\b/i.test(coa.endotoxin ?? '') ||
    coa.components.some((c) => {
      const check = checkCoaComponent(c);
      return check.content === 'ok' || check.purity === 'ok';
    });
  return checked ? 'ok' : 'unchecked';
}

/** True when a COA names a lot and the kit names a batch, and they are not the same. */
export function coaForOtherBatch(
  coaBatch: string | null | undefined,
  kitBatch: string | null | undefined
): boolean {
  const coa = coaBatch?.trim().toLowerCase();
  const kit = kitBatch?.trim().toLowerCase();
  return !!coa && !!kit && coa !== kit;
}

/**
 * A kit's COA state, worst first: a result to look at, a report for another batch, a result that
 * reads fine, or only reports with nothing to check.
 */
export function kitCoaStatus(
  coas: readonly (CoaFigures & { batch_code?: string | null })[],
  kitBatch: string | null = null
): 'none' | 'ok' | 'attention' | 'other_batch' | 'unchecked' {
  if (coas.length === 0) return 'none';
  const verdicts = coas.map(coaVerdict);
  if (verdicts.includes('attention')) return 'attention';
  if (coas.some((coa) => coaForOtherBatch(coa.batch_code, kitBatch)))
    return 'other_batch';
  return verdicts.includes('ok') ? 'ok' : 'unchecked';
}
