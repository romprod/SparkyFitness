import { z } from 'zod';

export const ecgRecordingsIdSchema = z.string().or(z.number());

export const ecgRecordingsSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  recorded_at: z.date(),
  recorded_local_key: z.string(),
  local_day: z.date(),
  tz: z.string(),
  result: z.string(),
  avg_heart_rate_bpm: z.number().int().nullable().optional(),
  symptoms: z.string().nullable().optional(),
  interpretation: z.string().nullable().optional(),
  lead_note: z.string().nullable().optional(),
  duration_sec: z.number().int().nullable().optional(),
  paper_speed_mm_s: z.number().nullable().optional(),
  gain_mm_mv: z.number().nullable().optional(),
  sample_rate_hz: z.number().int().nullable().optional(),
  device_model: z.string().nullable().optional(),
  device_software: z.string().nullable().optional(),
  ecg_app_version: z.string().nullable().optional(),
  connect_web_version: z.string().nullable().optional(),
  pdf_template_version: z.string().nullable().optional(),
  backend_version: z.string().nullable().optional(),
  waveform: z.unknown().nullable().optional(),
  waveform_points: z.number().int().nullable().optional(),
  source_hash: z.string(),
  notes: z.string().nullable().optional(),
  created_at: z.date().optional(),
  updated_at: z.date().optional(),
});

export const ecgRecordingsInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string().optional(),
  recorded_at: z.date().optional(),
  recorded_local_key: z.string().optional(),
  local_day: z.date().optional(),
  tz: z.string().optional(),
  result: z.string().optional(),
  avg_heart_rate_bpm: z.number().int().nullable().optional(),
  symptoms: z.string().nullable().optional(),
  interpretation: z.string().nullable().optional(),
  lead_note: z.string().nullable().optional(),
  duration_sec: z.number().int().nullable().optional(),
  paper_speed_mm_s: z.number().nullable().optional(),
  gain_mm_mv: z.number().nullable().optional(),
  sample_rate_hz: z.number().int().nullable().optional(),
  device_model: z.string().nullable().optional(),
  device_software: z.string().nullable().optional(),
  ecg_app_version: z.string().nullable().optional(),
  connect_web_version: z.string().nullable().optional(),
  pdf_template_version: z.string().nullable().optional(),
  backend_version: z.string().nullable().optional(),
  waveform: z.unknown().nullable().optional(),
  waveform_points: z.number().int().nullable().optional(),
  source_hash: z.string().optional(),
  notes: z.string().nullable().optional(),
  created_at: z.date().optional(),
  updated_at: z.date().optional(),
});

export const ecgRecordingsMutatorSchema =
  ecgRecordingsInitializerSchema.partial();

export type EcgRecordings = z.infer<typeof ecgRecordingsSchema>;
export type EcgRecordingsInitializer = z.infer<
  typeof ecgRecordingsInitializerSchema
>;
export type EcgRecordingsMutator = z.infer<typeof ecgRecordingsMutatorSchema>;
