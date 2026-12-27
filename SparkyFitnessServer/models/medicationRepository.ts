import type { Medication, MedicationSchedule } from '@workspace/shared';
import type { PoolClient } from 'pg';
import {
  guardLegacyScheduleMutation,
  transitionCourseMedicationActivity,
} from './medicationCourseRepository.js';
import { lockLogMedication } from '../services/medicationCourseLogService.js';
import { getClient } from '../db/poolManager.js';
import type {
  CreateMedicationBody,
  UpdateMedicationBody,
  CreateScheduleBody,
  UpdateScheduleBody,
  MoveSchedulesBody,
  UpdateMedicationStockBody,
} from '../schemas/medicationSchemas.js';
import { findOwnRow, storedRowForTakenId } from './clientMintedRow.js';
import { roundStock, stockUnitsForDose } from '@workspace/shared';

// Column lists kept in one place so SELECTs stay consistent.
type MedicationRow = Medication;
type ScheduleRow = MedicationSchedule;

const MED_COLS = `id, user_id, name, display_name, type_id, route_id,
  strength_value, strength_unit, dose_amount, dose_unit, rxnorm_rxcui, ndc,
  prescriber, pharmacy, rx_number, reason_text, effectiveness_rating,
  color, icon, photo_path, is_active, is_quick, is_glp1, is_supplement, nutrients, notes,
  source, custom_fields, source_id, stock_quantity, stock_counted_at,
  stock_units_per_dose, low_stock_threshold, low_stock_days,
  created_at, updated_at`;

/** One medication read from a health store (Apple Health, iOS 26+). */
export interface SyncedMedicationInput {
  source: string;
  /** Provider-stable concept id; the sync key. */
  source_id: string;
  /** The health store's display text, used only when the row is created. */
  name: string;
  /** The person's nickname, used only when the row is created. */
  display_name: string | null;
  type_id: string | null;
  rxnorm_rxcui: string | null;
  /** False when the health store archived (stopped) the medication. */
  is_active: boolean;
  /** Whether the health store keeps a reminder schedule; times are never shared. */
  has_schedule: boolean;
  /**
   * True only for the placeholder a dose creates before its Medication record
   * arrives. The next full record may fill its missing metadata once; after
   * that the flag is cleared so a field the person cleared stays cleared.
   */
  is_fallback?: boolean;
}

export interface SyncedMedicationRow {
  id: string;
  name: string;
  display_name: string | null;
  is_supplement: boolean;
  nutrients: Record<string, number> | null;
  dose_amount: number | null;
  dose_unit: string | null;
  [key: string]: unknown;
}

const SCHEDULE_COLS = `id, medication_id, user_id, schedule_type_id, time_of_day,
  dose_amount, days_of_week, interval_days, day_of_month, cycle_on_days, cycle_off_days,
  with_meal, prn_reason, prn_max_per_day, start_date, end_date, active,
  source, custom_fields, created_at, updated_at`;

/** `joined` is a client whose transaction the caller owns; the caller releases it. */
async function createMedication(
  userId: string,
  data: CreateMedicationBody,
  joined?: PoolClient
) {
  const client: PoolClient = joined ?? (await getClient(userId));
  // Only open/close a transaction when this call owns the client; a joined
  // client's transaction belongs to the caller (nested COMMIT would end it).
  const ownsTx = !joined;
  try {
    if (ownsTx) await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO medications (
         user_id, name, display_name, type_id, route_id, strength_value, strength_unit,
         dose_amount, dose_unit, rxnorm_rxcui, ndc, prescriber, pharmacy, rx_number,
         reason_text, effectiveness_rating, color, icon, photo_path, is_active, is_quick,
         is_glp1, is_supplement, nutrients, notes, source, custom_fields, id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
         COALESCE($20, TRUE), COALESCE($21, FALSE), COALESCE($22, FALSE),
         COALESCE($23, FALSE), COALESCE($24, '{}'::jsonb), $25,
         COALESCE($26, 'manual'), COALESCE($27, '{}'::jsonb),
         COALESCE($28::uuid, gen_random_uuid()))
       ON CONFLICT (id) DO NOTHING
       RETURNING ${MED_COLS}`,
      [
        userId,
        data.name,
        data.display_name ?? null,
        data.type_id ?? null,
        data.route_id ?? null,
        data.strength_value ?? null,
        data.strength_unit ?? null,
        data.dose_amount ?? null,
        data.dose_unit ?? null,
        data.rxnorm_rxcui ?? null,
        data.ndc ?? null,
        data.prescriber ?? null,
        data.pharmacy ?? null,
        data.rx_number ?? null,
        data.reason_text ?? null,
        data.effectiveness_rating ?? null,
        data.color ?? null,
        data.icon ?? null,
        data.photo_path ?? null,
        data.is_active ?? null,
        data.is_quick ?? null,
        data.is_glp1 ?? null,
        data.is_supplement ?? null,
        data.nutrients ? JSON.stringify(data.nutrients) : null,
        data.notes ?? null,
        data.source ?? null,
        data.custom_fields ? JSON.stringify(data.custom_fields) : null,
        data.id ?? null,
      ]
    );
    const med = result.rows[0];
    if (!med) {
      // An identical request got there first, schedules and all.
      await client.query('ROLLBACK');
      const stored = await storedRowForTakenId(
        client,
        userId,
        'medications',
        MED_COLS,
        data.id
      );
      const storedSchedules = await client.query(
        `SELECT ${SCHEDULE_COLS} FROM medication_schedules
          WHERE medication_id = $1 AND user_id = $2`,
        [stored.id, userId]
      );
      return { ...stored, schedules: storedSchedules.rows };
    }

    const schedules: MedicationSchedule[] = [];
    if (data.schedules && data.schedules.length > 0) {
      // Bound schedule array length defensively
      const initialSchedules = data.schedules.slice(0, 20);
      for (const sched of initialSchedules) {
        const schedRes = await client.query(
          `INSERT INTO medication_schedules (
             medication_id, user_id, schedule_type_id, time_of_day, dose_amount,
             days_of_week, interval_days, day_of_month, cycle_on_days, cycle_off_days,
             with_meal, prn_reason, prn_max_per_day, start_date, end_date, active,
             source, custom_fields, id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
             COALESCE($16, TRUE), COALESCE($17, 'manual'), COALESCE($18, '{}'::jsonb),
             COALESCE($19::uuid, gen_random_uuid()))
           RETURNING ${SCHEDULE_COLS}`,
          [
            med.id,
            userId,
            sched.schedule_type_id,
            sched.time_of_day ?? null,
            sched.dose_amount ?? null,
            sched.days_of_week ?? null,
            sched.interval_days ?? null,
            sched.day_of_month ?? null,
            sched.cycle_on_days ?? null,
            sched.cycle_off_days ?? null,
            sched.with_meal ?? null,
            sched.prn_reason ?? null,
            sched.prn_max_per_day ?? null,
            sched.start_date ?? null,
            sched.end_date ?? null,
            sched.active ?? null,
            sched.source ?? null,
            sched.custom_fields ? JSON.stringify(sched.custom_fields) : null,
            sched.id ?? null,
          ]
        );
        schedules.push(schedRes.rows[0] as MedicationSchedule);
      }
    }
    if (ownsTx) await client.query('COMMIT');
    return { ...med, schedules };
  } catch (err) {
    if (ownsTx) await client.query('ROLLBACK');
    throw err;
  } finally {
    if (!joined) client.release();
  }
}

/**
 * The row a synced medication already owns, by its provider record id.
 *
 * `source_id` is unique per (user, source), so this is the exact row a previous
 * sync made or linked. Returns null when the person has not imported it yet.
 */
type DbClient = Awaited<ReturnType<typeof getClient>>;

const selectSyncedMedication = async (
  client: DbClient,
  userId: string,
  source: string,
  sourceId: string
): Promise<SyncedMedicationRow | null> => {
  const result = await client.query(
    `SELECT ${MED_COLS} FROM medications
      WHERE user_id = $1 AND source = $2 AND source_id = $3
      LIMIT 1`,
    [userId, source, sourceId]
  );
  return (result.rows[0] as SyncedMedicationRow | undefined) ?? null;
};

async function findSyncedMedication(
  userId: string,
  source: string,
  sourceId: string
): Promise<SyncedMedicationRow | null> {
  const client = await getClient(userId);
  try {
    return await selectSyncedMedication(client, userId, source, sourceId);
  } finally {
    client.release();
  }
}

/**
 * Creates or links the row for a medication read from a health store.
 *
 * The match order is exact first: the provider record id, then one unique
 * RxNorm code, then one unique name. The last two link a medication the person
 * already keeps in Sparky instead of making a duplicate — but only when
 * exactly one unlinked row matches, so two strengths of the same drug never
 * collapse into one.
 *
 * A row found this way keeps its own name, dose, supplement payload and
 * schedules: only the provider link, the archive state and the stored
 * `custom_fields.apple_health` details change. Apple's API is read-only and
 * shares no schedule times, so importing an existing row must never rewrite
 * what the person set up in Sparky.
 */
async function upsertSyncedMedication(
  userId: string,
  data: SyncedMedicationInput
): Promise<SyncedMedicationRow> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');

    let med: SyncedMedicationRow | null = await selectSyncedMedication(
      client,
      userId,
      data.source,
      data.source_id
    );

    if (!med && data.rxnorm_rxcui) {
      const byCode = await client.query(
        `SELECT ${MED_COLS} FROM medications
          WHERE user_id = $1 AND rxnorm_rxcui = $2 AND source_id IS NULL
          LIMIT 2
          FOR UPDATE`,
        [userId, data.rxnorm_rxcui]
      );
      if (byCode.rows.length === 1) med = byCode.rows[0];
    }

    if (!med) {
      const byName = await client.query(
        `SELECT ${MED_COLS} FROM medications
          WHERE user_id = $1 AND source_id IS NULL
            AND lower(btrim(COALESCE(display_name, name))) = lower(btrim($2))
          LIMIT 2
          FOR UPDATE`,
        [userId, data.name]
      );
      if (byName.rows.length === 1) med = byName.rows[0];
    }

    const stored = JSON.stringify({
      has_schedule: data.has_schedule,
      fallback: data.is_fallback === true,
    });

    if (med) {
      const updated = await client.query(
        `UPDATE medications SET
           source = $3,
           source_id = $4,
           is_active = $5,
           -- A dose can create a fallback row before its Medication record
           -- arrives. Fill its missing provider metadata once, but never a
           -- field the person cleared on a row they own.
           type_id = CASE
             WHEN custom_fields->'apple_health'->>'fallback' = 'true'
             THEN COALESCE(type_id, $7) ELSE type_id END,
           rxnorm_rxcui = CASE
             WHEN custom_fields->'apple_health'->>'fallback' = 'true'
             THEN COALESCE(rxnorm_rxcui, $8) ELSE rxnorm_rxcui END,
           display_name = CASE
             WHEN custom_fields->'apple_health'->>'fallback' = 'true'
             THEN COALESCE(display_name, $9) ELSE display_name END,
           custom_fields = COALESCE(custom_fields, '{}'::jsonb)
             || jsonb_build_object('apple_health', $6::jsonb),
           updated_at = NOW()
         WHERE id = $1 AND user_id = $2
         RETURNING ${MED_COLS}`,
        [
          med.id,
          userId,
          data.source,
          data.source_id,
          data.is_active,
          stored,
          data.type_id,
          data.rxnorm_rxcui,
          data.display_name,
        ]
      );
      await client.query('COMMIT');
      return updated.rows[0] as SyncedMedicationRow;
    }

    const inserted = await client.query(
      `INSERT INTO medications (
         user_id, name, display_name, type_id, rxnorm_rxcui, is_active, source,
         source_id, custom_fields)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
         jsonb_build_object('apple_health', $9::jsonb))
       RETURNING ${MED_COLS}`,
      [
        userId,
        data.name,
        data.display_name,
        data.type_id,
        data.rxnorm_rxcui,
        data.is_active,
        data.source,
        data.source_id,
        stored,
      ]
    );
    await client.query('COMMIT');
    return inserted.rows[0] as SyncedMedicationRow;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

interface StockRow {
  id: string;
  is_supplement?: boolean;
  dose_unit: string | null;
  stock_quantity?: number | null;
  stock_units_per_dose?: number | null;
}

interface StockSnapshot {
  stock_quantity: number | null;
  stock_counted_at: Date | string | null;
  stock_units_per_dose: number | null;
  low_stock_threshold: number | null;
  low_stock_days: number | null;
  /** The count minus the doses taken since; below 0 when more were taken. */
  stock_remaining: number | null;
}

/**
 * What is left of each tracked medication. Every stock column and the doses
 * since come from one statement, so an edit saved meanwhile cannot mix old and
 * new settings. A medication that is not tracked has no entry.
 */
async function loadStockRemaining(
  client: PoolClient,
  userId: string,
  meds: StockRow[]
): Promise<Map<string, StockSnapshot>> {
  const tracked = meds.filter((m) => typeof m.stock_quantity === 'number');
  const snapshots = new Map<string, StockSnapshot>();
  if (tracked.length === 0) return snapshots;

  const result = await client.query(
    `SELECT m.id AS medication_id, m.stock_quantity, m.stock_counted_at,
            m.stock_units_per_dose, m.low_stock_threshold, m.low_stock_days,
            e.dose_amount_snapshot, e.dose_unit_snapshot,
            COUNT(e.id)::int AS doses
       FROM medications m
       LEFT JOIN medication_entries e
         ON e.medication_id = m.id AND e.user_id = m.user_id
        AND e.status IN ('taken', 'prn_taken')
        AND e.taken_at >= m.stock_counted_at
      WHERE m.user_id = $1 AND m.id = ANY($2)
      GROUP BY m.id, e.dose_amount_snapshot, e.dose_unit_snapshot`,
    [userId, tracked.map((m) => m.id)]
  );

  const byId = new Map(tracked.map((m) => [m.id, m]));
  for (const row of result.rows as {
    medication_id: string;
    stock_quantity: number | null;
    stock_counted_at: Date | string | null;
    stock_units_per_dose: number | null;
    low_stock_threshold: number | null;
    low_stock_days: number | null;
    dose_amount_snapshot: number | null;
    dose_unit_snapshot: string | null;
    doses: number;
  }[]) {
    const med = byId.get(row.medication_id);
    if (!med) continue;
    const before = snapshots.get(row.medication_id);
    const left = before ? before.stock_remaining : row.stock_quantity;
    const used =
      row.doses === 0
        ? 0
        : row.doses *
          stockUnitsForDose(
            { ...med, stock_units_per_dose: row.stock_units_per_dose },
            row.dose_amount_snapshot,
            row.dose_unit_snapshot
          );
    snapshots.set(row.medication_id, {
      stock_quantity: row.stock_quantity,
      stock_counted_at: row.stock_counted_at,
      stock_units_per_dose: row.stock_units_per_dose,
      low_stock_threshold: row.low_stock_threshold,
      low_stock_days: row.low_stock_days,
      stock_remaining: left === null ? null : roundStock(left - used),
    });
  }
  return snapshots;
}

async function listMedications(
  userId: string,
  opts: { glp1Only?: boolean; activeOnly?: boolean } = {}
) {
  const client: PoolClient = await getClient(userId);
  try {
    const where: string[] = ['user_id = $1'];
    if (opts.glp1Only) where.push('is_glp1 = TRUE');
    if (opts.activeOnly) where.push('is_active = TRUE');
    const medsResult = await client.query<MedicationRow>(
      `SELECT ${MED_COLS} FROM medications
       WHERE ${where.join(' AND ')}
       ORDER BY is_active DESC, name ASC`,
      [userId]
    );

    if (medsResult.rows.length === 0) return [];

    const medIds = medsResult.rows.map((m) => m.id);
    const schedulesResult = await client.query<ScheduleRow>(
      `SELECT ${SCHEDULE_COLS} FROM medication_schedules
       WHERE medication_id = ANY($1) AND user_id = $2
       ORDER BY time_of_day NULLS LAST, created_at ASC`,
      [medIds, userId]
    );

    const schedulesByMedId: Record<string, ScheduleRow[]> = {};
    for (const sched of schedulesResult.rows) {
      if (!schedulesByMedId[sched.medication_id]) {
        schedulesByMedId[sched.medication_id] = [];
      }
      schedulesByMedId[sched.medication_id].push(sched);
    }

    const stock = await loadStockRemaining(client, userId, medsResult.rows);

    return medsResult.rows.map((med) => ({
      ...med,
      stock_remaining: null,
      ...stock.get(med.id),
      schedules: schedulesByMedId[med.id] || [],
    }));
  } finally {
    client.release();
  }
}

async function getMedicationById(userId: string, id: string) {
  const client: PoolClient = await getClient(userId);
  try {
    const med = await client.query(
      `SELECT ${MED_COLS} FROM medications WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    if (!med.rows[0]) return null;
    const schedules = await client.query(
      `SELECT ${SCHEDULE_COLS} FROM medication_schedules
       WHERE medication_id = $1 AND user_id = $2 ORDER BY time_of_day NULLS LAST, created_at ASC`,
      [id, userId]
    );
    const stock = await loadStockRemaining(client, userId, [med.rows[0]]);
    return {
      ...med.rows[0],
      stock_remaining: null,
      ...stock.get(med.rows[0].id),
      schedules: schedules.rows,
    };
  } finally {
    client.release();
  }
}

async function updateMedication(
  userId: string,
  id: string,
  data: UpdateMedicationBody
) {
  const client: PoolClient = await getClient(userId);
  const activityTransaction = data.is_active !== undefined;
  let activeBefore: boolean | undefined;
  try {
    if (activityTransaction) {
      await client.query('BEGIN');
      const previous = await client.query<{ is_active: boolean }>(
        'SELECT is_active FROM medications WHERE id=$1 AND user_id=$2 FOR UPDATE',
        [id, userId]
      );
      activeBefore = previous.rows[0]?.is_active;
    }

    const updates: string[] = [];
    const values: unknown[] = [id, userId];
    let index = 3;

    const fields: (keyof UpdateMedicationBody)[] = [
      'name',
      'display_name',
      'type_id',
      'route_id',
      'strength_value',
      'strength_unit',
      'dose_amount',
      'dose_unit',
      'rxnorm_rxcui',
      'ndc',
      'prescriber',
      'pharmacy',
      'rx_number',
      'reason_text',
      'effectiveness_rating',
      'color',
      'icon',
      'photo_path',
      'is_active',
      'is_quick',
      'is_glp1',
      'is_supplement',
      'nutrients',
      'notes',
      'custom_fields',
    ];

    for (const key of fields) {
      if (data[key] !== undefined) {
        updates.push(`${key} = $${index}`);
        if (key === 'custom_fields' || key === 'nutrients') {
          const jsonValue = data[key];
          values.push(jsonValue ? JSON.stringify(jsonValue) : '{}');
        } else {
          values.push(data[key]);
        }
        index++;
      }
    }

    if (updates.length === 0) {
      const current = await client.query(
        `SELECT ${MED_COLS} FROM medications WHERE id = $1 AND user_id = $2`,
        [id, userId]
      );
      if (activityTransaction) await client.query('COMMIT');
      return current.rows[0] ?? null;
    }

    const query = `UPDATE medications SET
                     ${updates.join(',\n')},
                     updated_at = NOW()
                   WHERE id = $1 AND user_id = $2
                   RETURNING ${MED_COLS}`;

    const result = await client.query(query, values);
    if (activityTransaction) {
      if (activeBefore !== undefined && data.is_active !== undefined)
        await transitionCourseMedicationActivity(
          client,
          userId,
          id,
          activeBefore,
          data.is_active
        );
      await client.query('COMMIT');
    }
    return result.rows[0] ?? null;
  } catch (error) {
    if (activityTransaction) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** How many refill keys are kept to recognise a repeated upload. */
const REFILL_IDS_KEPT = 50;

/**
 * Sets, refills or stops stock tracking. The row is locked so two refills add
 * up, and `stock_counted_at` moves only on a new count, so a refill or a
 * changed threshold never forgets the doses taken since the last one.
 * Returns false when the medication does not exist.
 */
async function updateStock(
  userId: string,
  id: string,
  data: UpdateMedicationStockBody
): Promise<boolean> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const current = await client.query(
      `SELECT ${MED_COLS}, refill_ids FROM medications
        WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [id, userId]
    );
    const med = current.rows[0] as
      (StockRow & { refill_ids: string[] | null }) | undefined;
    if (!med) {
      await client.query('ROLLBACK');
      return false;
    }
    // A repeat of a refill already added (its reply was lost).
    if (data.refill_id && med.refill_ids?.includes(data.refill_id)) {
      await client.query('COMMIT');
      return true;
    }

    const updates: string[] = [];
    const values: unknown[] = [id, userId];
    const set = (column: string, value: unknown) => {
      values.push(value);
      updates.push(`${column} = $${values.length}`);
    };

    if (data.add !== undefined) {
      // A refill is added to the count and keeps its time, so a dose synced
      // late (taken before the refill) is still subtracted. Doses beyond the
      // count are written off first: what was bought is all there.
      const stock = await loadStockRemaining(client, userId, [med]);
      const snapshot = stock.get(med.id);
      const counted = snapshot?.stock_quantity ?? 0;
      const shortfall = Math.max(-(snapshot?.stock_remaining ?? 0), 0);
      set('stock_quantity', roundStock(counted + shortfall + data.add));
      if (!snapshot) updates.push('stock_counted_at = NOW()');
      if (data.refill_id) {
        values.push(data.refill_id);
        // Every recent key, not only the last: another phone may refill
        // between a refill and the retry of it.
        updates.push(
          `refill_ids = (array_prepend($${values.length}::uuid, refill_ids))[1:${REFILL_IDS_KEPT}]`
        );
      }
    } else if (data.quantity !== undefined) {
      set('stock_quantity', data.quantity);
      if (data.quantity === null) {
        updates.push('stock_counted_at = NULL');
      } else if (data.counted_at) {
        // Counted with no connection: the doses since then still come off.
        values.push(data.counted_at);
        updates.push(
          `stock_counted_at = LEAST($${values.length}::timestamptz, NOW())`
        );
      } else {
        updates.push('stock_counted_at = NOW()');
      }
    }
    if (data.units_per_dose !== undefined) {
      set('stock_units_per_dose', data.units_per_dose);
    }
    if (data.low_stock_threshold !== undefined) {
      set('low_stock_threshold', data.low_stock_threshold);
    }
    if (data.low_stock_days !== undefined) {
      set('low_stock_days', data.low_stock_days);
    }

    if (updates.length > 0) {
      await client.query(
        `UPDATE medications SET ${updates.join(', ')}, updated_at = NOW()
          WHERE id = $1 AND user_id = $2`,
        values
      );
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export interface MedicationInUse {
  stock: number;
  plans: number;
  schedules: number;
  prescriptions: number;
  doses: number;
}

const IN_USE_PARTS: [keyof MedicationInUse, string, string][] = [
  ['stock', 'stock item', 'stock items'],
  ['plans', 'plan', 'plans'],
  ['schedules', 'schedule', 'schedules'],
  ['prescriptions', 'prescription', 'prescriptions'],
  ['doses', 'logged dose', 'logged doses'],
];

export function inUseMessage(inUse: MedicationInUse): string {
  const parts = IN_USE_PARTS.filter(([key]) => inUse[key] > 0).map(
    ([key, one, many]) => `${inUse[key]} ${inUse[key] === 1 ? one : many}`
  );
  return `In use by ${parts.join(', ')} — delete those first, or mark it inactive.`;
}

async function blendNamesContaining(client: PoolClient, id: string) {
  const blends = await client.query<{ name: string }>(
    `SELECT DISTINCT COALESCE(NULLIF(b.display_name, ''), b.name) AS name
       FROM medication_blend_components c
       JOIN medications b ON b.id = c.blend_medication_id
      WHERE c.component_medication_id = $1
      ORDER BY 1`,
    [id]
  );
  return blends.rows.map((r) => r.name);
}

function blendRefusal(names: string[]) {
  // A component of a blend stays until it is taken out of the blend: dropping it would
  // quietly change every share.
  return Object.assign(
    new Error(
      `This medication is a component of ${names.join(', ')}. Remove it from the blend before deleting it.`
    ),
    { statusCode: 409, status: 409 }
  );
}

// A medicine with stock, plans, schedules, prescriptions or logged doses is refused:
// stock, schedules and the blend links would be removed with it, and the rest would be
// left pointing at nothing. Plans do not generate schedules; the only schedules a plan
// owns are legacy rules handed over to it (medication_course_handoffs), which are
// counted under the plan, not again as schedules.
async function deleteMedication(userId: string, id: string) {
  const client: PoolClient = await getClient(userId);
  let began = false;
  try {
    await client.query('BEGIN');
    began = true;
    const locked = await client.query(
      'SELECT id FROM medications WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId]
    );
    if ((locked.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return false;
    }

    const blends = await blendNamesContaining(client, id);
    if (blends.length > 0) throw blendRefusal(blends);

    const counted = await client.query<Record<keyof MedicationInUse, number>>(
      `SELECT
         (SELECT COUNT(*)::int FROM medication_pens WHERE medication_id = $1 AND user_id = $2)
         + (SELECT COUNT(*)::int FROM medication_packs WHERE medication_id = $1 AND user_id = $2) AS stock,
         (SELECT COUNT(*)::int FROM medication_courses
           WHERE medication_id = $1 AND user_id = $2 AND deleted_at IS NULL) AS plans,
         (SELECT COUNT(*)::int FROM medication_schedules s
           WHERE s.medication_id = $1 AND s.user_id = $2
             AND NOT EXISTS (
               SELECT 1 FROM medication_course_handoffs h
                 JOIN medication_courses c ON c.id = h.course_id AND c.user_id = h.user_id
                WHERE h.schedule_id = s.id AND h.user_id = s.user_id AND c.deleted_at IS NULL)) AS schedules,
         (SELECT COUNT(*)::int FROM medication_prescriptions rx
           WHERE rx.user_id = $2
             AND (rx.medication_id = $1
               OR EXISTS (
                 SELECT 1 FROM medication_prescription_medications cov
                  WHERE cov.prescription_id = rx.id AND cov.user_id = rx.user_id
                    AND cov.medication_id = $1))) AS prescriptions,
         (SELECT COUNT(*)::int FROM medication_entries WHERE medication_id = $1 AND user_id = $2)
         + (SELECT COUNT(*)::int FROM injection_entries WHERE medication_id = $1 AND user_id = $2) AS doses`,
      [id, userId]
    );
    const row = counted.rows[0];
    const inUse: MedicationInUse = {
      stock: Number(row?.stock ?? 0),
      plans: Number(row?.plans ?? 0),
      schedules: Number(row?.schedules ?? 0),
      prescriptions: Number(row?.prescriptions ?? 0),
      doses: Number(row?.doses ?? 0),
    };
    if (Object.values(inUse).some((n) => n > 0)) {
      throw Object.assign(new Error(inUseMessage(inUse)), {
        statusCode: 409,
        status: 409,
        in_use: inUse,
      });
    }

    const result = await client.query(
      'DELETE FROM medications WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    await client.query('COMMIT');
    return (result.rowCount ?? 0) > 0;
  } catch (error) {
    if (began) await client.query('ROLLBACK').catch(() => undefined);
    // A blend that took this medicine as a component after the check above.
    if (
      (error as { constraint?: string }).constraint ===
      'medication_blend_components_component_fk'
    ) {
      throw blendRefusal(await blendNamesContaining(client, id));
    }
    throw error;
  } finally {
    client.release();
  }
}

// --- Schedules ------------------------------------------------------------

async function addSchedule(
  userId: string,
  medicationId: string,
  data: CreateScheduleBody
) {
  const client: PoolClient = await getClient(userId);
  try {
    const result = await client.query(
      `INSERT INTO medication_schedules (
         medication_id, user_id, schedule_type_id, time_of_day, dose_amount, days_of_week,
         interval_days, day_of_month, cycle_on_days, cycle_off_days, with_meal,
         prn_reason, prn_max_per_day, start_date, end_date, active, source, custom_fields, id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
         COALESCE($16, TRUE), COALESCE($17,'manual'), COALESCE($18,'{}'::jsonb),
         COALESCE($19::uuid, gen_random_uuid()))
       ON CONFLICT (id) DO NOTHING
       RETURNING ${SCHEDULE_COLS}`,
      [
        medicationId,
        userId,
        data.schedule_type_id,
        data.time_of_day ?? null,
        data.dose_amount ?? null,
        data.days_of_week ?? null,
        data.interval_days ?? null,
        data.day_of_month ?? null,
        data.cycle_on_days ?? null,
        data.cycle_off_days ?? null,
        data.with_meal ?? null,
        data.prn_reason ?? null,
        data.prn_max_per_day ?? null,
        data.start_date ?? null,
        data.end_date ?? null,
        data.active ?? null,
        data.source ?? null,
        data.custom_fields ? JSON.stringify(data.custom_fields) : null,
        data.id ?? null,
      ]
    );
    return (
      result.rows[0] ??
      (await storedRowForTakenId(
        client,
        userId,
        'medication_schedules',
        SCHEDULE_COLS,
        data.id
      ))
    );
  } finally {
    client.release();
  }
}

/** The schedule a repeated create already made. */
function findSchedule(userId: string, id: string) {
  return findOwnRow(userId, 'medication_schedules', SCHEDULE_COLS, id);
}

async function updateSchedule(
  userId: string,
  scheduleId: string,
  data: UpdateScheduleBody
) {
  const client: PoolClient = await getClient(userId);
  try {
    await client.query('BEGIN');
    const parent = await client.query<{ medication_id: string }>(
      'SELECT medication_id FROM medication_schedules WHERE id=$1 AND user_id=$2',
      [scheduleId, userId]
    );
    await lockLogMedication(
      client,
      userId,
      parent.rows[0]?.medication_id ?? null
    );
    await client.query(
      'SELECT id FROM medication_schedules WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [scheduleId, userId]
    );
    await guardLegacyScheduleMutation(client, userId, scheduleId, data);

    const updates: string[] = [];
    const values: unknown[] = [scheduleId, userId];
    let index = 3;

    // source is deliberately absent — it is set at creation and never updated.
    const fields: (keyof UpdateScheduleBody)[] = [
      'schedule_type_id',
      'time_of_day',
      'dose_amount',
      'days_of_week',
      'interval_days',
      'day_of_month',
      'cycle_on_days',
      'cycle_off_days',
      'with_meal',
      'prn_reason',
      'prn_max_per_day',
      'start_date',
      'end_date',
      'active',
      'custom_fields',
    ];

    for (const key of fields) {
      if (data[key] !== undefined) {
        updates.push(`${key} = $${index}`);
        if (key === 'custom_fields') {
          values.push(
            data.custom_fields ? JSON.stringify(data.custom_fields) : '{}'
          );
        } else {
          values.push(data[key]);
        }
        index++;
      }
    }

    if (updates.length === 0) {
      const current = await client.query(
        `SELECT ${SCHEDULE_COLS} FROM medication_schedules WHERE id = $1 AND user_id = $2`,
        [scheduleId, userId]
      );
      await client.query('COMMIT');
      return current.rows[0] ?? null;
    }

    const result = await client.query(
      `UPDATE medication_schedules SET
         ${updates.join(',\n')},
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING ${SCHEDULE_COLS}`,
      values
    );
    await client.query('COMMIT');
    return result.rows[0] ?? null;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function deleteSchedule(userId: string, scheduleId: string) {
  const client: PoolClient = await getClient(userId);
  try {
    await client.query('BEGIN');
    const parent = await client.query<{ medication_id: string }>(
      'SELECT medication_id FROM medication_schedules WHERE id=$1 AND user_id=$2',
      [scheduleId, userId]
    );
    await lockLogMedication(
      client,
      userId,
      parent.rows[0]?.medication_id ?? null
    );
    await client.query(
      'SELECT id FROM medication_schedules WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [scheduleId, userId]
    );
    await guardLegacyScheduleMutation(client, userId, scheduleId, null);

    const result = await client.query(
      'DELETE FROM medication_schedules WHERE id = $1 AND user_id = $2 RETURNING id',
      [scheduleId, userId]
    );
    await client.query('COMMIT');
    return (result.rowCount ?? 0) > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

type MovableScheduleRow = ScheduleRow & {
  source: string | null;
  custom_fields: Record<string, unknown> | null;
};

const moveProblem = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode, status: statusCode });

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Date.parse(day + 'T00:00:00Z') / DAY_MS;

/**
 * Ends the named plain schedules and starts copies the day after, in one transaction, so history
 * keeps the rules that were in force and the medication is never left with none or with both.
 * Weekly rules start on `end_date + 1` with their weekdays rotated; every-N-days rules start
 * exactly N days after `end_date`, which is the roll from the dose taken on `end_date`.
 */
async function moveSchedules(
  userId: string,
  medicationId: string,
  body: MoveSchedulesBody
) {
  const ids = [...new Set(body.schedule_ids)];
  const gap = dayNumber(body.new_start_date) - dayNumber(body.end_date);
  if (!(gap >= 1))
    throw moveProblem(
      'The moved schedule must start after the old one ends.',
      422
    );
  const client: PoolClient = await getClient(userId);
  try {
    await client.query('BEGIN');
    await lockLogMedication(client, userId, medicationId);
    const found = await client.query<MovableScheduleRow>(
      `SELECT id, medication_id, schedule_type_id, time_of_day, dose_amount, days_of_week,
              interval_days, day_of_month, cycle_on_days, cycle_off_days, with_meal,
              prn_reason, prn_max_per_day, start_date::text AS start_date,
              end_date::text AS end_date, active, source, custom_fields
         FROM medication_schedules
        WHERE user_id = $1 AND medication_id = $2 AND id = ANY($3::uuid[])
        ORDER BY id FOR UPDATE`,
      [userId, medicationId, ids]
    );
    if (found.rows.length !== ids.length)
      throw moveProblem('Schedule not found.', 404);
    const handed = await client.query(
      'SELECT 1 FROM medication_course_handoffs WHERE user_id = $1 AND schedule_id = ANY($2::uuid[])',
      [userId, ids]
    );
    if ((handed.rowCount ?? 0) > 0)
      throw moveProblem(
        'This schedule is retained for a course. Edit the course instead.'
      );

    const created: ScheduleRow[] = [];
    for (const row of found.rows) {
      const type = row.schedule_type_id;
      const weekly = type === 'weekly' || type === 'specific_days';
      if (row.active === false)
        throw moveProblem('Only an active schedule can be moved.', 422);
      if (weekly) {
        if (!row.days_of_week?.length || body.rotate_days === undefined)
          throw moveProblem(
            'A weekly schedule needs the days to rotate by.',
            422
          );
        if (gap !== 1)
          throw moveProblem(
            'A weekly move starts the day after the old rule ends.',
            422
          );
      } else if (type === 'every_n_days') {
        if (body.rotate_days !== undefined)
          throw moveProblem('An every-N-days schedule is not rotated.', 422);
        if (!row.interval_days || gap !== row.interval_days || !row.start_date)
          throw moveProblem(
            'An every-N-days move starts one interval after the dose.',
            422
          );
      } else {
        throw moveProblem('This kind of schedule cannot be moved.', 422);
      }
      if (row.start_date && body.end_date < row.start_date)
        throw moveProblem('The old schedule cannot end before it starts.', 422);
      if (row.end_date && row.end_date < body.new_start_date)
        throw moveProblem(
          'This schedule ends before the move would start.',
          422
        );

      const days = weekly
        ? [
            ...new Set(
              (row.days_of_week ?? []).map(
                (day) => (day + body.rotate_days!) % 7
              )
            ),
          ].sort((a, b) => a - b)
        : (row.days_of_week ?? null);
      await client.query(
        'UPDATE medication_schedules SET end_date = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2',
        [row.id, userId, body.end_date]
      );
      const copy = await client.query<ScheduleRow>(
        `INSERT INTO medication_schedules (
           medication_id, user_id, schedule_type_id, time_of_day, dose_amount, days_of_week,
           interval_days, day_of_month, cycle_on_days, cycle_off_days, with_meal,
           prn_reason, prn_max_per_day, start_date, end_date, active, source, custom_fields)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,TRUE,$16,$17)
         RETURNING ${SCHEDULE_COLS}`,
        [
          medicationId,
          userId,
          row.schedule_type_id,
          row.time_of_day,
          row.dose_amount,
          days,
          row.interval_days,
          row.day_of_month,
          row.cycle_on_days,
          row.cycle_off_days,
          row.with_meal,
          row.prn_reason,
          row.prn_max_per_day,
          body.new_start_date,
          row.end_date,
          row.source,
          JSON.stringify(row.custom_fields ?? {}),
        ]
      );
      created.push(copy.rows[0]!);
    }
    await client.query('COMMIT');
    return { ended_ids: found.rows.map((row) => row.id), created };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export {
  createMedication,
  listMedications,
  getMedicationById,
  updateMedication,
  updateStock,
  deleteMedication,
  addSchedule,
  findSchedule,
  updateSchedule,
  deleteSchedule,
  moveSchedules,
  findSyncedMedication,
  upsertSyncedMedication,
};
export default {
  createMedication,
  listMedications,
  getMedicationById,
  updateMedication,
  updateStock,
  deleteMedication,
  addSchedule,
  findSchedule,
  updateSchedule,
  deleteSchedule,
  moveSchedules,
  findSyncedMedication,
  upsertSyncedMedication,
};
