import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  openHealthDocument: vi.fn(),
  readCoaImage: vi.fn(),
}));
vi.mock('../services/healthDocumentService.js', () => ({
  openHealthDocument: mocks.openHealthDocument,
  discardHealthDocumentFile: vi.fn(),
}));
vi.mock('../services/coaImageScan.js', () => ({
  readCoaImage: mocks.readCoaImage,
}));
vi.mock('../models/medicationKitRepository.js', () => ({ deleteCoa: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { readCoaDocument } from '../services/medicationCoaService.js';

/** A one-page PDF with no text and a single 400 x 400 grey picture: a printout whose report is an image. */
function pictureOnlyPdf(): Buffer {
  const size = 400;
  const pixels = Buffer.alloc(size * size, 200);
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Buffer | string) => {
    const buf = typeof data === 'string' ? Buffer.from(data, 'latin1') : data;
    parts.push(buf);
    length += buf.length;
  };
  const object = (n: number, body: Buffer | string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    push(body);
    push('\nendobj\n');
  };
  push('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(
    3,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>'
  );
  const content = 'q 400 0 0 400 0 0 cm /Im0 Do Q';
  object(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  object(
    5,
    Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width ${size} /Height ${size} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`,
        'latin1'
      ),
      pixels,
      Buffer.from('\nendstream', 'latin1'),
    ])
  );
  const xref = length;
  push('xref\n0 6\n0000000000 65535 f \n');
  for (let n = 1; n <= 5; n++)
    push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-service-'));
const file = path.join(dir, 'printout.pdf');
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('readCoaDocument on a PDF whose report is a picture', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fs.writeFileSync(file, pictureOnlyPdf());
    mocks.openHealthDocument.mockResolvedValue({
      absolute: file,
      mime: 'application/pdf',
    });
  });

  it('still has the file after its text was read, so the picture is sent to the AI service', async () => {
    mocks.readCoaImage.mockResolvedValue({
      ok: true,
      draft: {
        lab: 'Janoshik Analytical',
        report_code: '#1',
        components: [],
        warnings: [],
      },
    });
    const draft = await readCoaDocument('owner', 'doc', 'actor', false);
    expect(mocks.readCoaImage).toHaveBeenCalledTimes(1);
    const [, picture, mime] = mocks.readCoaImage.mock.calls[0]!;
    expect((picture as Uint8Array).length).toBeGreaterThan(0);
    expect(mime).toBe('image/png');
    expect(draft?.lab).toBe('Janoshik Analytical');
  });

  it('says so when the AI service cannot read it, rather than silently giving up', async () => {
    mocks.readCoaImage.mockResolvedValue({
      ok: false,
      message: 'No vision AI service is set up.',
    });
    const draft = await readCoaDocument('owner', 'doc', 'actor', false);
    expect(draft?.warnings.join(' ')).toContain('No vision AI service');
  });
});
