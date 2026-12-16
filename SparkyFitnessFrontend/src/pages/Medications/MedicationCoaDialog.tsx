import { useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp, Plus, Trash2 } from 'lucide-react';
import {
  checkCoaComponent,
  medicationCoaCreateSchema,
  type MedicationCoa,
  type MedicationCoaDraft,
  type MedicationCoaSource,
  type MedicationKitDetail,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  useCoaUploads,
  useSaveMedicationCoa,
  useSetKitBatch,
} from '@/hooks/Medications/useMedicationKits';
import { toast } from '@/hooks/use-toast';
import { CoaComponentCheck } from './MedicationCoaChecks';

type Row = {
  name: string;
  label_mg: string;
  measured_mg: string;
  purity_pct: string;
};
type Fields = {
  lab: string;
  report_code: string;
  batch_code: string;
  product_name: string;
  tested_date: string;
  reported_date: string;
  identity: string;
  endotoxin: string;
  verify_url: string;
  notes: string;
};

const text = (v: string | null | undefined) => v ?? '';
const numText = (v: number | null | undefined) =>
  v === null || v === undefined ? '' : String(v);
/** The readings typed in a box: one number, or several separated by ";" (one per vial tested). */
const readingsOf = (v: string): number[] | null => {
  const parts = v
    .split(';')
    .map((p) =>
      p
        .trim()
        .replace(/\s*(?:mg|%)\.?$/i, '')
        .replace(',', '.')
    )
    .filter(Boolean);
  if (parts.length === 0) return null;
  const nums = parts.map(Number);
  return nums.every(Number.isFinite) ? nums : [Number.NaN];
};
/** The box's figure: the one number, or the average of several readings. */
const toNum = (v: string) => {
  const nums = readingsOf(v);
  if (!nums) return null;
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
  return Number.isFinite(avg) ? Number(avg.toFixed(3)) : Number.NaN;
};
/** For the live check: a half-typed number counts as not given yet. */
const checkNum = (v: string) => {
  const n = toNum(v);
  return n === null || Number.isNaN(n) ? null : n;
};

/** The label amount for a kit of one compound: the vials' printed mass when they all agree. */
function kitLabelMass(kit: MedicationKitDetail): number | null {
  const masses = new Set(
    kit.vials.map((v) => v.label_mass_mg).filter((m): m is number => m != null)
  );
  return masses.size === 1 ? [...masses][0]! : null;
}

/**
 * Adds a certificate of analysis to a kit, or edits one. Its file is read on the server into a
 * draft to check. Nothing is saved until Save; a file uploaded here and not saved is removed.
 */
export default function MedicationCoaDialog({
  kit,
  coa,
  onClose,
}: {
  kit: MedicationKitDetail;
  coa?: MedicationCoa;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const save = useSaveMedicationCoa();
  const uploads = useCoaUploads();
  const setBatch = useSetKitBatch();
  const [saving, setSaving] = useState(false);
  // Offered when the kit has no batch; ticked for a new COA, left to the person for an old one.
  const [useBatch, setUseBatch] = useState(!coa);
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<'start' | 'form'>(coa ? 'form' : 'start');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [source, setSource] = useState<MedicationCoaSource>(
    coa?.source ?? 'manual'
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Fields>({
    lab: text(coa?.lab),
    report_code: text(coa?.report_code),
    batch_code: text(coa?.batch_code ?? kit.batch_code),
    product_name: text(coa?.product_name),
    tested_date: text(coa?.tested_date),
    reported_date: text(coa?.reported_date),
    identity: text(coa?.identity),
    endotoxin: text(coa?.endotoxin),
    verify_url: text(coa?.verify_url),
    notes: text(coa?.notes),
  });
  const defaultRow = (): Row => ({
    name: kit.medication_name,
    label_mg: numText(kitLabelMass(kit)),
    measured_mg: '',
    purity_pct: '',
  });
  const [rows, setRows] = useState<Row[]>(
    coa && coa.components.length > 0
      ? coa.components.map((c) => ({
          name: c.name,
          label_mg: numText(c.label_mg),
          measured_mg: numText(c.measured_mg),
          purity_pct: numText(c.purity_pct),
        }))
      : [defaultRow()]
  );

  const set = (key: keyof Fields) => (value: string) =>
    setFields((f) => ({ ...f, [key]: value }));

  const applyDraft = (draft: MedicationCoaDraft) => {
    setFields((f) => ({
      ...f,
      lab: text(draft.lab) || f.lab,
      report_code: text(draft.report_code),
      batch_code: text(draft.batch_code) || f.batch_code,
      product_name: text(draft.product_name),
      tested_date: text(draft.tested_date),
      reported_date: text(draft.reported_date),
      identity: text(draft.identity),
      endotoxin: text(draft.endotoxin),
      verify_url: text(draft.verify_url),
      notes: [f.notes, text(draft.notes)].filter(Boolean).join('\n'),
    }));
    const single = draft.components.length === 1;
    // A report of endotoxin or heavy metals alone measures no compound: no row is offered.
    if (draft.components.length === 0 && (draft.endotoxin || draft.notes))
      setRows([]);
    if (draft.components.length > 0)
      setRows(
        draft.components.map((c) => ({
          // One compound: call it by the kit's medicine and take the vials' label if none was printed.
          name: single ? kit.medication_name : c.name,
          label_mg: numText(c.label_mg ?? (single ? kitLabelMass(kit) : null)),
          // Each vial's reading as printed; saving keeps their average and notes the readings.
          measured_mg:
            c.measured_readings.length > 1
              ? c.measured_readings.join('; ')
              : numText(c.measured_mg),
          purity_pct:
            c.purity_readings.length > 1
              ? c.purity_readings.join('; ')
              : numText(c.purity_pct),
        }))
      );
    const notes = [...draft.warnings];
    if (
      draft.batch_code &&
      kit.batch_code &&
      draft.batch_code.trim().toLowerCase() !==
        kit.batch_code.trim().toLowerCase()
    )
      notes.push(
        t(
          'medications.coa.batchMismatch',
          'The report’s lot ({{report}}) is not this kit’s batch ({{kit}}). Check it is the right report.',
          { report: draft.batch_code, kit: kit.batch_code }
        )
      );
    setWarnings(notes);
  };

  const onFile = async (file: File) => {
    setError(null);
    setReading(true);
    try {
      // A PDF's text is read on the server; a photo, or a PDF that is only a picture, is read by
      // the owner's AI service when they have one. Either way the draft says what happened.
      const result = await uploads.read(file);
      if (!result) return;
      const { document, draft } = result;
      setDocumentId(document.id);
      setFileName(file.name);
      applyDraft(draft);
      setSource(draft.source ?? 'manual');
      setStep('form');
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t('medications.coa.uploadFailed', 'Could not store that file.')
      );
    } finally {
      setReading(false);
    }
  };

  const newBatch = fields.batch_code.trim();
  const offerBatch = !kit.batch_code && newBatch !== '';

  const submit = async () => {
    setError(null);
    const components = rows
      // A row with no result (the one offered to type into) is not a compound that was tested.
      .filter((r) => r.measured_mg.trim() || r.purity_pct.trim())
      .map((r) => ({
        name: r.name,
        label_mg: toNum(r.label_mg),
        measured_mg: toNum(r.measured_mg),
        purity_pct: toNum(r.purity_pct),
      }));
    if (
      components.some((c) =>
        [c.label_mg, c.measured_mg, c.purity_pct].some((n) => Number.isNaN(n))
      )
    ) {
      setError(t('medications.coa.badNumber', 'Use numbers for the amounts.'));
      return;
    }
    // Several readings are saved as their average; the readings themselves go in the notes.
    const readingLines = rows.flatMap((r) =>
      (
        [
          [r.measured_mg, 'mg'],
          [r.purity_pct, '%'],
        ] as const
      )
        .filter(([v]) => (readingsOf(v)?.length ?? 0) > 1)
        .map(([v, unit]) => {
          const list = readingsOf(v)!.join(unit === '%' ? '%; ' : '; ');
          return unit === '%'
            ? `${r.name.trim()} purity readings: ${list}%.`
            : `${r.name.trim()} readings: ${list} mg.`;
        })
    );
    const notes = [
      fields.notes,
      ...readingLines.filter((line) => !fields.notes.includes(line)),
    ]
      .filter(Boolean)
      .join('\n');
    const parsed = medicationCoaCreateSchema.safeParse({
      ...fields,
      notes,
      medication_id: kit.medication_id,
      source,
      components,
      kit_ids: coa ? [] : [kit.id],
      document_id: coa ? null : documentId,
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ??
          t('medications.coa.invalid', 'Check the COA’s details.')
      );
      return;
    }
    const held = coa ? null : documentId;
    setSaving(true);
    if (held) uploads.keep(held);
    try {
      if (coa) {
        const { kit_ids: _k, document_id: _d, ...body } = parsed.data;
        await save.mutateAsync({ id: coa.id, body });
      } else {
        await save.mutateAsync({ body: parsed.data });
      }
    } catch (e) {
      if (held) uploads.release(held);
      setSaving(false);
      setError(
        e instanceof Error
          ? e.message
          : t('medications.coa.saveFailed', 'Could not save the COA.')
      );
      return;
    }
    // The COA is saved by now, so a failure here is said but does not keep the form open.
    if (offerBatch && useBatch) {
      try {
        await setBatch.mutateAsync({ id: kit.id, batchCode: newBatch });
      } catch {
        toast({
          title: t(
            'medications.coa.batchNotSet',
            'The kit’s batch was not set'
          ),
          description: t(
            'medications.coa.batchNotSetHelp',
            'The COA is saved. Add the batch {{batch}} with Edit kit.',
            { batch: newBatch }
          ),
          variant: 'destructive',
        });
      }
    }
    onClose();
  };

  const field = (
    key: keyof Fields,
    label: string,
    props: ComponentProps<typeof Input> = {}
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`coa-${key}`}>{label}</Label>
      <Input
        id={`coa-${key}`}
        value={fields[key]}
        onChange={(e) => set(key)(e.target.value)}
        {...props}
      />
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {coa
              ? t('medications.coa.editTitle', 'Edit certificate of analysis')
              : t('medications.coa.addTitle', 'Add a certificate of analysis')}
          </DialogTitle>
          <DialogDescription>
            {kit.label}
            {kit.batch_code ? ` · ${kit.batch_code}` : ''}
          </DialogDescription>
        </DialogHeader>

        {step === 'start' && (
          <div className="space-y-3">
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void onFile(file);
              }}
            />
            <Button
              className="w-full"
              onClick={() => fileRef.current?.click()}
              disabled={reading}
            >
              <FileUp className="mr-2 h-4 w-4" />
              {reading
                ? t('medications.coa.reading', 'Reading the report…')
                : t('medications.coa.upload', 'Upload the COA (PDF or photo)')}
            </Button>
            <p className="text-xs text-muted-foreground">
              {t(
                'medications.coa.uploadHelp',
                'Sparky reads the report for you (a photo, or a PDF that is only a picture, through your AI service) and you check the figures before saving. The file is kept with the COA.'
              )}
            </p>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => setStep('form')}
              disabled={reading}
            >
              {t('medications.coa.typeIn', 'Type it in without a file')}
            </Button>
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
        )}

        {step === 'form' && (
          <div className="space-y-4">
            {fileName && (
              <p className="text-sm text-muted-foreground">
                {t('medications.coa.file', 'File')}: {fileName}
              </p>
            )}
            {warnings.length > 0 && (
              <ul
                className="list-disc space-y-1 rounded-md bg-amber-50 p-3 pl-6 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100"
                role="status"
              >
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {field('lab', t('medications.coa.lab', 'Lab'), {
                maxLength: 120,
              })}
              {field(
                'report_code',
                t('medications.coa.reportCode', 'Report code'),
                {
                  maxLength: 100,
                }
              )}
              {field('batch_code', t('medications.coa.batch', 'Lot / batch'), {
                maxLength: 100,
              })}
              {field(
                'product_name',
                t('medications.coa.product', 'Product as printed'),
                {
                  maxLength: 200,
                }
              )}
              {field(
                'tested_date',
                t('medications.coa.tested', 'Sample received'),
                {
                  type: 'date',
                }
              )}
              {field(
                'reported_date',
                t('medications.coa.reported', 'Reported'),
                {
                  type: 'date',
                }
              )}
              {field('identity', t('medications.coa.identity', 'Identity'), {
                maxLength: 200,
              })}
              {field('endotoxin', t('medications.coa.endotoxin', 'Endotoxin'), {
                maxLength: 300,
              })}
            </div>
            {offerBatch && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={useBatch}
                  onCheckedChange={(v) => setUseBatch(v === true)}
                />
                {t(
                  'medications.coa.setKitBatch',
                  'Also set this kit’s batch to {{batch}}',
                  { batch: newBatch }
                )}
              </label>
            )}
            {field(
              'verify_url',
              t('medications.coa.verifyUrl', 'Verification link'),
              {
                type: 'url',
                placeholder: 'https://',
                maxLength: 500,
              }
            )}

            <div className="space-y-2">
              <Label>{t('medications.coa.results', 'Results')}</Label>
              {rows.map((row, index) => (
                <div key={index} className="rounded-md border p-2">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                    <Input
                      aria-label={t('medications.coa.compound', 'Compound')}
                      placeholder={t('medications.coa.compound', 'Compound')}
                      value={row.name}
                      maxLength={120}
                      onChange={(e) =>
                        setRows((r) =>
                          r.map((x, i) =>
                            i === index ? { ...x, name: e.target.value } : x
                          )
                        )
                      }
                    />
                    {(
                      [
                        ['label_mg', t('medications.coa.labelMg', 'Label mg')],
                        [
                          'measured_mg',
                          t('medications.coa.measuredMg', 'Measured mg'),
                        ],
                        ['purity_pct', t('medications.coa.purity', 'Purity %')],
                      ] as const
                    ).map(([key, placeholder]) => (
                      <Input
                        key={key}
                        aria-label={placeholder}
                        placeholder={placeholder}
                        inputMode={key === 'label_mg' ? 'decimal' : 'text'}
                        value={row[key]}
                        onChange={(e) =>
                          setRows((r) =>
                            r.map((x, i) =>
                              i === index ? { ...x, [key]: e.target.value } : x
                            )
                          )
                        }
                      />
                    ))}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t(
                        'medications.coa.removeRow',
                        'Remove this compound'
                      )}
                      onClick={() =>
                        setRows((r) => r.filter((_, i) => i !== index))
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <CoaComponentCheck
                    className="mt-1"
                    check={checkCoaComponent({
                      label_mg: checkNum(row.label_mg),
                      measured_mg: checkNum(row.measured_mg),
                      purity_pct: checkNum(row.purity_pct),
                    })}
                  />
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                {t(
                  'medications.coa.readingsHelp',
                  'Several vials tested? Type each reading separated by ";" and the average is kept, with the readings in the notes.'
                )}
              </p>
              {rows.length < 10 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setRows((r) => [
                      ...r,
                      {
                        name: '',
                        label_mg: '',
                        measured_mg: '',
                        purity_pct: '',
                      },
                    ])
                  }
                >
                  <Plus className="mr-1 h-4 w-4" />
                  {t('medications.coa.addRow', 'Add a compound (for a blend)')}
                </Button>
              )}
            </div>

            <div className="space-y-1">
              <Label htmlFor="coa-notes">
                {t('medications.coa.notes', 'Notes')}
              </Label>
              <Textarea
                id="coa-notes"
                value={fields.notes}
                maxLength={2000}
                onChange={(e) => set('notes')(e.target.value)}
              />
            </div>
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {step === 'form' && (
            <Button onClick={submit} disabled={saving}>
              {t('common.save', 'Save')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
