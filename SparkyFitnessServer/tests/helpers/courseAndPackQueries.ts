import type { Mock } from 'vitest';

/**
 * The statements a dose write adds for managed courses and tablet packs. Tests
 * of other rules answer them "nothing here", so the answers they queue line up
 * with the statements they are about.
 */
const COURSE_AND_PACK_SQL = [
  'SELECT id FROM medications WHERE id=$1 AND user_id=$2 FOR UPDATE',
  'SELECT * FROM medication_entries WHERE id=$1 AND user_id=$2',
  'FROM medication_packs',
];

/** `query` for a client whose medication has no managed course and no packs. */
export function withoutCoursesOrPacks(query: Mock) {
  return (sql: string, values?: unknown[]) =>
    COURSE_AND_PACK_SQL.some((fragment) => sql.includes(fragment))
      ? Promise.resolve({ rows: [], rowCount: 0 })
      : query(sql, values);
}
