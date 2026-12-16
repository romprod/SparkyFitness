-- Kits and certificates of analysis (COAs). Purely additive: vials, invoices and doses are read,
-- never changed.
--
-- A kit is a box of vials (or pens) of one medicine as it arrived: usually one invoice line of
-- ten vials, with the batch code printed on the box. Each kit has its own page, so a QR code on
-- the box or on a vial can open it. A vial is in at most one kit; deleting a kit leaves its vials.
--
-- A COA is a lab's test of a batch: who tested it, when, the report's code, and what it measured
-- per compound (one row per compound, so a blend lists each part). Its original (a PDF or photo)
-- is a health document of kind 'coa'. A kit can carry several COAs (the vendor's and one you paid
-- for yourself) and one COA can cover several kits of the same batch.
CREATE TABLE IF NOT EXISTS public.medication_kits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  medication_id UUID NOT NULL REFERENCES public.medications(id) ON DELETE CASCADE,
  purchase_item_id UUID,
  label TEXT NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  batch_code TEXT CHECK (batch_code IS NULL OR length(btrim(batch_code)) BETWEEN 1 AND 100),
  vendor TEXT CHECK (vendor IS NULL OR length(btrim(vendor)) BETWEEN 1 AND 120),
  received_date DATE,
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT medication_kits_id_user UNIQUE (id, user_id),
  CONSTRAINT medication_kits_id_user_medication UNIQUE (id, user_id, medication_id),
  -- Deleting the invoice line keeps the kit; only the link goes.
  CONSTRAINT medication_kits_purchase_item FOREIGN KEY (purchase_item_id, user_id)
    REFERENCES public.medication_purchase_items(id, user_id) ON DELETE SET NULL (purchase_item_id)
);
CREATE INDEX IF NOT EXISTS medication_kits_owner ON public.medication_kits (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS medication_kits_purchase_item_idx ON public.medication_kits (purchase_item_id) WHERE purchase_item_id IS NOT NULL;
DROP TRIGGER IF EXISTS set_timestamp ON public.medication_kits;
CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.medication_kits
  FOR EACH ROW EXECUTE PROCEDURE trigger_set_timestamp();

-- The vial and the kit must be the same owner's and the same medicine's: both keys carry the
-- owner and the medicine, so the database refuses anything else.
CREATE TABLE IF NOT EXISTS public.medication_kit_vials (
  pen_id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  medication_id UUID NOT NULL,
  kit_id UUID NOT NULL,
  position INTEGER CHECK (position IS NULL OR position BETWEEN 1 AND 999),
  CONSTRAINT medication_kit_vials_pen FOREIGN KEY (pen_id, user_id, medication_id)
    REFERENCES public.medication_pens(id, user_id, medication_id) ON DELETE CASCADE,
  CONSTRAINT medication_kit_vials_kit FOREIGN KEY (kit_id, user_id, medication_id)
    REFERENCES public.medication_kits(id, user_id, medication_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS medication_kit_vials_kit_idx ON public.medication_kit_vials (kit_id, position);
CREATE UNIQUE INDEX IF NOT EXISTS medication_kit_vials_position ON public.medication_kit_vials (kit_id, position) WHERE position IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.medication_coas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  medication_id UUID REFERENCES public.medications(id) ON DELETE SET NULL,
  lab TEXT CHECK (lab IS NULL OR length(btrim(lab)) BETWEEN 1 AND 120),
  report_code TEXT CHECK (report_code IS NULL OR length(btrim(report_code)) BETWEEN 1 AND 100),
  batch_code TEXT CHECK (batch_code IS NULL OR length(btrim(batch_code)) BETWEEN 1 AND 100),
  product_name TEXT CHECK (product_name IS NULL OR length(btrim(product_name)) BETWEEN 1 AND 200),
  tested_date DATE,
  reported_date DATE,
  identity TEXT CHECK (identity IS NULL OR length(btrim(identity)) BETWEEN 1 AND 200),
  endotoxin TEXT CHECK (endotoxin IS NULL OR length(btrim(endotoxin)) BETWEEN 1 AND 300),
  verify_url TEXT CHECK (verify_url IS NULL OR (verify_url ~* '^https?://' AND length(verify_url) <= 500)),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'pdf', 'picture')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT medication_coas_id_user UNIQUE (id, user_id)
);
CREATE INDEX IF NOT EXISTS medication_coas_owner ON public.medication_coas (user_id, created_at DESC);
DROP TRIGGER IF EXISTS set_timestamp ON public.medication_coas;
CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.medication_coas
  FOR EACH ROW EXECUTE PROCEDURE trigger_set_timestamp();

-- What the lab measured, one row per compound. label_mg is what the vial says it holds.
CREATE TABLE IF NOT EXISTS public.medication_coa_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  coa_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  label_mg NUMERIC CHECK (label_mg IS NULL OR (label_mg > 0 AND label_mg <= 100000)),
  measured_mg NUMERIC CHECK (measured_mg IS NULL OR (measured_mg >= 0 AND measured_mg <= 100000)),
  purity_pct NUMERIC CHECK (purity_pct IS NULL OR (purity_pct >= 0 AND purity_pct <= 100)),
  sort_index INTEGER NOT NULL CHECK (sort_index BETWEEN 0 AND 99),
  CONSTRAINT medication_coa_components_order UNIQUE (coa_id, sort_index),
  CONSTRAINT medication_coa_components_coa FOREIGN KEY (coa_id, user_id)
    REFERENCES public.medication_coas(id, user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.medication_kit_coas (
  kit_id UUID NOT NULL,
  coa_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (kit_id, coa_id),
  CONSTRAINT medication_kit_coas_kit FOREIGN KEY (kit_id, user_id)
    REFERENCES public.medication_kits(id, user_id) ON DELETE CASCADE,
  CONSTRAINT medication_kit_coas_coa FOREIGN KEY (coa_id, user_id)
    REFERENCES public.medication_coas(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS medication_kit_coas_coa_idx ON public.medication_kit_coas (coa_id);

-- A kit or COA names only the owner's own medicine; the owner of a row never changes.
CREATE OR REPLACE FUNCTION public.check_medication_kit_coa_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME NOT IN ('medication_kits', 'medication_coas')
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' OR TG_OP NOT IN ('INSERT', 'UPDATE')
  THEN RAISE EXCEPTION 'Invalid kit/COA guard binding'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id
  THEN RAISE EXCEPTION 'Kit and COA ownership is immutable'; END IF;
  IF NEW.medication_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.medications m WHERE m.id = NEW.medication_id AND m.user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'A kit or COA can only name the owner''s own medication'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS medication_kit_scope ON public.medication_kits;
CREATE TRIGGER medication_kit_scope BEFORE INSERT OR UPDATE ON public.medication_kits
  FOR EACH ROW EXECUTE FUNCTION public.check_medication_kit_coa_scope();
DROP TRIGGER IF EXISTS medication_coa_scope ON public.medication_coas;
CREATE TRIGGER medication_coa_scope BEFORE INSERT OR UPDATE ON public.medication_coas
  FOR EACH ROW EXECUTE FUNCTION public.check_medication_kit_coa_scope();

-- Stored originals may now be a COA, tied to at most one COA record. Deleting a COA deletes its
-- originals (medicationKitRepository.deleteCoa); SET NULL only covers a row removed another way.
ALTER TABLE public.health_documents DROP CONSTRAINT IF EXISTS health_documents_kind_check;
ALTER TABLE public.health_documents ADD CONSTRAINT health_documents_kind_check
  CHECK (kind IN ('prescription', 'lab_report', 'dexa_report', 'rmr_report', 'ecg_report', 'coa', 'other'));

ALTER TABLE public.health_documents
  ADD COLUMN IF NOT EXISTS medication_coa_id UUID REFERENCES public.medication_coas(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS health_documents_coa ON public.health_documents (medication_coa_id) WHERE medication_coa_id IS NOT NULL;

ALTER TABLE public.health_documents DROP CONSTRAINT IF EXISTS health_documents_one_record;
ALTER TABLE public.health_documents ADD CONSTRAINT health_documents_one_record
  CHECK (num_nonnulls(body_comp_scan_id, metabolic_test_id, ecg_recording_id, medication_coa_id) <= 1);

-- A document can only be tied to the owner's own scan, test, recording or COA.
CREATE OR REPLACE FUNCTION public.check_health_document_links() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body_comp_scan_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.body_comp_scans s WHERE s.id = NEW.body_comp_scan_id AND s.user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'A document can only be linked to the owner''s own scan'; END IF;
  IF NEW.metabolic_test_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.metabolic_tests t WHERE t.id = NEW.metabolic_test_id AND t.user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'A document can only be linked to the owner''s own test'; END IF;
  IF NEW.ecg_recording_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.ecg_recordings e WHERE e.id = NEW.ecg_recording_id AND e.user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'A document can only be linked to the owner''s own ECG recording'; END IF;
  IF NEW.medication_coa_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.medication_coas c WHERE c.id = NEW.medication_coa_id AND c.user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'A document can only be linked to the owner''s own COA'; END IF;
  RETURN NEW;
END;
$$;
