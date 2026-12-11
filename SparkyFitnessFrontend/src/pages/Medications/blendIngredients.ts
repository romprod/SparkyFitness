import type { MedicationBlend } from '@workspace/shared';
import type { Medication, MedicationDetail } from '@/types/medications';

/**
 * Records that only name an ingredient of a listed blend: no dose and no schedule of their own, so
 * there is nothing to log against them. The blend is what gets injected.
 */
export function ingredientOnlyIds(
  medications: readonly Medication[],
  blends: readonly MedicationBlend[] | undefined
): Set<string> {
  const active = new Set(
    medications.filter((med) => med.is_active !== false).map((med) => med.id)
  );
  const parts = new Set(
    (blends ?? [])
      .filter((blend) => active.has(blend.blend_medication_id))
      .flatMap((blend) =>
        blend.components.map((part) => part.component_medication_id)
      )
  );
  return new Set(
    medications
      .filter(
        (med) =>
          parts.has(med.id) &&
          med.dose_amount == null &&
          !(med as MedicationDetail).schedules?.length
      )
      .map((med) => med.id)
  );
}
