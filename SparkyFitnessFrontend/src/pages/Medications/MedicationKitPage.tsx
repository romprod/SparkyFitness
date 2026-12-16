import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  coaForOtherBatch,
  coaVerdict,
  type MedicationCoa,
  type MedicationKitDetail,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useOpenHealthDocumentMutation } from '@/hooks/Labs/useHealthDocuments';
import {
  useAttachCoaFile,
  useDeleteMedicationCoa,
  useDeleteMedicationKit,
  useLinkKitCoa,
  useMedicationCoas,
  useMedicationKit,
  useMedicationKitOwner,
} from '@/hooks/Medications/useMedicationKits';
import { cn } from '@/lib/utils';
import MedicationCoaDialog from './MedicationCoaDialog';
import MedicationKitDialog from './MedicationKitDialog';
import { CoaChecksNote, CoaFigures } from './MedicationCoaChecks';
import {
  coaStatusLabel,
  coaStatusStyle,
  kitUrl,
  vialStatusLine,
} from './kitLinks';
import { QRCode } from './kitQr';

const stockPath = '/medications?tab=stock';

/**
 * One kit: what it is, where it came from, its vials and its certificates of analysis. This is
 * the page the kit's QR code opens, so it reads well on a phone; a vial's own code adds
 * ?vial=<id>, and that vial is picked out.
 */
export default function MedicationKitPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { own } = useMedicationKitOwner();
  const { data: kit, error, isLoading } = useMedicationKit(id);

  const back = (
    <Button asChild variant="ghost" size="sm">
      <Link to={stockPath}>
        <ArrowLeft className="mr-1 h-4 w-4" />
        {t('medications.kits.backToStock', 'Stock')}
      </Link>
    </Button>
  );

  if (!own)
    return (
      <main className="mx-auto max-w-3xl space-y-4">
        {back}
        <p className="text-sm">
          {t(
            'medications.kits.ownerOnly',
            'Kits are private. Switch back to your own profile to see this one.'
          )}
        </p>
      </main>
    );

  if (isLoading)
    return (
      <main className="mx-auto max-w-3xl space-y-4">
        {back}
        <Skeleton className="h-48 w-full" />
      </main>
    );

  if (!kit) {
    const status = (error as { status?: number } | null)?.status;
    return (
      <main className="mx-auto max-w-3xl space-y-4">
        {back}
        <p className="text-sm" role={status === 404 ? undefined : 'alert'}>
          {status === 404
            ? t(
                'medications.kits.notFound',
                'This kit was not found. It may have been deleted, or it belongs to someone else.'
              )
            : t('medications.kits.loadFailed', 'Could not load this kit.')}
        </p>
      </main>
    );
  }

  return <KitView kit={kit} back={back} />;
}

function KitView({ kit, back }: { kit: MedicationKitDetail; back: ReactNode }) {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const vialId = params.get('vial');
  const removeKit = useDeleteMedicationKit();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const url = kitUrl(kit.id);
  const scanned = vialId ? kit.vials.find((v) => v.pen_id === vialId) : null;

  useEffect(() => {
    if (!scanned) return;
    document
      .getElementById(`vial-${scanned.pen_id}`)
      ?.scrollIntoView?.({ block: 'center' });
  }, [scanned]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError(
        t(
          'medications.kits.copyFailed',
          'Could not copy. The link is: {{url}}',
          {
            url,
          }
        )
      );
    }
  };

  const facts: { key: string; label: string; value: string }[] = [
    {
      key: 'medicine',
      label: t('medications.kits.medicine', 'Medicine'),
      value: kit.medication_name,
    },
    {
      key: 'batch',
      label: t('medications.kits.batch', 'Batch'),
      value: kit.batch_code ?? '',
    },
    {
      key: 'vendor',
      label: t('medications.kits.vendor', 'Vendor'),
      value: kit.vendor ?? '',
    },
    {
      key: 'received',
      label: t('medications.kits.received', 'Received'),
      value: kit.received_date ? formatDate(kit.received_date) : '',
    },
  ].filter((f) => f.value);

  return (
    <main className="mx-auto max-w-3xl space-y-4">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h1 className="break-words text-2xl font-semibold tracking-tight">
            {kit.label}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t('medications.kits.vialCount', {
              count: kit.vial_count,
              defaultValue_one: '{{count}} vial',
              defaultValue_other: '{{count}} vials',
            })}
            {kit.vial_count > 0
              ? ` · ${vialStatusLine(kit.status_counts, t)}`
              : ''}
          </p>
        </div>
        <span
          className={cn(
            'rounded-full px-2 py-0.5 text-xs font-medium',
            coaStatusStyle[kit.coa_status]
          )}
        >
          {coaStatusLabel(kit.coa_status, t)}
        </span>
      </div>

      {scanned && (
        <p className="rounded-md bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-900/30 dark:text-sky-100">
          {t(
            'medications.kits.scannedVial',
            'You scanned vial {{n}}: {{label}}.',
            {
              n: scanned.position ?? '?',
              label: scanned.label ?? scanned.lot_number ?? kit.medication_name,
            }
          )}
        </p>
      )}

      <section className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-[1fr_auto]">
        <div className="space-y-3">
          {facts.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
              {facts.map((f) => (
                <div key={f.key} className="min-w-0">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    {f.label}
                  </dt>
                  <dd className="break-words text-sm">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {kit.purchase && (
            <p className="text-sm">
              <span className="text-muted-foreground">
                {t('medications.kits.fromInvoice', 'From the invoice')}:
              </span>{' '}
              <Link
                className="underline underline-offset-2"
                to={`/medications?tab=costs&purchase=${encodeURIComponent(kit.purchase.purchase_id)}`}
              >
                {kit.purchase.description} ·{' '}
                {formatDate(kit.purchase.ordered_date)}
              </Link>
            </p>
          )}
          {kit.notes && (
            <p className="whitespace-pre-wrap text-sm">{kit.notes}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void copy()}>
              <Copy className="mr-1 h-4 w-4" />
              {copied
                ? t('medications.kits.copied', 'Copied')
                : t('medications.kits.copyLink', 'Copy link')}
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to={`/medications/kits/${kit.id}/labels`}>
                <Printer className="mr-1 h-4 w-4" />
                {t('medications.kits.printLabels', 'Print QR labels')}
              </Link>
            </Button>
          </div>
          <p className="break-all text-[11px] text-muted-foreground">{url}</p>
        </div>
        <div className="flex flex-col items-center gap-1">
          <div className="rounded bg-white p-2">
            <QRCode value={url} size={128} level="M" />
          </div>
          <span className="text-[11px] text-muted-foreground">
            {t('medications.kits.signInNote', 'Opens this page after sign-in')}
          </span>
        </div>
      </section>

      <section className="rounded-lg border bg-card p-4">
        <h2 className="mb-2 text-sm font-semibold">
          {t('medications.kits.vials', 'Vials')}
        </h2>
        {kit.vials.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'medications.kits.noVials',
              'No vials in this kit yet. Edit the kit to add them.'
            )}
          </p>
        ) : (
          <ul className="divide-y">
            {kit.vials.map((v) => (
              <li
                key={v.pen_id}
                id={`vial-${v.pen_id}`}
                className={cn(
                  'flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm',
                  v.pen_id === vialId &&
                    'rounded-md bg-sky-50 px-2 ring-2 ring-sky-400 dark:bg-sky-900/30'
                )}
              >
                <span className="min-w-0">
                  <span className="mr-2 font-medium tabular-nums">
                    #{v.position ?? '–'}
                  </span>
                  {v.label ?? v.lot_number ?? kit.medication_name}
                  {v.label_mass_mg !== null && (
                    <span className="text-muted-foreground">
                      {' '}
                      · {v.label_mass_mg} mg
                    </span>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t(
                    `medications.kits.status.${v.status}`,
                    v.status.replace('_', ' ')
                  )}
                  {v.expiry_date
                    ? ` · ${t('medications.kits.expires', 'expires {{date}}', { date: formatDate(v.expiry_date) })}`
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <KitCoas kit={kit} />

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          <Pencil className="mr-1 h-4 w-4" />
          {t('medications.kits.edit', 'Edit kit')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={removeKit.isPending}
          onClick={() => {
            setActionError(null);
            setConfirmDelete(true);
          }}
        >
          <Trash2 className="mr-1 h-4 w-4" />
          {t('medications.kits.delete', 'Delete kit')}
        </Button>
      </div>
      {actionError && (
        <p className="text-sm text-destructive" role="alert">
          {actionError}
        </p>
      )}

      {editing && (
        <MedicationKitDialog
          meds={[]}
          kit={kit}
          onClose={() => setEditing(false)}
        />
      )}
      <ConfirmationDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('medications.kits.deleteTitle', 'Delete this kit?')}
        description={t(
          'medications.kits.deleteBody',
          'The kit and its QR link go. Its vials, the invoice and any COAs stay; printed labels for this kit will stop working.'
        )}
        variant="destructive"
        confirmLabel={t('medications.kits.delete', 'Delete kit')}
        onConfirm={async () => {
          setConfirmDelete(false);
          try {
            await removeKit.mutateAsync(kit.id);
            navigate(stockPath);
          } catch (e) {
            setActionError(
              e instanceof Error
                ? e.message
                : t(
                    'medications.kits.deleteFailed',
                    'Could not delete the kit.'
                  )
            );
          }
        }}
      />
    </main>
  );
}

function KitCoas({ kit }: { kit: MedicationKitDetail }) {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const [dialog, setDialog] = useState<{ coa?: MedicationCoa } | null>(null);
  const [deleting, setDeleting] = useState<MedicationCoa | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkPick, setLinkPick] = useState('');
  const removeCoa = useDeleteMedicationCoa();
  const openDocument = useOpenHealthDocumentMutation();
  const link = useLinkKitCoa();
  const attach = useAttachCoaFile();
  const fileRef = useRef<HTMLInputElement>(null);
  const attachTo = useRef<string | null>(null);
  const all = useMedicationCoas(kit.medication_id);
  const linkable = useMemo(
    () => (all.data ?? []).filter((c) => !c.kit_ids.includes(kit.id)),
    [all.data, kit.id]
  );

  const run = async (fn: () => Promise<unknown>, fallback: string) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback);
    }
  };

  const title = (coa: MedicationCoa) =>
    [coa.lab, coa.report_code].filter(Boolean).join(' · ') ||
    t('medications.coa.untitled', 'Certificate of analysis');

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {t('medications.coa.heading', 'Certificates of analysis')}
        </h2>
        <Button size="sm" onClick={() => setDialog({})}>
          <Plus className="mr-1 h-4 w-4" />
          {t('medications.coa.add', 'Add COA')}
        </Button>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        data-testid="coa-attach-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          const id = attachTo.current;
          if (file && id)
            void run(
              () => attach.mutateAsync({ id, file }),
              t('medications.coa.attachFailed', 'Could not attach that file.')
            );
        }}
      />

      {kit.coas.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t(
            'medications.coa.none',
            'No COA for this kit yet. Upload the lab’s PDF and Sparky reads the figures for you to check.'
          )}
        </p>
      )}

      {kit.coas.map((coa) => {
        const otherBatch = coaForOtherBatch(coa.batch_code, kit.batch_code);
        const verdict = coaVerdict(coa);
        const look = verdict === 'attention' || otherBatch;
        const dates = [
          coa.tested_date &&
            t('medications.coa.receivedOn', 'received {{date}}', {
              date: formatDate(coa.tested_date),
            }),
          coa.reported_date &&
            t('medications.coa.reportedOn', 'reported {{date}}', {
              date: formatDate(coa.reported_date),
            }),
        ].filter(Boolean);
        const otherKits = coa.kit_ids.length - 1;
        return (
          <article
            key={coa.id}
            className={cn(
              'space-y-2 rounded-md border p-3',
              look && 'border-amber-400 dark:border-amber-600'
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="break-words text-sm font-medium">
                  {title(coa)}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {[
                    coa.batch_code &&
                      t('medications.coa.lotIs', 'lot {{lot}}', {
                        lot: coa.batch_code,
                      }),
                    ...dates,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {otherBatch && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {t(
                      'medications.coa.otherBatch',
                      'This report is for lot {{lot}}, not this kit’s batch.',
                      { lot: coa.batch_code }
                    )}
                  </p>
                )}
                {otherKits > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t('medications.coa.sharedWith', {
                      count: otherKits,
                      defaultValue_one: 'Also covers {{count}} other kit',
                      defaultValue_other: 'Also covers {{count}} other kits',
                    })}
                  </p>
                )}
              </div>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs font-medium',
                  coaStatusStyle[look ? 'attention' : verdict]
                )}
              >
                {look
                  ? t('medications.coa.lookAt', 'Take a look')
                  : verdict === 'ok'
                    ? t('medications.coa.readsFine', 'Reads fine')
                    : t('medications.coa.nothingChecked', 'Nothing to check')}
              </span>
            </div>
            <CoaFigures coa={coa} />
            {coa.notes && (
              <p className="whitespace-pre-wrap text-sm">{coa.notes}</p>
            )}
            <div className="flex flex-wrap gap-2">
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
                variant="outline"
                disabled={attach.isPending}
                onClick={() => {
                  attachTo.current = coa.id;
                  fileRef.current?.click();
                }}
              >
                <Paperclip className="mr-1 h-4 w-4" />
                {coa.documents.length === 0
                  ? t('medications.coa.attach', 'Attach the report')
                  : t('medications.coa.attachAnother', 'Attach another file')}
              </Button>
              {coa.verify_url && (
                <Button asChild size="sm" variant="outline">
                  <a
                    href={coa.verify_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink className="mr-1 h-4 w-4" />
                    {t('medications.coa.verify', 'Verify with the lab')}
                  </a>
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDialog({ coa })}
              >
                <Pencil className="mr-1 h-4 w-4" />
                {t('common.edit', 'Edit')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={link.isPending}
                onClick={() =>
                  void run(
                    () =>
                      link.mutateAsync({
                        kitId: kit.id,
                        coaId: coa.id,
                        link: false,
                      }),
                    t(
                      'medications.coa.unlinkFailed',
                      'Could not take the COA off this kit.'
                    )
                  )
                }
              >
                <Unlink className="mr-1 h-4 w-4" />
                {t('medications.coa.unlink', 'Not this kit')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={removeCoa.isPending}
                onClick={() => setDeleting(coa)}
              >
                <Trash2 className="mr-1 h-4 w-4" />
                {t('common.delete', 'Delete')}
              </Button>
            </div>
          </article>
        );
      })}

      {linkable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={linkPick} onValueChange={setLinkPick}>
            <SelectTrigger className="h-9 w-full sm:w-72">
              <SelectValue
                placeholder={t(
                  'medications.coa.pickExisting',
                  'Use a COA already on file…'
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {linkable.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {title(c)}
                  {c.batch_code ? ` · ${c.batch_code}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            disabled={!linkPick || link.isPending}
            onClick={() =>
              void run(
                async () => {
                  await link.mutateAsync({
                    kitId: kit.id,
                    coaId: linkPick,
                    link: true,
                  });
                  setLinkPick('');
                },
                t(
                  'medications.coa.linkFailed',
                  'Could not add that COA to this kit.'
                )
              )
            }
          >
            <Link2 className="mr-1 h-4 w-4" />
            {t('medications.coa.link', 'Add to this kit')}
          </Button>
        </div>
      )}

      {kit.coas.length > 0 && <CoaChecksNote />}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {dialog && (
        <MedicationCoaDialog
          kit={kit}
          coa={dialog.coa}
          onClose={() => setDialog(null)}
        />
      )}
      <ConfirmationDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('medications.coa.deleteTitle', 'Delete this COA?')}
        description={
          deleting && deleting.kit_ids.length > 1
            ? t(
                'medications.coa.deleteShared',
                'It is deleted everywhere, including the {{count}} other kits it covers, with its stored file.',
                { count: deleting.kit_ids.length - 1 }
              )
            : t(
                'medications.coa.deleteBody',
                'The COA and its stored file are deleted.'
              )
        }
        variant="destructive"
        confirmLabel={t('common.delete', 'Delete')}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target)
            void run(
              () => removeCoa.mutateAsync(target.id),
              t('medications.coa.deleteFailed', 'Could not delete the COA.')
            );
        }}
      />
    </section>
  );
}
