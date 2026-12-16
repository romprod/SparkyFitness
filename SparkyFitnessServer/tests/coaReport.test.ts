import { describe, expect, it } from 'vitest';
import {
  checkCoaComponent,
  coaNeedsAttention,
  coaVerdict,
  endotoxinFailed,
  kitCoaStatus,
} from '@workspace/shared';
import {
  blendLabelMass,
  cleanCompoundName,
  labelMassFromName,
  readCoaDate,
  readCoaText,
} from '../services/coaReport.js';
import { numberVials } from '../models/medicationKitRepository.js';

// Made-up reports laid out as pdfRowText prints them (rows, cells separated by spaces).
const freedomSingle = `Certificate of Analysis
FreedomDiagnosticsTesting.com
Admin@FreedomDiagnostics.net
Client: ABC
Accession #: 2611010001
Search Code: ABC2611010001
Received: 11/2/2026
Reported: 11/4/2026
Lot: TST-0042
Sample Summary
Product: Testotide 10mg Purity: 99.40%
10.85 mg
Identity: Confirmed Net Content:
Appearance: White Lyophilized Powder
Analytical Results
Test Result
Identity (LC-MS) GLP TT
Purity (HPLC-UV) 99.40%
Net Content 10.85 mg
Method: HPLC with UV detection coupled with mass spectrometry (LC-MS).`;

const freedomEndotoxin = `${freedomSingle}
Method: Endotoxin testing performed using Limulus Amebocyte Lysate assay in accordance with USP <85>.
Endotoxin Replicate 1: Pass Assay Sensitivity: ≤0.05 EU/mL
Endotoxin Replicate 2: Pass Assay Sensitivity: ≤0.05 EU/mL`;

const blend = `Janoshik Analytical
Test Report
Task #99999
Verification key: ABCD1234
Sample: Alpha 10mg / Beta 3mg blend
Manufacturer: Example
Batch: AB103-1025
Sample received: 03 DEC 2026
Report date: 06 DEC 2026
Results
Alpha 10.12 mg
Beta 2.88 mg
Purity 99.120%`;

// Janoshik's own layout: labels with no colon, a ">" before dates, a reading per vial tested.
const janoshikLayout = `TEST REPORT JANOSHIK E-mail: info@janoshik.com
Web: www.janoshik.com
Task Number #123456 Testing ordered > 02 NOV '26
Sample received > 05 NOV '26
Client example.com
Sample Testotide 5mg - TST5-0042
Manufacturer example.com
Batch TST5-0042
Sample description >
See picture or pictures attached.
Tests requested >
Testotide analysis
Results >
Testotide 5.40 mg; 5.46 mg; 5.43 mg.
Purity 99.10%; 99.30%; 99.20%.
Comments >
Analysis conducted > 09 NOV 2026 Signature >
Verify this test at www.janoshik.com/verify/ with the following unique key
ABCDEF123456`;

const janoshikEndotoxin = `Task Number #123457 Testing ordered > 02 NOV '26
Janoshik
Sample Testotide 5mg - TST5-0042
Batch TST5-0042
Tests requested >
Endotoxin analysis (separate vial needed)
Results >
Endotoxin 0.512 EU/Vial.
Analysis conducted > 09 NOV 2026 Signature >`;

const janoshikMetals = `Task Number #123458 Janoshik
Batch TST5-0042
Tests requested >
Heavy metals screening (As, Cd, Pb, Hg) - as add-on to another test
Results >
As not detected.
Cd not detected.
Pb not detected.
Comments >
Hg: not detected.`;

// A browser's printout of the lab's web page: the report is a picture, only the header is text.
const printout = `Janoshik Analytical https://verify.janoshik.com/tests/123456-Testotide_5mg...
\uf0c9
1 of 3 01/12/2026, 10:00

Janoshik Analytical https://verify.janoshik.com/tests/123456-Testotide_5mg...

2 of 3 01/12/2026, 10:00`;

describe('readCoaText', () => {
  it('reads a Freedom Diagnostics single-compound report', () => {
    const draft = readCoaText(freedomSingle);
    expect(draft).toMatchObject({
      lab: 'Freedom Diagnostics',
      report_code: 'ABC2611010001',
      batch_code: 'TST-0042',
      product_name: 'Testotide 10mg',
      tested_date: '2026-11-02',
      reported_date: '2026-11-04',
      identity: 'Confirmed',
      endotoxin: null,
      verify_url: null,
      components: [
        {
          name: 'Testotide',
          label_mg: 10,
          measured_mg: 10.85,
          purity_pct: 99.4,
          measured_readings: [],
          purity_readings: [],
        },
      ],
    });
    expect(draft.warnings).toEqual([]);
  });

  it('keeps the endotoxin results as printed, leaving out the method row', () => {
    expect(readCoaText(freedomEndotoxin).endotoxin).toBe(
      'Replicate 1: Pass; Replicate 2: Pass (≤0.05 EU/mL)'
    );
  });

  it('reads each part of a blend and says the one purity is shared', () => {
    const draft = readCoaText(blend);
    expect(draft.lab).toBe('Janoshik Analytical');
    expect(draft.report_code).toBe('Task #99999');
    expect(draft.batch_code).toBe('AB103-1025');
    expect(draft.tested_date).toBe('2026-12-03');
    expect(draft.reported_date).toBe('2026-12-06');
    expect(draft.components).toEqual([
      expect.objectContaining({
        name: 'Alpha',
        label_mg: 10,
        measured_mg: 10.12,
        purity_pct: 99.12,
      }),
      expect.objectContaining({
        name: 'Beta',
        label_mg: 3,
        measured_mg: 2.88,
        purity_pct: 99.12,
      }),
    ]);
    expect(draft.warnings.join(' ')).toMatch(/one purity/i);
    expect(draft.warnings.join(' ')).toMatch(/verification key ABCD1234/);
    expect(draft.warnings.join(' ')).toMatch(/best guess/);
  });

  it('says so when there is no text or nothing recognisable', () => {
    expect(readCoaText('').warnings[0]).toMatch(/no text/i);
    const draft = readCoaText('Some other paper\nNothing here');
    expect(draft.components).toEqual([]);
    expect(draft.warnings.join(' ')).toMatch(/not recognised/);
    expect(draft.warnings.join(' ')).toMatch(/no measured amount/i);
  });

  it("reads Janoshik's layout and averages the vials it tested", () => {
    const draft = readCoaText(janoshikLayout);
    expect(draft).toMatchObject({
      lab: 'Janoshik Analytical',
      report_code: 'Task #123456',
      batch_code: 'TST5-0042',
      product_name: 'Testotide 5mg - TST5-0042',
      tested_date: '2026-11-05',
      reported_date: '2026-11-09',
      endotoxin: null,
      verify_url: null,
      notes: null,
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
    });
    const said = draft.warnings.join(' ');
    expect(said).toMatch(
      /3 vials of Testotide were tested \(5\.4, 5\.46, 5\.43 mg\)/
    );
    expect(said).toMatch(/Purity was read on 3 vials/);
    expect(said).toMatch(/verification key ABCDEF123456/);
  });

  it('reads an endotoxin-only report without the test it asked for', () => {
    const draft = readCoaText(janoshikEndotoxin);
    expect(draft.endotoxin).toBe('0.512 EU/Vial');
    expect(draft.report_code).toBe('Task #123457');
    expect(draft.warnings.join(' ')).not.toMatch(/no measured amount/i);
  });

  it('keeps heavy metal results in the notes', () => {
    const draft = readCoaText(janoshikMetals);
    expect(draft.notes).toBe(
      'Heavy metals: As not detected; Cd not detected; Pb not detected; Hg not detected.'
    );
    expect(draft.components).toEqual([]);
  });

  it('reads only the lab and task number from a printout of the web page', () => {
    const draft = readCoaText(printout);
    expect(draft.lab).toBe('Janoshik Analytical');
    expect(draft.report_code).toBe('Task #123456');
    // The address in the header is cut off, so it is not offered as the verification link.
    expect(draft.verify_url).toBeNull();
    expect(draft.components).toEqual([]);
    expect(draft.warnings).toEqual([
      expect.stringMatching(/printout of a web page.*Type the figures in/),
    ]);
  });

  it('keeps a verification link the report prints', () => {
    const draft = readCoaText(
      `${freedomSingle}\nVerify at https://lab.example/verify/ABC2611010001.`
    );
    expect(draft.verify_url).toBe('https://lab.example/verify/ABC2611010001');
  });
});

describe('readCoaDate', () => {
  it('reads US dates for a US lab and leaves an ambiguous one unread elsewhere', () => {
    expect(readCoaDate('9/10/2026', true)).toEqual({
      day: '2026-09-10',
      ambiguous: false,
    });
    expect(readCoaDate('9/10/2026', false)).toEqual({
      day: null,
      ambiguous: true,
    });
    expect(readCoaDate('25/10/2026', false).day).toBe('2026-10-25');
    expect(readCoaDate('10/25/2026', false).day).toBe('2026-10-25');
  });
  it('reads a two-digit year after an apostrophe', () => {
    expect(readCoaDate("26 OCT '26", false).day).toBe('2026-10-26');
    expect(readCoaDate('3 Dec ’26', false).day).toBe('2026-12-03');
  });

  it('reads written months and ISO dates, and refuses impossible ones', () => {
    expect(readCoaDate('03 DEC 2026', false).day).toBe('2026-12-03');
    expect(readCoaDate('December 3, 2026', false).day).toBe('2026-12-03');
    expect(readCoaDate('2026-12-03', false).day).toBe('2026-12-03');
    expect(readCoaDate('2/30/2026', true).day).toBeNull();
  });
});

describe('product names', () => {
  it('takes the label mass only when one amount is printed', () => {
    expect(labelMassFromName('Tirzepatide 30mg')).toBe(30);
    expect(labelMassFromName('R10')).toBeNull();
    expect(labelMassFromName('tesa 10mg/ipa 3mg')).toBeNull();
    expect(cleanCompoundName('Tirzepatide 30mg')).toBe('Tirzepatide');
    expect(cleanCompoundName('R10')).toBe('R10');
  });
});

describe('COA checks', () => {
  it('flags content more than 10% off the label and purity under 98%', () => {
    expect(
      checkCoaComponent({ label_mg: 10, measured_mg: 10.85, purity_pct: 99 })
    ).toEqual({ deviation_pct: 8.5, content: 'ok', purity: 'ok' });
    expect(
      checkCoaComponent({ label_mg: 30, measured_mg: 37.9, purity_pct: 99.9 })
        .content
    ).toBe('over');
    expect(
      checkCoaComponent({ label_mg: 10, measured_mg: 8.2, purity_pct: 97.5 })
    ).toEqual({ deviation_pct: -18, content: 'under', purity: 'low' });
    expect(
      checkCoaComponent({ label_mg: null, measured_mg: 11, purity_pct: null })
    ).toEqual({ deviation_pct: null, content: 'unknown', purity: 'unknown' });
  });
  it('reads a kit as none, ok or needing attention', () => {
    const fine = {
      endotoxin: 'Replicate 1: Pass',
      components: [{ label_mg: 10, measured_mg: 10.2, purity_pct: 99.5 }],
    };
    const failed = { ...fine, endotoxin: 'Replicate 1: Fail' };
    expect(endotoxinFailed('Pass')).toBe(false);
    expect(endotoxinFailed('Replicate 2: FAIL')).toBe(true);
    expect(coaNeedsAttention(fine)).toBe(false);
    expect(kitCoaStatus([])).toBe('none');
    expect(kitCoaStatus([fine])).toBe('ok');
    expect(kitCoaStatus([fine, failed])).toBe('attention');
  });
});

describe('numberVials', () => {
  it('uses the "#N" on each lot label when every vial has a different one', () => {
    expect(
      numberVials([
        { pen_id: 'a', lot_number: 'Uther #4' },
        { pen_id: 'b', lot_number: 'Uther #9' },
      ])
    ).toEqual([
      { pen_id: 'a', position: 4 },
      { pen_id: 'b', position: 9 },
    ]);
  });
  it('numbers the vials in order otherwise', () => {
    expect(
      numberVials([
        { pen_id: 'a', lot_number: '1' },
        { pen_id: 'b', lot_number: null },
        { pen_id: 'c', lot_number: 'X #1' },
      ])
    ).toEqual([
      { pen_id: 'a', position: 1 },
      { pen_id: 'b', position: 2 },
      { pen_id: 'c', position: 3 },
    ]);
  });
});

describe('rows that are not plain results', () => {
  it('reads a strength printed before the result as the label amount', () => {
    const draft = readCoaText('Product: Alpha\nAlpha 10mg 10.12 mg');
    expect(draft.components).toEqual([
      expect.objectContaining({
        name: 'Alpha',
        label_mg: 10,
        measured_mg: 10.12,
        measured_readings: [],
      }),
    ]);
    expect(draft.warnings.join(' ')).not.toMatch(/vials of/);
  });

  it('still reads replicate vials printed to the same precision', () => {
    const draft = readCoaText('Alpha 5.40 mg 5.46 mg 5.43 mg');
    expect(draft.components[0]!.measured_readings).toEqual([5.4, 5.46, 5.43]);
  });

  it('keeps a heavy metal in mg/kg out of the compounds', () => {
    const draft = readCoaText(
      'Alpha 10.12 mg\nPurity: 99.5%\nLead: 0.01 mg/kg\nResidue 0.5 mg/L'
    );
    expect(draft.components.map((c) => c.name)).toEqual(['Alpha']);
    expect(draft.notes).toContain('Lead 0.01 mg/kg');
  });

  it("takes each blend part's label amount from the sample name", () => {
    const draft = readCoaText(
      'Product: Alpha 10mg / Beta 5mg\nAlpha 10.2 mg\nBeta 5.1 mg'
    );
    expect(draft.components.map((c) => [c.name, c.label_mg])).toEqual([
      ['Alpha', 10],
      ['Beta', 5],
    ]);
  });

  it('matches amounts listed after the names in the same order', () => {
    expect(blendLabelMass('Alpha/Beta 10mg/5mg', 'Beta')).toBe(5);
    expect(blendLabelMass('Alpha + Beta 10 + 5 mg', 'Alpha')).toBe(10);
    expect(blendLabelMass('Alpha/Beta 15mg', 'Beta')).toBeNull();
  });

  it('does not promise readings it does not show when a net content is printed', () => {
    const draft = readCoaText('Net content: 10.1 mg\nAlpha 10.0 mg; 10.2 mg');
    expect(draft.components[0]!.measured_mg).toBe(10.1);
    expect(draft.warnings.join(' ')).toMatch(
      /The net content the report gives is used/
    );
    expect(draft.warnings.join(' ')).not.toMatch(/each reading is shown/);
  });
});

describe('how a COA and its kit read', () => {
  const none = { endotoxin: null, components: [], batch_code: 'A1' };
  const fine = {
    endotoxin: null,
    batch_code: 'A1',
    components: [{ label_mg: 10, measured_mg: 10.2, purity_pct: 99.5 }],
  };

  it('does not call a COA with nothing to check fine', () => {
    expect(coaVerdict(none)).toBe('unchecked');
    expect(coaVerdict({ ...none, endotoxin: '1.186 EU/Vial' })).toBe(
      'unchecked'
    );
    expect(coaVerdict({ ...none, endotoxin: 'Pass' })).toBe('ok');
    expect(kitCoaStatus([none], 'A1')).toBe('unchecked');
    expect(kitCoaStatus([none, fine], 'A1')).toBe('ok');
  });

  it('flags a kit whose COA is for another batch', () => {
    expect(kitCoaStatus([fine], 'B2')).toBe('other_batch');
    expect(kitCoaStatus([fine], ' a1 ')).toBe('ok');
    expect(kitCoaStatus([fine], null)).toBe('ok');
    expect(kitCoaStatus([{ ...fine, endotoxin: 'Fail' }], 'B2')).toBe(
      'attention'
    );
  });
});
