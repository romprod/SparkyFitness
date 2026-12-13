import fs from 'fs';
import { extractImages, getDocumentProxy } from 'unpdf';
import type { MedicationCoaDraft } from '@workspace/shared';
import { deleteCoa } from '../models/medicationKitRepository.js';
import { readCoaText } from './coaReport.js';
import { readCoaImage } from './coaImageScan.js';
import { readPdfRowText } from './pdfRowText.js';
import {
  discardHealthDocumentFile,
  openHealthDocument,
} from './healthDocumentService.js';

const empty = (warning: string): MedicationCoaDraft => ({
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
  warnings: [warning],
});

/** The largest picture on a PDF's first page: the report itself, in a printout of the lab's page. */
async function reportPicture(bytes: Uint8Array): Promise<Uint8Array | null> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    pdf = await getDocumentProxy(bytes);
    const images = await extractImages(pdf, 1, { format: 'png' });
    const largest = images
      .filter((img) => img.width >= 400 && img.height >= 400)
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return largest ? largest.data : null;
  } catch {
    return null;
  } finally {
    await pdf?.loadingTask.destroy().catch(() => undefined);
  }
}

/** Nothing but a header was read: the report is a picture. */
const readNothing = (draft: MedicationCoaDraft) =>
  draft.components.length === 0 && !draft.endotoxin && !draft.notes;

/**
 * Reads a stored original (uploaded first as a health document) into a COA draft. A PDF's text is
 * read here; a photo, or a PDF that holds the report only as a picture (a printout of the lab's
 * web page), is read by the owner's vision AI service when they have one. Null when the document
 * is not the owner's.
 */
export async function readCoaDocument(
  owner: string,
  documentId: string,
  actor?: string,
  actorIsAdmin = false
): Promise<MedicationCoaDraft | null> {
  const found = await openHealthDocument(owner, documentId, actor);
  if (!found) return null;
  const bytes = new Uint8Array(await fs.promises.readFile(found.absolute));
  if (found.mime !== 'application/pdf') {
    const read = await readCoaImage(owner, bytes, found.mime, actorIsAdmin);
    return read.ok ? read.draft : empty(read.message);
  }
  // pdf.js empties the array it is given, and the report picture is read from the same file below.
  const text = await readPdfRowText(bytes.slice());
  if (text.kind === 'too_many_pages')
    return empty(
      `This PDF has ${text.pages} pages, more than a COA. Type the figures in from the report.`
    );
  if (text.kind === 'unreadable')
    return empty(
      'This PDF could not be opened. Type the figures in from the report.'
    );
  const draft = readCoaText(text.text);
  if (!readNothing(draft)) return draft;

  const picture = await reportPicture(bytes);
  if (!picture) return draft;
  const read = await readCoaImage(owner, picture, 'image/png', actorIsAdmin);
  if (!read.ok)
    return { ...draft, warnings: [...draft.warnings, read.message] };
  // What the header gave (the lab, the task number) fills any gap the picture left.
  return {
    ...read.draft,
    lab: read.draft.lab ?? draft.lab,
    report_code: read.draft.report_code ?? draft.report_code,
  };
}

/** Deletes a COA and its stored originals, files included. False when there was no such COA. */
export async function removeCoa(
  owner: string,
  id: string,
  actor?: string
): Promise<boolean> {
  const paths = await deleteCoa(owner, id, actor);
  if (paths === null) return false;
  for (const filePath of paths) await discardHealthDocumentFile(filePath);
  return true;
}
