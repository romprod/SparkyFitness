import { z } from 'zod';
import {
  type MedicationCoa,
  medicationCoaDraftSchema,
  medicationCoaListSchema,
  medicationCoaSchema,
  medicationKitCandidatesSchema,
  medicationKitDetailSchema,
  medicationKitListSchema,
  medicationKitSummarySchema,
  type HealthDocument,
  type MedicationCoaCreateInput,
  type MedicationCoaUpdateInput,
  type MedicationKitCreateInput,
  type MedicationKitUpdateInput,
} from '@workspace/shared';
import { apiCall, HttpApiError } from '@/api/api';
import {
  deleteHealthDocument,
  listHealthDocuments,
  uploadHealthDocument,
} from '@/api/Labs/healthDocumentService';

const base = '/v2/medication-kits';
const quiet = { suppressErrorToast: true } as const;

export const listMedicationKits = async (signal?: AbortSignal) =>
  medicationKitListSchema.parse(
    await apiCall(base, { method: 'GET', signal, ...quiet })
  );

/** One kit with its vials and COAs. A kit that is not there is a 404 (an HttpApiError). */
export const getMedicationKit = async (id: string, signal?: AbortSignal) =>
  z
    .object({ kit: medicationKitDetailSchema })
    .parse(await apiCall(`${base}/${id}`, { method: 'GET', signal, ...quiet }))
    .kit;

export const listMedicationKitCandidates = async (
  medicationId: string,
  signal?: AbortSignal
) =>
  medicationKitCandidatesSchema.parse(
    await apiCall(
      `${base}/candidates?medication_id=${encodeURIComponent(medicationId)}`,
      { method: 'GET', signal, ...quiet }
    )
  ).vials;

export const createMedicationKit = async (body: MedicationKitCreateInput) =>
  z
    .object({ kit: medicationKitDetailSchema })
    .parse(await apiCall(base, { method: 'POST', body, ...quiet })).kit;

export const updateMedicationKit = async (
  id: string,
  body: MedicationKitUpdateInput
) =>
  z
    .object({ kit: medicationKitDetailSchema })
    .parse(await apiCall(`${base}/${id}`, { method: 'PUT', body, ...quiet }))
    .kit;

/**
 * Gives a kit its batch when it has none. The kit is read again first and everything else about
 * it is sent back as it is now, because an update replaces the whole kit. A batch already there
 * is left alone.
 */
export const setKitBatch = async (
  id: string,
  batchCode: string
): Promise<void> => {
  const kit = await getMedicationKit(id);
  if (kit.batch_code) return;
  await updateMedicationKit(id, {
    label: kit.label,
    batch_code: batchCode,
    vendor: kit.vendor,
    received_date: kit.received_date,
    notes: kit.notes,
    purchase_item_id: kit.purchase?.purchase_item_id ?? null,
    vials: kit.vials.map((v) => ({ pen_id: v.pen_id, position: v.position })),
  });
};

export const deleteMedicationKit = (id: string): Promise<void> =>
  apiCall(`${base}/${id}`, { method: 'DELETE', ...quiet });

export const createKitsFromPurchases = async (purchaseItemIds: string[]) =>
  z.object({ kits: z.array(medicationKitSummarySchema) }).parse(
    await apiCall(`${base}/from-purchases`, {
      method: 'POST',
      body: { purchase_item_ids: purchaseItemIds },
      ...quiet,
    })
  ).kits;

export const listMedicationCoas = async (
  medicationId?: string,
  signal?: AbortSignal
) =>
  medicationCoaListSchema.parse(
    await apiCall(
      `${base}/coas${medicationId ? `?medication_id=${encodeURIComponent(medicationId)}` : ''}`,
      { method: 'GET', signal, ...quiet }
    )
  ).coas;

export const createMedicationCoa = async (
  body: Partial<MedicationCoaCreateInput>
) =>
  z
    .object({ coa: medicationCoaSchema })
    .parse(await apiCall(`${base}/coas`, { method: 'POST', body, ...quiet }))
    .coa;

export const updateMedicationCoa = async (
  id: string,
  body: Partial<MedicationCoaUpdateInput>
) =>
  z
    .object({ coa: medicationCoaSchema })
    .parse(
      await apiCall(`${base}/coas/${id}`, { method: 'PUT', body, ...quiet })
    ).coa;

/** Stores a file and attaches it to a saved COA. A new file that could not be attached is removed. */
export const attachCoaFile = async (
  id: string,
  file: File
): Promise<MedicationCoa> => {
  const { document, created } = await storeCoaFile(file);
  try {
    return z.object({ coa: medicationCoaSchema }).parse(
      await apiCall(`${base}/coas/${id}/documents`, {
        method: 'POST',
        body: { document_id: document.id },
        ...quiet,
      })
    ).coa;
  } catch (error) {
    if (created) await discardCoaFiles([document.id]).catch(() => undefined);
    throw error;
  }
};

export const deleteMedicationCoa = (id: string): Promise<void> =>
  apiCall(`${base}/coas/${id}`, { method: 'DELETE', ...quiet });

export const linkKitCoa = (kitId: string, coaId: string): Promise<void> =>
  apiCall(`${base}/${kitId}/coas/${coaId}`, { method: 'PUT', ...quiet });

export const unlinkKitCoa = (kitId: string, coaId: string): Promise<void> =>
  apiCall(`${base}/${kitId}/coas/${coaId}`, { method: 'DELETE', ...quiet });

export const readCoaDocument = async (documentId: string) =>
  z.object({ draft: medicationCoaDraftSchema }).parse(
    await apiCall(`${base}/coas/read-document`, {
      method: 'POST',
      body: { document_id: documentId },
      ...quiet,
    })
  ).draft;

const isFree = (doc: HealthDocument) =>
  !doc.body_comp_scan_id &&
  !doc.metabolic_test_id &&
  !doc.ecg_recording_id &&
  !doc.medication_coa_id;

/**
 * Stores a COA's file as a health document. The same bytes are never stored twice: when the file
 * is already there and not tied to anything, that copy is used; when it is already on another
 * record, that is an error to show. `created` tells a new file from one that was already there,
 * which is not this upload's to remove.
 */
export async function storeCoaFile(
  file: File
): Promise<{ document: HealthDocument; created: boolean }> {
  try {
    const document = await uploadHealthDocument(file, {
      kind: 'coa',
      label: file.name.replace(/\.[^.]+$/, '').slice(0, 100),
    });
    return { document, created: true };
  } catch (error) {
    if (!(error instanceof HttpApiError) || error.status !== 409) throw error;
    const { health_documents } = await listHealthDocuments();
    // The server names the copy it found; a name and size match covers one that does not.
    const same =
      health_documents.find((doc) => doc.id === error.existingId) ??
      health_documents.find(
        (doc) => doc.original_name === file.name && doc.size_bytes === file.size
      );
    if (same && isFree(same)) return { document: same, created: false };
    throw new Error(
      same?.medication_coa_id
        ? 'This file is already on another COA.'
        : error.message,
      { cause: error }
    );
  }
}

/**
 * Removes COA files that were stored but never saved with a COA. Each is looked up first: one that
 * a record now holds (a save whose answer was lost, say) is kept.
 */
export async function discardCoaFiles(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { health_documents } = await listHealthDocuments();
  for (const doc of health_documents)
    if (ids.includes(doc.id) && doc.kind === 'coa' && isFree(doc))
      await deleteHealthDocument(doc.id);
}
