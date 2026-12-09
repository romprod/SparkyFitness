import { useTranslation } from 'react-i18next';
import {
  COA_CONTENT_TOLERANCE_PCT,
  COA_MIN_PURITY_PCT,
  checkCoaComponent,
  endotoxinFailed,
  type CoaComponentCheck as Check,
  type MedicationCoa,
} from '@workspace/shared';
import { cn } from '@/lib/utils';

const good = 'text-emerald-700 dark:text-emerald-300';
const warn = 'text-amber-700 dark:text-amber-300';

/** One compound's flags against its label, in words: "+26.3% over the label · purity fine". */
export function CoaComponentCheck({
  check,
  className,
}: {
  check: Check;
  className?: string;
}) {
  const { t } = useTranslation();
  const parts: { text: string; tone: string }[] = [];
  if (check.deviation_pct !== null) {
    const sign = check.deviation_pct > 0 ? '+' : '';
    const amount = `${sign}${check.deviation_pct}%`;
    parts.push(
      check.content === 'ok'
        ? {
            text: t('medications.coa.withinLabel', '{{amount}} vs the label', {
              amount,
            }),
            tone: good,
          }
        : {
            text:
              check.content === 'over'
                ? t(
                    'medications.coa.overLabel',
                    '{{amount}}: more than the label',
                    {
                      amount,
                    }
                  )
                : t(
                    'medications.coa.underLabel',
                    '{{amount}}: less than the label',
                    {
                      amount,
                    }
                  ),
            tone: warn,
          }
    );
  }
  if (check.purity === 'low')
    parts.push({
      text: t('medications.coa.lowPurity', 'Purity under {{min}}%', {
        min: COA_MIN_PURITY_PCT,
      }),
      tone: warn,
    });
  else if (check.purity === 'ok')
    parts.push({
      text: t('medications.coa.purityOk', 'Purity {{min}}% or more', {
        min: COA_MIN_PURITY_PCT,
      }),
      tone: good,
    });
  if (parts.length === 0) return null;
  return (
    <p className={cn('text-xs', className)}>
      {parts.map((p, i) => (
        <span key={p.text} className={p.tone}>
          {i > 0 ? ' · ' : ''}
          {p.text}
        </span>
      ))}
    </p>
  );
}

const mg = (n: number | null) =>
  n === null ? '–' : `${Number(n.toFixed(3))} mg`;

/** A saved COA's figures, each compound checked against its label. */
export function CoaFigures({ coa }: { coa: MedicationCoa }) {
  const { t } = useTranslation();
  const failed = endotoxinFailed(coa.endotoxin);
  return (
    <div className="space-y-2">
      {coa.components.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="py-1 pr-2 font-medium">
                {t('medications.coa.compound', 'Compound')}
              </th>
              <th className="py-1 pr-2 font-medium">
                {t('medications.coa.labelShort', 'Label')}
              </th>
              <th className="py-1 pr-2 font-medium">
                {t('medications.coa.measuredShort', 'Measured')}
              </th>
              <th className="py-1 font-medium">
                {t('medications.coa.purityShort', 'Purity')}
              </th>
            </tr>
          </thead>
          <tbody>
            {coa.components.map((c) => (
              <tr key={c.id} className="align-top">
                <td className="py-1 pr-2">
                  {c.name}
                  <CoaComponentCheck check={checkCoaComponent(c)} />
                </td>
                <td className="py-1 pr-2 tabular-nums">{mg(c.label_mg)}</td>
                <td className="py-1 pr-2 tabular-nums">{mg(c.measured_mg)}</td>
                <td className="py-1 tabular-nums">
                  {c.purity_pct === null ? '–' : `${c.purity_pct}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {coa.endotoxin && (
        <p className={cn('text-sm', failed && warn)}>
          <span className="text-muted-foreground">
            {t('medications.coa.endotoxin', 'Endotoxin')}:
          </span>{' '}
          {coa.endotoxin}
        </p>
      )}
      {coa.identity && (
        <p className="text-sm">
          <span className="text-muted-foreground">
            {t('medications.coa.identity', 'Identity')}:
          </span>{' '}
          {coa.identity}
        </p>
      )}
    </div>
  );
}

/** What the flags mean, once per page. */
export function CoaChecksNote() {
  const { t } = useTranslation();
  return (
    <p className="text-[11px] text-muted-foreground">
      {t(
        'medications.coa.checksNote',
        'Flags are a prompt to look, not a verdict: content more than {{tol}}% off the label, purity under {{min}}%, or an endotoxin fail. A COA never changes a vial’s strength or any dose.',
        { tol: COA_CONTENT_TOLERANCE_PCT, min: COA_MIN_PURITY_PCT }
      )}
    </p>
  );
}
