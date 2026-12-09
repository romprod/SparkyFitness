import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  medicationKitCreateSchema,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { Medication } from '@/types/medications';
import {
  useCreateMedicationKit,
  useMedicationKitCandidates,
  useUpdateMedicationKit,
} from '@/hooks/Medications/useMedicationKits';
import { kitPath } from './kitLinks';

type Picked = Record<string, { on: boolean; position: string }>;

/**
 * Makes a kit, or edits one: its name, batch, vendor and date, and which of the medicine's vials
 * are in it with their numbers. A vial already in another kit is shown but cannot be picked.
 */
export default function MedicationKitDialog({
  meds,
  kit,
  onClose,
}: {
  meds: Medication[];
  kit?: MedicationKitDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateMedicationKit();
  const update = useUpdateMedicationKit();
  const sortedMeds = useMemo(
    () =>
      [...meds].sort(
        (a, b) =>
          Number(b.is_active) - Number(a.is_active) ||
          a.name.localeCompare(b.name)
      ),
    [meds]
  );
  const [medicationId, setMedicationId] = useState(
    kit?.medication_id ?? sortedMeds[0]?.id ?? ''
  );
  const [label, setLabel] = useState(kit?.label ?? '');
  const [batch, setBatch] = useState(kit?.batch_code ?? '');
  const [vendor, setVendor] = useState(kit?.vendor ?? '');
  const [received, setReceived] = useState(kit?.received_date ?? '');
  const [notes, setNotes] = useState(kit?.notes ?? '');
  const [picked, setPicked] = useState<Picked>(() =>
    Object.fromEntries(
      (kit?.vials ?? []).map((v) => [
        v.pen_id,
        { on: true, position: v.position ? String(v.position) : '' },
      ])
    )
  );
  const [error, setError] = useState<string | null>(null);
  const candidates = useMedicationKitCandidates(medicationId || null);

  const vials = candidates.data ?? [];
  const toggle = (penId: string, on: boolean) =>
    setPicked((p) => {
      const taken = new Set(
        Object.values(p)
          .filter((x) => x.on)
          .map((x) => x.position)
      );
      let next = 1;
      while (taken.has(String(next))) next += 1;
      return {
        ...p,
        [penId]: { on, position: p[penId]?.position || String(next) },
      };
    });

  const save = async () => {
    setError(null);
    const parsed = medicationKitCreateSchema.safeParse({
      medication_id: medicationId,
      label,
      batch_code: batch,
      vendor,
      received_date: received,
      notes,
      purchase_item_id: kit?.purchase?.purchase_item_id ?? null,
      vials: Object.entries(picked)
        .filter(([, v]) => v.on)
        .map(([pen_id, v]) => ({
          pen_id,
          position: v.position ? Number(v.position) : null,
        })),
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ??
          t('medications.kits.invalid', 'Check the kit’s details.')
      );
      return;
    }
    try {
      if (kit) {
        const { medication_id: _same, ...body } = parsed.data;
        await update.mutateAsync({ id: kit.id, body });
        onClose();
      } else {
        const made = await create.mutateAsync(parsed.data);
        onClose();
        navigate(kitPath(made.id));
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t('medications.kits.saveFailed', 'Could not save the kit.')
      );
    }
  };

  const busy = create.isPending || update.isPending;
  const vialName = (v: (typeof vials)[number]) =>
    [v.label, v.lot_number].filter(Boolean).join(' · ') ||
    t('medications.kits.unnamedVial', 'Vial');

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {kit
              ? t('medications.kits.editTitle', 'Edit kit')
              : t('medications.kits.newTitle', 'New kit')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'medications.kits.dialogHelp',
              'A kit is one box of vials. Give it the batch code printed on the box so a COA can be matched to it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!kit && (
            <div className="space-y-1">
              <Label htmlFor="kit-medication">
                {t('medications.kits.medicine', 'Medicine')}
              </Label>
              <Select
                value={medicationId}
                onValueChange={(id) => {
                  // A different medicine has different vials.
                  setMedicationId(id);
                  setPicked({});
                }}
              >
                <SelectTrigger id="kit-medication">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sortedMeds.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="kit-label">
              {t('medications.kits.name', 'Name')}
            </Label>
            <Input
              id="kit-label"
              value={label}
              maxLength={120}
              placeholder={t(
                'medications.kits.namePlaceholder',
                'e.g. Cagrilintide 10mg box'
              )}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="kit-batch">
                {t('medications.kits.batchCode', 'Batch code')}
              </Label>
              <Input
                id="kit-batch"
                value={batch}
                maxLength={100}
                onChange={(e) => setBatch(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="kit-vendor">
                {t('medications.kits.vendor', 'Vendor')}
              </Label>
              <Input
                id="kit-vendor"
                value={vendor}
                maxLength={120}
                onChange={(e) => setVendor(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="kit-received">
              {t('medications.kits.received', 'Received')}
            </Label>
            <Input
              id="kit-received"
              type="date"
              value={received}
              onChange={(e) => setReceived(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>{t('medications.kits.vials', 'Vials in this kit')}</Label>
            {candidates.isLoading && (
              <p className="text-sm text-muted-foreground">
                {t('medications.kits.loadingVials', 'Loading vials…')}
              </p>
            )}
            {!candidates.isLoading && vials.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t(
                  'medications.kits.noVials',
                  'This medicine has no vials yet. Add them on the Stock tab first.'
                )}
              </p>
            )}
            <ul className="max-h-60 space-y-1 overflow-y-auto rounded-md border p-2">
              {vials.map((v) => {
                const elsewhere = !!v.kit_id && v.kit_id !== kit?.id;
                const state = picked[v.pen_id];
                return (
                  <li
                    key={v.pen_id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Checkbox
                      id={`kit-vial-${v.pen_id}`}
                      checked={!!state?.on}
                      disabled={elsewhere}
                      onCheckedChange={(on) => toggle(v.pen_id, on === true)}
                    />
                    <label
                      htmlFor={`kit-vial-${v.pen_id}`}
                      className="min-w-0 flex-1 truncate"
                    >
                      {vialName(v)}{' '}
                      <span className="text-muted-foreground">
                        ({v.status.replace('_', ' ')}
                        {elsewhere
                          ? `, ${t('medications.kits.inOtherKit', 'in another kit')}`
                          : ''}
                        )
                      </span>
                    </label>
                    {state?.on && (
                      <Input
                        aria-label={t(
                          'medications.kits.vialNumber',
                          'Vial number'
                        )}
                        className="h-8 w-16"
                        inputMode="numeric"
                        value={state.position}
                        onChange={(e) =>
                          setPicked((p) => ({
                            ...p,
                            [v.pen_id]: {
                              on: true,
                              position: e.target.value
                                .replace(/\D/g, '')
                                .slice(0, 3),
                            },
                          }))
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="space-y-1">
            <Label htmlFor="kit-notes">
              {t('medications.kits.notes', 'Notes')}
            </Label>
            <Textarea
              id="kit-notes"
              value={notes}
              maxLength={2000}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={save} disabled={busy || !medicationId}>
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
