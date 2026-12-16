import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  medicationCoaCreateSchema,
  medicationKitCreateSchema,
  medicationKitUpdateSchema,
} from '@workspace/shared';
import { getSystemClient, endPool } from '../db/poolManager.js';
import * as kits from '../models/medicationKitRepository.js';

// Opt-in: run against one isolated, migrated database, under the app role so row security applies.
describe.runIf(process.env.MEDICATION_KITS_INTEGRATION === '1')(
  'medication kits and COAs PostgreSQL',
  () => {
    const owner = randomUUID();
    const other = randomUUID();
    let medication = '';
    let otherMedication = '';
    let foreignMedication = '';
    let lineId = '';
    let documentId = '';
    let foreignDocumentId = '';
    const vials: string[] = [];
    let spareVial = '';
    const admin = async <T>(fn: (c: PoolClient) => Promise<T>) => {
      const c = await getSystemClient();
      try {
        return await fn(c);
      } finally {
        c.release();
      }
    };
    const one = async (c: PoolClient, text: string, params: unknown[]) =>
      String(((await c.query(text, params)).rows[0] as { id: string }).id);

    beforeAll(async () => {
      expect(process.env.SPARKY_FITNESS_DB_NAME).toMatch(/test/);
      await admin(async (c) => {
        for (const id of [owner, other])
          await c.query(
            'INSERT INTO public."user"(id,email,email_verified) VALUES($1,$2,true)',
            [id, `synthetic-kit-${id}@example.test`]
          );
        medication = await one(
          c,
          "INSERT INTO medications(user_id,name,type_id) VALUES($1,'Synthetic peptide','injection') RETURNING id",
          [owner]
        );
        otherMedication = await one(
          c,
          "INSERT INTO medications(user_id,name,type_id) VALUES($1,'Synthetic second peptide','injection') RETURNING id",
          [owner]
        );
        foreignMedication = await one(
          c,
          "INSERT INTO medications(user_id,name,type_id) VALUES($1,'Someone else''s','injection') RETURNING id",
          [other]
        );
        const purchase = await one(
          c,
          "INSERT INTO medication_purchases(user_id,vendor,ordered_date,received_date,currency) VALUES($1,'Synthetic vendor','2026-11-13','2026-11-20','GBP') RETURNING id",
          [owner]
        );
        lineId = await one(
          c,
          "INSERT INTO medication_purchase_items(user_id,purchase_id,kind,medication_id,description,quantity,unit_cost,sort_index) VALUES($1,$2,'medication',$3,'Synthetic 10mg SYN10-0001 x 1',3,10,0) RETURNING id",
          [owner, purchase, medication]
        );
        for (const n of [7, 2, 5]) {
          const pen = await one(
            c,
            "INSERT INTO medication_pens(user_id,medication_id,kind,status,label_mass_mg,lot_number) VALUES($1,$2,'vial','sealed',10,$3) RETURNING id",
            [owner, medication, `Synthetic #${n}`]
          );
          vials.push(pen);
          await c.query(
            'INSERT INTO medication_purchase_vials(pen_id,user_id,purchase_item_id) VALUES($1,$2,$3)',
            [pen, owner, lineId]
          );
        }
        spareVial = await one(
          c,
          "INSERT INTO medication_pens(user_id,medication_id,kind,status,label_mass_mg) VALUES($1,$2,'vial','sealed',10) RETURNING id",
          [owner, medication]
        );
        documentId = await one(
          c,
          `INSERT INTO health_documents(user_id,kind,original_name,mime,size_bytes,sha256,file_path)
           VALUES($1,'coa','coa.pdf','application/pdf',10,$2,'uploads/health-documents/x/coa.pdf') RETURNING id`,
          [owner, 'a'.repeat(64)]
        );
        foreignDocumentId = await one(
          c,
          `INSERT INTO health_documents(user_id,kind,original_name,mime,size_bytes,sha256,file_path)
           VALUES($1,'coa','coa.pdf','application/pdf',10,$2,'uploads/health-documents/y/coa.pdf') RETURNING id`,
          [other, 'b'.repeat(64)]
        );
      });
    });

    afterAll(async () => {
      await admin((c) =>
        c.query('DELETE FROM public."user" WHERE id=ANY($1::uuid[])', [
          [owner, other],
        ])
      );
      await endPool();
    });

    let kitId = '';
    let coaId = '';

    it('lists the invoice line as waiting, then makes a kit from it numbered by lot', async () => {
      const before = await kits.listKits(owner, owner);
      expect(before.kits).toEqual([]);
      expect(before.unkitted_lines).toEqual([
        expect.objectContaining({
          purchase_item_id: lineId,
          medication_name: 'Synthetic peptide',
          vial_count: 3,
          vendor: 'Synthetic vendor',
          ordered_date: '2026-11-13',
        }),
      ]);
      const [made] = await kits.createKitsFromPurchases(owner, [lineId], owner);
      expect(made).toMatchObject({
        label: 'Synthetic 10mg SYN10-0001 x 1',
        vendor: 'Synthetic vendor',
        received_date: '2026-11-20',
        vial_count: 3,
        status_counts: { sealed: 3 },
        coa_status: 'none',
        purchase: expect.objectContaining({ purchase_item_id: lineId }),
      });
      kitId = made!.id;
      const detail = await kits.getKit(owner, kitId, owner);
      expect(detail!.vials.map((v) => v.position)).toEqual([2, 5, 7]);
      // Nothing left to make: a second run makes no kit and the line is no longer waiting.
      expect(
        await kits.createKitsFromPurchases(owner, [lineId], owner)
      ).toEqual([]);
      expect((await kits.listKits(owner, owner)).unkitted_lines).toEqual([]);
    });

    it('keeps a vial in one kit, of the kit’s own medicine', async () => {
      const input = medicationKitCreateSchema.parse({
        medication_id: medication,
        label: 'Second box',
        vials: [{ pen_id: vials[0] }],
      });
      await expect(kits.createKit(owner, input, owner)).rejects.toMatchObject({
        statusCode: 409,
      });
      const wrongMedicine = medicationKitCreateSchema.parse({
        medication_id: otherMedication,
        label: 'Wrong medicine',
        vials: [{ pen_id: spareVial }],
      });
      await expect(
        kits.createKit(owner, wrongMedicine, owner)
      ).rejects.toMatchObject({ statusCode: 400 });
      const foreign = medicationKitCreateSchema.parse({
        medication_id: foreignMedication,
        label: 'Not mine',
      });
      await expect(kits.createKit(owner, foreign, owner)).rejects.toMatchObject(
        { statusCode: 400 }
      );
    });

    it('edits a kit: details, a vial added, numbers unique', async () => {
      const update = medicationKitUpdateSchema.parse({
        label: 'Synthetic kit',
        batch_code: 'SYN10-0001',
        purchase_item_id: lineId,
        vials: [
          { pen_id: vials[0], position: 7 },
          { pen_id: vials[1], position: 2 },
          { pen_id: vials[2], position: 5 },
          { pen_id: spareVial, position: 8 },
        ],
      });
      const kit = await kits.updateKit(owner, kitId, update, owner);
      expect(kit).toMatchObject({
        label: 'Synthetic kit',
        batch_code: 'SYN10-0001',
        vial_count: 4,
      });
      const candidates = await kits.listKitCandidates(owner, medication, owner);
      expect(candidates).toHaveLength(4);
      expect(candidates.every((v) => v.kit_id === kitId)).toBe(true);
    });

    it('saves a COA with its figures, ties its file and flags an over-label batch', async () => {
      const input = medicationCoaCreateSchema.parse({
        medication_id: medication,
        lab: 'Synthetic Lab',
        report_code: 'SYN-1',
        batch_code: 'SYN10-0001',
        tested_date: '2026-11-25',
        reported_date: '2026-11-27',
        endotoxin: 'Replicate 1: Pass',
        source: 'pdf',
        components: [
          {
            name: 'Synthetic peptide',
            label_mg: 10,
            measured_mg: 12.5,
            purity_pct: 99.5,
          },
        ],
        kit_ids: [kitId],
        document_id: documentId,
      });
      const coa = await kits.createCoa(owner, input, owner);
      coaId = coa.id;
      expect(coa).toMatchObject({
        medication_name: 'Synthetic peptide',
        reported_date: '2026-11-27',
        kit_ids: [kitId],
        documents: [expect.objectContaining({ id: documentId })],
        components: [
          expect.objectContaining({ label_mg: 10, measured_mg: 12.5 }),
        ],
      });
      const kit = await kits.getKit(owner, kitId, owner);
      expect(kit).toMatchObject({ coa_count: 1, coa_status: 'attention' });
      // The same file cannot be tied twice.
      await expect(
        kits.createCoa(owner, { ...input, kit_ids: [] }, owner)
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('replaces a COA’s figures on edit and reads fine within tolerance', async () => {
      const coa = await kits.updateCoa(
        owner,
        coaId,
        medicationCoaCreateSchema.parse({
          medication_id: medication,
          lab: 'Synthetic Lab',
          components: [
            { name: 'Synthetic peptide', label_mg: 10, measured_mg: 10.4 },
          ],
        }),
        owner
      );
      expect(coa!.components).toHaveLength(1);
      expect(coa!.kit_ids).toEqual([kitId]);
      expect((await kits.getKit(owner, kitId, owner))!.coa_status).toBe('ok');
    });

    it('attaches only the owner’s own free file to a saved COA', async () => {
      await expect(
        kits.attachCoaDocument(owner, coaId, foreignDocumentId, owner)
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(
        kits.attachCoaDocument(owner, coaId, documentId, owner)
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(
        await kits.attachCoaDocument(other, coaId, foreignDocumentId, other)
      ).toBeNull();
    });

    it('shows another person nothing and refuses their files', async () => {
      expect(await kits.getKit(other, kitId, other)).toBeNull();
      expect((await kits.listKits(other, other)).kits).toEqual([]);
      expect(await kits.getCoa(other, coaId, other)).toBeNull();
      expect(await kits.linkKitCoa(other, kitId, coaId, other)).toBe(false);
      await expect(
        kits.createCoa(
          owner,
          medicationCoaCreateSchema.parse({ document_id: foreignDocumentId }),
          owner
        )
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('unlinks and relinks, then deletes the COA with its file row', async () => {
      await kits.unlinkKitCoa(owner, kitId, coaId, owner);
      expect((await kits.getKit(owner, kitId, owner))!.coa_status).toBe('none');
      expect(await kits.linkKitCoa(owner, kitId, coaId, owner)).toBe(true);
      expect(await kits.linkKitCoa(owner, kitId, coaId, owner)).toBe(true);
      const paths = await kits.deleteCoa(owner, coaId, owner);
      expect(paths).toEqual(['uploads/health-documents/x/coa.pdf']);
      expect(await kits.deleteCoa(owner, coaId, owner)).toBeNull();
    });

    it('deletes a kit and keeps its vials', async () => {
      expect(await kits.deleteKit(owner, kitId, owner)).toBe(true);
      const left = await admin((c) =>
        c.query(
          'SELECT count(*)::int AS n FROM medication_pens WHERE id=ANY($1::uuid[])',
          [[...vials, spareVial]]
        )
      );
      expect((left.rows[0] as { n: number }).n).toBe(4);
      expect((await kits.listKits(owner, owner)).unkitted_lines).toHaveLength(
        1
      );
    });

    it('keeps the kit when its invoice line is deleted', async () => {
      const [again] = await kits.createKitsFromPurchases(
        owner,
        [lineId],
        owner
      );
      await admin((c) =>
        c.query('DELETE FROM medication_purchase_items WHERE id=$1', [lineId])
      );
      const kit = await kits.getKit(owner, again!.id, owner);
      expect(kit).toMatchObject({ purchase: null, vial_count: 3 });
    });
  }
);
