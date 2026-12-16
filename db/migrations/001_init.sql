-- FamSaving PostgreSQL Schema, RLS, Separation-of-Duties & Audit Triggers
-- Money columns are integer UGX (BIGINT). Timezone operations use Africa/Kampala.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Non-superuser application role so PostgreSQL RLS is strictly enforced at runtime
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'famsaving_app') THEN
    CREATE ROLE famsaving_app LOGIN PASSWORD 'famsaving_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT famsaving_app TO %I', current_user);
END
$$;

-- Helper functions reading per-transaction session context
CREATE OR REPLACE FUNCTION app_profile_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_profile_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_group_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_group_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_is_treasurer() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('app.is_treasurer', true), '')::boolean, false);
$$;

-- 1. groups
CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  currency text NOT NULL DEFAULT 'UGX',
  invite_code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 2. profiles
CREATE TABLE profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  phone text NOT NULL UNIQUE,
  email text UNIQUE,
  password_hash text NOT NULL,
  next_of_kin_name text,
  next_of_kin_phone text,
  avatar_path text,
  password_reset_token text,
  password_reset_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 3. sessions (90-day sessions)
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 4. fiscal_years
CREATE TABLE fiscal_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  year integer NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closing', 'closed')),
  share_unit bigint NOT NULL DEFAULT 100000 CHECK (share_unit > 0),
  min_commitment bigint NOT NULL DEFAULT 100000 CHECK (min_commitment > 0),
  saving_months integer NOT NULL DEFAULT 11 CHECK (saving_months BETWEEN 1 AND 12),
  deadline_day integer NOT NULL DEFAULT 0 CHECK (deadline_day BETWEEN 0 AND 31),
  late_fee_per_share bigint NOT NULL DEFAULT 5000 CHECK (late_fee_per_share >= 0),
  loan_rate_monthly_bps integer NOT NULL DEFAULT 200 CHECK (loan_rate_monthly_bps >= 0),
  loan_limit_multiplier integer NOT NULL DEFAULT 10 CHECK (loan_limit_multiplier >= 1),
  rounding_unit bigint NOT NULL DEFAULT 100 CHECK (rounding_unit > 0),
  carry_negative_balance boolean NOT NULL DEFAULT false,
  closed_at timestamptz,
  closed_by uuid REFERENCES profiles(id),
  approved_by uuid REFERENCES profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (group_id, year)
);

-- 5. memberships
CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'treasurer')),
  monthly_commitment bigint NOT NULL CHECK (monthly_commitment > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'left')),
  joined_month integer NOT NULL DEFAULT 1 CHECK (joined_month BETWEEN 1 AND 12),
  left_month integer CHECK (left_month IS NULL OR left_month BETWEEN 1 AND 12),
  promotion_proposed_by uuid REFERENCES profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (profile_id, fiscal_year_id)
);

-- 6. loan_requests
CREATE TABLE loan_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  membership_id uuid NOT NULL REFERENCES memberships(id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  purpose text,
  wanted_on date,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'disbursed')),
  decided_by uuid REFERENCES profiles(id),
  decided_at timestamptz,
  decline_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 7. loans
CREATE TABLE loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  membership_id uuid NOT NULL REFERENCES memberships(id) ON DELETE RESTRICT,
  loan_request_id uuid REFERENCES loan_requests(id),
  principal bigint NOT NULL CHECK (principal > 0),
  disbursed_on date NOT NULL,
  disbursement_receipt_path text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'repaid')),
  approved_by uuid NOT NULL REFERENCES profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 8. deposits
CREATE TABLE deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  submitted_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  total_amount bigint NOT NULL CHECK (total_amount > 0),
  paid_on date NOT NULL,
  channel text,
  txn_reference text,
  receipt_path text NOT NULL,
  receipt_hash text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected', 'withdrawn')),
  reviewed_by uuid REFERENCES profiles(id),
  reviewed_at timestamptz,
  reject_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 9. deposit_lines
CREATE TABLE deposit_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  deposit_id uuid NOT NULL REFERENCES deposits(id) ON DELETE CASCADE,
  beneficiary_membership_id uuid NOT NULL REFERENCES memberships(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('saving', 'late_fee', 'loan_repayment', 'other')),
  amount bigint NOT NULL CHECK (amount > 0),
  for_month integer CHECK (for_month IS NULL OR for_month BETWEEN 1 AND 12),
  loan_id uuid REFERENCES loans(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 10. ledger_entries (STRICTLY IMMUTABLE)
CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  membership_id uuid REFERENCES memberships(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN (
    'saving',
    'late_fee_charged',
    'late_fee_paid',
    'loan_disbursed',
    'loan_interest_charged',
    'loan_repayment_interest',
    'loan_repayment_principal',
    'unit_trust_interest',
    'group_expense',
    'payout'
  )),
  amount bigint NOT NULL,
  effective_month integer NOT NULL CHECK (effective_month BETWEEN 1 AND 12),
  source_type text NOT NULL,
  source_id uuid,
  reverses_entry_id uuid REFERENCES ledger_entries(id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- Idempotent monthly loan interest posting: at most one positive charge per loan per month
CREATE UNIQUE INDEX idx_ledger_idempotent_loan_interest
  ON ledger_entries (fiscal_year_id, source_id, effective_month)
  WHERE type = 'loan_interest_charged' AND reverses_entry_id IS NULL AND amount > 0 AND source_id IS NOT NULL;

CREATE INDEX idx_ledger_fy_member ON ledger_entries (fiscal_year_id, membership_id);
CREATE INDEX idx_deposits_fy_status ON deposits (fiscal_year_id, status, created_at);
CREATE INDEX idx_deposit_lines_deposit ON deposit_lines (deposit_id);
CREATE INDEX idx_deposit_lines_beneficiary ON deposit_lines (beneficiary_membership_id);

-- 11. unit_trust_statements
CREATE TABLE unit_trust_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  period_end date NOT NULL,
  interest_amount bigint NOT NULL DEFAULT 0 CHECK (interest_amount >= 0),
  closing_balance bigint CHECK (closing_balance IS NULL OR closing_balance >= 0),
  statement_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 12. expenses
CREATE TABLE expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  spent_on date NOT NULL,
  category text NOT NULL CHECK (category IN ('withdraw_fee', 'transport', 'other')),
  amount bigint NOT NULL CHECK (amount > 0),
  note text,
  receipt_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- 13. year_end_results
CREATE TABLE year_end_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE RESTRICT,
  membership_id uuid NOT NULL REFERENCES memberships(id) ON DELETE RESTRICT,
  savings bigint NOT NULL,
  principal_owed bigint NOT NULL,
  interest_owed bigint NOT NULL,
  fees_owed bigint NOT NULL,
  share_months_num bigint NOT NULL,
  share_months_den bigint NOT NULL DEFAULT 1,
  pool_a_share bigint NOT NULL,
  pool_b_share bigint NOT NULL,
  payout_exact bigint NOT NULL,
  payout_rounded bigint NOT NULL,
  settled_amount bigint NOT NULL DEFAULT 0,
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (fiscal_year_id, membership_id)
);

-- 14. audit_log
CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  actor_id uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid NOT NULL,
  before jsonb,
  after jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_log_group_at ON audit_log (group_id, at DESC);
CREATE INDEX idx_audit_log_entity ON audit_log (entity, entity_id);

-- 15. notifications
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX idx_notifications_profile ON notifications (profile_id, created_at DESC);

-- =========================================================================
-- DATABASE TRIGGERS: IMMUTABILITY, SEPARATION OF DUTIES, AUDIT LOG
-- =========================================================================

-- 1. Strict ledger immutability (never edit or delete posted ledger entries)
CREATE OR REPLACE FUNCTION prevent_ledger_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ledger entries are immutable. Post a reversal entry with a reason instead.';
END;
$$;

CREATE TRIGGER trg_ledger_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

-- 2. Deposit verification Separation of Duties & line-sum enforcement
CREATE OR REPLACE FUNCTION enforce_deposit_sod() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_line_sum bigint;
  v_is_beneficiary boolean;
BEGIN
  IF NEW.status IN ('verified', 'rejected') AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NEW.reviewed_by IS NULL THEN
      RAISE EXCEPTION 'reviewed_by is required when verifying or rejecting a deposit';
    END IF;
    IF NEW.reviewed_by = NEW.submitted_by THEN
      RAISE EXCEPTION 'Separation of duties: a treasurer cannot review their own deposit';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM deposit_lines dl
      JOIN memberships m ON m.id = dl.beneficiary_membership_id
      WHERE dl.deposit_id = NEW.id
        AND m.profile_id = NEW.reviewed_by
    ) INTO v_is_beneficiary;

    IF v_is_beneficiary THEN
      RAISE EXCEPTION 'Separation of duties: a treasurer cannot review a deposit where they are a beneficiary';
    END IF;

    IF NEW.status = 'verified' THEN
      SELECT COALESCE(SUM(amount), 0) INTO v_line_sum FROM deposit_lines WHERE deposit_id = NEW.id;
      IF v_line_sum <> NEW.total_amount THEN
        RAISE EXCEPTION 'Deposit lines sum (%) does not match total_amount (%)', v_line_sum, NEW.total_amount;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_deposits_sod
  BEFORE UPDATE ON deposits
  FOR EACH ROW EXECUTE FUNCTION enforce_deposit_sod();

-- 3. Loan request Separation of Duties
CREATE OR REPLACE FUNCTION enforce_loan_request_sod() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_borrower_profile uuid;
BEGIN
  IF NEW.status IN ('approved', 'declined') AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NEW.decided_by IS NULL THEN
      RAISE EXCEPTION 'decided_by is required when deciding a loan request';
    END IF;
    SELECT profile_id INTO v_borrower_profile FROM memberships WHERE id = NEW.membership_id;
    IF NEW.decided_by = v_borrower_profile THEN
      RAISE EXCEPTION 'Separation of duties: a treasurer cannot approve or decline their own loan request';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_loan_requests_sod
  BEFORE UPDATE ON loan_requests
  FOR EACH ROW EXECUTE FUNCTION enforce_loan_request_sod();

-- 4. Loan disbursement Separation of Duties
CREATE OR REPLACE FUNCTION enforce_loan_sod() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_borrower_profile uuid;
BEGIN
  SELECT profile_id INTO v_borrower_profile FROM memberships WHERE id = NEW.membership_id;
  IF NEW.approved_by = v_borrower_profile THEN
    RAISE EXCEPTION 'Separation of duties: a treasurer cannot approve their own loan';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_loans_sod
  BEFORE INSERT ON loans
  FOR EACH ROW EXECUTE FUNCTION enforce_loan_sod();

-- 5. Fiscal year close guards (no pending deposits, two-treasurer approval, settings lock)
CREATE OR REPLACE FUNCTION enforce_fiscal_year_rules() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_pending_count integer;
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'Closed fiscal years are locked and cannot be modified';
  END IF;

  IF NEW.status IN ('closing', 'closed') AND OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT COUNT(*) INTO v_pending_count
    FROM deposits
    WHERE fiscal_year_id = NEW.id AND status = 'pending';

    IF v_pending_count > 0 THEN
      RAISE EXCEPTION 'Cannot close fiscal year while % deposit(s) are still pending verification', v_pending_count;
    END IF;
  END IF;

  IF NEW.status = 'closed' AND OLD.status IS DISTINCT FROM 'closed' THEN
    IF NEW.closed_by IS NULL OR NEW.approved_by IS NULL THEN
      RAISE EXCEPTION 'Year-end close requires closed_by and approved_by treasurers';
    END IF;
    IF NEW.closed_by = NEW.approved_by THEN
      RAISE EXCEPTION 'Separation of duties: a second treasurer must approve the year-end close';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_fiscal_years_rules
  BEFORE UPDATE ON fiscal_years
  FOR EACH ROW EXECUTE FUNCTION enforce_fiscal_year_rules();

-- 6. Two-treasurer promotion enforcement
CREATE OR REPLACE FUNCTION enforce_treasurer_promotion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_actor uuid;
  v_treasurer_count integer;
BEGIN
  IF OLD.role = 'member' AND NEW.role = 'treasurer' THEN
    v_actor := app_profile_id();
    SELECT COUNT(*) INTO v_treasurer_count
    FROM memberships
    WHERE fiscal_year_id = NEW.fiscal_year_id AND role = 'treasurer' AND status = 'active';

    -- When at least 2 treasurers already exist, require a second treasurer to confirm a proposed promotion
    IF v_treasurer_count >= 2 THEN
      IF OLD.promotion_proposed_by IS NULL THEN
        RAISE EXCEPTION 'Promoting a member to treasurer must be proposed by one treasurer and confirmed by a second treasurer';
      END IF;
      IF v_actor IS NOT NULL AND OLD.promotion_proposed_by = v_actor THEN
        RAISE EXCEPTION 'Separation of duties: a second treasurer must confirm the promotion';
      END IF;
    END IF;
    NEW.promotion_proposed_by := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_memberships_promotion
  BEFORE UPDATE ON memberships
  FOR EACH ROW EXECUTE FUNCTION enforce_treasurer_promotion();

-- 7. Automatic database audit_log trigger
CREATE OR REPLACE FUNCTION write_audit_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_actor uuid;
  v_group uuid;
  v_entity_id uuid;
  v_before jsonb;
  v_after jsonb;
BEGIN
  v_actor := COALESCE(app_profile_id(), CASE WHEN TG_OP = 'DELETE' THEN OLD.created_by ELSE NEW.created_by END);
  IF TG_OP = 'INSERT' THEN
    v_group := NEW.group_id;
    v_entity_id := NEW.id;
    v_before := NULL;
    v_after := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_group := NEW.group_id;
    v_entity_id := NEW.id;
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
  ELSE
    v_group := OLD.group_id;
    v_entity_id := OLD.id;
    v_before := to_jsonb(OLD);
    v_after := NULL;
  END IF;

  INSERT INTO audit_log (group_id, actor_id, action, entity, entity_id, before, after)
  VALUES (v_group, v_actor, lower(TG_OP), TG_TABLE_NAME, v_entity_id, v_before, v_after);

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_audit_fiscal_years AFTER INSERT OR UPDATE ON fiscal_years FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_memberships AFTER INSERT OR UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_deposits AFTER INSERT OR UPDATE ON deposits FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_ledger_entries AFTER INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_loans AFTER INSERT OR UPDATE ON loans FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_loan_requests AFTER INSERT OR UPDATE ON loan_requests FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_unit_trust AFTER INSERT OR UPDATE ON unit_trust_statements FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_expenses AFTER INSERT OR UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION write_audit_log();
CREATE TRIGGER trg_audit_year_end_results AFTER INSERT OR UPDATE ON year_end_results FOR EACH ROW EXECUTE FUNCTION write_audit_log();

-- =========================================================================
-- SAFE SECURITY DEFINER HELPERS FOR MEMBER READ-ONLY GROUP TOTALS & NAMES
-- =========================================================================

-- Group totals exposed safely to members without exposing other members' private rows
CREATE OR REPLACE FUNCTION get_group_totals(p_fiscal_year_id uuid)
RETURNS TABLE (
  total_savings bigint,
  total_savings_jan_nov bigint,
  total_loan_disbursed bigint,
  total_loan_interest_charged bigint,
  total_late_fees_charged bigint,
  total_unit_trust_interest bigint,
  total_group_expenses bigint,
  active_member_count bigint
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    COALESCE(SUM(CASE WHEN le.type = 'saving' THEN le.amount ELSE 0 END), 0)::bigint AS total_savings,
    COALESCE(SUM(CASE WHEN le.type = 'saving' AND le.effective_month <= fy.saving_months THEN le.amount ELSE 0 END), 0)::bigint AS total_savings_jan_nov,
    COALESCE(SUM(CASE WHEN le.type = 'loan_disbursed' THEN le.amount ELSE 0 END), 0)::bigint AS total_loan_disbursed,
    COALESCE(SUM(CASE WHEN le.type = 'loan_interest_charged' THEN le.amount ELSE 0 END), 0)::bigint AS total_loan_interest_charged,
    COALESCE(SUM(CASE WHEN le.type = 'late_fee_charged' THEN le.amount ELSE 0 END), 0)::bigint AS total_late_fees_charged,
    COALESCE(SUM(CASE WHEN le.type = 'unit_trust_interest' THEN le.amount ELSE 0 END), 0)::bigint AS total_unit_trust_interest,
    COALESCE(SUM(CASE WHEN le.type = 'group_expense' THEN le.amount ELSE 0 END), 0)::bigint AS total_group_expenses,
    (SELECT COUNT(*) FROM memberships m WHERE m.fiscal_year_id = fy.id AND m.status = 'active')::bigint AS active_member_count
  FROM fiscal_years fy
  LEFT JOIN ledger_entries le ON le.fiscal_year_id = fy.id
  WHERE fy.id = p_fiscal_year_id
    AND fy.group_id = app_group_id()
  GROUP BY fy.id;
$$;

-- Member names only (no balances, phones, or next of kin) for "Paying for someone else?" picker
CREATE OR REPLACE FUNCTION list_group_member_names(p_fiscal_year_id uuid)
RETURNS TABLE (
  membership_id uuid,
  profile_id uuid,
  full_name text
)
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT m.id AS membership_id, p.id AS profile_id, p.full_name
  FROM memberships m
  JOIN profiles p ON p.id = m.profile_id
  WHERE m.fiscal_year_id = p_fiscal_year_id
    AND m.group_id = app_group_id()
    AND m.status = 'active'
  ORDER BY p.full_name ASC;
$$;

-- =========================================================================
-- ROW LEVEL SECURITY (RLS) ON EVERY SINGLE TABLE
-- =========================================================================

ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fiscal_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE deposit_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE loan_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE unit_trust_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE year_end_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Force RLS even for table owners when using non-superuser roles
ALTER TABLE groups FORCE ROW LEVEL SECURITY;
ALTER TABLE profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE fiscal_years FORCE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE deposits FORCE ROW LEVEL SECURITY;
ALTER TABLE deposit_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE loans FORCE ROW LEVEL SECURITY;
ALTER TABLE loan_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE unit_trust_statements FORCE ROW LEVEL SECURITY;
ALTER TABLE expenses FORCE ROW LEVEL SECURITY;
ALTER TABLE year_end_results FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;

-- Helper membership check for deposit visibility
CREATE OR REPLACE FUNCTION user_can_see_deposit(p_deposit_id uuid, p_submitted_by uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    app_is_treasurer()
    OR p_submitted_by = app_profile_id()
    OR EXISTS (
      SELECT 1
      FROM deposit_lines dl
      JOIN memberships m ON m.id = dl.beneficiary_membership_id
      WHERE dl.deposit_id = p_deposit_id
        AND m.profile_id = app_profile_id()
    );
$$;

-- Policies
CREATE POLICY groups_select ON groups FOR SELECT
  USING (id = app_group_id());

CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (group_id = app_group_id() AND (id = app_profile_id() OR app_is_treasurer()));
CREATE POLICY profiles_update ON profiles FOR UPDATE
  USING (group_id = app_group_id() AND (id = app_profile_id() OR app_is_treasurer()));

CREATE POLICY sessions_self ON sessions FOR ALL
  USING (profile_id = app_profile_id());

CREATE POLICY fiscal_years_select ON fiscal_years FOR SELECT
  USING (group_id = app_group_id());
CREATE POLICY fiscal_years_write ON fiscal_years FOR ALL
  USING (group_id = app_group_id() AND app_is_treasurer())
  WITH CHECK (group_id = app_group_id() AND app_is_treasurer());

CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (group_id = app_group_id() AND (profile_id = app_profile_id() OR app_is_treasurer()));
CREATE POLICY memberships_update_self_or_treasurer ON memberships FOR UPDATE
  USING (group_id = app_group_id() AND (profile_id = app_profile_id() OR app_is_treasurer()));
CREATE POLICY memberships_insert_treasurer ON memberships FOR INSERT
  WITH CHECK (group_id = app_group_id() AND (profile_id = app_profile_id() OR app_is_treasurer()));

CREATE POLICY deposits_select ON deposits FOR SELECT
  USING (group_id = app_group_id() AND user_can_see_deposit(id, submitted_by));
CREATE POLICY deposits_insert ON deposits FOR INSERT
  WITH CHECK (group_id = app_group_id() AND submitted_by = app_profile_id());
CREATE POLICY deposits_update ON deposits FOR UPDATE
  USING (group_id = app_group_id() AND (submitted_by = app_profile_id() OR app_is_treasurer()));

CREATE POLICY deposit_lines_select ON deposit_lines FOR SELECT
  USING (
    group_id = app_group_id()
    AND EXISTS (
      SELECT 1 FROM deposits d WHERE d.id = deposit_lines.deposit_id AND user_can_see_deposit(d.id, d.submitted_by)
    )
  );
CREATE POLICY deposit_lines_write ON deposit_lines FOR ALL
  USING (
    group_id = app_group_id()
    AND EXISTS (
      SELECT 1 FROM deposits d WHERE d.id = deposit_lines.deposit_id AND (d.submitted_by = app_profile_id() OR app_is_treasurer())
    )
  )
  WITH CHECK (
    group_id = app_group_id()
    AND EXISTS (
      SELECT 1 FROM deposits d WHERE d.id = deposit_lines.deposit_id AND (d.submitted_by = app_profile_id() OR app_is_treasurer())
    )
  );

CREATE POLICY ledger_entries_select ON ledger_entries FOR SELECT
  USING (
    group_id = app_group_id()
    AND (
      app_is_treasurer()
      OR membership_id IS NULL
      OR EXISTS (SELECT 1 FROM memberships m WHERE m.id = ledger_entries.membership_id AND m.profile_id = app_profile_id())
    )
  );
CREATE POLICY ledger_entries_insert_treasurer ON ledger_entries FOR INSERT
  WITH CHECK (group_id = app_group_id() AND app_is_treasurer());

CREATE POLICY loans_select ON loans FOR SELECT
  USING (
    group_id = app_group_id()
    AND (
      app_is_treasurer()
      OR EXISTS (SELECT 1 FROM memberships m WHERE m.id = loans.membership_id AND m.profile_id = app_profile_id())
    )
  );
CREATE POLICY loans_write_treasurer ON loans FOR ALL
  USING (group_id = app_group_id() AND app_is_treasurer())
  WITH CHECK (group_id = app_group_id() AND app_is_treasurer());

CREATE POLICY loan_requests_select ON loan_requests FOR SELECT
  USING (
    group_id = app_group_id()
    AND (
      app_is_treasurer()
      OR EXISTS (SELECT 1 FROM memberships m WHERE m.id = loan_requests.membership_id AND m.profile_id = app_profile_id())
    )
  );
CREATE POLICY loan_requests_insert_self ON loan_requests FOR INSERT
  WITH CHECK (
    group_id = app_group_id()
    AND EXISTS (SELECT 1 FROM memberships m WHERE m.id = loan_requests.membership_id AND m.profile_id = app_profile_id())
  );
CREATE POLICY loan_requests_update_treasurer ON loan_requests FOR UPDATE
  USING (group_id = app_group_id() AND app_is_treasurer());

CREATE POLICY unit_trust_select ON unit_trust_statements FOR SELECT
  USING (group_id = app_group_id());
CREATE POLICY unit_trust_write ON unit_trust_statements FOR ALL
  USING (group_id = app_group_id() AND app_is_treasurer())
  WITH CHECK (group_id = app_group_id() AND app_is_treasurer());

CREATE POLICY expenses_select ON expenses FOR SELECT
  USING (group_id = app_group_id());
CREATE POLICY expenses_write ON expenses FOR ALL
  USING (group_id = app_group_id() AND app_is_treasurer())
  WITH CHECK (group_id = app_group_id() AND app_is_treasurer());

CREATE POLICY year_end_results_select ON year_end_results FOR SELECT
  USING (
    group_id = app_group_id()
    AND (
      app_is_treasurer()
      OR EXISTS (SELECT 1 FROM memberships m WHERE m.id = year_end_results.membership_id AND m.profile_id = app_profile_id())
    )
  );
CREATE POLICY year_end_results_write ON year_end_results FOR ALL
  USING (group_id = app_group_id() AND app_is_treasurer())
  WITH CHECK (group_id = app_group_id() AND app_is_treasurer());

CREATE POLICY audit_log_select ON audit_log FOR SELECT
  USING (
    group_id = app_group_id()
    AND (
      app_is_treasurer()
      OR actor_id = app_profile_id()
      OR (after->>'profile_id') = app_profile_id()::text
      OR (after->>'submitted_by') = app_profile_id()::text
    )
  );

CREATE POLICY notifications_self ON notifications FOR ALL
  USING (group_id = app_group_id() AND (profile_id = app_profile_id() OR app_is_treasurer()))
  WITH CHECK (group_id = app_group_id() AND (profile_id = app_profile_id() OR app_is_treasurer()));

-- Grant access to famsaving_app role
GRANT USAGE ON SCHEMA public TO famsaving_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO famsaving_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO famsaving_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO famsaving_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO famsaving_app;
