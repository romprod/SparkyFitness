import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createMockDbClient,
  type MockDbClient,
} from './helpers/mockDbClient.js';
import medicationRepository from '../models/medicationRepository.js';
import { v4 as uuidv4 } from 'uuid';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
}));

vi.mock('../models/medicationCourseRepository.js', () => ({
  guardLegacyScheduleMutation: vi.fn(),
}));

describe('medicationRepository', () => {
  let mockClient: MockDbClient;
  const userId = uuidv4();
  const scheduleId = uuidv4();

  beforeEach(() => {
    mockClient = createMockDbClient();
    vi.mocked(getClient).mockResolvedValue(mockClient);
    mockClient.query.mockReset();
    mockClient.query
      .mockResolvedValue({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('updateSchedule', () => {
    it('passes explicit nulls through to the SQL params', async () => {
      mockClient.query.mockResolvedValueOnce({
        rows: [{ id: scheduleId, schedule_type_id: 'daily' }],
      });

      const result = await medicationRepository.updateSchedule(
        userId,
        scheduleId,
        {
          schedule_type_id: 'daily',
          time_of_day: '09:00',
          days_of_week: null,
          interval_days: null,
        }
      );

      const [sql, values] = mockClient.query.mock.calls.find(([sql]) =>
        String(sql).includes('UPDATE medication_schedules')
      )!;
      expect(sql).toContain('UPDATE medication_schedules');
      expect(sql).toContain('schedule_type_id = $3');
      expect(sql).toContain('time_of_day = $4');
      expect(sql).toContain('days_of_week = $5');
      expect(sql).toContain('interval_days = $6');
      expect(sql).toContain('WHERE id = $1 AND user_id = $2');
      expect(values).toEqual([
        scheduleId,
        userId,
        'daily',
        '09:00',
        null,
        null,
      ]);
      expect(result).toEqual({ id: scheduleId, schedule_type_id: 'daily' });
    });

    it('returns the current row without updating on an empty patch', async () => {
      mockClient.query.mockResolvedValueOnce({
        rows: [{ id: scheduleId }],
      });

      const result = await medicationRepository.updateSchedule(
        userId,
        scheduleId,
        {}
      );

      const [sql, values] = mockClient.query.mock.calls.find(([sql]) =>
        String(sql).includes('SELECT id, medication_id')
      )!;
      expect(sql).toContain('SELECT');
      expect(sql).not.toContain('UPDATE');
      expect(values).toEqual([scheduleId, userId]);
      expect(result).toEqual({ id: scheduleId });
    });

    it('produces no SET clause for omitted custom_fields and source', async () => {
      mockClient.query.mockResolvedValueOnce({
        rows: [{ id: scheduleId }],
      });

      await medicationRepository.updateSchedule(userId, scheduleId, {
        time_of_day: '07:30',
        source: 'sneaky',
      });

      const [sql, values] = mockClient.query.mock.calls.find(([sql]) =>
        String(sql).includes('UPDATE medication_schedules')
      )!;
      expect(sql).not.toContain('custom_fields =');
      expect(sql).not.toContain('source =');
      expect(values).toEqual([scheduleId, userId, '07:30']);
    });

    it('returns null when the schedule does not exist for the user', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [] });
      const result = await medicationRepository.updateSchedule(
        userId,
        scheduleId,
        { active: false }
      );
      expect(result).toBeNull();
    });
  });

  describe('createMedication transaction ownership', () => {
    const body = {
      name: 'Test med',
      schedules: [{ schedule_type_id: 'daily' }],
    } as Parameters<typeof medicationRepository.createMedication>[1];
    const sqlOf = () => mockClient.query.mock.calls.map(([sql]) => String(sql));

    beforeEach(() => {
      mockClient.query.mockReset();
      mockClient.query.mockResolvedValue({ rows: [{ id: 'med-1' }] });
    });

    it('does not begin, commit, roll back or release a joined client', async () => {
      const result = await medicationRepository.createMedication(
        userId,
        body,
        mockClient as never
      );
      const sql = sqlOf();
      expect(sql).not.toContain('BEGIN');
      expect(sql).not.toContain('COMMIT');
      expect(sql).not.toContain('ROLLBACK');
      expect(sql.some((q) => q.includes('INSERT INTO medications'))).toBe(true);
      expect(
        sql.some((q) => q.includes('INSERT INTO medication_schedules'))
      ).toBe(true);
      expect(getClient).not.toHaveBeenCalled();
      expect(mockClient.release).not.toHaveBeenCalled();
      expect(result.schedules).toHaveLength(1);
    });

    it('lets a joined client error propagate without rolling back', async () => {
      mockClient.query.mockRejectedValueOnce(new Error('boom'));
      await expect(
        medicationRepository.createMedication(userId, body, mockClient as never)
      ).rejects.toThrow('boom');
      expect(sqlOf()).not.toContain('ROLLBACK');
      expect(mockClient.release).not.toHaveBeenCalled();
    });

    it('owns the transaction and releases when no client is joined', async () => {
      await medicationRepository.createMedication(userId, body);
      const sql = sqlOf();
      expect(sql[0]).toBe('BEGIN');
      expect(sql[sql.length - 1]).toBe('COMMIT');
      expect(sql).not.toContain('ROLLBACK');
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('rolls back and releases on error when it owns the client', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error('boom'));
      await expect(
        medicationRepository.createMedication(userId, body)
      ).rejects.toThrow('boom');
      const sql = sqlOf();
      expect(sql[0]).toBe('BEGIN');
      expect(sql).toContain('ROLLBACK');
      expect(sql).not.toContain('COMMIT');
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });
  });
});
