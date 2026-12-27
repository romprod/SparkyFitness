import {
  prescriptionActor,
  assertPrescriptionOwner,
  validatePrescriptionLink,
} from './medicationPrescriptionRepository.js';
import type { PoolClient } from 'pg';
import {
  badPreparation,
  preparationValues,
  resolveBud,
} from '../services/medicationPreparationService.js';
import {
  calculateVialStock,
  preparationCreationValues,
  type MedicationPen,
} from '@workspace/shared';
import { loadInventoryDashboardStock } from './medicationInventoryForecastRepository.js';
import {
  classifyInventoryPreparation,
  inventoryPreparationQueueState,
} from '../services/medicationInventoryDashboardClassification.js';
import { courseProblem } from './medicationCourseRepository.js';
import { getClient } from '../db/poolManager.js';
import { findOwnRow, storedRowForTakenId } from './clientMintedRow.js';
import type {
  CreatePenBody,
  UpdatePenBody,
} from '../schemas/medicationSchemas.js';

const PREPARATION_SQL = `(SELECT (to_jsonb(p) - 'user_id' - 'medication_id' - 'pen_id') || jsonb_build_object('label_concentration_value',p.label_concentration_value::text,'exact',jsonb_build_object('mass_value',p.mass_value::text,'mass_mg',p.mass_mg::text,'concentration_mg_ml',p.concentration_mg_ml::text,'final_volume_ml',p.final_volume_ml::text))
  FROM medication_preparations p WHERE p.pen_id = medication_pens.id
    AND p.user_id = medication_pens.user_id AND p.medication_id = medication_pens.medication_id)`;
const PEN_COLS = `id, medication_id, user_id, kind, label, label_mass_mg::text, dose_mg, concentration_mg_ml,
  volume_ml, doses_total, doses_used, status, finished_at, opened_at, expiry_date, bud_date,
  reorder_flag, reorder_threshold, notes, source, custom_fields, created_at, updated_at,
  lot_number, storage_location, bud_mode, bud_interval_days, bud_base_date, bud_source,
  ${PREPARATION_SQL} AS preparation`;

const penColumns = (owner: string) =>
  PEN_COLS + (prescriptionActor(owner) === owner ? ', prescription_id' : '');

/** `joined` is a client inside a transaction the caller owns: no BEGIN, COMMIT, ROLLBACK or release here. */
async function createPen(
  userId: string,
  medicationId: string,
  data: CreatePenBody,
  joined?: PoolClient
) {
  const client = joined ?? (await getClient(userId));
  try {
    if (!joined) await client.query('BEGIN');
    if (
      data.label_mass_mg !== null &&
      data.label_mass_mg !== undefined &&
      data.kind !== 'vial'
    )
      throw badPreparation('A vial label amount requires vial stock.');
    if (data.preparation && data.kind !== 'vial')
      throw badPreparation('Preparation requires a vial.');
    if (data.preparation && Number(data.doses_used ?? 0) !== 0)
      throw badPreparation(
        'Only unused stock can receive a preparation snapshot.'
      );
    const canonical = data.preparation
      ? preparationValues(data.preparation)
      : null;
    const exact = data.preparation
      ? preparationCreationValues(data.preparation)
      : null;
    if (canonical && data.preparation) {
      if (
        (data.concentration_mg_ml !== null &&
          data.concentration_mg_ml !== undefined &&
          data.concentration_mg_ml !== canonical.concentration_mg_ml) ||
        (data.volume_ml !== null &&
          data.volume_ml !== undefined &&
          data.volume_ml !== data.preparation.final_volume_ml)
      ) {
        throw badPreparation(
          'Vial concentration and volume must match its preparation.'
        );
      }
      data = {
        ...data,
        concentration_mg_ml: canonical.concentration_mg_ml,
        volume_ml: data.preparation.final_volume_ml,
      };
    }
    data = { ...data, ...resolveBud(data) };
    const owner = await client.query(
      `SELECT id FROM medications WHERE id = $1 AND user_id = $2 FOR ${data.prescription_id === undefined ? 'KEY SHARE' : 'UPDATE'}`,
      [medicationId, userId]
    );
    if (!owner.rows[0]) throw badPreparation('Medication not found.');
    const prescriptionId = await validatePrescriptionLink(
      client,
      userId,
      medicationId,
      data
    );
    const result = await client.query(
      `INSERT INTO medication_pens (
         medication_id, user_id, kind, label, dose_mg, concentration_mg_ml, volume_ml,
         doses_total, doses_used, status, opened_at, expiry_date, bud_date,
         reorder_flag, reorder_threshold, notes, source, custom_fields, label_mass_mg, prescription_id, id)
       VALUES ($1,$2, COALESCE($3,'pen'),$4,$5,$6,$7,$8, COALESCE($9,0),
         COALESCE($10,'sealed'),$11,$12,$13, COALESCE($14, FALSE),$15,$16,
         COALESCE($17,'manual'), COALESCE($18,'{}'::jsonb),$19,$20,
         COALESCE($21::uuid, gen_random_uuid()))
       ON CONFLICT (id) DO NOTHING
       RETURNING ${penColumns(userId)}`,
      [
        medicationId,
        userId,
        data.kind ?? null,
        data.label ?? null,
        data.dose_mg ?? null,
        exact?.concentration_mg_ml ?? data.concentration_mg_ml ?? null,
        exact?.final_volume_ml ?? data.volume_ml ?? null,
        data.doses_total ?? null,
        data.doses_used ?? null,
        data.status ?? null,
        data.opened_at ?? null,
        data.expiry_date ?? null,
        data.bud_date ?? null,
        data.reorder_flag ?? null,
        data.reorder_threshold ?? null,
        data.notes ?? null,
        data.source ?? null,
        data.custom_fields ? JSON.stringify(data.custom_fields) : null,
        data.label_mass_mg ?? null,
        prescriptionId,
        data.id ?? null,
      ]
    );
    const pen = result.rows[0];
    if (!pen) {
      // A repeated create: answer with the stored item and leave its preparation alone.
      const stored = await storedRowForTakenId(
        client,
        userId,
        'medication_pens',
        penColumns(userId),
        data.id
      );
      if (!joined) await client.query('COMMIT');
      return stored;
    }
    if (data.preparation && canonical) {
      await client.query(
        `INSERT INTO medication_preparations (pen_id,user_id,medication_id,mode,mass_value,mass_unit,final_volume_ml,mass_mg,concentration_mg_ml,prepared_date,diluent,label_concentration_value,label_concentration_unit)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          pen.id,
          userId,
          medicationId,
          data.preparation.mode,
          exact?.mass_value ?? data.preparation.mass_value,
          data.preparation.mass_unit,
          exact?.final_volume_ml ?? data.preparation.final_volume_ml,
          exact?.mass_mg ?? canonical.mass_mg,
          exact?.concentration_mg_ml ?? canonical.concentration_mg_ml,
          data.preparation.prepared_date,
          data.preparation.diluent ?? null,
          'label_concentration_value' in data.preparation
            ? data.preparation.label_concentration_value
            : null,
          'label_concentration_unit' in data.preparation
            ? data.preparation.label_concentration_unit
            : null,
        ]
      );
    }
    await client.query(
      'UPDATE medication_pens SET lot_number=$3,storage_location=$4,bud_mode=$5,bud_interval_days=$6,bud_base_date=$7,bud_source=$8 WHERE id=$1 AND user_id=$2',
      [
        pen.id,
        userId,
        data.lot_number ?? null,
        data.storage_location ?? null,
        data.bud_mode ?? null,
        data.bud_interval_days ?? null,
        data.bud_base_date ?? null,
        data.bud_source ?? null,
      ]
    );
    const saved = await client.query(
      `SELECT ${penColumns(userId)} FROM medication_pens WHERE id=$1 AND user_id=$2`,
      [pen.id, userId]
    );
    if (!joined) await client.query('COMMIT');
    return saved.rows[0];
  } catch (error) {
    if (!joined) await client.query('ROLLBACK');
    throw error;
  } finally {
    if (!joined) client.release();
  }
}

/** The pen a repeated create already made. */
function findPen(userId: string, id: string) {
  return findOwnRow(userId, 'medication_pens', PEN_COLS, id);
}

async function listPens(userId: string, medicationId?: string) {
  const client = await getClient(userId);
  try {
    const params: string[] = [userId];
    let where = 'user_id = $1';
    if (medicationId) {
      params.push(medicationId);
      where += ' AND medication_id = $2';
    }
    const result = await client.query(
      `SELECT ${penColumns(userId)},
          (SELECT COALESCE(SUM(i.dose_mg),0) FROM injection_entries i WHERE i.pen_id = medication_pens.id AND i.user_id = medication_pens.user_id) AS stock_used_mg,
          (SELECT COUNT(*) FROM injection_entries i WHERE i.pen_id = medication_pens.id AND i.user_id = medication_pens.user_id AND (i.dose_mg IS NULL OR i.dose_mg < 0 OR (i.dose_mg = 0 AND (i.volume_ml IS NULL OR i.dose_input_unit IS NULL)))) AS stock_missing_doses,
          (SELECT COUNT(*) FROM injection_entries i WHERE i.pen_id = medication_pens.id AND i.user_id = medication_pens.user_id) AS stock_linked_count
       FROM medication_pens
       WHERE ${where}
       ORDER BY (status = 'in_use') DESC, expiry_date NULLS LAST, created_at DESC`,
      params
    );
    return result.rows.map(
      (
        row: MedicationPen & {
          stock_used_mg: string;
          stock_missing_doses: string;
          stock_linked_count: string;
        }
      ) => {
        const {
          stock_used_mg,
          stock_missing_doses,
          stock_linked_count,
          ...pen
        } = row;
        const unknown =
          Number(stock_missing_doses) > 0 ||
          Number(pen.doses_used) !== Number(stock_linked_count);
        const stock =
          pen.kind === 'vial' && !unknown
            ? calculateVialStock(
                pen.concentration_mg_ml === null
                  ? null
                  : Number(pen.concentration_mg_ml),
                pen.volume_ml === null ? null : Number(pen.volume_ml),
                Number(stock_used_mg),
                Number(stock_missing_doses)
              )
            : null;
        return {
          ...pen,
          status:
            stock && !pen.finished_at && pen.status !== 'discarded'
              ? stock.remainingMg <= 0
                ? 'finished'
                : pen.status === 'finished'
                  ? 'in_use'
                  : pen.status
              : pen.status,
          stock,
          stock_unknown: pen.kind === 'vial' && stock === null,
        };
      }
    );
  } finally {
    client.release();
  }
}

async function updatePen(userId: string, id: string, data: UpdatePenBody) {
  const client: PoolClient = await getClient(userId);
  try {
    await client.query('BEGIN');
    if (data.prescription_id !== undefined) {
      assertPrescriptionOwner(userId);
      const parent = await client.query<{ medication_id: string }>(
        'SELECT medication_id FROM medication_pens WHERE user_id=$1 AND id=$2',
        [userId, id]
      );
      if (parent.rows[0])
        await client.query(
          'SELECT id FROM medications WHERE user_id=$1 AND id=$2 FOR UPDATE',
          [userId, parent.rows[0].medication_id]
        );
    }
    let queueMedicationId: string | null = null;
    if (data.expected_preparation_queue_state !== undefined) {
      const selected = await client.query<{ medication_id: string }>(
        'SELECT medication_id FROM medication_pens WHERE user_id=$1 AND id=$2',
        [userId, id]
      );
      queueMedicationId = selected.rows[0]?.medication_id ?? null;
      if (!queueMedicationId)
        throw courseProblem(
          'This queued vial changed. Refresh the stock and review preparation again.'
        );
      const medication = await client.query(
        'SELECT id FROM medications WHERE user_id=$1 AND id=$2 FOR SHARE',
        [userId, queueMedicationId]
      );
      if (!medication.rows.length)
        throw courseProblem(
          'This queued vial changed. Refresh the stock and review preparation again.'
        );
    }
    const exact = data.preparation
      ? preparationCreationValues(data.preparation)
      : null;
    const locked = await client.query(
      'SELECT * FROM medication_pens WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId]
    );
    const existing = locked.rows[0];
    if (existing && data.prescription_id !== undefined)
      await validatePrescriptionLink(
        client,
        userId,
        existing.medication_id,
        data,
        existing.prescription_id
      );
    if (data.expected_preparation_queue_state !== undefined) {
      const row = (await loadInventoryDashboardStock(client, userId, id))[0];
      if (
        !data.preparation ||
        !row ||
        row.medication_id !== queueMedicationId ||
        classifyInventoryPreparation(row) !== 'needs_preparation' ||
        inventoryPreparationQueueState(row, userId) !==
          data.expected_preparation_queue_state
      )
        throw courseProblem(
          'This queued vial changed. Refresh the stock and review preparation again.'
        );
    }
    if (data.lifecycle_intent && data.status === undefined)
      throw badPreparation('A deliberate lifecycle change requires a status.');
    if (
      existing?.finished_at &&
      !data.lifecycle_intent &&
      data.status !== undefined &&
      data.status !== existing.status
    ) {
      throw badPreparation(
        'Use an explicit lifecycle action to change retired stock.'
      );
    }

    if (!existing) {
      await client.query('COMMIT');
      return null;
    }
    const labelMass =
      data.label_mass_mg === undefined
        ? existing.label_mass_mg
        : data.label_mass_mg;
    if (
      (data.kind ?? existing.kind) !== 'vial' &&
      labelMass !== null &&
      labelMass !== undefined
    )
      throw badPreparation(
        'Clear the vial label amount before changing this stock to a pen.'
      );
    const snapshot = await client.query(
      'SELECT * FROM medication_preparations WHERE pen_id=$1 AND user_id=$2',
      [id, userId]
    );
    const prep = snapshot.rows[0];
    if (prep) {
      if (data.preparation) {
        const same =
          data.preparation.mode === prep.mode &&
          data.preparation.mass_unit === prep.mass_unit &&
          data.preparation.mass_value === Number(prep.mass_value) &&
          data.preparation.final_volume_ml === Number(prep.final_volume_ml) &&
          data.preparation.prepared_date === prep.prepared_date &&
          (data.preparation.diluent ?? null) === prep.diluent &&
          (!('label_concentration_value' in data.preparation) ||
            (Number(data.preparation.label_concentration_value) ===
              Number(prep.label_concentration_value) &&
              'label_concentration_unit' in data.preparation &&
              data.preparation.label_concentration_unit ===
                prep.label_concentration_unit));
        if (!same)
          throw badPreparation('Saved preparation inputs are immutable.');
      }
      if (
        (data.kind !== undefined && data.kind !== 'vial') ||
        (data.volume_ml !== undefined &&
          data.volume_ml !== Number(prep.final_volume_ml)) ||
        (data.concentration_mg_ml !== undefined &&
          data.concentration_mg_ml !== Number(prep.concentration_mg_ml))
      ) {
        throw badPreparation(
          'Vial concentration and volume must match its immutable preparation.'
        );
      }
      // Legacy clients may echo rounded numeric display fields on metadata edits.
      // Their equality was checked above; keep the exact stored canonical quantities.
      data = { ...data };
      delete data.volume_ml;
      delete data.concentration_mg_ml;
    } else if (data.preparation) {
      const history = await client.query(
        'SELECT COUNT(*) AS count FROM injection_entries WHERE pen_id=$1 AND user_id=$2',
        [id, userId]
      );
      if (
        Number(data.doses_used ?? 0) !== 0 ||
        Number(existing.doses_used) !== 0 ||
        Number(history.rows[0]?.count) > 0
      )
        throw badPreparation(
          'Only unused stock can receive a preparation snapshot.'
        );
      if ((data.kind ?? existing.kind) !== 'vial')
        throw badPreparation('Preparation requires a vial.');
      const canonical = preparationValues(data.preparation);
      if (
        (data.concentration_mg_ml !== null &&
          data.concentration_mg_ml !== undefined &&
          data.concentration_mg_ml !== canonical.concentration_mg_ml) ||
        (data.volume_ml !== null &&
          data.volume_ml !== undefined &&
          data.volume_ml !== data.preparation.final_volume_ml)
      )
        throw badPreparation(
          'Vial concentration and volume must match its preparation.'
        );
      await client.query(
        `INSERT INTO medication_preparations (pen_id,user_id,medication_id,mode,mass_value,mass_unit,final_volume_ml,mass_mg,concentration_mg_ml,prepared_date,diluent,label_concentration_value,label_concentration_unit)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          userId,
          existing.medication_id,
          data.preparation.mode,
          exact?.mass_value ?? data.preparation.mass_value,
          data.preparation.mass_unit,
          exact?.final_volume_ml ?? data.preparation.final_volume_ml,
          exact?.mass_mg ?? canonical.mass_mg,
          exact?.concentration_mg_ml ?? canonical.concentration_mg_ml,
          data.preparation.prepared_date,
          data.preparation.diluent ?? null,
          'label_concentration_value' in data.preparation
            ? data.preparation.label_concentration_value
            : null,
          'label_concentration_unit' in data.preparation
            ? data.preparation.label_concentration_unit
            : null,
        ]
      );
      data = {
        ...data,
        concentration_mg_ml: canonical.concentration_mg_ml,
        volume_ml: data.preparation.final_volume_ml,
      };
    }
    data = { ...data, ...resolveBud(data, existing) };
    if (existing) {
      const history = await client.query(
        'SELECT COUNT(*) AS count FROM injection_entries WHERE pen_id = $1 AND user_id = $2',
        [id, userId]
      );
      if (
        Number(history.rows[0]?.count) > 0 ||
        Number(existing.doses_used) > 0
      ) {
        for (const field of [
          'kind',
          'volume_ml',
          'concentration_mg_ml',
        ] as const) {
          if (
            data[field] !== undefined &&
            (field === 'kind'
              ? data[field] !== existing[field]
              : Number(data[field]) !== Number(existing[field]))
          ) {
            throw Object.assign(
              new Error(
                'Preparation details cannot change after stock has been used. Add a new vial instead.'
              ),
              { status: 400, statusCode: 400 }
            );
          }
        }
      }
    }
    if (data.lifecycle_intent && data.status) {
      await client.query(
        "UPDATE medication_pens SET finished_at=CASE WHEN $3 IN ('finished','discarded') THEN NOW() ELSE NULL END WHERE id=$1 AND user_id=$2",
        [id, userId, data.status]
      );
      await client.query(
        'INSERT INTO medication_stock_status_audit(user_id,pen_id,old_status,new_status) VALUES($1,$2,$3,$4)',
        [userId, id, existing.status, data.status]
      );
    }
    const updates: string[] = [];
    const values: unknown[] = [id, userId];
    let index = 3;

    const fields: (keyof UpdatePenBody)[] = [
      'prescription_id',
      'label_mass_mg',
      'lot_number',
      'storage_location',
      'bud_mode',
      'bud_interval_days',
      'bud_base_date',
      'bud_source',
      'kind',
      'label',
      'dose_mg',
      'concentration_mg_ml',
      'volume_ml',
      'doses_total',
      'doses_used',
      'status',
      'opened_at',
      'expiry_date',
      'bud_date',
      'reorder_flag',
      'reorder_threshold',
      'notes',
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
          values.push(
            !prep && exact && key === 'concentration_mg_ml'
              ? exact.concentration_mg_ml
              : !prep && exact && key === 'volume_ml'
                ? exact.final_volume_ml
                : data[key]
          );
        }
        index++;
      }
    }

    if (updates.length === 0) {
      const current = await client.query(
        `SELECT ${penColumns(userId)} FROM medication_pens WHERE id = $1 AND user_id = $2`,
        [id, userId]
      );
      await client.query('COMMIT');
      return current.rows[0] ?? null;
    }

    const query = `UPDATE medication_pens SET
                     ${updates.join(',\n')},
                     updated_at = NOW()
                   WHERE id = $1 AND user_id = $2
                   RETURNING ${penColumns(userId)}`;

    const result = await client.query(query, values);
    await client.query('COMMIT');
    return result.rows[0] ?? null;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function deletePen(userId: string, id: string) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const pen = await client.query(
      'SELECT doses_used FROM medication_pens WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [id, userId]
    );
    const history = await client.query(
      'SELECT COUNT(*) AS count FROM injection_entries WHERE pen_id=$1 AND user_id=$2',
      [id, userId]
    );
    if (
      Number(pen.rows[0]?.doses_used) > 0 ||
      Number(history.rows[0]?.count) > 0
    ) {
      throw badPreparation(
        'Stock with recorded use cannot be removed; retain it for injection history.'
      );
    }
    const result = await client.query(
      'DELETE FROM medication_pens WHERE id=$1 AND user_id=$2 RETURNING id',
      [id, userId]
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

export { createPen, listPens, updatePen, deletePen };
export default { createPen, findPen, listPens, updatePen, deletePen };
