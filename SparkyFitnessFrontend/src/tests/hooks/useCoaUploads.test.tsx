import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  useCoaUploads,
  useSetKitBatch,
} from '@/hooks/Medications/useMedicationKits';
import { HttpApiError } from '@/api/api';
import { kit, kitId, penOne, penTwo } from '../pages/Medications/kitTestKit';

const mockApiCall = jest.fn();
jest.mock('@/api/api', () => ({
  ...jest.requireActual('@/api/api'),
  apiCall: (...args: unknown[]) => mockApiCall(...args),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'owner', activeUserId: 'owner' } }),
}));

const ids = {
  one: '00000000-0000-4000-a000-0000000000f1',
  two: '00000000-0000-4000-a000-0000000000f2',
};
const doc = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  kind: 'coa',
  label: 'report',
  document_day: null,
  original_name: 'report.png',
  mime: 'image/png',
  size_bytes: 1,
  body_comp_scan_id: null,
  metabolic_test_id: null,
  ecg_recording_id: null,
  medication_coa_id: null,
  uploaded_at: '2026-12-01T10:00:00.000Z',
  ...patch,
});
const draft = {
  lab: null,
  report_code: null,
  batch_code: null,
  product_name: null,
  tested_date: null,
  reported_date: null,
  identity: null,
  endotoxin: null,
  verify_url: null,
  components: [],
  warnings: [],
};
const file = () => new File(['x'], 'report.png', { type: 'image/png' });

/** What the server holds; uploads take the next id. */
let stored: ReturnType<typeof doc>[];
let uploadIds: string[];
const deleted = () =>
  mockApiCall.mock.calls
    .filter(([, o]) => o.method === 'DELETE')
    .map(([path]) => String(path).split('/').pop());

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);
/** Long enough for a removal that should not happen to have happened. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

beforeEach(() => {
  stored = [];
  uploadIds = [ids.one, ids.two];
  mockApiCall.mockReset().mockImplementation(async (path, options) => {
    if (path === '/v2/health-documents' && options.method === 'POST') {
      const made = doc(uploadIds.shift()!);
      stored.push(made);
      return made;
    }
    if (path === '/v2/health-documents') return { health_documents: stored };
    if (String(path).endsWith('/read-document')) return { draft };
    return undefined;
  });
});

describe('useCoaUploads', () => {
  it('removes a stored file when the dialog goes away without saving', async () => {
    const { result, unmount } = renderHook(() => useCoaUploads(), { wrapper });
    await act(() => result.current.read(file()));
    expect(deleted()).toEqual([]);
    unmount();
    await waitFor(() => expect(deleted()).toEqual([ids.one]));
  });

  it('keeps the file a COA was saved with and removes the one before it', async () => {
    const { result, unmount } = renderHook(() => useCoaUploads(), { wrapper });
    await act(() => result.current.read(file()));
    await act(() => result.current.read(file()));
    result.current.keep(ids.two);
    unmount();
    await waitFor(() => expect(deleted()).toEqual([ids.one]));
    await settle();
    expect(deleted()).toEqual([ids.one]);
  });

  it('removes a file whose reading failed', async () => {
    const answer = mockApiCall.getMockImplementation()!;
    mockApiCall.mockImplementation(async (path, options) => {
      if (String(path).endsWith('/read-document')) throw new Error('busy');
      return answer(path, options);
    });
    const { result, unmount } = renderHook(() => useCoaUploads(), { wrapper });
    await expect(result.current.read(file())).rejects.toThrow('busy');
    unmount();
    await waitFor(() => expect(deleted()).toEqual([ids.one]));
  });

  it('never removes a file that was already stored, even after a failed save', async () => {
    stored = [doc(ids.one, { kind: 'lab_report' })];
    const answer = mockApiCall.getMockImplementation()!;
    mockApiCall.mockImplementation(async (path, options) => {
      if (path === '/v2/health-documents' && options.method === 'POST')
        throw new HttpApiError('Already stored', 409);
      return answer(path, options);
    });
    const { result, unmount } = renderHook(() => useCoaUploads(), { wrapper });
    const read = await act(() => result.current.read(file()));
    expect(read?.document.id).toBe(ids.one);
    result.current.keep(ids.one);
    result.current.release(ids.one);
    unmount();
    await settle();
    expect(deleted()).toEqual([]);
  });

  it('keeps a file that turns out to be on a COA: the save worked but its answer was lost', async () => {
    const { result, unmount } = renderHook(() => useCoaUploads(), { wrapper });
    await act(() => result.current.read(file()));
    result.current.keep(ids.one);
    stored = [doc(ids.one, { medication_coa_id: ids.two })];
    result.current.release(ids.one);
    unmount();
    await settle();
    expect(deleted()).toEqual([]);
  });

  it('removes a file still being stored when the dialog closed, without reading it', async () => {
    let finish: () => void = () => undefined;
    const answer = mockApiCall.getMockImplementation()!;
    mockApiCall.mockImplementation(async (path, options) => {
      if (options.method === 'POST')
        await new Promise<void>((resolve) => (finish = resolve));
      return answer(path, options);
    });
    const { result, unmount } = renderHook(() => useCoaUploads(), { wrapper });
    const reading = result.current.read(file());
    unmount();
    finish();
    await expect(reading).resolves.toBeNull();
    expect(deleted()).toEqual([ids.one]);
    expect(
      mockApiCall.mock.calls.some(([p]) => String(p).endsWith('read-document'))
    ).toBe(false);
  });
});

describe('useSetKitBatch', () => {
  const run = async (current: ReturnType<typeof kit>) => {
    mockApiCall.mockImplementation(async () => ({ kit: current }));
    const { result } = renderHook(() => useSetKitBatch(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ id: kitId, batchCode: 'TST5-0042' })
    );
    return mockApiCall.mock.calls.filter(([, o]) => o.method === 'PUT');
  };

  it('sends the kit back as it is now with only the batch added', async () => {
    const item = '00000000-0000-4000-a000-0000000000a9';
    const puts = await run(
      kit({
        notes: 'Keep cold',
        purchase: {
          purchase_id: '00000000-0000-4000-a000-0000000000a8',
          purchase_item_id: item,
          vendor: 'Example',
          ordered_date: '2026-11-13',
          received_date: '2026-11-18',
          description: 'Testotide 5mg',
        },
      })
    );
    expect(puts).toHaveLength(1);
    expect(puts[0]![1].body).toEqual({
      label: 'Testotide 5mg box',
      batch_code: 'TST5-0042',
      vendor: 'Example',
      received_date: '2026-11-18',
      notes: 'Keep cold',
      purchase_item_id: item,
      vials: [
        { pen_id: penOne, position: 1 },
        { pen_id: penTwo, position: 2 },
      ],
    });
  });

  it('leaves a batch set in the meantime alone', async () => {
    expect(await run(kit({ batch_code: 'OTHER-1' }))).toHaveLength(0);
  });
});
