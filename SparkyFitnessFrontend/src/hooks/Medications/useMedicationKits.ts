import { useCallback, useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MedicationCoaCreateInput,
  MedicationCoaUpdateInput,
  MedicationKitCreateInput,
  MedicationKitUpdateInput,
} from '@workspace/shared';
import { useAuth } from '@/hooks/useAuth';
import { healthDocumentKeys } from '@/hooks/Labs/useHealthDocuments';
import {
  attachCoaFile,
  createKitsFromPurchases,
  createMedicationCoa,
  createMedicationKit,
  deleteMedicationCoa,
  deleteMedicationKit,
  discardCoaFiles,
  getMedicationKit,
  linkKitCoa,
  listMedicationCoas,
  listMedicationKitCandidates,
  listMedicationKits,
  readCoaDocument,
  setKitBatch,
  storeCoaFile,
  unlinkKitCoa,
  updateMedicationCoa,
  updateMedicationKit,
} from '@/api/Medications/medicationKitService';

/** Kits and COAs are the signed-in owner's alone, so every key carries their id. */
export const medicationKitKeys = {
  all: ['medication-kits'] as const,
  list: (owner: string) => ['medication-kits', owner, 'list'] as const,
  detail: (owner: string, id: string) =>
    ['medication-kits', owner, 'detail', id] as const,
  candidates: (owner: string, medicationId: string) =>
    ['medication-kits', owner, 'candidates', medicationId] as const,
  coas: (owner: string, medicationId?: string) =>
    ['medication-kits', owner, 'coas', medicationId ?? 'all'] as const,
};

/** Whose kits these are, and whether the signed-in person is looking at their own profile. */
export const useMedicationKitOwner = () => {
  const { user } = useAuth();
  // Someone viewing another person's profile never sees kits: they are owner only.
  const own = !!user && (user.activeUserId || user.id) === user.id;
  return { owner: user?.id ?? '', own };
};

export const useMedicationKits = (enabled = true) => {
  const { owner, own } = useMedicationKitOwner();
  return useQuery({
    queryKey: medicationKitKeys.list(owner),
    queryFn: ({ signal }) => listMedicationKits(signal),
    enabled: enabled && own,
  });
};

export const useMedicationKit = (id: string | undefined) => {
  const { owner, own } = useMedicationKitOwner();
  return useQuery({
    queryKey: medicationKitKeys.detail(owner, id ?? ''),
    queryFn: ({ signal }) => getMedicationKit(id as string, signal),
    enabled: !!id && own,
    retry: (count, error) =>
      count < 2 && !(error as { status?: number }).status,
  });
};

export const useMedicationKitCandidates = (medicationId: string | null) => {
  const { owner, own } = useMedicationKitOwner();
  return useQuery({
    queryKey: medicationKitKeys.candidates(owner, medicationId ?? ''),
    queryFn: ({ signal }) =>
      listMedicationKitCandidates(medicationId as string, signal),
    enabled: !!medicationId && own,
  });
};

export const useMedicationCoas = (medicationId?: string, enabled = true) => {
  const { owner, own } = useMedicationKitOwner();
  return useQuery({
    queryKey: medicationKitKeys.coas(owner, medicationId),
    queryFn: ({ signal }) => listMedicationCoas(medicationId, signal),
    enabled: enabled && own,
  });
};

/** Every kit write can change a list, a kit page and a COA's kit links, so all are refreshed. */
const useKitWrite = <A, R>(fn: (args: A) => Promise<R>) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      client.invalidateQueries({ queryKey: medicationKitKeys.all }),
  });
};

export const useCreateMedicationKit = () =>
  useKitWrite((body: MedicationKitCreateInput) => createMedicationKit(body));

export const useUpdateMedicationKit = () =>
  useKitWrite(({ id, body }: { id: string; body: MedicationKitUpdateInput }) =>
    updateMedicationKit(id, body)
  );

export const useDeleteMedicationKit = () =>
  useKitWrite((id: string) => deleteMedicationKit(id));

export const useCreateKitsFromPurchases = () =>
  useKitWrite((ids: string[]) => createKitsFromPurchases(ids));

export const useSaveMedicationCoa = () =>
  useKitWrite(
    ({
      id,
      body,
    }: {
      id?: string;
      body: Partial<MedicationCoaCreateInput & MedicationCoaUpdateInput>;
    }) => (id ? updateMedicationCoa(id, body) : createMedicationCoa(body))
  );

export const useAttachCoaFile = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      attachCoaFile(id, file),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: medicationKitKeys.all }),
        client.invalidateQueries({ queryKey: healthDocumentKeys.all }),
      ]),
    meta: { silentError: true },
  });
};

export const useDeleteMedicationCoa = () =>
  useKitWrite((id: string) => deleteMedicationCoa(id));

export const useLinkKitCoa = () =>
  useKitWrite(
    ({
      kitId,
      coaId,
      link,
    }: {
      kitId: string;
      coaId: string;
      link: boolean;
    }) => (link ? linkKitCoa(kitId, coaId) : unlinkKitCoa(kitId, coaId))
  );

/** Sets a kit's batch from its COA, when the kit has none. The caller shows a failure. */
export const useSetKitBatch = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, batchCode }: { id: string; batchCode: string }) =>
      setKitBatch(id, batchCode),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: medicationKitKeys.all }),
    meta: { silentError: true },
  });
};

/**
 * A COA dialog's uploads. `read` stores a file and reads it into a draft to check. Files stored
 * here that no COA was saved with are removed when the dialog goes away, however it goes: closed,
 * navigated from, or closed while a file was still being stored. A file that was already stored
 * is never removed. `keep` holds one back while a COA is saved with it; `release` undoes that
 * when the save fails.
 */
export const useCoaUploads = () => {
  const client = useQueryClient();
  const unsaved = useRef(new Set<string>());
  const held = useRef(new Set<string>());
  const open = useRef(true);

  const discard = useCallback(async () => {
    const ids = [...unsaved.current];
    if (ids.length === 0) return;
    unsaved.current.clear();
    try {
      await discardCoaFiles(ids);
    } catch {
      // Left behind (offline, say): it stays under Labs documents, where it can be deleted.
    }
    await client.invalidateQueries({ queryKey: healthDocumentKeys.all });
  }, [client]);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      void discard();
    };
  }, [discard]);

  const read = async (file: File) => {
    const { document, created } = await storeCoaFile(file);
    if (created) unsaved.current.add(document.id);
    if (!open.current) {
      await discard();
      return null;
    }
    const draft = await readCoaDocument(document.id);
    return { document, draft };
  };
  const keep = (id: string) => {
    if (unsaved.current.delete(id)) held.current.add(id);
  };
  const release = (id: string) => {
    if (!held.current.delete(id)) return;
    unsaved.current.add(id);
    if (!open.current) void discard();
  };
  return { read, keep, release };
};
