import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import type { MedicationKitDetail } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useMedicationKit,
  useMedicationKitOwner,
} from '@/hooks/Medications/useMedicationKits';
import { QRCode } from './kitQr';
import { kitPath, kitUrl } from './kitLinks';

// Scoped to this page, as the DEXA checklist does: hide the app's chrome, print the labels in
// black on white, and keep each label whole.
const PRINT_CSS = `
@media print {
  html, body, .min-h-screen { background: #fff !important; }
  nav, header, footer { display: none !important; }
  .container:has(.kit-labels) > :not(:has(.kit-labels)) { display: none !important; }
  .container:has(.kit-labels) { max-width: none; padding: 0; }
  .kit-labels { max-width: none; padding: 0; margin: 0; }
  .kit-labels .no-print { display: none !important; }
  .kit-labels, .kit-labels * { background: #fff !important; color: #000 !important; box-shadow: none !important; }
  .kit-labels .kit-label { border: 1px dashed #000 !important; break-inside: avoid; page-break-inside: avoid; }
}
`;

const SIZES = {
  small: { qr: '18mm', width: '46mm', text: 'text-[8pt]' },
  large: { qr: '28mm', width: '64mm', text: 'text-[10pt]' },
} as const;
type Size = keyof typeof SIZES;

/**
 * QR labels to print and stick on: one for the box, one per vial. Each code holds the kit's
 * address (a vial's adds which vial), so scanning opens the kit in Sparky after sign-in. Nothing
 * about the medicine is in the code itself.
 */
export default function MedicationKitLabelsPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { own } = useMedicationKitOwner();
  const { data: kit, isLoading } = useMedicationKit(id);

  const back = (
    <Button asChild variant="ghost" size="sm">
      <Link to={id ? kitPath(id) : '/medications?tab=stock'}>
        <ArrowLeft className="mr-1 h-4 w-4" />
        {t('medications.kits.backToKit', 'Back to the kit')}
      </Link>
    </Button>
  );

  if (!own || isLoading || !kit)
    return (
      <main className="mx-auto max-w-5xl space-y-4">
        {back}
        {isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <p className="text-sm">
            {own
              ? t('medications.kits.loadFailed', 'Could not load this kit.')
              : t(
                  'medications.kits.ownerOnly',
                  'Kits are private. Switch back to your own profile to see this one.'
                )}
          </p>
        )}
      </main>
    );

  return <Labels kit={kit} back={back} />;
}

function Labels({ kit, back }: { kit: MedicationKitDetail; back: ReactNode }) {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const [size, setSize] = useState<Size>('small');
  const [boxLabel, setBoxLabel] = useState(true);
  const [skipUsedUp, setSkipUsedUp] = useState(false);
  const s = SIZES[size];
  const vials = kit.vials.filter(
    (v) => !skipUsedUp || (v.status !== 'finished' && v.status !== 'discarded')
  );

  const label = (key: string, url: string, lines: ReactNode[]) => (
    <div
      key={key}
      className={`kit-label flex items-center gap-2 rounded border border-dashed p-1.5 ${s.text}`}
      style={{ width: s.width }}
    >
      <div className="shrink-0 bg-white" style={{ width: s.qr, height: s.qr }}>
        <QRCode
          value={url}
          size={256}
          level="M"
          style={{ width: '100%', height: '100%' }}
          viewBox="0 0 256 256"
        />
      </div>
      <div className="min-w-0 leading-tight">{lines}</div>
    </div>
  );

  return (
    <main className="kit-labels mx-auto max-w-5xl space-y-4">
      <style>{PRINT_CSS}</style>
      <div className="no-print space-y-3">
        {back}
        <h1 className="text-2xl font-semibold tracking-tight">
          {t('medications.kits.labelsTitle', 'QR labels: {{kit}}', {
            kit: kit.label,
          })}
        </h1>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Label htmlFor="label-size">
              {t('medications.kits.labelSize', 'Size')}
            </Label>
            <Select value={size} onValueChange={(v) => setSize(v as Size)}>
              <SelectTrigger id="label-size" className="h-9 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="small">
                  {t('medications.kits.sizeSmall', 'Small (vials)')}
                </SelectItem>
                <SelectItem value="large">
                  {t('medications.kits.sizeLarge', 'Large (boxes)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={boxLabel}
              onCheckedChange={(v) => setBoxLabel(v === true)}
            />
            {t('medications.kits.includeBox', 'A label for the box')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={skipUsedUp}
              onCheckedChange={(v) => setSkipUsedUp(v === true)}
            />
            {t(
              'medications.kits.skipUsedUp',
              'Leave out finished and discarded vials'
            )}
          </label>
          <Button size="sm" onClick={() => window.print()}>
            <Printer className="mr-1 h-4 w-4" />
            {t('medications.kits.print', 'Print')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'medications.kits.labelsHint',
            'Each code opens this kit in Sparky after sign-in; a vial’s code also picks out that vial. The codes hold only the address, not the medicine. Cut along the dashed lines.'
          )}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {boxLabel &&
          label('kit', kitUrl(kit.id), [
            <div key="l" className="font-semibold">
              {kit.label}
            </div>,
            <div key="m">{kit.medication_name}</div>,
            kit.batch_code && (
              <div key="b">
                {t('medications.kits.batchIs', 'Batch {{batch}}', {
                  batch: kit.batch_code,
                })}
              </div>
            ),
            kit.received_date && (
              <div key="r">
                {t('medications.kits.receivedOn', 'Received {{date}}', {
                  date: formatDate(kit.received_date),
                })}
              </div>
            ),
            <div key="n">
              {t('medications.kits.vialCount', {
                count: kit.vial_count,
                defaultValue_one: '{{count}} vial',
                defaultValue_other: '{{count}} vials',
              })}
            </div>,
          ])}
        {vials.map((v) =>
          label(v.pen_id, kitUrl(kit.id, v.pen_id), [
            <div key="p" className="font-semibold">
              #{v.position ?? '–'} {kit.medication_name}
            </div>,
            v.label_mass_mg !== null && (
              <div key="mg">{v.label_mass_mg} mg</div>
            ),
            (v.lot_number || kit.batch_code) && (
              <div key="lot">{v.lot_number ?? kit.batch_code}</div>
            ),
          ])
        )}
      </div>
      {vials.length === 0 && !boxLabel && (
        <p className="no-print text-sm text-muted-foreground">
          {t(
            'medications.kits.nothingToPrint',
            'Nothing to print with these choices.'
          )}
        </p>
      )}
    </main>
  );
}
