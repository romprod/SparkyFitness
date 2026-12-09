import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MedicationCoaCreateInput,
  MedicationCoaUpdateInput,
  MedicationKitCreateInput,
  MedicationKitUpdateInput,
} from '@workspace/shared';
import { useAuth } from '@/hooks/useAuth';
import {
  createKitsFromPurchases,
  createMedicationCoa,
  createMedicationKit,
  deleteMedicationCoa,
  deleteMedicationKit,
  getMedicationKit,
  linkKitCoa,
  listMedicationCoas,
  listMedicationKitCandidates,
  listMedicationKits,
  readCoaDocument,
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

/**
 * Stores a COA's file and reads it into a draft to check. Nothing is saved as a COA yet; the
 * stored file waits, untied, until the COA is saved with it.
 */
export const useReadCoaFile = () =>
  useMutation({
    mutationFn: async (file: File) => {
      const document = await storeCoaFile(file);
      const draft = await readCoaDocument(document.id);
      return { document, draft };
    },
    meta: { silentError: true },
  });
