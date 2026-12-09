import { beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';

const mocks = vi.hoisted(() => ({
  getActiveVisionAiServiceSetting: vi.fn(),
  getAiServiceSettingForBackend: vi.fn(),
  dispatchAiRequest: vi.fn(),
}));
vi.mock('../models/chatRepository.js', () => ({
  default: {
    getActiveVisionAiServiceSetting: mocks.getActiveVisionAiServiceSetting,
    getAiServiceSettingForBackend: mocks.getAiServiceSettingForBackend,
  },
}));
vi.mock('../ai/providerDispatch.js', () => ({
  dispatchAiRequest: mocks.dispatchAiRequest,
}));
vi.mock('../utils/outboundUrlPolicy.js', () => ({
  resolveAiNetworkPolicy: async () => ({}),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { normalizeCoaImage, readCoaImage } from '../services/coaImageScan.js';

const owner = '00000000-0000-4000-a000-000000000001';

// What a vision model returns for a made-up report, figures loosely typed as models write them.
const modelJson = {
  lab: 'Janoshik Analytical',
  report_code: '#123456',
  batch_code: 'TST5-0042',
  product_name: 'Testotide 5mg - TST5-0042',
  sample_received: '2026-11-05',
  reported: "09 NOV '26",
  identity: null,
  endotoxin: null,
  heavy_metals: null,
  verification_key: 'ABCDEF123456',
  verify_url: 'https://verify.janoshik.com/tests/123456-Testotide...',
  compounds: [
    {
      name: 'Testotide',
      label_mg: '5',
      measured_mg: ['5.40', 5.46, '5,43 mg'],
      purity_pct: [99.1, '99.3%', 99.2],
    },
    { name: '', measured_mg: [1] },
  ],
};

describe('normalizeCoaImage', () => {
  it('averages the vials tested and keeps each reading', () => {
    const draft = normalizeCoaImage(modelJson);
    expect(draft).toMatchObject({
      lab: 'Janoshik Analytical',
      report_code: 'Task #123456',
      batch_code: 'TST5-0042',
      tested_date: '2026-11-05',
      reported_date: '2026-11-09',
      // A cut-off address would not open.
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
    expect(said).toMatch(/Read from the picture by your AI service/);
    expect(said).toMatch(/verification key ABCDEF123456/);
    expect(said).toMatch(/more than one vial/);
  });

  it('keeps endotoxin and heavy metals, and refuses figures out of range', () => {
    const draft = normalizeCoaImage({
      endotoxin: '0.512 EU/Vial',
      heavy_metals: 'As not detected; Pb not detected.',
      compounds: [{ name: 'X', purity_pct: [140], measured_mg: [-2] }],
    });
    expect(draft.endotoxin).toBe('0.512 EU/Vial');
    expect(draft.notes).toBe('Heavy metals: As not detected; Pb not detected.');
    expect(draft.components[0]).toMatchObject({
      measured_mg: null,
      purity_pct: null,
    });
  });

  it('gives an empty draft that says so when nothing came back', () => {
    const draft = normalizeCoaImage('not json');
    expect(draft.components).toEqual([]);
    expect(draft.warnings.join(' ')).toMatch(/No results were found/);
  });
});

describe('readCoaImage', () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
  });

  const png = () =>
    sharp({
      create: { width: 40, height: 60, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();

  it('says an AI service is needed when there is none, and sends nothing', async () => {
    mocks.getActiveVisionAiServiceSetting.mockResolvedValue(null);
    const read = await readCoaImage(owner, await png(), 'image/png');
    expect(read).toEqual({
      ok: false,
      message: expect.stringMatching(/needs an AI service that can see images/),
    });
    expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();
  });

  it('sends the picture as a bounded JPEG and shapes the answer', async () => {
    mocks.getActiveVisionAiServiceSetting.mockResolvedValue({ id: 's1' });
    mocks.getAiServiceSettingForBackend.mockResolvedValue({
      service_type: 'openai',
      api_key: 'test-key',
      model_name: 'vision-model',
      custom_url: null,
    });
    mocks.dispatchAiRequest.mockResolvedValue({ ok: true, json: modelJson });
    const read = await readCoaImage(owner, await png(), 'image/png');
    expect(read.ok && read.draft.report_code).toBe('Task #123456');
    const sent = mocks.dispatchAiRequest.mock.calls[0]![0];
    expect(sent.images).toEqual([
      { base64: expect.any(String), mimeType: 'image/jpeg' },
    ]);
    expect(sent.parseJson).toBe(true);
  });

  it('refuses a file that is not a picture without calling the provider', async () => {
    mocks.getActiveVisionAiServiceSetting.mockResolvedValue({ id: 's1' });
    mocks.getAiServiceSettingForBackend.mockResolvedValue({
      service_type: 'openai',
    });
    const read = await readCoaImage(
      owner,
      new TextEncoder().encode('not an image'),
      'image/png'
    );
    expect(read).toMatchObject({ ok: false });
    expect(mocks.dispatchAiRequest).not.toHaveBeenCalled();
  });

  it('says so when the provider fails', async () => {
    mocks.getActiveVisionAiServiceSetting.mockResolvedValue({ id: 's1' });
    mocks.getAiServiceSettingForBackend.mockResolvedValue({
      service_type: 'openai',
    });
    mocks.dispatchAiRequest.mockResolvedValue({
      ok: false,
      category: 'network',
      detail: 'down',
    });
    const read = await readCoaImage(owner, await png(), 'image/png');
    expect(read).toEqual({
      ok: false,
      message: expect.stringMatching(/could not read the picture/),
    });
  });
});
