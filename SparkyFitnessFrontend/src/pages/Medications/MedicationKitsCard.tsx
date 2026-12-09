import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Boxes, ChevronRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { Medication } from '@/types/medications';
import {
  useCreateKitsFromPurchases,
  useMedicationKits,
} from '@/hooks/Medications/useMedicationKits';
import MedicationKitDialog from './MedicationKitDialog';
import { coaStatusStyle, kitPath, vialStatusLine } from './kitLinks';

/**
 * Kits on the Stock tab: each box of vials with its batch and whether a COA is on file. Invoice
 * lines whose vials are not in a kit yet can be turned into kits in one go.
 */
export default function MedicationKitsCard({ meds }: { meds: Medication[] }) {
  const { t } = useTranslation();
  const query = useMedicationKits();
  const fromPurchases = useCreateKitsFromPurchases();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const data = query.data;
  const coaLabel = {
    none: t('medications.kits.coaNone', 'No COA'),
    ok: t('medications.kits.coaOk', 'COA on file'),
    attention: t('medications.kits.coaAttention', 'COA: check'),
  };

  const setUp = async () => {
    if (!data) return;
    setError(null);
    try {
      await fromPurchases.mutateAsync(
        data.unkitted_lines.map((line) => line.purchase_item_id)
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t('medications.kits.setUpFailed', 'Could not make the kits.')
      );
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Boxes className="h-4 w-4" />
            {t('medications.kits.title', 'Kits')}
          </CardTitle>
          <CardDescription>
            {t(
              'medications.kits.description',
              'Each box of vials, its batch and its certificate of analysis. Open a kit for its QR code.'
            )}
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
          <Plus className="mr-1 h-4 w-4" />
          {t('medications.kits.new', 'New kit')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {query.isLoading && <Skeleton className="h-16 w-full" />}
        {query.isError && (
          <p className="text-sm" role="alert">
            {t('medications.kits.loadFailed', 'Could not load your kits.')}
          </p>
        )}
        {data && data.unkitted_lines.length > 0 && (
          <div className="rounded-md border border-dashed p-3 text-sm">
            <p className="font-medium">
              {t('medications.kits.unkitted', {
                count: data.unkitted_lines.length,
                defaultValue_one:
                  '{{count}} invoice line has vials not in a kit yet',
                defaultValue_other:
                  '{{count}} invoice lines have vials not in a kit yet',
              })}
            </p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {data.unkitted_lines.map((line) => (
                <li key={line.purchase_item_id}>
                  {line.description} · {line.medication_name} ·{' '}
                  {t('medications.kits.vialCount', {
                    count: line.vial_count,
                    defaultValue_one: '{{count}} vial',
                    defaultValue_other: '{{count}} vials',
                  })}
                  {line.vendor ? ` · ${line.vendor}` : ''}
                </li>
              ))}
            </ul>
            <Button
              size="sm"
              className="mt-2"
              onClick={setUp}
              disabled={fromPurchases.isPending}
            >
              {t('medications.kits.setUp', 'Make a kit for each line')}
            </Button>
            {error && (
              <p className="mt-2 text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
        )}
        {data && data.kits.length === 0 && data.unkitted_lines.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t(
              'medications.kits.empty',
              'No kits yet. Make one from vials you already have.'
            )}
          </p>
        )}
        {data && data.kits.length > 0 && (
          <ul className="divide-y rounded-md border">
            {data.kits.map((kit) => (
              <li key={kit.id}>
                <Link
                  to={kitPath(kit.id)}
                  className="flex items-center gap-3 p-3 hover:bg-muted/50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{kit.label}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[
                        kit.medication_name,
                        kit.batch_code
                          ? `${t('medications.kits.batch', 'Batch')} ${kit.batch_code}`
                          : null,
                        kit.vendor,
                        vialStatusLine(kit.status_counts, t),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${coaStatusStyle[kit.coa_status]}`}
                  >
                    {coaLabel[kit.coa_status]}
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {creating && (
        <MedicationKitDialog meds={meds} onClose={() => setCreating(false)} />
      )}
    </Card>
  );
}
