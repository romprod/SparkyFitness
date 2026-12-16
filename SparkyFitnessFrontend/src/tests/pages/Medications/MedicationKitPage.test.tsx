import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { MedicationKitDetail } from '@workspace/shared';
import MedicationKitPage from '@/pages/Medications/MedicationKitPage';
import MedicationKitLabelsPage from '@/pages/Medications/MedicationKitLabelsPage';
import { coa, kit, kitId, penOne, penTwo } from './kitTestKit';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ formatDate: (day: string) => `UK:${day}` }),
}));
jest.mock('@/pages/Medications/kitQr', () => ({
  QRCode: ({ value }: { value: string }) => (
    <svg data-testid="qr" data-value={value} />
  ),
}));
jest.mock('@/hooks/Labs/useHealthDocuments', () => ({
  useOpenHealthDocumentMutation: () => ({ mutateAsync: jest.fn() }),
}));
let mockOwn = true;
let mockKit: MedicationKitDetail | undefined;
const mutation = () => ({ mutateAsync: jest.fn(), isPending: false });
jest.mock('@/hooks/Medications/useMedicationKits', () => ({
  useMedicationKitOwner: () => ({ owner: 'u1', own: mockOwn }),
  useMedicationKit: () => ({ data: mockKit, isLoading: false, error: null }),
  useMedicationCoas: () => ({ data: [] }),
  useDeleteMedicationKit: () => mutation(),
  useDeleteMedicationCoa: () => mutation(),
  useLinkKitCoa: () => mutation(),
  useAttachCoaFile: () => mutation(),
}));

const show = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/medications/kits/:id" element={<MedicationKitPage />} />
        <Route
          path="/medications/kits/:id/labels"
          element={<MedicationKitLabelsPage />}
        />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  mockOwn = true;
  mockKit = kit();
});

describe('MedicationKitPage', () => {
  it('shows the kit, its QR address, and picks out the scanned vial', () => {
    show(`/medications/kits/${kitId}?vial=${penTwo}`);
    expect(
      screen.getByRole('heading', { name: 'Testotide 5mg box' })
    ).toBeInTheDocument();
    expect(screen.getByText('2 vials · 2 sealed')).toBeInTheDocument();
    expect(
      screen.getByText('You scanned vial 2: Example #2.')
    ).toBeInTheDocument();
    const address = `http://localhost/medications/kits/${kitId}`;
    expect(screen.getByTestId('qr')).toHaveAttribute('data-value', address);
    expect(screen.getByText(address)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Print QR labels/ })
    ).toHaveAttribute('href', `/medications/kits/${kitId}/labels`);
    expect(screen.getByText('No COA')).toBeInTheDocument();
  });

  it('flags a COA whose content is well over the label', () => {
    mockKit = kit({ coas: [coa()], coa_count: 1, coa_status: 'attention' });
    show(`/medications/kits/${kitId}`);
    expect(screen.getByText('COA: check')).toBeInTheDocument();
    expect(screen.getByText('Take a look')).toBeInTheDocument();
    expect(screen.getByText('+26%: more than the label')).toBeInTheDocument();
    expect(screen.getByText('Example Lab · Task #123456')).toBeInTheDocument();
  });

  it('is private: someone viewing another profile sees nothing of the kit', () => {
    mockOwn = false;
    show(`/medications/kits/${kitId}`);
    expect(screen.getByText(/Kits are private/)).toBeInTheDocument();
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
  });
});

describe('MedicationKitLabelsPage', () => {
  it('prints a label for the box and one per vial, each with its own address', () => {
    show(`/medications/kits/${kitId}/labels`);
    const values = screen
      .getAllByTestId('qr')
      .map((qr) => qr.getAttribute('data-value'));
    expect(values).toEqual([
      `http://localhost/medications/kits/${kitId}`,
      `http://localhost/medications/kits/${kitId}?vial=${penOne}`,
      `http://localhost/medications/kits/${kitId}?vial=${penTwo}`,
    ]);
    expect(screen.getByText('#1 Testotide')).toBeInTheDocument();
    expect(screen.getByText('Received UK:2026-11-18')).toBeInTheDocument();
  });

  it('can leave out the box label', () => {
    show(`/medications/kits/${kitId}/labels`);
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'A label for the box' })
    );
    expect(screen.getAllByTestId('qr')).toHaveLength(2);
  });
});

describe('COA badges', () => {
  it('does not call a COA with no results fine', () => {
    mockKit = kit({
      coas: [coa({ components: [], endotoxin: null })],
      coa_count: 1,
      coa_status: 'unchecked',
    });
    show(`/medications/kits/${kitId}`);
    expect(screen.getByText('Nothing to check')).toBeInTheDocument();
    expect(screen.getByText('COA: no figures')).toBeInTheDocument();
    expect(screen.queryByText('Reads fine')).not.toBeInTheDocument();
  });

  it('flags a COA for another batch on the kit and on the COA', () => {
    mockKit = kit({
      batch_code: 'THIS-1',
      coas: [coa({ batch_code: 'OTHER-2' })],
      coa_count: 1,
      coa_status: 'other_batch',
    });
    show(`/medications/kits/${kitId}`);
    expect(screen.getByText('COA: other batch')).toBeInTheDocument();
    expect(screen.getByText('Take a look')).toBeInTheDocument();
  });
});
