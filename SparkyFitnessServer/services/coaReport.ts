import type { MedicationCoaDraft } from '@workspace/shared';

/**
 * Reads a certificate of analysis from its PDF's text rows (see pdfRowText.ts) into a draft for
 * the owner to check. Nothing read here is saved until they confirm it, and every figure stays
 * editable, so a field that cannot be read is left empty rather than guessed.
 *
 * Freedom Diagnostics reports were read from real examples. Janoshik and other labs are read by
 * their "Label: value" rows on a best guess, and the draft says so.
 */

type Lab = { name: string; usDates: boolean; tried: boolean };

const LABS: { test: RegExp; lab: Lab }[] = [
  {
    test: /freedom\s*diagnostics/i,
    lab: { name: 'Freedom Diagnostics', usDates: true, tried: true },
  },
  {
    test: /janoshik/i,
    lab: { name: 'Janoshik Analytical', usDates: false, tried: false },
  },
];

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');

function isoDay(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * A printed date as YYYY-MM-DD. Numeric dates are month first for a US lab; otherwise a part
 * over 12 settles the order, and a date that could be either is left unread.
 */
export function readCoaDate(
  value: string,
  usDates: boolean
): { day: string | null; ambiguous: boolean } {
  const v = value.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(v);
  if (m) return { day: isoDay(+m[1]!, +m[2]!, +m[3]!), ambiguous: false };
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(v);
  if (m) {
    const a = +m[1]!;
    const b = +m[2]!;
    const year = +m[3]!;
    if (usDates) return { day: isoDay(year, a, b), ambiguous: false };
    if (a > 12) return { day: isoDay(year, b, a), ambiguous: false };
    if (b > 12) return { day: isoDay(year, a, b), ambiguous: false };
    if (a === b) return { day: isoDay(year, a, b), ambiguous: false };
    return { day: null, ambiguous: true };
  }
  m =
    /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?[\s-]+(\d{4}|['’]\d{2})(?!\d)/.exec(
      v
    );
  if (m) {
    const month = MONTHS[m[2]!.slice(0, 3).toLowerCase()];
    const year = /^\d{4}$/.test(m[3]!) ? +m[3]! : 2000 + +m[3]!.slice(1);
    if (month) return { day: isoDay(year, month, +m[1]!), ambiguous: false };
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(v);
  if (m) {
    const month = MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    if (month) return { day: isoDay(+m[3]!, month, +m[2]!), ambiguous: false };
  }
  return { day: null, ambiguous: false };
}

/** Labels a report prints; a two-column row prints a second one after the first value. */
const NEXT_LABEL =
  /\s+(?:purity|net\s*content|identity|appearance|lot|batch(?:\s*(?:no\.?|number|code))?|(?:sample\s*)?received|reported|accession\s*#?|search\s*code|client|product|sample|manufacturer|task(?:\s*#)?|report\s*date|analysis\s*(?:conducted|date)|testing\s*ordered|verification\s*(?:key|code)|assay\s*sensitivity)\s*:/i;

/** Everything after "Label:" on a row, up to the next known "Label:" printed on the same row. */
function field(rows: string[], labels: RegExp): string | null {
  for (const row of rows) {
    const m = labels.exec(row);
    if (!m) continue;
    let rest = row.slice(m.index + m[0].length);
    const next = NEXT_LABEL.exec(rest);
    if (next) rest = rest.slice(0, next.index);
    const value = rest.trim();
    if (value) return value;
  }
  return null;
}

/**
 * A row that starts with its label and no colon, as Janoshik prints them: "Batch ABC-1". The
 * pattern captures the value; anything after the next known label on the row is left off.
 */
function rowStart(
  rows: string[],
  pattern: RegExp,
  not?: RegExp
): string | null {
  for (const row of rows) {
    const m = pattern.exec(row);
    if (!m || (not && not.test(m[1]!))) continue;
    let rest = m[1]!;
    const next = NEXT_LABEL.exec(rest);
    if (next) rest = rest.slice(0, next.index);
    if (rest.trim()) return rest.trim();
  }
  return null;
}

/** A date printed after a label anywhere in the text: "Sample received > 26 OCT '26". */
const RECEIVED_AFTER =
  /\bsample\s*received\s*[:>]?\s*(\d{1,2}[\s-]+[A-Za-z]{3,9}\.?[\s-]+(?:\d{4}|['’]\d{2})|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4})/i;
const ANALYSED_AFTER =
  /\banalysis\s*conducted\s*[:>]?\s*(\d{1,2}[\s-]+[A-Za-z]{3,9}\.?[\s-]+(?:\d{4}|['’]\d{2})|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4})/i;

/** A browser's own print header and footer: "Page title https://…" and "1 of 5 09/12/2026, 22:47". */
const PRINT_FOOTER =
  /^\d+\s+of\s+\d+\s+\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?:\s*[AP]M)?$/i;
const PRINT_HEADER = /^.{0,100}\shttps?:\/\/\S+$/;

const mean = (values: number[]) =>
  values.reduce((sum, v) => sum + v, 0) / values.length;
const round = (n: number, places: number) => Number(n.toFixed(places));

const number = (s: string) => {
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

const COMPONENT_EXCLUDE =
  /^(net\s*content|content|total|quantity|amount|product|sample|lot|batch|purity|identity|label|claimed|declared|expected|assay\s*sensitivity)\b/i;

/** "Tirzepatide 30mg" → 30; null when the name prints no single amount. */
export function labelMassFromName(name: string): number | null {
  const all = [...name.matchAll(/(\d+(?:[.,]\d+)?)\s*mg\b/gi)];
  if (all.length !== 1) return null;
  return number(all[0]![1]!);
}

/** The compound's name without its printed strength: "Tirzepatide 30mg" → "Tirzepatide". */
export function cleanCompoundName(name: string): string {
  const cleaned = name
    .replace(/\(?\s*\d+(?:[.,]\d+)?\s*mg\s*\)?/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || name.trim();
}

/** "Testotide 5.40 mg; 5.46 mg; 5.43 mg." → each reading; several are replicate vials. */
function readings(rest: string, unit: 'mg' | '%'): number[] {
  const pattern =
    unit === 'mg' ? /(\d+(?:[.,]\d+)?)\s*mg\b/gi : /(\d+(?:[.,]\d+)?)\s*%/gi;
  return [...rest.matchAll(pattern)]
    .map((m) => number(m[1]!))
    .filter((n): n is number => n !== null);
}

const nameKey = (name: string) =>
  cleanCompoundName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/**
 * The amount a blend's sample name claims for one of its parts: "Alpha 10mg / Beta 5mg", or the
 * names first and the amounts after in the same order, "Alpha/Beta 10mg/5mg". Null when the name
 * does not say which amount is which.
 */
export function blendLabelMass(
  product: string | null,
  name: string
): number | null {
  const wanted = nameKey(name);
  if (!product || !wanted) return null;
  const zipped =
    /^(\D+?)\s*((?:\d+(?:[.,]\d+)?\s*(?:mg)?\s*[/+]\s*)+\d+(?:[.,]\d+)?\s*mg)\b/i.exec(
      product
    );
  if (!zipped) {
    // Every part has to print its own amount, or one total could be taken for a part's.
    const parts = product.split(/\s*(?:[/+&,;]|\band\b)\s*/i);
    const masses = parts.map(labelMassFromName);
    if (parts.length < 2 || masses.includes(null)) return null;
    const at = parts.findIndex(
      (part) =>
        nameKey(part.split(/\(?\s*\d+(?:[.,]\d+)?\s*mg\b/i)[0]!) === wanted
    );
    return at < 0 ? null : masses[at]!;
  }
  const names = zipped[1]!.split(/\s*[/+&]\s*/);
  const masses = [...zipped[2]!.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) =>
    number(m[0])
  );
  if (names.length !== masses.length) return null;
  const at = names.findIndex((n) => nameKey(n) === wanted);
  return at < 0 ? null : (masses[at] ?? null);
}

/** A result per kilo or per litre is a contaminant or a concentration, not a vial's content. */
const PER_AMOUNT = /^\d+(?:[.,]\d+)?\s*mg\s*\/\s*(?:kg|g|m?l)\b/i;
const METAL_NAME = /^(?:As|Cd|Pb|Hg|Arsenic|Cadmium|Lead|Mercury)$/i;

/**
 * A result row's amounts, without a strength printed before them: in "Alpha 10mg 10.12 mg" the
 * 10 mg is what the vial claims. Replicates are printed to the same precision or with a separator.
 */
function splitStrength(rest: string): {
  strength: number | null;
  rest: string;
} {
  const m = /^(\d+)(?:[.,](\d+))?\s*mg\s*\)?\s+(?=\d+[.,](\d+)\s*mg\b)/i.exec(
    rest
  );
  if (!m || (m[2]?.length ?? 0) >= m[3]!.length)
    return { strength: null, rest };
  return {
    strength: number(m[2] ? `${m[1]}.${m[2]}` : m[1]!),
    rest: rest.slice(m[0].length),
  };
}

/** Heavy metals as a lab prints them, one row each: "Pb not detected.", "Hg: 0.02 ppm". */
const METAL_ROW =
  /^(As|Cd|Pb|Hg|Arsenic|Cadmium|Lead|Mercury)\s*:?\s+((?:not\s+detected|n\.?d\.?|<?\s*\d[^,;]*?)\.?)$/i;

export function readCoaText(text: string): MedicationCoaDraft {
  const warnings: string[] = [];
  const allRows = text
    .split('\n')
    // Icon-font glyphs (a web page's menu button, say) sit in the private use area: not text.
    .map((row) =>
      row
        .replace(/[\uE000-\uF8FF]/g, '')
        .replace(/ /g, ' ')
        .trim()
    )
    .filter(Boolean);
  // A browser's print header and footer are not the report. The footer ("1 of 5 <date>, <time>")
  // marks a printout; a "<title> <address>" row is its header only then, or when it repeats.
  const printed = allRows.some((row) => PRINT_FOOTER.test(row));
  const headerRows = allRows.filter(
    (row) =>
      PRINT_FOOTER.test(row) ||
      (PRINT_HEADER.test(row) &&
        (printed || allRows.indexOf(row) !== allRows.lastIndexOf(row)))
  );
  const rows = allRows.filter((row) => !headerRows.includes(row));
  const body = rows.join('\n');
  const draft: MedicationCoaDraft = {
    lab: null,
    report_code: null,
    batch_code: null,
    product_name: null,
    tested_date: null,
    reported_date: null,
    identity: null,
    endotoxin: null,
    verify_url: null,
    notes: null,
    source: null,
    components: [],
    warnings,
  };
  if (rows.length === 0) {
    // A printout of the lab's web page keeps the report as a picture, but its header still
    // names the page: the lab, and for Janoshik the task number in the address.
    const header = headerRows.join('\n');
    const lab = LABS.find((l) => l.test.test(header));
    if (lab) draft.lab = lab.lab.name;
    const task = /janoshik\.com\/tests\/(\d{3,})/i.exec(header);
    if (task) draft.report_code = `Task #${task[1]}`;
    warnings.push(
      headerRows.length > 0
        ? 'This PDF is a printout of a web page with the report as a picture, so only ' +
            (lab ? 'the lab and report number' : 'the page header') +
            ' could be read. Type the figures in from the report.'
        : 'This file has no text to read (it may be a scan or photo). Type the figures in from the report.'
    );
    return draft;
  }

  const found = LABS.find((l) => l.test.test(text));
  const lab: Lab = found?.lab ?? { name: '', usDates: false, tried: false };
  draft.lab = found ? lab.name : null;

  draft.report_code =
    field(rows, /\bsearch\s*code\s*:/i) ??
    (() => {
      const task = /\btask\s*(?:#|no\.?|number)?\s*[:#]?\s*#?\s*(\d{3,})/i.exec(
        body
      );
      return task ? `Task #${task[1]}` : null;
    })() ??
    field(rows, /\b(?:report|certificate|coa)\s*(?:#|no\.?|number)\s*:?/i) ??
    field(rows, /\baccession\s*#?\s*:/i);
  draft.batch_code =
    field(rows, /\b(?:lot|batch)(?:\s*(?:#|no\.?|number|code))?\s*:/i) ??
    rowStart(
      rows,
      /^(?:lot|batch)(?:\s*(?:#|no\.?|number|code))?\s*>?\s+(\S.*)$/i
    );
  draft.product_name =
    field(rows, /\bproduct\s*(?:name)?\s*:/i) ??
    field(rows, /\bsample(?:\s*name)?\s*:/i) ??
    rowStart(
      rows,
      /^sample\s*>?\s+(\S.*)$/i,
      /^(?:received|description|name\b|>)/i
    );

  const dateFrom = (labels: RegExp, loose: RegExp): string | null => {
    const raw = field(rows, labels) ?? loose.exec(body)?.[1] ?? null;
    if (!raw) return null;
    const read = readCoaDate(raw, lab.usDates);
    if (read.ambiguous)
      warnings.push(
        `"${raw}" could be day-first or month-first, so it was left for you to fill in.`
      );
    return read.day;
  };
  draft.tested_date = dateFrom(
    /\b(?:sample\s*)?received(?:\s*date)?\s*:|\bdate\s*received\s*:|\btest(?:ed|ing)?\s*date\s*:/i,
    RECEIVED_AFTER
  );
  draft.reported_date = dateFrom(
    /\breported(?:\s*on)?\s*:|\breport\s*date\s*:|\banalysis\s*(?:conducted|date)\s*:|\bdate\s*of\s*(?:report|issue)\s*:/i,
    ANALYSED_AFTER
  );

  draft.identity = field(rows, /\bidentity\s*:/i);
  if (!draft.identity) {
    const m = /\bidentity\s*\([^)]*\)\s+(.+)$/im.exec(body);
    if (m) draft.identity = m[1]!.trim();
  }

  // A result row: a figure or a pass/fail. "Endotoxin analysis" under the tests asked for is not.
  const endotoxinRows = rows.filter(
    (row) =>
      /endotoxin/i.test(row) &&
      !/^method\s*:/i.test(row) &&
      /\d|\b(?:pass|fail)/i.test(row.replace(/assay\s*sensitivity\s*:.*$/i, ''))
  );
  if (endotoxinRows.length > 0) {
    const sensitivity = /assay\s*sensitivity\s*:\s*([^\s].*)$/i.exec(
      endotoxinRows[0]!
    )?.[1];
    const results = endotoxinRows.map((row) =>
      row
        .replace(/\s*assay\s*sensitivity\s*:.*$/i, '')
        .replace(/^endotoxins?\s*:?\s*/i, '')
        .replace(/\.$/, '')
        .trim()
    );
    const joined = results.filter(Boolean).join('; ');
    draft.endotoxin =
      (joined + (sensitivity ? ` (${sensitivity.trim()})` : '')).slice(
        0,
        300
      ) || null;
  }

  const metals = rows
    .map((row) => METAL_ROW.exec(row))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => `${m[1]} ${m[2]!.replace(/\.$/, '')}`);
  if (metals.length > 0)
    draft.notes = `Heavy metals: ${metals.join('; ')}.`.slice(0, 2000);

  // A cut-off address ("…/tests/123456-Testotide_5mg...") would not open, so it is not used.
  const url = /https?:\/\/[^\s"'<>]*(?:verif|check|authentic)[^\s"'<>]*/i.exec(
    body
  );
  if (url && !/(?:\.\.\.|…)$/.test(url[0]))
    draft.verify_url = url[0].replace(/[).,;]+$/, '');
  const key =
    /verification\s*(?:key|code)\s*:?\s*([A-Z0-9-]{4,})/i.exec(body) ??
    /unique\s*key\s*\n\s*([A-Z0-9-]{6,})\s*$/im.exec(body);
  if (key && !draft.verify_url)
    warnings.push(
      `The report gives verification key ${key[1]}: check it on the lab's own site.`
    );

  // Purity: the analytical row first ("Purity (HPLC-UV) 99.64%"), then any "Purity: 99.6%". A
  // row with several ("99.10%; 99.30%") is one reading per vial tested.
  const purityRows = [
    ...body.matchAll(
      /\bpurity\b[^%\n]{0,30}?(\d{1,3}(?:[.,]\d+)?\s*%[^\n]*)/gi
    ),
  ]
    .map((m) => readings(m[1]!, '%').filter((n) => n >= 0 && n <= 100))
    .filter((list) => list.length > 0);
  const purityReadings =
    purityRows.length > 0 ? purityRows[purityRows.length - 1]! : [];
  const purity =
    purityReadings.length > 0 ? round(mean(purityReadings), 3) : null;
  const distinctPurities = new Set(purityRows.map((list) => mean(list)));

  // "Compound 10.21 mg" rows: one is the product; several are a blend, one component each.
  const componentRows: {
    name: string;
    mg: number[];
    strength: number | null;
  }[] = [];
  for (const row of rows) {
    const m =
      /^([A-Za-z][A-Za-z0-9 \-+/()]{1,60}?)\s*[:\s]\s*(\d+(?:[.,]\d+)?\s*mg\b.*)$/i.exec(
        row
      );
    if (!m || COMPONENT_EXCLUDE.test(m[1]!.trim())) continue;
    const name = m[1]!.trim();
    if (METAL_NAME.test(name) || PER_AMOUNT.test(m[2]!)) continue;
    const { strength, rest } = splitStrength(m[2]!);
    const mg = readings(rest, 'mg');
    if (mg.length === 0) continue;
    if (!componentRows.some((c) => c.name.toLowerCase() === name.toLowerCase()))
      componentRows.push({ name, mg, strength });
  }

  const net =
    /\bnet\s*content\s*:?\s*(\d+(?:[.,]\d+)?)\s*mg\b/i.exec(body) ??
    /\b(?:content|quantity|amount)\s*:?\s*(\d+(?:[.,]\d+)?)\s*mg\b/i.exec(body);
  const product = draft.product_name;
  const measured = (mg: number[]) => round(mean(mg), 3);
  const replicateNote = (name: string, mg: number[]) => {
    if (mg.length > 1)
      warnings.push(
        `${mg.length} vials of ${name} were tested (${mg.join(', ')} mg): each reading is shown, and the average is saved with the readings in the notes.`
      );
  };

  if (componentRows.length >= 2) {
    draft.components = componentRows.slice(0, 10).map((c) => {
      replicateNote(c.name, c.mg);
      return {
        name: cleanCompoundName(c.name),
        label_mg:
          c.strength ??
          labelMassFromName(c.name) ??
          blendLabelMass(product, c.name),
        measured_mg: measured(c.mg),
        purity_pct: distinctPurities.size === 1 ? purity : null,
        measured_readings: c.mg.length > 1 ? c.mg : [],
        purity_readings: [],
      };
    });
    if (distinctPurities.size === 1)
      warnings.push(
        'One purity was printed for the blend; it is shown against each part.'
      );
  } else if (componentRows.length === 1 || net || purity !== null || product) {
    const row = componentRows[0];
    if (row && !net) replicateNote(row.name, row.mg);
    if (row && net && row.mg.length > 1)
      warnings.push(
        `${row.mg.length} readings of ${row.name} were printed (${row.mg.join(', ')} mg). The net content the report gives is used.`
      );
    draft.components = [
      {
        name: row
          ? cleanCompoundName(row.name)
          : product
            ? cleanCompoundName(product)
            : 'Compound',
        label_mg:
          row?.strength ??
          (row ? labelMassFromName(row.name) : null) ??
          (product ? labelMassFromName(product) : null),
        measured_mg: net ? number(net[1]!) : row ? measured(row.mg) : null,
        purity_pct: purity,
        measured_readings: !net && row && row.mg.length > 1 ? row.mg : [],
        purity_readings: purityReadings.length > 1 ? purityReadings : [],
      },
    ];
  }
  if (purityReadings.length > 1)
    warnings.push(
      `Purity was read on ${purityReadings.length} vials (${purityReadings.join('%, ')}%): each reading is shown, and the average is saved.`
    );

  draft.source = 'pdf';
  if (!found)
    warnings.push(
      'The lab was not recognised, so this was read on a best guess. Check every figure.'
    );
  else if (!lab.tried)
    warnings.push(
      `Sparky has not read a ${lab.name} PDF before, so this was read on a best guess. Check every figure.`
    );
  if (draft.components.length === 0 && !draft.endotoxin && metals.length === 0)
    warnings.push(
      'No measured amount or purity was found. Type them in from the report.'
    );
  return draft;
}
