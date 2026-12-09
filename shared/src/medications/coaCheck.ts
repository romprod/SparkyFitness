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

/** A kit's COA state: none on file, all reading fine, or at least one to look at. */
export function kitCoaStatus(
  coas: readonly CoaFigures[]
): 'none' | 'ok' | 'attention' {
  if (coas.length === 0) return 'none';
  return coas.some(coaNeedsAttention) ? 'attention' : 'ok';
}
