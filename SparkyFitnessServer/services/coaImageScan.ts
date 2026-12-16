import sharp from 'sharp';
import type { MedicationCoaDraft } from '@workspace/shared';
import chatRepository from '../models/chatRepository.js';
import { log } from '../config/logging.js';
import {
  dispatchAiRequest,
  type ProviderConfig,
} from '../ai/providerDispatch.js';
import { resolveAiNetworkPolicy } from '../utils/outboundUrlPolicy.js';
import { blendLabelMass, readCoaDate } from './coaReport.js';

/**
 * Reads a certificate of analysis from a picture: a photo, a screenshot, or the report image
 * inside a PDF printout of the lab's web page. The owner's own vision AI service reads it, as it
 * reads lab reports and supplement labels; nothing is saved until they have checked the draft.
 */

const COA_IMAGE_PROMPT =
  'This picture is a certificate of analysis: a lab test report on a peptide or injectable sample. ' +
  'Return a JSON object with these fields, each as printed on the report: ' +
  'lab (string, the testing lab), report_code (string, the task, report or certificate number), ' +
  'batch_code (string, the batch or lot), product_name (string, the sample as printed), ' +
  'sample_received (the date the sample was received, as YYYY-MM-DD), ' +
  'reported (the date the analysis was conducted or reported, as YYYY-MM-DD), ' +
  'identity (string, the identity result; null if not tested), ' +
  'endotoxin (string, the endotoxin result with its unit; null if not tested), ' +
  'heavy_metals (string, each metal and its result, e.g. "As not detected; Pb 0.02 ppm"; null if not tested), ' +
  "verification_key (string, a key or code for checking the report on the lab's site), " +
  'verify_url (string, a full web address for checking this report, only if printed in full), ' +
  'compounds (array, one entry per compound whose amount or purity was measured, in the order printed). ' +
  'Each compound has name (string, without any amount), ' +
  'label_mg (number, the amount the sample claims to hold, read from its name, e.g. 10 for "Cagrilintide 10mg"; null if none), ' +
  'measured_mg (array of numbers, every amount in mg measured for it, one per vial tested), ' +
  'purity_pct (array of numbers, every purity percentage printed for it). ' +
  'When one purity row covers a blend, give it to each compound. ' +
  'Use null or an empty array for anything not printed; never estimate a figure. Return only the JSON object.';

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
/** Refused before decoding: no report needs more, and a bigger "photo" may be a decompression bomb. */
const MAX_PIXELS = 50_000_000;
/** Sent at most this long a side: enough for a report's small print, small enough to send. */
const SEND_EDGE = 2000;

export type CoaImageRead =
  { ok: true; draft: MedicationCoaDraft } | { ok: false; message: string };

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== ''
    ? value.trim().slice(0, max)
    : null;

/** A number the model wrote as a string ("10,71", "99.6%") is read, not rejected. */
function amount(value: unknown, max: number): number | null {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value.replace(/[%\s]|mg/gi, '').replace(',', '.'))
        : Number.NaN;
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

const list = (value: unknown, max: number): number[] =>
  (Array.isArray(value)
    ? value
    : value === null || value === undefined
      ? []
      : [value]
  )
    .map((v) => amount(v, max))
    .filter((n): n is number => n !== null)
    .slice(0, 20);

const mean = (values: number[]) =>
  Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(3));

const day = (value: unknown): string | null => {
  const raw = text(value, 40);
  return raw ? readCoaDate(raw, false).day : null;
};

/** Shapes the model's JSON into a draft. Every figure stays editable and the draft says how it was read. */
export function normalizeCoaImage(raw: unknown): MedicationCoaDraft {
  const source =
    typeof raw === 'object' && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const warnings: string[] = [];
  const lab = text(source.lab, 120);
  let reportCode = text(source.report_code, 100);
  // Janoshik prints "Task Number #123456"; the text reader calls it "Task #123456" too.
  if (
    reportCode &&
    lab &&
    /janoshik/i.test(lab) &&
    /^#?\s*\d{3,}$/.test(reportCode)
  )
    reportCode = `Task #${reportCode.replace(/\D/g, '')}`;
  const url = text(source.verify_url, 500);
  const verifyUrl =
    url && /^https?:\/\/\S+$/i.test(url) && !/(?:\.\.\.|…)$/.test(url)
      ? url
      : null;
  const key = text(source.verification_key, 60);
  if (key && !verifyUrl)
    warnings.push(
      `The report gives verification key ${key}: check it on the lab's own site.`
    );
  const metals = text(source.heavy_metals, 1900);

  const components = (Array.isArray(source.compounds) ? source.compounds : [])
    .flatMap((row: unknown) => {
      if (typeof row !== 'object' || row === null) return [];
      const c = row as Record<string, unknown>;
      const name = text(c.name, 120);
      if (!name) return [];
      const measured = list(c.measured_mg, 100000);
      const purity = list(c.purity_pct, 100);
      return [
        {
          name,
          label_mg:
            amount(c.label_mg, 100000) ||
            blendLabelMass(text(source.product_name, 200), name),
          measured_mg: measured.length > 0 ? mean(measured) : null,
          purity_pct: purity.length > 0 ? mean(purity) : null,
          measured_readings: measured.length > 1 ? measured : [],
          purity_readings: purity.length > 1 ? purity : [],
        },
      ];
    })
    .slice(0, 10);
  for (const c of components)
    if (c.measured_readings.length > 1 || c.purity_readings.length > 1)
      warnings.push(
        `${c.name} was tested on more than one vial: each reading is shown, and the average is saved with the readings in the notes.`
      );

  const draft: MedicationCoaDraft = {
    lab,
    report_code: reportCode,
    batch_code: text(source.batch_code, 100),
    product_name: text(source.product_name, 200),
    tested_date: day(source.sample_received),
    reported_date: day(source.reported),
    identity: text(source.identity, 200),
    endotoxin: text(source.endotoxin, 300),
    verify_url: verifyUrl,
    notes: metals ? `Heavy metals: ${metals.replace(/\.$/, '')}.` : null,
    source: 'picture',
    components,
    warnings,
  };
  warnings.unshift(
    'Read from the picture by your AI service. Check every figure against the report before saving.'
  );
  if (components.length === 0 && !draft.endotoxin && !draft.notes)
    warnings.push(
      'No results were found in the picture. Type them in from the report.'
    );
  return draft;
}

/** Bounds the picture and re-encodes it, so only a modest, well-formed image is ever sent. */
async function prepare(bytes: Uint8Array): Promise<string | null> {
  try {
    const image = sharp(Buffer.from(bytes), { limitInputPixels: MAX_PIXELS });
    const out = await image
      .rotate()
      .resize({
        width: SEND_EDGE,
        height: SEND_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 90 })
      .toBuffer();
    return out.toString('base64');
  } catch {
    return null;
  }
}

export async function readCoaImage(
  owner: string,
  bytes: Uint8Array,
  mime: string,
  actorIsAdmin = false
): Promise<CoaImageRead> {
  if (!ALLOWED.has(mime))
    return {
      ok: false,
      message:
        'This picture cannot be read. Type the figures in from the report.',
    };
  const setting = await chatRepository.getActiveVisionAiServiceSetting(owner);
  const aiService = setting
    ? await chatRepository.getAiServiceSettingForBackend(setting.id, owner)
    : null;
  if (!aiService)
    return {
      ok: false,
      message:
        'Reading a picture needs an AI service that can see images (Settings, AI). Type the figures in from the report; the file is kept with the COA.',
    };
  const base64 = await prepare(bytes);
  if (!base64)
    return {
      ok: false,
      message:
        'This picture could not be opened, or it is too large. Type the figures in from the report.',
    };

  const provider: ProviderConfig = {
    service_type: aiService.service_type,
    api_key: aiService.api_key ?? undefined,
    model_name: aiService.model_name ?? undefined,
    custom_url: aiService.custom_url ?? undefined,
  };
  const result = await dispatchAiRequest({
    provider,
    networkPolicy: await resolveAiNetworkPolicy(aiService, actorIsAdmin),
    prompt: COA_IMAGE_PROMPT,
    images: [{ base64, mimeType: 'image/jpeg' }],
    parseJson: true,
  });
  if (!result.ok) {
    log(
      result.category === 'refused' || result.category === 'no_content'
        ? 'warn'
        : 'error',
      `COA picture read: ${provider.service_type} failed for user ${owner} (${result.category}): ${result.detail}`
    );
    return {
      ok: false,
      message:
        'Your AI service could not read the picture. Type the figures in from the report.',
    };
  }
  return { ok: true, draft: normalizeCoaImage(result.json) };
}
