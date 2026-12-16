import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Link2, Trash2 } from 'lucide-react';
import type { MedicationCoa, MedicationKitSummary } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useOpenHealthDocumentMutation } from '@/hooks/Labs/useHealthDocuments';
import {
  useDeleteMedicationCoa,
  useLinkKitCoa,
  useMedicationCoas,
} from '@/hooks/Medications/useMedicationKits';

/**
 * COAs that are on no kit: taken off their last kit, or left behind when it was deleted. Without
 * this they could only be found from another kit of the same medicine.
 */
export default function UnlinkedCoas({
  kits,
}: {
  kits: MedicationKitSummary[];
}) {
  const { t } = useTranslation();
  const coas = useMedicationCoas();
  const link = useLinkKitCoa();
  const remove = useDeleteMedicationCoa();
  const openDocument = useOpenHealthDocumentMutation();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<MedicationCoa | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loose = (coas.data ?? []).filter((c) => c.kit_ids.length === 0);
  if (loose.length === 0) return null;

  const run = async (fn: () => Promise<unknown>, fallback: string) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback);
    }
  };

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">
        {t('medications.coa.unlinkedHeading', 'COAs not on any kit')}
      </h3>
      <ul className="divide-y rounded-md border">
        {loose.map((coa) => {
          const choices = kits.filter(
            (k) => !coa.medication_id || k.medication_id === coa.medication_id
          );
          const pick = picks[coa.id] ?? '';
          return (
            <li key={coa.id} className="space-y-2 p-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">
                  {[coa.lab, coa.report_code].filter(Boolean).join(' · ') ||
                    t('medications.coa.untitled', 'Certificate of analysis')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[
                    coa.medication_name,
                    coa.batch_code &&
                      t('medications.coa.lotIs', 'lot {{lot}}', {
                        lot: coa.batch_code,
                      }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {choices.length > 0 && (
                  <>
                    <Select
                      value={pick}
                      onValueChange={(v) =>
                        setPicks((p) => ({ ...p, [coa.id]: v }))
                      }
                    >
                      <SelectTrigger
                        className="h-9 w-full sm:w-64"
                        aria-label={t(
                          'medications.coa.pickKit',
                          'Choose a kit…'
                        )}
                      >
                        <SelectValue
                          placeholder={t(
                            'medications.coa.pickKit',
                            'Choose a kit…'
                          )}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {choices.map((k) => (
                          <SelectItem key={k.id} value={k.id}>
                            {k.label}
                            {k.batch_code ? ` · ${k.batch_code}` : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!pick || link.isPending}
                      onClick={() =>
                        void run(
                          () =>
                            link.mutateAsync({
                              kitId: pick,
                              coaId: coa.id,
                              link: true,
                            }),
                          t(
                            'medications.coa.linkFailed',
                            'Could not add that COA to this kit.'
                          )
                        )
                      }
                    >
                      <Link2 className="mr-1 h-4 w-4" />
                      {t('medications.coa.linkToKit', 'Add to kit')}
                    </Button>
                  </>
                )}
                {coa.documents.map((doc) => (
                  <Button
                    key={doc.id}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void run(
                        () => openDocument.mutateAsync(doc),
                        t(
                          'medications.coa.openFailed',
                          'Could not open the file.'
                        )
                      )
                    }
                  >
                    <FileText className="mr-1 h-4 w-4" />
                    {t('medications.coa.openFile', 'Open report')}
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={remove.isPending}
                  onClick={() => setDeleting(coa)}
                >
                  <Trash2 className="mr-1 h-4 w-4" />
                  {t('common.delete', 'Delete')}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <ConfirmationDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('medications.coa.deleteTitle', 'Delete this COA?')}
        description={t(
          'medications.coa.deleteBody',
          'The COA and its stored file are deleted.'
        )}
        variant="destructive"
        confirmLabel={t('common.delete', 'Delete')}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target)
            void run(
              () => remove.mutateAsync(target.id),
              t('medications.coa.deleteFailed', 'Could not delete the COA.')
            );
        }}
      />
    </div>
  );
}
