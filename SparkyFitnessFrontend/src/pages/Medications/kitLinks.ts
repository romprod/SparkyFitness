import type {
  MedicationKitCoaStatus,
  MedicationKitSummary,
} from '@workspace/shared';

/**
 * The address a kit's QR code holds. It opens the kit's page in Sparky, which needs the person to
 * be signed in; nothing about the kit is in the address itself. A vial's code adds which vial it
 * is, so its page can pick that vial out.
 */
export function kitUrl(kitId: string, penId?: string): string {
  const url = new URL(`/medications/kits/${kitId}`, window.location.origin);
  if (penId) url.searchParams.set('vial', penId);
  return url.toString();
}

export const kitPath = (kitId: string) => `/medications/kits/${kitId}`;

export const coaStatusStyle: Record<MedicationKitCoaStatus, string> = {
  none: 'bg-muted text-muted-foreground',
  ok: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  attention:
    'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
  other_batch:
    'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
  unchecked: 'bg-muted text-muted-foreground',
};

/** What a kit's COA badge says. */
export function coaStatusLabel(
  status: MedicationKitSummary['coa_status'],
  t: (key: string, fallback: string) => string
): string {
  switch (status) {
    case 'none':
      return t('medications.kits.coaNone', 'No COA');
    case 'ok':
      return t('medications.kits.coaOk', 'COA on file');
    case 'attention':
      return t('medications.kits.coaAttention', 'COA: check');
    case 'other_batch':
      return t('medications.kits.coaOtherBatch', 'COA: other batch');
    case 'unchecked':
      return t('medications.kits.coaUnchecked', 'COA: no figures');
  }
}

/** "3 sealed · 1 in use · 6 finished", in a fixed order. */
export function vialStatusLine(
  counts: MedicationKitSummary['status_counts'],
  t: (key: string, fallback: string) => string
): string {
  const order: [string, string][] = [
    ['in_use', t('medications.kits.status.in_use', 'in use')],
    ['sealed', t('medications.kits.status.sealed', 'sealed')],
    ['finished', t('medications.kits.status.finished', 'finished')],
    ['discarded', t('medications.kits.status.discarded', 'discarded')],
  ];
  const known = new Set(order.map(([key]) => key));
  const parts = order
    .filter(([key]) => (counts[key] ?? 0) > 0)
    .map(([key, word]) => `${counts[key]} ${word}`);
  for (const [key, n] of Object.entries(counts))
    if (!known.has(key) && n > 0) parts.push(`${n} ${key.replace('_', ' ')}`);
  return parts.join(' · ');
}
