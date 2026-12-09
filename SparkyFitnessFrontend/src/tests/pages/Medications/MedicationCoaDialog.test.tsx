import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { MedicationCoaDraft } from '@workspace/shared';
import MedicationCoaDialog from '@/pages/Medications/MedicationCoaDialog';
import { kit, kitId } from './kitTestKit';

const docId = '00000000-0000-4000-a000-0000000000f1';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
const mockReadFile = jest.fn();
const mockSave = jest.fn();
jest.mock('@/hooks/Medications/useMedicationKits', () => ({
  useReadCoaFile: () => ({ mutateAsync: mockReadFile, isPending: false }),
  useSaveMedicationCoa: () => ({ mutateAsync: mockSave, isPending: false }),
}));

const draft = (
  patch: Partial<MedicationCoaDraft> = {}
): MedicationCoaDraft => ({
  lab: 'Example Lab',
  report_code: 'Task #123456',
  batch_code: 'TST5-0042',
  product_name: 'Testotide 5mg - TST5-0042',
  tested_date: '2026-11-05',
  reported_date: '2026-11-09',
  identity: null,
  endotoxin: null,
  verify_url: null,
  notes: 'Heavy metals: As not detected; Pb not detected.',
  source: 'picture',
  components: [
    {
      name: 'Testotide',
      label_mg: 5,
      measured_mg: 5.43,
      purity_pct: 99.2,
      measured_readings: [5.4, 5.46, 5.43],
      purity_readings: [99.1, 99.3, 99.2],
    },
  ],
  warnings: ['Read from the picture by your AI service.'],
  ...patch,
});

const upload = () => {
  const input = document.querySelector(
    'input[type="file"]'
  ) as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File(['x'], 'report.png', { type: 'image/png' })] },
  });
};

beforeEach(() => {
  mockReadFile.mockReset().mockResolvedValue({
    document: { id: docId, mime: 'image/png' },
    draft: draft(),
  });
  mockSave.mockReset().mockResolvedValue({});
});

describe('MedicationCoaDialog', () => {
  it('shows each vial read from a picture, checks the average, and saves it with the readings noted', async () => {
    const onClose = jest.fn();
    render(<MedicationCoaDialog kit={kit()} onClose={onClose} />);
    upload();

    expect(
      await screen.findByDisplayValue('5.4; 5.46; 5.43')
    ).toBeInTheDocument();
    expect(mockReadFile).toHaveBeenCalledWith(expect.any(File));
    expect(
      screen.getByText('Read from the picture by your AI service.')
    ).toBeInTheDocument();
    // The average, 5.43 mg, is 8.6% over the 5 mg label: inside the band.
    expect(screen.getByText('+8.6% vs the label')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const { body } = mockSave.mock.calls[0][0];
    expect(body).toMatchObject({
      lab: 'Example Lab',
      report_code: 'Task #123456',
      source: 'picture',
      kit_ids: [kitId],
      document_id: docId,
      components: [
        { name: 'Testotide', label_mg: 5, measured_mg: 5.43, purity_pct: 99.2 },
      ],
    });
    expect(body.notes).toBe(
      [
        'Heavy metals: As not detected; Pb not detected.',
        'Testotide readings: 5.4; 5.46; 5.43 mg.',
        'Testotide purity readings: 99.1%; 99.3%; 99.2%.',
      ].join('\n')
    );
  });

  it('flags typed figures off the label and refuses words for numbers', async () => {
    render(<MedicationCoaDialog kit={kit()} onClose={jest.fn()} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Type it in without a file' })
    );
    // The kit's medicine and its vials' 5 mg label are filled in.
    expect(screen.getByDisplayValue('Testotide')).toBeInTheDocument();
    expect(screen.getByDisplayValue('5')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Measured mg'), {
      target: { value: '6.3' },
    });
    fireEvent.change(screen.getByLabelText('Purity %'), {
      target: { value: '97' },
    });
    expect(screen.getByText('+26%: more than the label')).toBeInTheDocument();
    expect(screen.getByText(/Purity under 98%/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Purity %'), {
      target: { value: 'high' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Use numbers for the amounts.'
    );
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('warns when the report is for another batch than the kit', async () => {
    render(
      <MedicationCoaDialog
        kit={kit({ batch_code: 'OTHER-1' })}
        onClose={jest.fn()}
      />
    );
    upload();
    expect(
      await screen.findByText(
        /The report’s lot \(TST5-0042\) is not this kit’s batch \(OTHER-1\)/
      )
    ).toBeInTheDocument();
  });
});
