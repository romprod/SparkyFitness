import type { MedicationCoa, MedicationKitDetail } from '@workspace/shared';

// Made-up kit and COA for the kit pages' tests.
export const kitId = '00000000-0000-4000-a000-0000000000a1';
export const penOne = '00000000-0000-4000-a000-0000000000b1';
export const penTwo = '00000000-0000-4000-a000-0000000000b2';

const vial = (penId: string, position: number) => ({
  pen_id: penId,
  position,
  kind: 'vial',
  label: `Example #${position}`,
  status: 'sealed',
  lot_number: `Example #${position}`,
  label_mass_mg: 5,
  expiry_date: null,
  bud_date: null,
  opened_at: null,
});

export const coa = (patch: Partial<MedicationCoa> = {}): MedicationCoa => ({
  id: '00000000-0000-4000-a000-0000000000c1',
  medication_id: '00000000-0000-4000-a000-0000000000d1',
  medication_name: 'Testotide',
  lab: 'Example Lab',
  report_code: 'Task #123456',
  batch_code: 'TST5-0042',
  product_name: 'Testotide 5mg',
  tested_date: '2026-11-05',
  reported_date: '2026-11-09',
  identity: null,
  endotoxin: null,
  verify_url: null,
  source: 'picture',
  notes: null,
  components: [
    {
      id: '00000000-0000-4000-a000-0000000000e1',
      name: 'Testotide',
      label_mg: 5,
      measured_mg: 6.3,
      purity_pct: 99.5,
      sort_index: 0,
    },
  ],
  kit_ids: [kitId],
  documents: [],
  created_at: '2026-12-01T10:00:00.000Z',
  ...patch,
});

export const kit = (
  patch: Partial<MedicationKitDetail> = {}
): MedicationKitDetail => ({
  id: kitId,
  medication_id: '00000000-0000-4000-a000-0000000000d1',
  medication_name: 'Testotide',
  label: 'Testotide 5mg box',
  batch_code: null,
  vendor: 'Example',
  received_date: '2026-11-18',
  notes: null,
  purchase: null,
  vial_count: 2,
  status_counts: { sealed: 2 },
  coa_count: 0,
  coa_status: 'none',
  created_at: '2026-11-18T10:00:00.000Z',
  vials: [vial(penOne, 1), vial(penTwo, 2)],
  coas: [],
  ...patch,
});
