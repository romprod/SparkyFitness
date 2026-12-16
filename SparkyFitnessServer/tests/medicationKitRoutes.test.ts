import express from 'express';
// @ts-expect-error no declarations installed in workspace.
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const owner = '00000000-0000-4000-a000-000000000001';
const other = '00000000-0000-4000-a000-000000000002';
const kitId = '00000000-0000-4000-a000-0000000000b1';
const coaId = '00000000-0000-4000-a000-0000000000c1';
const medId = '00000000-0000-4000-a000-0000000000d1';
const penId = '00000000-0000-4000-a000-0000000000e1';
const docId = '00000000-0000-4000-a000-0000000000f1';

const mocks = vi.hoisted(() => ({
  listKits: vi.fn(),
  getKit: vi.fn(),
  listKitCandidates: vi.fn(),
  createKit: vi.fn(),
  updateKit: vi.fn(),
  deleteKit: vi.fn(),
  createKitsFromPurchases: vi.fn(),
  listCoas: vi.fn(),
  getCoa: vi.fn(),
  createCoa: vi.fn(),
  updateCoa: vi.fn(),
  attachCoaDocument: vi.fn(),
  linkKitCoa: vi.fn(),
  unlinkKitCoa: vi.fn(),
  readCoaDocument: vi.fn(),
  removeCoa: vi.fn(),
}));
vi.mock('../models/medicationKitRepository.js', () => ({
  listKits: mocks.listKits,
  getKit: mocks.getKit,
  listKitCandidates: mocks.listKitCandidates,
  createKit: mocks.createKit,
  updateKit: mocks.updateKit,
  deleteKit: mocks.deleteKit,
  createKitsFromPurchases: mocks.createKitsFromPurchases,
  listCoas: mocks.listCoas,
  getCoa: mocks.getCoa,
  createCoa: mocks.createCoa,
  updateCoa: mocks.updateCoa,
  attachCoaDocument: mocks.attachCoaDocument,
  linkKitCoa: mocks.linkKitCoa,
  unlinkKitCoa: mocks.unlinkKitCoa,
}));
vi.mock('../services/medicationCoaService.js', () => ({
  readCoaDocument: mocks.readCoaDocument,
  removeCoa: mocks.removeCoa,
}));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdmin: async () => false,
}));
vi.mock('../middleware/demoGuardMiddleware.js', () => ({
  demoGuard: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (req.headers['x-test-auth'] === 'missing') {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    req.authenticatedUserId = owner;
    req.userId = String(req.headers['x-test-target'] ?? owner);
    next();
  },
}));
import router from '../routes/v2/medicationKitRoutes.js';

const app = express();
app.use(express.json());
app.use('/api/v2/medication-kits', router);
const path = '/api/v2/medication-kits';

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
});

describe('medication kit routes', () => {
  it('needs a signed-in owner and refuses anyone acting for another person', async () => {
    expect(
      (await request(app).get(path).set('x-test-auth', 'missing')).status
    ).toBe(401);
    const res = await request(app).get(path).set('x-test-target', other);
    expect(res.status).toBe(403);
    const header = await request(app)
      .get(path)
      .set('x-on-behalf-of-user-id', other);
    expect(header.status).toBe(403);
    expect(mocks.listKits).not.toHaveBeenCalled();
  });

  it('lists kits and lines still to sort, for the owner', async () => {
    mocks.listKits.mockResolvedValue({ kits: [], unkitted_lines: [] });
    const res = await request(app).get(path);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ kits: [], unkitted_lines: [] });
    expect(mocks.listKits).toHaveBeenCalledWith(owner, owner);
  });

  it('answers 404 for a kit that is not there and 400 for a bad id', async () => {
    mocks.getKit.mockResolvedValue(null);
    expect((await request(app).get(`${path}/${kitId}`)).status).toBe(404);
    expect((await request(app).get(`${path}/not-a-uuid`)).status).toBe(400);
  });

  it('validates a new kit before saving it', async () => {
    const bad = await request(app)
      .post(path)
      .send({
        medication_id: medId,
        label: ' ',
        vials: [{ pen_id: penId }, { pen_id: penId }],
      });
    expect(bad.status).toBe(400);
    expect(mocks.createKit).not.toHaveBeenCalled();
    mocks.createKit.mockResolvedValue({ id: kitId });
    const ok = await request(app)
      .post(path)
      .send({
        medication_id: medId,
        label: 'Retatrutide 20mg kit',
        batch_code: 'RT20-1101',
        vials: [{ pen_id: penId, position: 1 }],
      });
    expect(ok.status).toBe(201);
    expect(mocks.createKit).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        label: 'Retatrutide 20mg kit',
        batch_code: 'RT20-1101',
        vendor: null,
        purchase_item_id: null,
        vials: [{ pen_id: penId, position: 1 }],
      }),
      owner
    );
  });

  it('makes kits from invoice lines', async () => {
    mocks.createKitsFromPurchases.mockResolvedValue([]);
    expect(
      (
        await request(app)
          .post(`${path}/from-purchases`)
          .send({ purchase_item_ids: [] })
      ).status
    ).toBe(400);
    const res = await request(app)
      .post(`${path}/from-purchases`)
      .send({ purchase_item_ids: [penId] });
    expect(res.status).toBe(201);
    expect(mocks.createKitsFromPurchases).toHaveBeenCalledWith(
      owner,
      [penId],
      owner
    );
  });

  it('reads a stored COA into a draft, 404 when the file is not there', async () => {
    mocks.readCoaDocument.mockResolvedValue(null);
    expect(
      (
        await request(app)
          .post(`${path}/coas/read-document`)
          .send({ document_id: docId })
      ).status
    ).toBe(404);
    mocks.readCoaDocument.mockResolvedValue({ components: [], warnings: [] });
    const res = await request(app)
      .post(`${path}/coas/read-document`)
      .send({ document_id: docId });
    expect(res.status).toBe(200);
    expect(res.body.draft).toEqual({ components: [], warnings: [] });
    expect(mocks.readCoaDocument).toHaveBeenLastCalledWith(
      owner,
      docId,
      owner,
      false
    );
  });

  it('limits how often COAs are read, as a picture goes to the AI provider', async () => {
    mocks.readCoaDocument.mockResolvedValue({ components: [], warnings: [] });
    const { coaReadLimiter } =
      await import('../routes/v2/medicationKitRoutes.js');
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1)
      statuses.push(
        (
          await request(app)
            .post(`${path}/coas/read-document`)
            .set('x-test-auth', 'limit')
            .send({ document_id: docId })
        ).status
      );
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    expect(coaReadLimiter.hit(owner)).toBeGreaterThan(0);
  });

  it('checks COA figures and links before saving', async () => {
    const bad = await request(app)
      .post(`${path}/coas`)
      .send({
        verify_url: 'javascript:alert(1)',
        components: [{ name: 'Retatrutide', purity_pct: 120 }],
      });
    expect(bad.status).toBe(400);
    mocks.createCoa.mockResolvedValue({ id: coaId });
    const ok = await request(app)
      .post(`${path}/coas`)
      .send({
        lab: 'Freedom Diagnostics',
        verify_url: 'https://lab.example/verify/1',
        components: [
          {
            name: 'Retatrutide',
            label_mg: 20,
            measured_mg: 21.2,
            purity_pct: 99.6,
          },
        ],
        kit_ids: [kitId],
        document_id: docId,
        source: 'pdf',
      });
    expect(ok.status).toBe(201);
    expect(mocks.createCoa).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        lab: 'Freedom Diagnostics',
        kit_ids: [kitId],
        document_id: docId,
        source: 'pdf',
        components: [
          {
            name: 'Retatrutide',
            label_mg: 20,
            measured_mg: 21.2,
            purity_pct: 99.6,
          },
        ],
      }),
      owner
    );
  });

  it('deletes a COA, 404 when it was not there', async () => {
    mocks.removeCoa.mockResolvedValue(false);
    expect((await request(app).delete(`${path}/coas/${coaId}`)).status).toBe(
      404
    );
    mocks.removeCoa.mockResolvedValue(true);
    expect((await request(app).delete(`${path}/coas/${coaId}`)).status).toBe(
      204
    );
  });

  it('links and unlinks a COA on a kit', async () => {
    mocks.linkKitCoa.mockResolvedValue(false);
    expect(
      (await request(app).put(`${path}/${kitId}/coas/${coaId}`)).status
    ).toBe(404);
    mocks.linkKitCoa.mockResolvedValue(true);
    expect(
      (await request(app).put(`${path}/${kitId}/coas/${coaId}`)).status
    ).toBe(204);
    mocks.unlinkKitCoa.mockResolvedValue(undefined);
    expect(
      (await request(app).delete(`${path}/${kitId}/coas/${coaId}`)).status
    ).toBe(204);
  });
});

describe('attaching a file to a saved COA', () => {
  const attach = () => {
    const app = express();
    app.use(express.json());
    app.use('/kits', router);
    return request(app).post(`/kits/coas/${coaId}/documents`);
  };

  it('ties the owner’s file to the COA', async () => {
    mocks.attachCoaDocument.mockResolvedValue({ id: coaId });
    const res = await attach().send({ document_id: docId });
    expect(res.status).toBe(200);
    expect(mocks.attachCoaDocument).toHaveBeenCalledWith(
      owner,
      coaId,
      docId,
      owner
    );
  });

  it('answers 404 for a COA that is not theirs and 400 without a file', async () => {
    mocks.attachCoaDocument.mockResolvedValue(null);
    expect((await attach().send({ document_id: docId })).status).toBe(404);
    expect((await attach().send({})).status).toBe(400);
  });
});
