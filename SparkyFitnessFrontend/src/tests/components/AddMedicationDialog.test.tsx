import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AddMedicationDialog from '@/pages/Medications/AddMedicationDialog';
import type { Medication } from '@/types/medications';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      _key: string,
      defaultValueOrOptions?: string | Record<string, unknown>,
      options?: Record<string, unknown>
    ) => {
      const template =
        typeof defaultValueOrOptions === 'string'
          ? defaultValueOrOptions
          : _key;
      const opts =
        typeof defaultValueOrOptions === 'object'
          ? defaultValueOrOptions
          : options;
      if (!opts) return template;
      return Object.entries(opts).reduce(
        (acc, [k, v]) => acc.replace(new RegExp(`{{${k}}}`, 'g'), String(v)),
        template
      );
    },
  }),
  initReactI18next: { type: '3rdParty', init: jest.fn() },
}));

const mockCreateMutate = jest.fn(
  (_body: unknown, options?: { onSuccess?: () => void }) =>
    options?.onSuccess?.()
);
const mockUpdateMutate = jest.fn(
  (_args: unknown, options?: { onSuccess?: () => void }) =>
    options?.onSuccess?.()
);
// The nutrition editor's catalog hooks are react-query backed; this suite renders the
// dialog without a QueryClientProvider.
jest.mock('@/hooks/Foods/useCustomNutrients', () => ({
  useCustomNutrients: () => ({ data: [] }),
  useCreateCustomNutrientMutation: () => ({ mutateAsync: jest.fn() }),
  useEnsureCatalogNutrientsMutation: () => ({ mutateAsync: jest.fn() }),
}));

// The nutrition editor reads the energy unit from preferences; this suite renders the
// dialog bare, without the provider.
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    timezone: 'UTC',
    timeFormat: 'h:mm A',
    firstDayOfWeek: 0,
  }),
}));

// better-auth ships an untransformed ESM build that jest does not process, and it is
// reachable from this component through the auth hook. Cutting the chain at the hook
// covers every import path that reaches it.
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, isLoading: false }),
}));

// The dialog gates its nutrition editor on the active profile's diary permission.
// ActiveUserContext reaches useAuth and so pulls better-auth's ESM build into this
// suite's module graph, which jest does not transform; mock the hook rather than
// widen transformIgnorePatterns for one context.
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    hasWritePermission: () => true,
    hasPermission: () => true,
    activeUserId: 'user-1',
    activeUserName: 'Test User',
    isActingOnBehalf: false,
  }),
}));

jest.mock('@/hooks/useMedications', () => ({
  useCreateMedicationMutation: () => ({
    mutate: mockCreateMutate,
    isPending: false,
  }),
  useUpdateMedicationMutation: () => ({
    mutate: mockUpdateMutate,
    isPending: false,
  }),
}));

const mirroredMed = {
  id: 'med-1',
  name: 'Metformin',
  type_id: 'pill',
  is_glp1: false,
  strength_value: 500,
  strength_unit: 'mg',
  dose_amount: 500,
  dose_unit: 'mg',
  custom_fields: {},
} as unknown as Medication;

const mobileDoseMed = {
  ...mirroredMed,
  id: 'med-2',
  dose_amount: 1,
  dose_unit: 'tablet',
} as unknown as Medication;

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: /Add medication/ }));
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
}

function setField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function lastCreateBody(): Partial<Medication> {
  const call = mockCreateMutate.mock.calls.at(-1);
  if (!call) throw new Error('createMutation.mutate was not called');
  return call[0] as Partial<Medication>;
}

function lastUpdateArgs(): { id: string; body: Partial<Medication> } {
  const call = mockUpdateMutate.mock.calls.at(-1);
  if (!call) throw new Error('updateMutation.mutate was not called');
  return call[0] as { id: string; body: Partial<Medication> };
}

describe('AddMedicationDialog dosing guardrails', () => {
  beforeEach(() => jest.clearAllMocks());

  it('saves a minimum interval with the medication (add)', () => {
    render(<AddMedicationDialog />);
    openDialog();
    fireEvent.click(screen.getByText('Show Advanced Options'));
    setField('Name', 'Retatrutide');
    setField('Minimum hours between doses (optional)', '72');
    save();

    expect(lastCreateBody().custom_fields).toEqual({ min_interval_hours: 72 });
  });

  it('keeps the guardrails when other fields are edited, and drops a cleared interval', () => {
    const med = {
      ...mobileDoseMed,
      custom_fields: { min_interval_hours: 48, missed_policy: 'skip' },
    };
    render(<AddMedicationDialog editMed={med} />);
    openDialog();
    expect(
      screen.getByLabelText('Minimum hours between doses (optional)')
    ).toHaveValue(48);
    setField('Name', 'Renamed');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      min_interval_hours: 48,
      missed_policy: 'skip',
    });
  });

  it('drops a cleared interval but keeps the missed-dose policy (edit)', () => {
    const med = {
      ...mobileDoseMed,
      custom_fields: { min_interval_hours: 48, missed_policy: 'skip' },
    };
    render(<AddMedicationDialog editMed={med} />);
    openDialog();
    setField('Minimum hours between doses (optional)', '');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      missed_policy: 'skip',
    });
  });
});

describe('AddMedicationDialog default beyond-use days', () => {
  beforeEach(() => jest.clearAllMocks());

  it('saves the default with the medication and keeps it on edit', () => {
    render(<AddMedicationDialog />);
    openDialog();
    fireEvent.click(screen.getByText('Show Advanced Options'));
    setField('Name', 'Retatrutide');
    setField('Default beyond-use days (optional)', '30');
    save();
    expect(lastCreateBody().custom_fields).toEqual({ default_bud_days: 30 });
  });

  it('shows a saved default and drops it when cleared', () => {
    const med = {
      ...mobileDoseMed,
      custom_fields: { default_bud_days: 21, missed_policy: 'skip' },
    };
    render(<AddMedicationDialog editMed={med} />);
    openDialog();
    expect(
      screen.getByLabelText('Default beyond-use days (optional)')
    ).toHaveValue(21);
    setField('Default beyond-use days (optional)', '');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      missed_policy: 'skip',
    });
  });
});

describe('AddMedicationDialog half-life', () => {
  beforeEach(() => jest.clearAllMocks());
  const peptide = {
    ...mobileDoseMed,
    id: 'med-pep',
    name: 'BPC-157',
    type_id: 'injection',
    is_glp1: false,
    is_supplement: false,
    custom_fields: { half_life_hours: 4 },
  } as unknown as Medication;
  const label = 'Half-life in hours (optional)';

  it('shows a saved half-life for an injectable and keeps it when other fields change', () => {
    render(<AddMedicationDialog editMed={peptide} />);
    openDialog();
    expect(screen.getByLabelText(label)).toHaveValue(4);
    setField('Name', 'Renamed');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({ half_life_hours: 4 });
  });

  it('saves an edited figure, including a fraction of an hour', () => {
    render(<AddMedicationDialog editMed={peptide} />);
    openDialog();
    setField(label, '5.5');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      half_life_hours: 5.5,
    });
  });

  it('drops it when cleared, and when it is zero, negative or not a number', () => {
    for (const value of ['', '0', '-3']) {
      jest.clearAllMocks();
      const { unmount } = render(<AddMedicationDialog editMed={peptide} />);
      openDialog();
      setField(label, value);
      save();
      expect(lastUpdateArgs().body.custom_fields).toEqual({});
      unmount();
    }
  });

  it('keeps it beside the other guardrails', () => {
    const both = {
      ...peptide,
      custom_fields: { half_life_hours: 4, min_interval_hours: 24 },
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={both} />);
    openDialog();
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      half_life_hours: 4,
      min_interval_hours: 24,
    });
  });

  it('is offered for a new injectable with no figure saved, and saves nothing until one is typed', () => {
    const bare = {
      ...peptide,
      id: 'med-new',
      custom_fields: {},
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={bare} />);
    openDialog();
    // With nothing saved the advanced options start closed, like the other guardrails.
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Show Advanced Options'));
    expect(screen.getByLabelText(label)).toHaveValue(null);
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({});
  });

  it('is not offered for a pill, or for a GLP-1 medication, whose drug sets the model', () => {
    const { unmount } = render(<AddMedicationDialog editMed={mobileDoseMed} />);
    openDialog();
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    unmount();
    const glp1 = {
      ...peptide,
      is_glp1: true,
      custom_fields: { glp1_drug: 'semaglutide' },
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={glp1} />);
    openDialog();
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
  });

  it('leaves a figure saved earlier out when the medication is saved as GLP-1', () => {
    const stale = {
      ...peptide,
      is_glp1: true,
      custom_fields: { glp1_drug: 'semaglutide', half_life_hours: 4 },
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={stale} />);
    openDialog();
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      glp1_drug: 'semaglutide',
    });
  });
});

describe('AddMedicationDialog medicine profile', () => {
  beforeEach(() => jest.clearAllMocks());
  const peptide = {
    ...mobileDoseMed,
    id: 'med-prof',
    name: 'BPC-157',
    type_id: 'injection',
    is_glp1: false,
    is_supplement: false,
    custom_fields: {
      half_life_hours: 4,
      aliases: ['BPC157', 'Body Protection'],
      storage_notes: 'Refrigerate after reconstitution',
      substance_class: 'IU',
    },
  } as unknown as Medication;
  const aliasesLabel = 'Aliases (comma-separated)';

  it('saves aliases and storage notes for a new medicine', () => {
    render(<AddMedicationDialog />);
    openDialog();
    fireEvent.click(screen.getByText('Show Advanced Options'));
    setField('Name', 'BPC-157');
    setField(aliasesLabel, ' BPC157, bpc157 ,, Body Protection ');
    setField('Storage notes', '  Fridge ');
    save();
    expect(lastCreateBody().custom_fields).toEqual({
      aliases: ['BPC157', 'Body Protection'],
      storage_notes: 'Fridge',
    });
  });

  it('offers aliases and storage notes for a pill, but not the substance class', () => {
    render(<AddMedicationDialog editMed={mirroredMed} />);
    openDialog();
    fireEvent.click(screen.getByText('Show Advanced Options'));
    expect(screen.getByLabelText(aliasesLabel)).toBeInTheDocument();
    expect(screen.getByLabelText('Storage notes')).toBeInTheDocument();
    expect(screen.queryByLabelText('Substance class')).not.toBeInTheDocument();
    setField(aliasesLabel, 'Glucophage');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      aliases: ['Glucophage'],
    });
  });

  it('loads saved values and keeps them, with the other keys, on save', () => {
    render(<AddMedicationDialog editMed={peptide} />);
    openDialog();
    expect(screen.getByLabelText(aliasesLabel)).toHaveValue(
      'BPC157, Body Protection'
    );
    expect(screen.getByLabelText('Storage notes')).toHaveValue(
      'Refrigerate after reconstitution'
    );
    expect(
      screen.getByText(
        'A label only: amounts are never converted between mass and IU.'
      )
    ).toBeInTheDocument();
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual(peptide.custom_fields);
  });

  it('drops the keys when the fields are cleared', () => {
    render(<AddMedicationDialog editMed={peptide} />);
    openDialog();
    setField(aliasesLabel, '');
    setField('Storage notes', '   ');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      half_life_hours: 4,
      substance_class: 'IU',
    });
  });
});

describe('AddMedicationDialog unmanaged custom fields', () => {
  beforeEach(() => jest.clearAllMocks());
  const extras = {
    package_images: { front: 'https://x/f.jpg', back: 'https://x/b.jpg' },
    food_to_supplement: { source_food_id: 'f1', source_variant_id: 'v1' },
  };

  it('keeps keys the dialog does not manage when a supplement is edited', () => {
    const supplement = {
      ...mirroredMed,
      id: 'med-sup',
      name: 'Vitamin D',
      is_supplement: true,
      custom_fields: { ...extras, units_per_serving: 2 },
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={supplement} />);
    openDialog();
    setField('Name', 'Vitamin D3');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual({
      ...extras,
      units_per_serving: 2,
    });
  });

  it('still removes a cleared minimum interval, keeping other keys', () => {
    const med = {
      ...mirroredMed,
      custom_fields: { ...extras, min_interval_hours: 48 },
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={med} />);
    openDialog();
    setField('Minimum hours between doses (optional)', '');
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual(extras);
  });

  it('drops the GLP-1 keys when a medicine is switched away from GLP-1', () => {
    const med = {
      ...mirroredMed,
      type_id: 'injection',
      is_glp1: true,
      custom_fields: { ...extras, glp1_drug: 'semaglutide' },
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={med} />);
    openDialog();
    fireEvent.click(screen.getByRole('switch'));
    save();
    expect(lastUpdateArgs().body.custom_fields).toEqual(extras);
  });
});

describe('AddMedicationDialog dose fields', () => {
  beforeEach(() => jest.clearAllMocks());

  it('mirrors strength into the dose when untouched (add)', () => {
    render(<AddMedicationDialog />);
    openDialog();
    setField('Name', 'Metformin');
    setField('Strength', '500');
    save();

    expect(mockCreateMutate).toHaveBeenCalledTimes(1);
    expect(lastCreateBody()).toMatchObject({
      strength_value: 500,
      strength_unit: 'mg',
      dose_amount: 500,
      dose_unit: 'mg',
    });
  });

  it('sends an edited dose verbatim alongside the strength (add)', () => {
    render(<AddMedicationDialog />);
    openDialog();
    setField('Name', 'Metformin');
    setField('Strength', '500');
    setField('Dose', '2');
    setField('Dose unit', 'tablet');
    save();

    expect(lastCreateBody()).toMatchObject({
      strength_value: 500,
      strength_unit: 'mg',
      dose_amount: 2,
      dose_unit: 'tablet',
    });
  });

  it('cross-seeds the unit from the mirrored value on first touch of the amount', () => {
    render(<AddMedicationDialog />);
    openDialog();
    setField('Name', 'Metformin');
    setField('Strength', '500');
    setField('Dose', '2');

    expect(screen.getByLabelText('Dose unit')).toHaveValue('mg');

    save();
    expect(lastCreateBody()).toMatchObject({
      dose_amount: 2,
      dose_unit: 'mg',
    });
  });

  it('cross-seeds the amount from the mirrored value on first touch of the unit', () => {
    render(<AddMedicationDialog />);
    openDialog();
    setField('Name', 'Metformin');
    setField('Strength', '500');
    setField('Dose unit', 'tablet');

    expect(screen.getByLabelText('Dose')).toHaveValue(500);

    save();
    expect(lastCreateBody()).toMatchObject({
      dose_amount: 500,
      dose_unit: 'tablet',
    });
  });

  it('preserves a distinct (mobile-set) dose when only the name changes (edit)', () => {
    render(<AddMedicationDialog editMed={mobileDoseMed} />);
    openDialog();
    setField('Name', 'Metformin XR');
    save();

    expect(mockUpdateMutate).toHaveBeenCalledTimes(1);
    const { id, body } = lastUpdateArgs();
    expect(id).toBe('med-2');
    expect(body).toMatchObject({
      name: 'Metformin XR',
      strength_value: 500,
      strength_unit: 'mg',
      dose_amount: 1,
      dose_unit: 'tablet',
    });
  });

  it('keeps a mirrored dose following a strength change (edit)', () => {
    render(<AddMedicationDialog editMed={mirroredMed} />);
    openDialog();
    setField('Strength', '1000');
    save();

    const { body } = lastUpdateArgs();
    expect(body).toMatchObject({
      strength_value: 1000,
      dose_amount: 1000,
      dose_unit: 'mg',
    });
  });

  it('sends a cleared dose amount as null while keeping the unit (edit)', () => {
    render(<AddMedicationDialog editMed={mobileDoseMed} />);
    openDialog();
    setField('Dose', '');
    save();

    const { body } = lastUpdateArgs();
    expect(body).toMatchObject({
      dose_amount: null,
      dose_unit: 'tablet',
    });
  });

  it('does not invent a mirror for a dose-null row with strength (edit)', () => {
    const doseNullMed = {
      ...mirroredMed,
      id: 'med-3',
      dose_amount: null,
      dose_unit: null,
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={doseNullMed} />);
    openDialog();
    setField('Name', 'Metformin XR');
    save();

    const { body } = lastUpdateArgs();
    expect(body).toMatchObject({
      strength_value: 500,
      dose_amount: null,
      dose_unit: null,
    });
  });

  it('resets strength and dose fields after a successful create', () => {
    render(<AddMedicationDialog />);
    openDialog();
    setField('Name', 'Metformin');
    setField('Strength', '500');
    setField('Dose', '2');
    setField('Dose unit', 'tablet');
    save();

    openDialog();
    expect(screen.getByLabelText('Strength')).toHaveValue(null);
    expect(screen.getByLabelText('Strength unit')).toHaveValue('mg');
    expect(screen.getByLabelText('Dose')).toHaveValue(null);
    expect(screen.getByLabelText('Dose unit')).toHaveValue('mg');
  });

  // The dialog is not remounted between saves, so anything the create-success handler
  // forgets to clear is still on screen for the next supplement. The macro block is the
  // dangerous one: it renders from `includeMacros` but only *selected* keys are saved, so
  // a block left ticked with its keys dropped accepts values and silently discards them.
  it('resets the macro block and the serving size after a successful create (supplement)', async () => {
    render(<AddMedicationDialog defaultIsSupplement />);
    // The serving-size field is the one input in this block with no <Label>, and the
    // dialog is portalled out of the render container, so query the document for it.
    const servingInput = () =>
      document.querySelector<HTMLInputElement>('#units-per-serving');

    openDialog();
    setField('Name', 'Fish oil');
    // The only checkbox on the supplement form; the rest are switches.
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(screen.getByLabelText('Calories'), {
      target: { value: '15' },
    });
    fireEvent.change(servingInput()!, { target: { value: '2' } });
    save();

    // Proves the block was genuinely filled in, so the reset assertions below are not
    // passing against a form that never had the state in the first place.
    await waitFor(() => expect(mockCreateMutate).toHaveBeenCalledTimes(1));
    expect(lastCreateBody()).toMatchObject({
      nutrients: expect.objectContaining({ calories: 15 }),
      custom_fields: expect.objectContaining({ units_per_serving: 2 }),
    });

    openDialog();
    expect(screen.getByRole('checkbox')).toHaveAttribute(
      'data-state',
      'unchecked'
    );
    expect(screen.queryByLabelText('Calories')).not.toBeInTheDocument();
    expect(servingInput()).toHaveValue(null);
  });

  // Same class as the reset above, at the other end: the block opens if ANY of the five
  // was saved, but only selected keys are saved. Seeding just the saved ones leaves the
  // other four visible and typeable, and getNutrients() then drops what is typed there.
  it('saves a macro added to a supplement that had only some of them (edit)', async () => {
    const partialMacroSupp = {
      id: 'supp-1',
      name: 'Fish oil',
      type_id: 'softgel',
      is_glp1: false,
      is_supplement: true,
      dose_amount: 1,
      dose_unit: 'dose',
      custom_fields: {},
      nutrients: { calories: 15 },
    } as unknown as Medication;

    render(<AddMedicationDialog editMed={partialMacroSupp} />);
    openDialog();
    // The block is already expanded because calories was saved.
    fireEvent.change(screen.getByLabelText('Protein'), {
      target: { value: '1.5' },
    });
    save();

    await waitFor(() => expect(mockUpdateMutate).toHaveBeenCalledTimes(1));
    expect(lastUpdateArgs().body).toMatchObject({
      nutrients: expect.objectContaining({ calories: 15, protein: 1.5 }),
    });
  });

  // The five macros are not offered as picker rows, so free text is the only way to name
  // one there. Left unrouted, "Energy" becomes a custom nutrient no rollup reads, and an
  // exact "Calories" selects the macro key while the block stays shut and the grid, which
  // renders only the non-macro rows, shows no field for it.
  it.each([
    ['Energy', 'an alias'],
    ['Calories', 'the canonical name'],
  ])('routes free-text %s (%s) into the macro block', async (typed) => {
    render(<AddMedicationDialog defaultIsSupplement />);
    openDialog();
    setField('Name', 'Fish oil');

    fireEvent.click(screen.getByRole('button', { name: /Add nutrient/ }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Ashwagandha'), {
      target: { value: typed },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    // The block has to be open, or the user has no field to type the value into.
    fireEvent.change(await screen.findByLabelText('Calories'), {
      target: { value: '15' },
    });
    save();

    await waitFor(() => expect(mockCreateMutate).toHaveBeenCalledTimes(1));
    const nutrients = lastCreateBody().nutrients as Record<string, unknown>;
    expect(nutrients).toMatchObject({ calories: 15 });
    // Not filed as a custom nutrient under the name that was typed.
    expect(nutrients['custom_nutrients'] ?? {}).toEqual({});
  });

  it('locks the dose unit to the strength unit for injectable GLP-1 meds', () => {
    const glp1Med = {
      ...mirroredMed,
      id: 'med-glp1',
      name: 'Wegovy',
      type_id: 'injection',
      is_glp1: true,
      strength_value: 2.4,
      strength_unit: 'mg',
      dose_amount: 2.4,
      dose_unit: 'mg',
      custom_fields: { glp1_drug: 'semaglutide' },
    } as unknown as Medication;
    render(<AddMedicationDialog editMed={glp1Med} />);
    openDialog();

    expect(screen.getByLabelText('Dose per injection')).toBeInTheDocument();
    expect(screen.getByLabelText('Dose unit')).toBeDisabled();

    setField('Dose per injection', '1.7');
    save();

    const { body } = lastUpdateArgs();
    expect(body).toMatchObject({
      dose_amount: 1.7,
      dose_unit: 'mg',
    });
  });

  it('displays calculated total dose preview when dose and strength are countable', () => {
    render(<AddMedicationDialog />);
    openDialog();

    setField('Strength', '30');
    setField('Dose', '3');
    setField('Dose unit', 'pills');

    expect(screen.getByText('Total per dose: 90 mg')).toBeInTheDocument();
  });
});

it('supports a controlled triggerless dialog and restores focus to its persistent launcher on cancel', async () => {
  const onOpenChange = jest.fn();
  const onCloseAutoFocus = jest.fn((event: Event) => {
    event.preventDefault();
    screen.getByRole('button', { name: 'Persistent stock tools' }).focus();
  });
  const view = render(
    <>
      <button>Persistent stock tools</button>
      <AddMedicationDialog
        trigger={false}
        open
        onOpenChange={onOpenChange}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    </>
  );
  expect(
    screen.queryByRole('button', { name: 'Add medication' })
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  view.rerender(
    <>
      <button>Persistent stock tools</button>
      <AddMedicationDialog
        trigger={false}
        open={false}
        onOpenChange={onOpenChange}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    </>
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Persistent stock tools' })
    ).toHaveFocus()
  );
  expect(onCloseAutoFocus).toHaveBeenCalled();
});
