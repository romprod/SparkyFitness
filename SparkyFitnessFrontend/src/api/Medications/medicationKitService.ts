import { z } from 'zod';
import {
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
 * record, that is an error to show.
 */
export async function storeCoaFile(file: File): Promise<HealthDocument> {
  try {
    return await uploadHealthDocument(file, {
      kind: 'coa',
      label: file.name.replace(/\.[^.]+$/, '').slice(0, 100),
    });
  } catch (error) {
    if (!(error instanceof HttpApiError) || error.status !== 409) throw error;
    const { health_documents } = await listHealthDocuments();
    const same = health_documents.find(
      (doc) => doc.original_name === file.name && doc.size_bytes === file.size
    );
    if (same && isFree(same)) return same;
    throw new Error(
      same?.medication_coa_id
        ? 'This file is already on another COA.'
        : error.message,
      { cause: error }
    );
  }
}
