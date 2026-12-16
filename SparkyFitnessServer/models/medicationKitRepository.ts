import type { PoolClient } from 'pg';
import {
  kitCoaStatus,
  MEDICATION_COA_SOURCES,
  type MedicationCoa,
  type MedicationCoaCreateInput,
  type MedicationCoaUpdateInput,
  type MedicationKitCandidate,
  type MedicationKitCreateInput,
  type MedicationKitDetail,
  type MedicationKitList,
  type MedicationKitSummary,
  type MedicationKitUpdateInput,
  type MedicationKitVial,
  type MedicationUnkittedLine,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';

/**
 * Kits (a box of vials of one medicine) and certificates of analysis. Owner only. Vials, invoices
 * and doses are only read here; the one write outside these tables is tying a stored original
 * (health_documents) to a COA.
 */
type Row = Record<string, unknown>;

const fail = (message: string, statusCode: number) =>
  Object.assign(new Error(message), { statusCode, status: statusCode });

const str = (v: unknown): string | null =>
  v === null || v === undefined ? null : String(v);
const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);
const iso = (v: unknown) => new Date(v as string | Date).toISOString();

async function withClient<T>(
  owner: string,
  actor: string | undefined,
  fn: (client: PoolClient) => Promise<T>,
  transaction = false
): Promise<T> {
  const client = await getClient(owner, actor);
  try {
    if (!transaction) return await fn(client);
    await client.query('BEGIN');
    try {
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  } finally {
    client.release();
  }
}

/** Database refusals the owner can fix, in words. */
function explain(error: unknown): never {
  const e = error as { code?: string; constraint?: string };
  if (e.code === '23505' && e.constraint === 'medication_kit_vials_position')
    throw fail('Two vials in this kit have the same number.', 409);
  if (e.code === '23505' && e.constraint === 'medication_kit_vials_pkey')
    throw fail('A vial is already in another kit.', 409);
  if (e.code === '23503')
    throw fail('A vial, kit or invoice line was not found.', 400);
  throw error;
}

// ---------------------------------------------------------------- COAs

const COA_COLUMNS = `c.id, c.medication_id, m.name AS medication_name, c.lab, c.report_code,
  c.batch_code, c.product_name, c.tested_date::text AS tested_date,
  c.reported_date::text AS reported_date, c.identity, c.endotoxin, c.verify_url, c.source,
  c.notes, c.created_at`;

/** The owner's COAs, newest report first; pass ids to load only those. */
async function loadCoas(
  client: PoolClient,
  owner: string,
  ids?: string[],
  medicationId?: string
): Promise<MedicationCoa[]> {
  const params: unknown[] = [owner];
  let where = 'c.user_id = $1';
  if (ids) {
    params.push(ids);
    where += ` AND c.id = ANY($${params.length}::uuid[])`;
  }
  if (medicationId) {
    params.push(medicationId);
    where += ` AND c.medication_id = $${params.length}`;
  }
  const { rows } = await client.query(
    `SELECT ${COA_COLUMNS} FROM medication_coas c
       LEFT JOIN medications m ON m.id = c.medication_id AND m.user_id = c.user_id
      WHERE ${where}
      ORDER BY COALESCE(c.reported_date, c.tested_date) DESC NULLS LAST, c.created_at DESC, c.id`,
    params
  );
  if (rows.length === 0) return [];
  const coaIds = (rows as Row[]).map((r) => String(r['id']));
  // One connection runs one query at a time.
  const components = await client.query(
    `SELECT id, coa_id, name, label_mg::float8 AS label_mg, measured_mg::float8 AS measured_mg,
            purity_pct::float8 AS purity_pct, sort_index
       FROM medication_coa_components WHERE user_id = $1 AND coa_id = ANY($2::uuid[])
      ORDER BY coa_id, sort_index`,
    [owner, coaIds]
  );
  const kits = await client.query(
    `SELECT kit_id, coa_id FROM medication_kit_coas
      WHERE user_id = $1 AND coa_id = ANY($2::uuid[]) ORDER BY created_at, kit_id`,
    [owner, coaIds]
  );
  const documents = await client.query(
    `SELECT id, medication_coa_id, original_name, mime, size_bytes FROM health_documents
      WHERE user_id = $1 AND medication_coa_id = ANY($2::uuid[]) ORDER BY created_at, id`,
    [owner, coaIds]
  );
  return (rows as Row[]).map((r) => {
    const id = String(r['id']);
    return {
      id,
      medication_id: str(r['medication_id']),
      medication_name: str(r['medication_name']),
      lab: str(r['lab']),
      report_code: str(r['report_code']),
      batch_code: str(r['batch_code']),
      product_name: str(r['product_name']),
      tested_date: str(r['tested_date']),
      reported_date: str(r['reported_date']),
      identity: str(r['identity']),
      endotoxin: str(r['endotoxin']),
      verify_url: str(r['verify_url']),
      source: MEDICATION_COA_SOURCES.find((v) => v === r['source']) ?? 'manual',
      notes: str(r['notes']),
      components: (components.rows as Row[])
        .filter((c) => String(c['coa_id']) === id)
        .map((c) => ({
          id: String(c['id']),
          name: String(c['name']),
          label_mg: num(c['label_mg']),
          measured_mg: num(c['measured_mg']),
          purity_pct: num(c['purity_pct']),
          sort_index: Number(c['sort_index']),
        })),
      kit_ids: (kits.rows as Row[])
        .filter((k) => String(k['coa_id']) === id)
        .map((k) => String(k['kit_id'])),
      documents: (documents.rows as Row[])
        .filter((d) => String(d['medication_coa_id']) === id)
        .map((d) => ({
          id: String(d['id']),
          original_name: String(d['original_name']),
          mime: String(d['mime']),
          size_bytes: Number(d['size_bytes']),
        })),
      created_at: iso(r['created_at']),
    };
  });
}

async function assertMedication(
  client: PoolClient,
  owner: string,
  medicationId: string | null
) {
  if (!medicationId) return;
  const found = await client.query(
    'SELECT 1 FROM medications WHERE id = $1 AND user_id = $2',
    [medicationId, owner]
  );
  if (!found.rowCount) throw fail('That medicine was not found.', 400);
}

async function assertKits(client: PoolClient, owner: string, kitIds: string[]) {
  if (kitIds.length === 0) return;
  const { rows } = await client.query(
    'SELECT count(*)::int AS n FROM medication_kits WHERE user_id = $1 AND id = ANY($2::uuid[])',
    [owner, kitIds]
  );
  if (Number((rows[0] as Row)['n']) !== new Set(kitIds).size)
    throw fail('A kit was not found.', 400);
}

async function writeComponents(
  client: PoolClient,
  owner: string,
  coaId: string,
  components: MedicationCoaCreateInput['components']
) {
  await client.query(
    'DELETE FROM medication_coa_components WHERE user_id = $1 AND coa_id = $2',
    [owner, coaId]
  );
  for (const [index, c] of components.entries()) {
    await client.query(
      `INSERT INTO medication_coa_components
         (user_id, coa_id, name, label_mg, measured_mg, purity_pct, sort_index)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [owner, coaId, c.name, c.label_mg, c.measured_mg, c.purity_pct, index]
    );
  }
}

const coaValues = (input: MedicationCoaUpdateInput) => [
  input.medication_id,
  input.lab,
  input.report_code,
  input.batch_code,
  input.product_name,
  input.tested_date,
  input.reported_date,
  input.identity,
  input.endotoxin,
  input.verify_url,
  input.source,
  input.notes,
];

export async function listCoas(
  owner: string,
  medicationId: string | undefined,
  actor?: string
): Promise<MedicationCoa[]> {
  return withClient(owner, actor, (client) =>
    loadCoas(client, owner, undefined, medicationId)
  );
}

export async function getCoa(
  owner: string,
  id: string,
  actor?: string
): Promise<MedicationCoa | null> {
  return withClient(owner, actor, async (client) => {
    const [coa] = await loadCoas(client, owner, [id]);
    return coa ?? null;
  });
}

/**
 * Saves a COA with its figures, links it to the kits named and ties the stored original to it.
 * A document already tied to another record is refused rather than moved.
 */
export async function createCoa(
  owner: string,
  input: MedicationCoaCreateInput,
  actor?: string
): Promise<MedicationCoa> {
  return withClient(
    owner,
    actor,
    async (client) => {
      await assertMedication(client, owner, input.medication_id);
      await assertKits(client, owner, input.kit_ids);
      const { rows } = await client.query(
        `INSERT INTO medication_coas
           (user_id, medication_id, lab, report_code, batch_code, product_name, tested_date,
            reported_date, identity, endotoxin, verify_url, source, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [owner, ...coaValues(input)]
      );
      const id = String((rows[0] as Row)['id']);
      await writeComponents(client, owner, id, input.components);
      for (const kitId of new Set(input.kit_ids))
        await client.query(
          'INSERT INTO medication_kit_coas (kit_id, coa_id, user_id) VALUES ($1,$2,$3)',
          [kitId, id, owner]
        );
      if (input.document_id) {
        const tied = await client.query(
          `UPDATE health_documents SET kind = 'coa', medication_coa_id = $3
            WHERE id = $1 AND user_id = $2 AND body_comp_scan_id IS NULL
              AND metabolic_test_id IS NULL AND ecg_recording_id IS NULL
              AND medication_coa_id IS NULL`,
          [input.document_id, owner, id]
        );
        if (!tied.rowCount)
          throw fail(
            'That file was not found, or it already belongs to another record.',
            409
          );
      }
      const [coa] = await loadCoas(client, owner, [id]);
      return coa as MedicationCoa;
    },
    true
  );
}

export async function updateCoa(
  owner: string,
  id: string,
  input: MedicationCoaUpdateInput,
  actor?: string
): Promise<MedicationCoa | null> {
  return withClient(
    owner,
    actor,
    async (client) => {
      await assertMedication(client, owner, input.medication_id);
      const { rowCount } = await client.query(
        `UPDATE medication_coas SET medication_id = $3, lab = $4, report_code = $5,
            batch_code = $6, product_name = $7, tested_date = $8, reported_date = $9,
            identity = $10, endotoxin = $11, verify_url = $12, source = $13, notes = $14
          WHERE id = $1 AND user_id = $2`,
        [id, owner, ...coaValues(input)]
      );
      if (!rowCount) return null;
      await writeComponents(client, owner, id, input.components);
      const [coa] = await loadCoas(client, owner, [id]);
      return coa ?? null;
    },
    true
  );
}

/** Ties an already stored file to a saved COA as another original. Null when the COA is not the owner's. */
export async function attachCoaDocument(
  owner: string,
  id: string,
  documentId: string,
  actor?: string
): Promise<MedicationCoa | null> {
  return withClient(
    owner,
    actor,
    async (client) => {
      const found = await client.query(
        'SELECT 1 FROM medication_coas WHERE id = $1 AND user_id = $2',
        [id, owner]
      );
      if (!found.rowCount) return null;
      const tied = await client.query(
        `UPDATE health_documents SET kind = 'coa', medication_coa_id = $3
          WHERE id = $1 AND user_id = $2 AND body_comp_scan_id IS NULL
            AND metabolic_test_id IS NULL AND ecg_recording_id IS NULL
            AND medication_coa_id IS NULL`,
        [documentId, owner, id]
      );
      if (!tied.rowCount)
        throw fail(
          'That file was not found, or it already belongs to another record.',
          409
        );
      const [coa] = await loadCoas(client, owner, [id]);
      return coa ?? null;
    },
    true
  );
}

/**
 * Deletes a COA, its figures, its kit links and its stored originals' rows. Answers the files'
 * paths for the caller to remove once this has committed, or null when there was no such COA.
 */
export async function deleteCoa(
  owner: string,
  id: string,
  actor?: string
): Promise<string[] | null> {
  return withClient(
    owner,
    actor,
    async (client) => {
      const docs = await client.query(
        'DELETE FROM health_documents WHERE user_id = $1 AND medication_coa_id = $2 RETURNING file_path',
        [owner, id]
      );
      const gone = await client.query(
        'DELETE FROM medication_coas WHERE id = $1 AND user_id = $2',
        [id, owner]
      );
      if (!gone.rowCount) {
        // Nothing was this owner's: keep any document rows that matched (none can have).
        if (docs.rowCount) throw fail('That COA was not found.', 404);
        return null;
      }
      return (docs.rows as Row[]).map((r) => String(r['file_path']));
    },
    true
  );
}

/** Links a COA to a kit; linking twice is not an error. False when either is not the owner's. */
export async function linkKitCoa(
  owner: string,
  kitId: string,
  coaId: string,
  actor?: string
): Promise<boolean> {
  return withClient(owner, actor, async (client) => {
    const found = await client.query(
      `SELECT (SELECT count(*) FROM medication_kits WHERE id = $1 AND user_id = $3)
            + (SELECT count(*) FROM medication_coas WHERE id = $2 AND user_id = $3) AS n`,
      [kitId, coaId, owner]
    );
    if (Number((found.rows[0] as Row)['n']) !== 2) return false;
    await client.query(
      `INSERT INTO medication_kit_coas (kit_id, coa_id, user_id) VALUES ($1,$2,$3)
       ON CONFLICT (kit_id, coa_id) DO NOTHING`,
      [kitId, coaId, owner]
    );
    return true;
  });
}

export async function unlinkKitCoa(
  owner: string,
  kitId: string,
  coaId: string,
  actor?: string
): Promise<void> {
  await withClient(owner, actor, (client) =>
    client.query(
      'DELETE FROM medication_kit_coas WHERE kit_id = $1 AND coa_id = $2 AND user_id = $3',
      [kitId, coaId, owner]
    )
  );
}

// ---------------------------------------------------------------- kits

const KIT_SELECT = `SELECT k.id, k.medication_id, m.name AS medication_name, k.label, k.batch_code,
    k.vendor, k.received_date::text AS received_date, k.notes, k.created_at, k.purchase_item_id,
    i.purchase_id, i.description, pu.vendor AS purchase_vendor,
    pu.ordered_date::text AS ordered_date, pu.received_date::text AS purchase_received_date,
    (SELECT COALESCE(jsonb_object_agg(s.status, s.n), '{}'::jsonb) FROM (
       SELECT p.status, count(*)::int AS n FROM medication_kit_vials kv
         JOIN medication_pens p ON p.id = kv.pen_id AND p.user_id = kv.user_id
        WHERE kv.kit_id = k.id AND kv.user_id = k.user_id GROUP BY p.status) s) AS status_counts
  FROM medication_kits k
  JOIN medications m ON m.id = k.medication_id AND m.user_id = k.user_id
  LEFT JOIN medication_purchase_items i ON i.id = k.purchase_item_id AND i.user_id = k.user_id
  LEFT JOIN medication_purchases pu ON pu.id = i.purchase_id AND pu.user_id = i.user_id`;

async function loadKitSummaries(
  client: PoolClient,
  owner: string,
  ids?: string[]
): Promise<MedicationKitSummary[]> {
  const params: unknown[] = [owner];
  let where = 'k.user_id = $1';
  if (ids) {
    params.push(ids);
    where += ' AND k.id = ANY($2::uuid[])';
  }
  const { rows } = await client.query(
    `${KIT_SELECT} WHERE ${where}
      ORDER BY COALESCE(k.received_date, pu.received_date, pu.ordered_date) DESC NULLS LAST,
               k.created_at DESC, k.id`,
    params
  );
  if (rows.length === 0) return [];
  const kitIds = (rows as Row[]).map((r) => String(r['id']));
  const links = await client.query(
    'SELECT kit_id, coa_id FROM medication_kit_coas WHERE user_id = $1 AND kit_id = ANY($2::uuid[])',
    [owner, kitIds]
  );
  const coaIds = [
    ...new Set((links.rows as Row[]).map((l) => String(l['coa_id']))),
  ];
  const coas = coaIds.length > 0 ? await loadCoas(client, owner, coaIds) : [];
  return (rows as Row[]).map((r) => {
    const id = String(r['id']);
    const statusCounts = (r['status_counts'] ?? {}) as Record<string, number>;
    const linked = new Set(
      (links.rows as Row[])
        .filter((l) => String(l['kit_id']) === id)
        .map((l) => String(l['coa_id']))
    );
    const kitCoas = coas.filter((c) => linked.has(c.id));
    return {
      id,
      medication_id: String(r['medication_id']),
      medication_name: String(r['medication_name']),
      label: String(r['label']),
      batch_code: str(r['batch_code']),
      vendor: str(r['vendor']) ?? str(r['purchase_vendor']),
      received_date:
        str(r['received_date']) ?? str(r['purchase_received_date']),
      notes: str(r['notes']),
      purchase: r['purchase_id']
        ? {
            purchase_id: String(r['purchase_id']),
            purchase_item_id: String(r['purchase_item_id']),
            vendor: str(r['purchase_vendor']),
            ordered_date: String(r['ordered_date']),
            received_date: str(r['purchase_received_date']),
            description: String(r['description']),
          }
        : null,
      vial_count: Object.values(statusCounts).reduce((a, b) => a + b, 0),
      status_counts: statusCounts,
      coa_count: kitCoas.length,
      coa_status: kitCoaStatus(kitCoas, str(r['batch_code'])),
      created_at: iso(r['created_at']),
    };
  });
}

const VIAL_COLUMNS = `p.id AS pen_id, p.kind, p.label, p.status, p.lot_number,
  p.label_mass_mg::float8 AS label_mass_mg, p.expiry_date::text AS expiry_date,
  p.bud_date::text AS bud_date, p.opened_at::text AS opened_at`;

const vialView = (r: Row): MedicationKitVial => ({
  pen_id: String(r['pen_id']),
  position: num(r['position']),
  kind: String(r['kind']),
  label: str(r['label']),
  status: String(r['status']),
  lot_number: str(r['lot_number']),
  label_mass_mg: num(r['label_mass_mg']),
  expiry_date: str(r['expiry_date']),
  bud_date: str(r['bud_date']),
  opened_at: str(r['opened_at']),
});

async function loadKit(
  client: PoolClient,
  owner: string,
  id: string
): Promise<MedicationKitDetail | null> {
  const [summary] = await loadKitSummaries(client, owner, [id]);
  if (!summary) return null;
  const vials = await client.query(
    `SELECT ${VIAL_COLUMNS}, kv.position FROM medication_kit_vials kv
       JOIN medication_pens p ON p.id = kv.pen_id AND p.user_id = kv.user_id
      WHERE kv.user_id = $1 AND kv.kit_id = $2
      ORDER BY kv.position NULLS LAST, p.created_at, p.id`,
    [owner, id]
  );
  const links = await client.query(
    'SELECT coa_id FROM medication_kit_coas WHERE user_id = $1 AND kit_id = $2',
    [owner, id]
  );
  const coaIds = (links.rows as Row[]).map((l) => String(l['coa_id']));
  return {
    ...summary,
    vials: (vials.rows as Row[]).map(vialView),
    coas: coaIds.length > 0 ? await loadCoas(client, owner, coaIds) : [],
  };
}

async function loadUnkittedLines(
  client: PoolClient,
  owner: string
): Promise<MedicationUnkittedLine[]> {
  const { rows } = await client.query(
    `SELECT i.id AS purchase_item_id, i.medication_id, m.name AS medication_name, i.description,
            pu.vendor, pu.ordered_date::text AS ordered_date, count(v.pen_id)::int AS vial_count
       FROM medication_purchase_items i
       JOIN medication_purchases pu ON pu.id = i.purchase_id AND pu.user_id = i.user_id
       JOIN medications m ON m.id = i.medication_id AND m.user_id = i.user_id
       JOIN medication_purchase_vials v ON v.purchase_item_id = i.id AND v.user_id = i.user_id
      WHERE i.user_id = $1 AND i.kind = 'medication'
        AND NOT EXISTS (SELECT 1 FROM medication_kit_vials kv WHERE kv.pen_id = v.pen_id)
      GROUP BY i.id, i.medication_id, m.name, i.description, pu.vendor, pu.ordered_date
      ORDER BY pu.ordered_date DESC, i.sort_index`,
    [owner]
  );
  return (rows as Row[]).map((r) => ({
    purchase_item_id: String(r['purchase_item_id']),
    medication_id: String(r['medication_id']),
    medication_name: String(r['medication_name']),
    description: String(r['description']),
    vendor: str(r['vendor']),
    ordered_date: String(r['ordered_date']),
    vial_count: Number(r['vial_count']),
  }));
}

export async function listKits(
  owner: string,
  actor?: string
): Promise<MedicationKitList> {
  return withClient(owner, actor, async (client) => ({
    kits: await loadKitSummaries(client, owner),
    unkitted_lines: await loadUnkittedLines(client, owner),
  }));
}

export async function getKit(
  owner: string,
  id: string,
  actor?: string
): Promise<MedicationKitDetail | null> {
  return withClient(owner, actor, (client) => loadKit(client, owner, id));
}

/** The medicine's vials and pens, with the kit each is in now (if any). */
export async function listKitCandidates(
  owner: string,
  medicationId: string,
  actor?: string
): Promise<MedicationKitCandidate[]> {
  return withClient(owner, actor, async (client) => {
    const { rows } = await client.query(
      `SELECT ${VIAL_COLUMNS}, kv.position, kv.kit_id, v.purchase_item_id
         FROM medication_pens p
         LEFT JOIN medication_kit_vials kv ON kv.pen_id = p.id AND kv.user_id = p.user_id
         LEFT JOIN medication_purchase_vials v ON v.pen_id = p.id AND v.user_id = p.user_id
        WHERE p.user_id = $1 AND p.medication_id = $2
        ORDER BY p.created_at, p.id`,
      [owner, medicationId]
    );
    return (rows as Row[]).map((r) => ({
      ...vialView(r),
      kit_id: str(r['kit_id']),
      purchase_item_id: str(r['purchase_item_id']),
    }));
  });
}

/** Checks the vials are this medicine's and not in another kit, then writes them in. */
async function writeKitVials(
  client: PoolClient,
  owner: string,
  kitId: string,
  medicationId: string,
  vials: MedicationKitCreateInput['vials']
) {
  await client.query(
    'DELETE FROM medication_kit_vials WHERE user_id = $1 AND kit_id = $2',
    [owner, kitId]
  );
  if (vials.length === 0) return;
  const ids = vials.map((v) => v.pen_id);
  const { rows } = await client.query(
    `SELECT p.id, p.medication_id, kv.kit_id, k.label AS kit_label
       FROM medication_pens p
       LEFT JOIN medication_kit_vials kv ON kv.pen_id = p.id AND kv.user_id = p.user_id
       LEFT JOIN medication_kits k ON k.id = kv.kit_id AND k.user_id = kv.user_id
      WHERE p.user_id = $1 AND p.id = ANY($2::uuid[])`,
    [owner, ids]
  );
  const found = new Map((rows as Row[]).map((r) => [String(r['id']), r]));
  for (const id of ids) {
    const row = found.get(id);
    if (!row) throw fail('A vial was not found.', 400);
    if (String(row['medication_id']) !== medicationId)
      throw fail('Every vial in a kit must be the kit’s medicine.', 400);
    if (row['kit_id'])
      throw fail(
        `A vial is already in the kit "${String(row['kit_label'])}". Take it out of that kit first.`,
        409
      );
  }
  for (const v of vials)
    await client.query(
      `INSERT INTO medication_kit_vials (pen_id, user_id, medication_id, kit_id, position)
       VALUES ($1,$2,$3,$4,$5)`,
      [v.pen_id, owner, medicationId, kitId, v.position ?? null]
    );
}

async function assertPurchaseLine(
  client: PoolClient,
  owner: string,
  purchaseItemId: string | null,
  medicationId: string
) {
  if (!purchaseItemId) return;
  const { rows } = await client.query(
    `SELECT medication_id FROM medication_purchase_items
      WHERE id = $1 AND user_id = $2 AND kind = 'medication'`,
    [purchaseItemId, owner]
  );
  const row = rows[0] as Row | undefined;
  if (!row) throw fail('That invoice line was not found.', 400);
  if (str(row['medication_id']) !== medicationId)
    throw fail('That invoice line is for a different medicine.', 400);
}

export async function createKit(
  owner: string,
  input: MedicationKitCreateInput,
  actor?: string
): Promise<MedicationKitDetail> {
  return withClient(
    owner,
    actor,
    async (client) => {
      try {
        await assertMedication(client, owner, input.medication_id);
        await assertPurchaseLine(
          client,
          owner,
          input.purchase_item_id,
          input.medication_id
        );
        const { rows } = await client.query(
          `INSERT INTO medication_kits
             (user_id, medication_id, purchase_item_id, label, batch_code, vendor, received_date, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [
            owner,
            input.medication_id,
            input.purchase_item_id,
            input.label,
            input.batch_code,
            input.vendor,
            input.received_date,
            input.notes,
          ]
        );
        const id = String((rows[0] as Row)['id']);
        await writeKitVials(
          client,
          owner,
          id,
          input.medication_id,
          input.vials
        );
        return (await loadKit(client, owner, id)) as MedicationKitDetail;
      } catch (error) {
        explain(error);
      }
    },
    true
  );
}

export async function updateKit(
  owner: string,
  id: string,
  input: MedicationKitUpdateInput,
  actor?: string
): Promise<MedicationKitDetail | null> {
  return withClient(
    owner,
    actor,
    async (client) => {
      try {
        const current = await client.query(
          'SELECT medication_id FROM medication_kits WHERE id = $1 AND user_id = $2 FOR UPDATE',
          [id, owner]
        );
        const row = current.rows[0] as Row | undefined;
        if (!row) return null;
        const medicationId = String(row['medication_id']);
        await assertPurchaseLine(
          client,
          owner,
          input.purchase_item_id,
          medicationId
        );
        await client.query(
          `UPDATE medication_kits SET purchase_item_id = $3, label = $4, batch_code = $5,
              vendor = $6, received_date = $7, notes = $8
            WHERE id = $1 AND user_id = $2`,
          [
            id,
            owner,
            input.purchase_item_id,
            input.label,
            input.batch_code,
            input.vendor,
            input.received_date,
            input.notes,
          ]
        );
        await writeKitVials(client, owner, id, medicationId, input.vials);
        return loadKit(client, owner, id);
      } catch (error) {
        explain(error);
      }
    },
    true
  );
}

/** Deletes a kit. Its vials, COAs and invoice are kept; only the grouping goes. */
export async function deleteKit(
  owner: string,
  id: string,
  actor?: string
): Promise<boolean> {
  return withClient(owner, actor, async (client) => {
    const { rowCount } = await client.query(
      'DELETE FROM medication_kits WHERE id = $1 AND user_id = $2',
      [id, owner]
    );
    return Boolean(rowCount);
  });
}

/**
 * Vial numbers from lot labels like "Uther #4", when every vial has a different one; otherwise
 * the vials are numbered 1..n in the order they were added.
 */
export function numberVials(
  vials: { pen_id: string; lot_number: string | null }[]
): { pen_id: string; position: number }[] {
  const read = vials.map((v) => {
    const m = /#\s*(\d{1,3})\s*$/.exec(v.lot_number ?? '');
    return m ? Number(m[1]) : null;
  });
  const usable =
    read.every((n) => n !== null && n >= 1 && n <= 999) &&
    new Set(read).size === read.length;
  return vials.map((v, index) => ({
    pen_id: v.pen_id,
    position: usable ? (read[index] as number) : index + 1,
  }));
}

/**
 * One kit per invoice line named, holding that line's vials that are not in a kit yet. A line
 * with none left is skipped. The kit takes the line's description as its name and the invoice's
 * vendor and received date.
 */
export async function createKitsFromPurchases(
  owner: string,
  purchaseItemIds: string[],
  actor?: string
): Promise<MedicationKitSummary[]> {
  return withClient(
    owner,
    actor,
    async (client) => {
      const created: string[] = [];
      for (const itemId of new Set(purchaseItemIds)) {
        const line = await client.query(
          `SELECT i.id, i.medication_id, i.description, pu.vendor, pu.received_date::text AS received_date
             FROM medication_purchase_items i
             JOIN medication_purchases pu ON pu.id = i.purchase_id AND pu.user_id = i.user_id
            WHERE i.id = $1 AND i.user_id = $2 AND i.kind = 'medication'
              AND i.medication_id IS NOT NULL`,
          [itemId, owner]
        );
        const row = line.rows[0] as Row | undefined;
        if (!row) throw fail('An invoice line was not found.', 400);
        const vials = await client.query(
          `SELECT p.id AS pen_id, p.lot_number FROM medication_purchase_vials v
             JOIN medication_pens p ON p.id = v.pen_id AND p.user_id = v.user_id
            WHERE v.user_id = $1 AND v.purchase_item_id = $2
              AND NOT EXISTS (SELECT 1 FROM medication_kit_vials kv WHERE kv.pen_id = p.id)
            ORDER BY p.created_at, p.id`,
          [owner, itemId]
        );
        if (vials.rowCount === 0) continue;
        const label = String(row['description']).trim().slice(0, 120) || 'Kit';
        const { rows } = await client.query(
          `INSERT INTO medication_kits
             (user_id, medication_id, purchase_item_id, label, vendor, received_date)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [
            owner,
            row['medication_id'],
            itemId,
            label,
            str(row['vendor'])?.trim().slice(0, 120) || null,
            str(row['received_date']),
          ]
        );
        const kitId = String((rows[0] as Row)['id']);
        await writeKitVials(
          client,
          owner,
          kitId,
          String(row['medication_id']),
          numberVials(
            (vials.rows as Row[]).map((v) => ({
              pen_id: String(v['pen_id']),
              lot_number: str(v['lot_number']),
            }))
          )
        );
        created.push(kitId);
      }
      return created.length > 0 ? loadKitSummaries(client, owner, created) : [];
    },
    true
  );
}
