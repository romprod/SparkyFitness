import express, { type RequestHandler } from 'express';
import { z } from 'zod';
import {
  medicationCoaCreateSchema,
  medicationCoaReadDocumentSchema,
  medicationCoaUpdateSchema,
  medicationKitCreateSchema,
  medicationKitsFromPurchasesSchema,
  medicationKitUpdateSchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import { demoGuard } from '../../middleware/demoGuardMiddleware.js';
import { resolveIsAdmin } from '../../utils/adminCheck.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import * as kits from '../../models/medicationKitRepository.js';
import {
  readCoaDocument,
  removeCoa,
} from '../../services/medicationCoaService.js';

/**
 * Kits (a box of vials of one medicine, usually one invoice line) and certificates of analysis.
 * Owner only, like invoices: a kit shows its invoice, and nobody acting for someone else gets in.
 */
export const requireKitOwner: RequestHandler = (req, res, next) => {
  const owner = req.authenticatedUserId || req.originalUserId || req.userId;
  const targets: unknown[] = [
    req.userId,
    req.originalUserId,
    req.headers['x-on-behalf-of-user-id'],
    req.query.userId,
    req.query.targetUserId,
    req.body?.user_id,
    req.body?.targetUserId,
  ];
  const foreign = (value: unknown): boolean =>
    Array.isArray(value)
      ? value.some(foreign)
      : typeof value === 'string' && value.length > 0 && value !== owner;
  if (!owner || targets.some(foreign)) {
    res
      .status(403)
      .json({ error: 'Kits and COAs are private to their owner.' });
    return;
  }
  next();
};

const router = express.Router();
router.use(authenticate);
router.use(requireKitOwner);

const idParams = z.object({ id: z.string().uuid() });
const linkParams = z.object({
  id: z.string().uuid(),
  coaId: z.string().uuid(),
});
const medicationQuery = z.object({
  medication_id: z.string().uuid().optional(),
});
const candidatesQuery = z.object({ medication_id: z.string().uuid() });

const invalid = (res: express.Response, error: { flatten: () => unknown }) =>
  res.status(400).json({ error: 'Invalid request', details: error.flatten() });
const owner = (req: express.Request) => req.userId;
const actor = (req: express.Request) => req.authenticatedUserId || req.userId;

// ------------------------------------------------------------------ COAs

/**
 * @openapi
 * /v2/medication-kits/coas:
 *   get:
 *     summary: List certificates of analysis, newest report first
 *     tags: [Medications]
 *     parameters:
 *       - { in: query, name: medication_id, schema: { type: string, format: uuid } }
 */
router.get('/coas', async (req, res, next) => {
  try {
    const query = medicationQuery.safeParse(req.query);
    if (!query.success) return void invalid(res, query.error);
    res.json({
      coas: await kits.listCoas(
        owner(req),
        query.data.medication_id,
        actor(req)
      ),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/coas/read-document:
 *   post:
 *     summary: Read a stored COA PDF into a draft to check; nothing is saved
 *     description: Upload the file first to /v2/health-documents (kind coa), then send its id.
 *     tags: [Medications]
 */
export const coaReadLimiter = createUserRateLimiter(20, 10 * 60 * 1000);

router.post('/coas/read-document', async (req, res, next) => {
  try {
    const body = medicationCoaReadDocumentSchema.safeParse(req.body ?? {});
    if (!body.success) return void invalid(res, body.error);
    // A picture is read by the owner's AI provider, so reads are kept modest, as lab scans are.
    const retryAfter = coaReadLimiter.hit(owner(req));
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return void res
        .status(429)
        .json({ error: 'Too many COA reads. Try again shortly.' });
    }
    const draft = await readCoaDocument(
      owner(req),
      body.data.document_id,
      actor(req),
      await resolveIsAdmin(req.user, req.authenticatedUserId)
    );
    if (!draft) return void res.status(404).json({ error: 'File not found' });
    res.json({ draft });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/coas:
 *   post:
 *     summary: Save a COA with its figures, link it to kits and tie its stored original to it
 *     tags: [Medications]
 */
router.post('/coas', demoGuard, async (req, res, next) => {
  try {
    const body = medicationCoaCreateSchema.safeParse(req.body ?? {});
    if (!body.success) return void invalid(res, body.error);
    res
      .status(201)
      .json({ coa: await kits.createCoa(owner(req), body.data, actor(req)) });
  } catch (error) {
    next(error);
  }
});

router.get('/coas/:id', async (req, res, next) => {
  try {
    const params = idParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    const coa = await kits.getCoa(owner(req), params.data.id, actor(req));
    if (!coa) return void res.status(404).json({ error: 'COA not found' });
    res.json({ coa });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/coas/{id}:
 *   put:
 *     summary: Replace a COA's details and figures (its kit links and files are kept)
 *     tags: [Medications]
 */
router.put('/coas/:id', demoGuard, async (req, res, next) => {
  try {
    const params = idParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    const body = medicationCoaUpdateSchema.safeParse(req.body ?? {});
    if (!body.success) return void invalid(res, body.error);
    const coa = await kits.updateCoa(
      owner(req),
      params.data.id,
      body.data,
      actor(req)
    );
    if (!coa) return void res.status(404).json({ error: 'COA not found' });
    res.json({ coa });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/coas/{id}/documents:
 *   post:
 *     summary: Attach a stored file to a COA that is already saved
 *     tags: [Medications]
 */
router.post('/coas/:id/documents', demoGuard, async (req, res, next) => {
  try {
    const params = idParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    const body = medicationCoaReadDocumentSchema.safeParse(req.body ?? {});
    if (!body.success) return void invalid(res, body.error);
    const coa = await kits.attachCoaDocument(
      owner(req),
      params.data.id,
      body.data.document_id,
      actor(req)
    );
    if (!coa) return void res.status(404).json({ error: 'COA not found' });
    res.json({ coa });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/coas/{id}:
 *   delete:
 *     summary: Delete a COA and its stored files; kits and vials are kept
 *     tags: [Medications]
 */
router.delete('/coas/:id', demoGuard, async (req, res, next) => {
  try {
    const params = idParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    if (!(await removeCoa(owner(req), params.data.id, actor(req))))
      return void res.status(404).json({ error: 'COA not found' });
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

// ------------------------------------------------------------------ kits

/**
 * @openapi
 * /v2/medication-kits:
 *   get:
 *     summary: List kits, and invoice lines whose vials are not in a kit yet
 *     tags: [Medications]
 */
router.get('/', async (req, res, next) => {
  try {
    res.json(await kits.listKits(owner(req), actor(req)));
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/candidates:
 *   get:
 *     summary: A medicine's vials and pens, with the kit each is in now
 *     tags: [Medications]
 */
router.get('/candidates', async (req, res, next) => {
  try {
    const query = candidatesQuery.safeParse(req.query);
    if (!query.success) return void invalid(res, query.error);
    res.json({
      vials: await kits.listKitCandidates(
        owner(req),
        query.data.medication_id,
        actor(req)
      ),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/from-purchases:
 *   post:
 *     summary: Make one kit per invoice line named, from its vials not in a kit yet
 *     tags: [Medications]
 */
router.post('/from-purchases', demoGuard, async (req, res, next) => {
  try {
    const body = medicationKitsFromPurchasesSchema.safeParse(req.body ?? {});
    if (!body.success) return void invalid(res, body.error);
    res.status(201).json({
      kits: await kits.createKitsFromPurchases(
        owner(req),
        body.data.purchase_item_ids,
        actor(req)
      ),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits:
 *   post:
 *     summary: Make a kit from vials of one medicine
 *     tags: [Medications]
 */
router.post('/', demoGuard, async (req, res, next) => {
  try {
    const body = medicationKitCreateSchema.safeParse(req.body ?? {});
    if (!body.success) return void invalid(res, body.error);
    res
      .status(201)
      .json({ kit: await kits.createKit(owner(req), body.data, actor(req)) });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/{id}:
 *   get:
 *     summary: One kit with its vials, invoice and COAs (the page a kit's QR code opens)
 *     tags: [Medications]
 */
router.get('/:id', async (req, res, next) => {
  try {
    const params = idParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    const kit = await kits.getKit(owner(req), params.data.id, actor(req));
    if (!kit) return void res.status(404).json({ error: 'Kit not found' });
    res.json({ kit });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/{id}:
 *   put:
 *     summary: Replace a kit's details and its list of vials (its medicine never changes)
 *     tags: [Medications]
 */
router.put('/:id', demoGuard, async (req, res, next) => {
  try {
    const params = idParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    const body = medicationKitUpdateSchema.safeParse(req.body ?? {});
    if (!body.success) return void invalid(res, body.error);
    const kit = await kits.updateKit(
      owner(req),
      params.data.id,
      body.data,
      actor(req)
    );
    if (!kit) return void res.status(404).json({ error: 'Kit not found' });
    res.json({ kit });
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/{id}:
 *   delete:
 *     summary: Delete a kit; its vials, COAs and invoice are kept
 *     tags: [Medications]
 */
router.delete('/:id', demoGuard, async (req, res, next) => {
  try {
    const params = idParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    if (!(await kits.deleteKit(owner(req), params.data.id, actor(req))))
      return void res.status(404).json({ error: 'Kit not found' });
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

/**
 * @openapi
 * /v2/medication-kits/{id}/coas/{coaId}:
 *   put:
 *     summary: Link an existing COA to a kit (another kit of the same batch, say)
 *     tags: [Medications]
 */
router.put('/:id/coas/:coaId', demoGuard, async (req, res, next) => {
  try {
    const params = linkParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    if (
      !(await kits.linkKitCoa(
        owner(req),
        params.data.id,
        params.data.coaId,
        actor(req)
      ))
    )
      return void res.status(404).json({ error: 'Kit or COA not found' });
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

router.delete('/:id/coas/:coaId', demoGuard, async (req, res, next) => {
  try {
    const params = linkParams.safeParse(req.params);
    if (!params.success) return void invalid(res, params.error);
    await kits.unlinkKitCoa(
      owner(req),
      params.data.id,
      params.data.coaId,
      actor(req)
    );
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

export default router;
