import { z } from 'zod';
import { isDayString } from '../../utils/timezone.ts';

/**
 * Kits (a box of vials of one medicine, usually one invoice line) and certificates of analysis
 * (a lab's test of a batch). Owner only, like invoices.
 */

/** Optional text: blank means not given. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));
const day = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((value) => (value ? value : null))
  .refine(
    (value) => value === null || isDayString(value),
    'Use a real date (YYYY-MM-DD)'
  );
const mg = (min: number, minMessage: string) =>
  z
    .number()
    .finite()
    .min(min, minMessage)
    .max(100000, 'That is more than any vial holds')
    .nullable()
    .optional()
    .transform((value) => value ?? null);

export const medicationKitVialInputSchema = z.object({
  pen_id: z.string().uuid(),
  position: z.number().int().min(1).max(999).nullable().optional(),
});

const kitFields = {
  label: z
    .string()
    .trim()
    .min(1, 'Give the kit a name')
    .max(120, 'Use 120 characters or fewer'),
  batch_code: text(100),
  vendor: text(120),
  received_date: day,
  notes: text(2000),
  purchase_item_id: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  vials: z
    .array(medicationKitVialInputSchema)
    .max(100, 'A kit holds 100 vials at most')
    .default([])
    .refine(
      (vials) => new Set(vials.map((v) => v.pen_id)).size === vials.length,
      'A vial is listed twice'
    )
    .refine((vials) => {
      const positions = vials
        .map((v) => v.position)
        .filter((p): p is number => p != null);
      return new Set(positions).size === positions.length;
    }, 'Two vials have the same number'),
};

export const medicationKitCreateSchema = z.object({
  medication_id: z.string().uuid(),
  ...kitFields,
});
export type MedicationKitCreateInput = z.output<
  typeof medicationKitCreateSchema
>;
/** A kit's medicine never changes; everything else can. */
export const medicationKitUpdateSchema = z.object(kitFields);
export type MedicationKitUpdateInput = z.output<
  typeof medicationKitUpdateSchema
>;

export const medicationKitsFromPurchasesSchema = z.object({
  purchase_item_ids: z.array(z.string().uuid()).min(1).max(50),
});

/** How a COA's figures were entered: typed, read from a PDF's text, or read from a picture by AI. */
export const MEDICATION_COA_SOURCES = ['manual', 'pdf', 'picture'] as const;
export type MedicationCoaSource = (typeof MEDICATION_COA_SOURCES)[number];

export const medicationCoaComponentInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Name the compound')
    .max(120, 'Use 120 characters or fewer'),
  label_mg: mg(0.000001, 'The label amount must be above 0'),
  measured_mg: mg(0, 'The measured amount cannot be below 0'),
  purity_pct: z
    .number()
    .finite()
    .min(0, 'Purity is 0 to 100%')
    .max(100, 'Purity is 0 to 100%')
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});
export type MedicationCoaComponentInput = z.output<
  typeof medicationCoaComponentInputSchema
>;

const coaFields = {
  medication_id: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  lab: text(120),
  report_code: text(100),
  batch_code: text(100),
  product_name: text(200),
  tested_date: day,
  reported_date: day,
  identity: text(200),
  endotoxin: text(300),
  verify_url: text(500).refine(
    (value) => value === null || /^https?:\/\/\S+$/i.test(value),
    'Use a web address starting with https://'
  ),
  source: z.enum(MEDICATION_COA_SOURCES).default('manual'),
  notes: text(2000),
  components: z
    .array(medicationCoaComponentInputSchema)
    .max(10, 'Ten compounds at most')
    .default([]),
};

export const medicationCoaCreateSchema = z.object({
  ...coaFields,
  /** Kits this COA covers, linked when it is saved. */
  kit_ids: z.array(z.string().uuid()).max(50).default([]),
  /** A stored original (uploaded as a health document) to tie to this COA. */
  document_id: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});
export type MedicationCoaCreateInput = z.output<
  typeof medicationCoaCreateSchema
>;
export const medicationCoaUpdateSchema = z.object(coaFields);
export type MedicationCoaUpdateInput = z.output<
  typeof medicationCoaUpdateSchema
>;

export const medicationCoaReadDocumentSchema = z.object({
  document_id: z.string().uuid(),
});

// ---- responses ----

const nullableText = z.string().nullable();

export const medicationCoaComponentSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  label_mg: z.number().nullable(),
  measured_mg: z.number().nullable(),
  purity_pct: z.number().nullable(),
  sort_index: z.number().int(),
});
export type MedicationCoaComponent = z.infer<
  typeof medicationCoaComponentSchema
>;

export const medicationCoaDocumentSchema = z.object({
  id: z.string().uuid(),
  original_name: z.string(),
  mime: z.string(),
  size_bytes: z.number(),
});

export const medicationCoaSchema = z.object({
  id: z.string().uuid(),
  medication_id: z.string().uuid().nullable(),
  medication_name: nullableText,
  lab: nullableText,
  report_code: nullableText,
  batch_code: nullableText,
  product_name: nullableText,
  tested_date: nullableText,
  reported_date: nullableText,
  identity: nullableText,
  endotoxin: nullableText,
  verify_url: nullableText,
  source: z.enum(MEDICATION_COA_SOURCES),
  notes: nullableText,
  components: z.array(medicationCoaComponentSchema),
  kit_ids: z.array(z.string().uuid()),
  documents: z.array(medicationCoaDocumentSchema),
  created_at: z.string(),
});
export type MedicationCoa = z.infer<typeof medicationCoaSchema>;

export const medicationKitVialSchema = z.object({
  pen_id: z.string().uuid(),
  position: z.number().int().nullable(),
  kind: z.string(),
  label: nullableText,
  status: z.string(),
  lot_number: nullableText,
  label_mass_mg: z.number().nullable(),
  expiry_date: nullableText,
  bud_date: nullableText,
  opened_at: nullableText,
});
export type MedicationKitVial = z.infer<typeof medicationKitVialSchema>;

export const medicationKitPurchaseSchema = z.object({
  purchase_id: z.string().uuid(),
  purchase_item_id: z.string().uuid(),
  vendor: nullableText,
  ordered_date: z.string(),
  received_date: nullableText,
  description: z.string(),
});

export const MEDICATION_KIT_COA_STATUSES = [
  'none',
  'ok',
  'attention',
  'other_batch',
  'unchecked',
] as const;
export type MedicationKitCoaStatus =
  (typeof MEDICATION_KIT_COA_STATUSES)[number];

export const medicationKitSummarySchema = z.object({
  id: z.string().uuid(),
  medication_id: z.string().uuid(),
  medication_name: z.string(),
  label: z.string(),
  batch_code: nullableText,
  vendor: nullableText,
  received_date: nullableText,
  notes: nullableText,
  purchase: medicationKitPurchaseSchema.nullable(),
  vial_count: z.number().int(),
  status_counts: z.record(z.string(), z.number().int()),
  coa_count: z.number().int(),
  coa_status: z.enum(MEDICATION_KIT_COA_STATUSES),
  created_at: z.string(),
});
export type MedicationKitSummary = z.infer<typeof medicationKitSummarySchema>;

export const medicationKitDetailSchema = medicationKitSummarySchema.extend({
  vials: z.array(medicationKitVialSchema),
  coas: z.array(medicationCoaSchema),
});
export type MedicationKitDetail = z.infer<typeof medicationKitDetailSchema>;

/** An invoice medicine line whose vials are not in any kit yet. */
export const medicationUnkittedLineSchema = z.object({
  purchase_item_id: z.string().uuid(),
  medication_id: z.string().uuid(),
  medication_name: z.string(),
  description: z.string(),
  vendor: nullableText,
  ordered_date: z.string(),
  vial_count: z.number().int(),
});
export type MedicationUnkittedLine = z.infer<
  typeof medicationUnkittedLineSchema
>;

export const medicationKitListSchema = z.object({
  kits: z.array(medicationKitSummarySchema),
  unkitted_lines: z.array(medicationUnkittedLineSchema),
});
export type MedicationKitList = z.infer<typeof medicationKitListSchema>;

/** Vials of a medicine that could go in a kit: not in another kit already. */
export const medicationKitCandidateSchema = medicationKitVialSchema.extend({
  kit_id: z.string().uuid().nullable(),
  purchase_item_id: z.string().uuid().nullable(),
});
export const medicationKitCandidatesSchema = z.object({
  vials: z.array(medicationKitCandidateSchema),
});
export type MedicationKitCandidate = z.infer<
  typeof medicationKitCandidateSchema
>;

export const medicationCoaListSchema = z.object({
  coas: z.array(medicationCoaSchema),
});

/** What was read from a COA's PDF, for the owner to check before anything is saved. */
export const medicationCoaDraftSchema = z.object({
  lab: nullableText,
  report_code: nullableText,
  batch_code: nullableText,
  product_name: nullableText,
  tested_date: nullableText,
  reported_date: nullableText,
  identity: nullableText,
  endotoxin: nullableText,
  verify_url: nullableText,
  /** Results with no field of their own, such as heavy metals, to keep in the COA's notes. */
  notes: nullableText.default(null),
  /** How the figures were read: a PDF's text, or a picture by AI; null when nothing was read. */
  source: z.enum(['pdf', 'picture']).nullable().default(null),
  components: z.array(
    z.object({
      name: z.string(),
      label_mg: z.number().nullable(),
      measured_mg: z.number().nullable(),
      purity_pct: z.number().nullable(),
      /** Each reading when several vials were tested; the figure above is their average. */
      measured_readings: z.array(z.number()).default([]),
      purity_readings: z.array(z.number()).default([]),
    })
  ),
  /** Why something could not be read, in words to show the owner. */
  warnings: z.array(z.string()),
});
export type MedicationCoaDraft = z.infer<typeof medicationCoaDraftSchema>;
