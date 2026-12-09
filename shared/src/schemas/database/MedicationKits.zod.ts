import { z } from 'zod';
const id = z.string().uuid();
const stamp = z.union([z.date(), z.string()]);
const day = z.union([z.date(), z.string()]).nullable();

/** A box of vials of one medicine as it arrived, usually one invoice line. */
export const medicationKitsSchema = z.object({
  id,
  user_id: id,
  medication_id: id,
  purchase_item_id: id.nullable(),
  label: z.string(),
  batch_code: z.string().nullable(),
  vendor: z.string().nullable(),
  received_date: day,
  notes: z.string().nullable(),
  created_at: stamp,
  updated_at: stamp,
});
export const medicationKitVialsSchema = z.object({
  pen_id: id,
  user_id: id,
  medication_id: id,
  kit_id: id,
  position: z.number().int().nullable(),
});
/** A lab's certificate of analysis for a batch. */
export const medicationCoasSchema = z.object({
  id,
  user_id: id,
  medication_id: id.nullable(),
  lab: z.string().nullable(),
  report_code: z.string().nullable(),
  batch_code: z.string().nullable(),
  product_name: z.string().nullable(),
  tested_date: day,
  reported_date: day,
  identity: z.string().nullable(),
  endotoxin: z.string().nullable(),
  verify_url: z.string().nullable(),
  source: z.enum(['manual', 'pdf', 'picture']),
  notes: z.string().nullable(),
  created_at: stamp,
  updated_at: stamp,
});
export const medicationCoaComponentsSchema = z.object({
  id,
  user_id: id,
  coa_id: id,
  name: z.string(),
  label_mg: z.string().nullable(),
  measured_mg: z.string().nullable(),
  purity_pct: z.string().nullable(),
  sort_index: z.number().int(),
});
export const medicationKitCoasSchema = z.object({
  kit_id: id,
  coa_id: id,
  user_id: id,
  created_at: stamp,
});
export type MedicationKits = z.infer<typeof medicationKitsSchema>;
export type MedicationKitVials = z.infer<typeof medicationKitVialsSchema>;
export type MedicationCoas = z.infer<typeof medicationCoasSchema>;
export type MedicationCoaComponents = z.infer<
  typeof medicationCoaComponentsSchema
>;
export type MedicationKitCoas = z.infer<typeof medicationKitCoasSchema>;
