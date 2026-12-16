import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import {
  DEFAULT_FISCAL_YEAR_SETTINGS,
  computeGroupSummary,
  computeLoanSchedule,
  type FiscalYearSettings,
  type LedgerEntry,
  type LoanRecord,
  type LoanRepaymentEvent,
  type MemberRecord,
} from '@famsaving/engine';

const ADMIN_DATABASE_URL =
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://famsaving_admin:famsaving_dev_password@localhost:5439/famsaving';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function createDemoReceiptSvg(title: string, subtitle: string, amountUgx: string, date: string): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="780" viewBox="0 0 600 780">
  <rect width="600" height="780" fill="#FBF8F1"/>
  <rect x="36" y="36" width="528" height="708" rx="20" fill="#FFFFFF" stroke="#E3DED2" stroke-width="2"/>
  <rect x="36" y="36" width="528" height="96" rx="20" fill="#155E3B"/>
  <rect x="36" y="100" width="528" height="32" fill="#155E3B"/>
  <text x="72" y="96" font-family="system-ui, sans-serif" font-size="26" font-weight="700" fill="#FBF8F1">Payment Receipt</text>
  <text x="72" y="186" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">PAYER / REFERENCE</text>
  <text x="72" y="218" font-family="system-ui, sans-serif" font-size="24" font-weight="700" fill="#17231C">${title}</text>
  <text x="72" y="254" font-family="system-ui, sans-serif" font-size="18" fill="#4F5E55">${subtitle}</text>
  <line x1="72" y1="296" x2="528" y2="296" stroke="#E3DED2" stroke-width="2"/>
  <text x="72" y="346" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">AMOUNT PAID</text>
  <text x="72" y="402" font-family="system-ui, sans-serif" font-size="42" font-weight="700" fill="#155E3B">${amountUgx}</text>
  <line x1="72" y1="444" x2="528" y2="444" stroke="#E3DED2" stroke-width="2"/>
  <text x="72" y="492" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">DATE</text>
  <text x="72" y="524" font-family="system-ui, sans-serif" font-size="22" font-weight="600" fill="#17231C">${date}</text>
  <text x="72" y="582" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">DESTINATION</text>
  <text x="72" y="614" font-family="system-ui, sans-serif" font-size="20" font-weight="600" fill="#17231C">Family Savings Unit Trust Account</text>
  <rect x="72" y="660" width="160" height="40" rx="8" fill="#E6F0EA"/>
  <text x="102" y="686" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#155E3B">CONFIRMED</text>
</svg>`;
  return Buffer.from(svg, 'utf8');
}

function saveReceiptFile(relPath: string, content: Buffer): string {
  const storageRoot = path.resolve(process.cwd(), '.storage/receipts');
  const fullPath = path.join(storageRoot, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
  return crypto.createHash('sha256').update(content).digest('hex');
}

const MEMBERS_SPEC = [
  { key: 'arnold', name: 'Arnold', phone: '0772100001', email: 'arnold@famsaving.family', role: 'treasurer', commitment2026: 100_000, commitment2027: 200_000, nokName: 'Sarah K.', nokPhone: '0772900001' },
  { key: 'keren', name: 'Keren', phone: '0772100002', email: 'keren@famsaving.family', role: 'treasurer', commitment2026: 300_000, commitment2027: 300_000, nokName: 'David M.', nokPhone: '0772900002' },
  { key: 'joan', name: 'Joan', phone: '0772100003', email: 'joan@famsaving.family', role: 'member', commitment2026: 100_000, commitment2027: 100_000, nokName: 'Grace N.', nokPhone: '0772900003' },
  { key: 'sam', name: 'Sam', phone: '0772100004', email: 'sam@famsaving.family', role: 'member', commitment2026: 200_000, commitment2027: 200_000, nokName: 'Paul S.', nokPhone: '0772900004' },
  { key: 'ben', name: 'Ben', phone: '0772100005', email: 'ben@famsaving.family', role: 'member', commitment2026: 100_000, commitment2027: 100_000, nokName: 'Ruth B.', nokPhone: '0772900005' },
  { key: 'esther', name: 'Esther', phone: '0772100006', email: 'esther@famsaving.family', role: 'member', commitment2026: 200_000, commitment2027: 200_000, nokName: 'Mary E.', nokPhone: '0772900006' },
  { key: 'catherine', name: 'Catherine', phone: '0772100007', email: 'catherine@famsaving.family', role: 'member', commitment2026: 300_000, commitment2027: 300_000, nokName: 'Peter C.', nokPhone: '0772900007' },
  { key: 'christine', name: 'Christine', phone: '0772100008', email: 'christine@famsaving.family', role: 'member', commitment2026: 100_000, commitment2027: 100_000, nokName: 'Daniel C.', nokPhone: '0772900008' },
  { key: 'enid', name: 'Enid', phone: '0772100009', email: 'enid@famsaving.family', role: 'member', commitment2026: 200_000, commitment2027: 200_000, nokName: 'Faith E.', nokPhone: '0772900009' },
  { key: 'eric', name: 'Eric', phone: '0772100010', email: 'eric@famsaving.family', role: 'member', commitment2026: 200_000, commitment2027: 200_000, nokName: 'John E.', nokPhone: '0772900010' },
] as const;

async function main() {
  const client = new Client({ connectionString: ADMIN_DATABASE_URL });
  await client.connect();

  try {
    await client.query('BEGIN');

    // Clear existing data if re-seeding
    const existing = await client.query('SELECT id FROM groups LIMIT 1');
    if (existing.rows.length > 0) {
      console.log('Database already seeded. Run `npm run db:reset` for a clean seed.');
      await client.query('ROLLBACK');
      return;
    }

    // 1. Create family group
    const groupRes = await client.query(
      `INSERT INTO groups (name, currency, invite_code) VALUES ($1, 'UGX', $2) RETURNING id`,
      ['Family Savings Group', 'FAM2027'],
    );
    const groupId: string = groupRes.rows[0].id;

    // 2. Create profiles (demo password for all accounts: FamSaving2027!)
    const defaultHash = hashPassword('FamSaving2027!');
    const profileIds: Record<string, string> = {};

    for (const m of MEMBERS_SPEC) {
      const res = await client.query(
        `INSERT INTO profiles (group_id, full_name, phone, email, password_hash, next_of_kin_name, next_of_kin_phone)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [groupId, m.name, m.phone, m.email, defaultHash, m.nokName, m.nokPhone],
      );
      profileIds[m.key] = res.rows[0].id;
    }

    // Set actor context to Arnold for audit logs
    await client.query(`SELECT set_config('app.current_profile_id', $1, true)`, [profileIds.arnold]);
    await client.query(`SELECT set_config('app.current_group_id', $1, true)`, [groupId]);
    await client.query(`SELECT set_config('app.is_treasurer', 'true', true)`);

    // 3. Create 2026 fiscal year (open during import, then closed at the end)
    const fy2026Res = await client.query(
      `INSERT INTO fiscal_years (group_id, year, status, created_by)
       VALUES ($1, 2026, 'open', $2) RETURNING id`,
      [groupId, profileIds.arnold],
    );
    const fy2026Id: string = fy2026Res.rows[0].id;

    const mem2026Ids: Record<string, string> = {};
    for (const m of MEMBERS_SPEC) {
      const res = await client.query(
        `INSERT INTO memberships (group_id, profile_id, fiscal_year_id, role, monthly_commitment, status, joined_month, created_by)
         VALUES ($1, $2, $3, $4, $5, 'active', 1, $6) RETURNING id`,
        [groupId, profileIds[m.key], fy2026Id, m.role, m.commitment2026, profileIds.arnold],
      );
      mem2026Ids[m.key] = res.rows[0].id;
    }

    // Seed exact 2026 historical ledger matching golden tests
    const settings2026: FiscalYearSettings = { ...DEFAULT_FISCAL_YEAR_SETTINGS, year: 2026 };
    const insertLedger2026 = async (
      memberKey: string | null,
      type: string,
      amount: number,
      effectiveMonth: number,
      sourceType: string,
      sourceId: string | null = null,
    ) => {
      await client.query(
        `INSERT INTO ledger_entries (group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          groupId,
          fy2026Id,
          memberKey ? mem2026Ids[memberKey] : null,
          type,
          amount,
          effectiveMonth,
          sourceType,
          sourceId,
          profileIds.arnold,
        ],
      );
    };

    const savings2026: Array<{ key: string; months: number[]; amount: number }> = [
      { key: 'arnold', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], amount: 100_000 },
      { key: 'keren', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], amount: 300_000 },
      { key: 'joan', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], amount: 100_000 },
      { key: 'sam', months: [1, 2, 3, 4, 5], amount: 200_000 },
      { key: 'ben', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], amount: 100_000 },
      { key: 'esther', months: [1, 2, 3, 4, 5], amount: 200_000 },
      { key: 'esther', months: [6], amount: 100_000 },
      { key: 'catherine', months: [1, 2, 3, 4, 5, 6, 7, 8, 9], amount: 300_000 },
      { key: 'catherine', months: [10], amount: 250_000 },
      { key: 'christine', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], amount: 100_000 },
      { key: 'enid', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], amount: 200_000 },
      { key: 'eric', months: [1, 2], amount: 200_000 },
    ];
    for (const s of savings2026) {
      for (const m of s.months) {
        await insertLedger2026(s.key, 'saving', s.amount, m, 'import');
      }
    }

    const lateFees2026 = [
      { key: 'arnold', charged: 35_000, paid: 0 },
      { key: 'keren', charged: 75_000, paid: 15_000 },
      { key: 'joan', charged: 15_000, paid: 15_000 },
      { key: 'sam', charged: 30_000, paid: 10_000 },
      { key: 'ben', charged: 25_000, paid: 10_000 },
      { key: 'esther', charged: 30_000, paid: 10_000 },
      { key: 'catherine', charged: 32_500, paid: 15_000 },
      { key: 'christine', charged: 15_000, paid: 15_000 },
      { key: 'enid', charged: 40_000, paid: 10_000 },
    ];
    for (const lf of lateFees2026) {
      await insertLedger2026(lf.key, 'late_fee_charged', lf.charged, 6, 'import');
      if (lf.paid > 0) {
        await insertLedger2026(lf.key, 'late_fee_paid', lf.paid, 6, 'import');
      }
    }

    const loans2026: Array<{
      key: string;
      principal: number;
      month: number;
      date: string;
      repayments: LoanRepaymentEvent[];
      benException?: boolean;
    }> = [
      { key: 'arnold', principal: 1_000_000, month: 6, date: '2026-06-10', repayments: [{ month: 11, amount: 205_000 }] },
      { key: 'keren', principal: 2_000_000, month: 3, date: '2026-03-12', repayments: [{ month: 5, amount: 1_120_000 }] },
      { key: 'joan', principal: 1_000_000, month: 7, date: '2026-07-08', repayments: [{ month: 11, amount: 100_000 }] },
      { key: 'esther', principal: 1_000_000, month: 5, date: '2026-05-15', repayments: [{ month: 11, amount: 140_000 }] },
      {
        key: 'catherine',
        principal: 1_500_000,
        month: 2,
        date: '2026-02-14',
        repayments: [
          { month: 8, amount: 510_000 },
          { month: 9, amount: 324_000 },
          { month: 10, amount: 338_000 },
          { month: 11, amount: 306_000 },
        ],
      },
      {
        key: 'christine',
        principal: 1_000_000,
        month: 2,
        date: '2026-02-18',
        repayments: [
          { month: 5, amount: 580_000 },
          { month: 9, amount: 400_000 },
          { month: 11, amount: 5_600 },
        ],
      },
      { key: 'enid', principal: 1_000_000, month: 8, date: '2026-08-05', repayments: [] },
      {
        key: 'eric',
        principal: 1_000_000,
        month: 4,
        date: '2026-04-11',
        repayments: [
          { month: 8, amount: 700_000 },
          { month: 11, amount: 14_000 },
        ],
      },
      { key: 'ben', principal: 1_000_000, month: 8, date: '2026-08-20', repayments: [{ month: 10, amount: 1_040_000 }], benException: true },
    ];

    for (const l of loans2026) {
      // Approver must not be the borrower (SoD!)
      const approver = l.key === 'arnold' ? profileIds.keren : profileIds.arnold;
      const loanRes = await client.query(
        `INSERT INTO loans (group_id, fiscal_year_id, membership_id, principal, disbursed_on, status, approved_by, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
        [groupId, fy2026Id, mem2026Ids[l.key], l.principal, l.date, l.benException ? 'repaid' : 'active', approver],
      );
      const loanId: string = loanRes.rows[0].id;
      await insertLedger2026(l.key, 'loan_disbursed', l.principal, l.month, 'loan', loanId);

      if (l.benException) {
        await insertLedger2026(l.key, 'loan_interest_charged', 20_000, 8, 'loan', loanId);
        await insertLedger2026(l.key, 'loan_interest_charged', 20_000, 9, 'loan', loanId);
        await insertLedger2026(l.key, 'loan_repayment_interest', 40_000, 10, 'loan', loanId);
        await insertLedger2026(l.key, 'loan_repayment_principal', 1_000_000, 10, 'loan', loanId);
      } else {
        const loanRecord: LoanRecord = {
          id: loanId,
          membershipId: mem2026Ids[l.key],
          principal: l.principal,
          disbursedMonth: l.month,
          disbursedOn: l.date,
          status: 'active',
        };
        const sched = computeLoanSchedule(loanRecord, l.repayments, settings2026, 11);
        for (const row of sched.months) {
          if (row.interestCharged > 0) {
            await insertLedger2026(l.key, 'loan_interest_charged', row.interestCharged, row.month, 'loan', loanId);
          }
          if (row.interestPaid > 0) {
            await insertLedger2026(l.key, 'loan_repayment_interest', row.interestPaid, row.month, 'loan', loanId);
          }
          if (row.principalPaid > 0) {
            await insertLedger2026(l.key, 'loan_repayment_principal', row.principalPaid, row.month, 'loan', loanId);
          }
        }
      }
    }

    // Unit trust interest & expenses for 2026
    const ut2026Res = await client.query(
      `INSERT INTO unit_trust_statements (group_id, fiscal_year_id, period_end, interest_amount, closing_balance, created_by)
       VALUES ($1, $2, '2026-12-15', 197400, 11106890, $3) RETURNING id`,
      [groupId, fy2026Id, profileIds.arnold],
    );
    await insertLedger2026(null, 'unit_trust_interest', 197_400, 12, 'unit_trust', ut2026Res.rows[0].id);

    for (let i = 1; i <= 6; i++) {
      const month = String(i * 2).padStart(2, '0');
      const expRes = await client.query(
        `INSERT INTO expenses (group_id, fiscal_year_id, spent_on, category, amount, note, created_by)
         VALUES ($1, $2, $3, 'withdraw_fee', 2185, 'Unit trust withdrawal charge', $4) RETURNING id`,
        [groupId, fy2026Id, `2026-${month}-15`, profileIds.arnold],
      );
      await insertLedger2026(null, 'group_expense', 2_185, i * 2, 'expense', expRes.rows[0].id);
    }
    const transRes = await client.query(
      `INSERT INTO expenses (group_id, fiscal_year_id, spent_on, category, amount, note, created_by)
       VALUES ($1, $2, '2026-12-10', 'transport', 10000, 'Transport to bank for payout withdrawal', $3) RETURNING id`,
      [groupId, fy2026Id, profileIds.arnold],
    );
    await insertLedger2026(null, 'group_expense', 10_000, 12, 'expense', transRes.rows[0].id);

    // Compute and store 2026 year_end_results & close 2026 with two treasurers
    const ledger2026Rows = await client.query(
      `SELECT id, membership_id, type, amount, effective_month, source_type, source_id, reverses_entry_id
       FROM ledger_entries WHERE fiscal_year_id = $1`,
      [fy2026Id],
    );
    const engineMembers2026: MemberRecord[] = MEMBERS_SPEC.map((m) => ({
      membershipId: mem2026Ids[m.key],
      name: m.name,
      monthlyCommitment: m.commitment2026,
      status: 'active',
      joinedMonth: 1,
      leftMonth: null,
    }));
    const engineLedger2026: LedgerEntry[] = ledger2026Rows.rows.map((r) => ({
      id: r.id,
      membershipId: r.membership_id,
      type: r.type,
      amount: Number(r.amount),
      effectiveMonth: Number(r.effective_month),
      sourceType: r.source_type,
      sourceId: r.source_id,
      reversesEntryId: r.reverses_entry_id,
    }));

    const summary2026 = computeGroupSummary(engineMembers2026, engineLedger2026, settings2026);
    for (const row of summary2026.members) {
      await client.query(
        `INSERT INTO year_end_results (
          group_id, fiscal_year_id, membership_id, savings, principal_owed, interest_owed, fees_owed,
          share_months_num, share_months_den, pool_a_share, pool_b_share, payout_exact, payout_rounded,
          settled_amount, settled_at, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now(), $15)`,
        [
          groupId,
          fy2026Id,
          row.membershipId,
          row.savingsTotal,
          row.principalOwed,
          row.interestOwed,
          row.feesOwed,
          row.shareMonthsRational.num.toString(),
          row.shareMonthsRational.den.toString(),
          row.poolAShareRounded,
          row.poolBShareRounded,
          row.payoutExactWhole,
          row.payoutRounded,
          row.payoutRounded,
          profileIds.arnold,
        ],
      );
    }

    await client.query(
      `UPDATE fiscal_years
       SET status = 'closed', closed_at = '2026-12-20T15:00:00+03:00', closed_by = $1, approved_by = $2
       WHERE id = $3`,
      [profileIds.arnold, profileIds.keren, fy2026Id],
    );

    // =========================================================================
    // 4. Create 2027 OPEN fiscal year (active year with realistic Q1 activity!)
    // =========================================================================
    const fy2027Res = await client.query(
      `INSERT INTO fiscal_years (group_id, year, status, created_by)
       VALUES ($1, 2027, 'open', $2) RETURNING id`,
      [groupId, profileIds.arnold],
    );
    const fy2027Id: string = fy2027Res.rows[0].id;

    const mem2027Ids: Record<string, string> = {};
    for (const m of MEMBERS_SPEC) {
      const res = await client.query(
        `INSERT INTO memberships (group_id, profile_id, fiscal_year_id, role, monthly_commitment, status, joined_month, created_by)
         VALUES ($1, $2, $3, $4, $5, 'active', 1, $6) RETURNING id`,
        [groupId, profileIds[m.key], fy2027Id, m.role, m.commitment2027, profileIds.arnold],
      );
      mem2027Ids[m.key] = res.rows[0].id;
    }

    // Helper to insert a verified 2027 deposit (respecting SoD: verifier != submitter & beneficiary)
    const addVerifiedDeposit2027 = async (opts: {
      submitterKey: string;
      beneficiaryKey: string;
      paidOn: string;
      lines: Array<{ type: 'saving' | 'late_fee' | 'loan_repayment'; amount: number; forMonth: number; loanId?: string | null }>;
      lateFeeCharged?: { amount: number; forMonth: number } | null;
    }) => {
      const total = opts.lines.reduce((s, l) => s + l.amount, 0);
      const reviewerKey =
        opts.submitterKey === 'arnold' || opts.beneficiaryKey === 'arnold' ? 'keren' : 'arnold';
      const relPath = `2027/${opts.beneficiaryKey}-${opts.paidOn}-${total}.svg`;
      const svg = createDemoReceiptSvg(
        `${MEMBERS_SPEC.find((x) => x.key === opts.beneficiaryKey)!.name} — Family Saving`,
        `Paid by ${MEMBERS_SPEC.find((x) => x.key === opts.submitterKey)!.name}`,
        `UGX ${total.toLocaleString('en-US')}`,
        opts.paidOn,
      );
      const hash = saveReceiptFile(relPath, svg);

      const depRes = await client.query(
        `INSERT INTO deposits (group_id, fiscal_year_id, submitted_by, total_amount, paid_on, receipt_path, receipt_hash, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $3) RETURNING id`,
        [groupId, fy2027Id, profileIds[opts.submitterKey], total, opts.paidOn, relPath, hash],
      );
      const depId: string = depRes.rows[0].id;

      for (const line of opts.lines) {
        await client.query(
          `INSERT INTO deposit_lines (group_id, deposit_id, beneficiary_membership_id, type, amount, for_month, loan_id, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [groupId, depId, mem2027Ids[opts.beneficiaryKey], line.type, line.amount, line.forMonth, line.loanId ?? null, profileIds[opts.submitterKey]],
        );
      }

      await client.query(
        `UPDATE deposits SET status = 'verified', reviewed_by = $1, reviewed_at = now() WHERE id = $2`,
        [profileIds[reviewerKey], depId],
      );

      for (const line of opts.lines) {
        if (line.type === 'saving') {
          await client.query(
            `INSERT INTO ledger_entries (group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by)
             VALUES ($1, $2, $3, 'saving', $4, $5, 'deposit', $6, $7)`,
            [groupId, fy2027Id, mem2027Ids[opts.beneficiaryKey], line.amount, line.forMonth, depId, profileIds[reviewerKey]],
          );
        } else if (line.type === 'late_fee') {
          await client.query(
            `INSERT INTO ledger_entries (group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by)
             VALUES ($1, $2, $3, 'late_fee_paid', $4, $5, 'deposit', $6, $7)`,
            [groupId, fy2027Id, mem2027Ids[opts.beneficiaryKey], line.amount, line.forMonth, depId, profileIds[reviewerKey]],
          );
        }
      }
      if (opts.lateFeeCharged) {
        await client.query(
          `INSERT INTO ledger_entries (group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by)
           VALUES ($1, $2, $3, 'late_fee_charged', $4, $5, 'deposit', $6, $7)`,
          [groupId, fy2027Id, mem2027Ids[opts.beneficiaryKey], opts.lateFeeCharged.amount, opts.lateFeeCharged.forMonth, depId, profileIds[reviewerKey]],
        );
      }
    };

    // Seed Jan & Feb 2027 verified savings for members (so dashboard looks alive & realistic!)
    for (const m of MEMBERS_SPEC) {
      await addVerifiedDeposit2027({
        submitterKey: m.key,
        beneficiaryKey: m.key,
        paidOn: '2027-01-24',
        lines: [{ type: 'saving', amount: m.commitment2027, forMonth: 1 }],
      });
      if (m.key === 'sam') {
        // Joan paid Feb saving on behalf of Sam!
        await addVerifiedDeposit2027({
          submitterKey: 'joan',
          beneficiaryKey: 'sam',
          paidOn: '2027-02-22',
          lines: [{ type: 'saving', amount: m.commitment2027, forMonth: 2 }],
        });
      } else if (m.key === 'ben') {
        // Ben paid Feb late on 3 Mar with 5,000 late fee included (105,000 split receipt!)
        await addVerifiedDeposit2027({
          submitterKey: 'ben',
          beneficiaryKey: 'ben',
          paidOn: '2027-03-03',
          lines: [
            { type: 'saving', amount: 100_000, forMonth: 2 },
            { type: 'late_fee', amount: 5_000, forMonth: 2 },
          ],
          lateFeeCharged: { amount: 5_000, forMonth: 2 },
        });
      } else if (m.key !== 'eric') {
        // Eric missed Feb so he appears on Attention list!
        await addVerifiedDeposit2027({
          submitterKey: m.key,
          beneficiaryKey: m.key,
          paidOn: '2027-02-25',
          lines: [{ type: 'saving', amount: m.commitment2027, forMonth: 2 }],
        });
      }
    }

    // Seed 2 pending deposits waiting in the Treasurer Verification Queue!
    const addPendingDeposit2027 = async (
      submitterKey: string,
      beneficiaryKey: string,
      paidOn: string,
      lines: Array<{ type: 'saving' | 'late_fee'; amount: number; forMonth: number }>,
    ) => {
      const total = lines.reduce((s, l) => s + l.amount, 0);
      const relPath = `2027/pending-${beneficiaryKey}-${paidOn}-${total}.svg`;
      const svg = createDemoReceiptSvg(
        `${MEMBERS_SPEC.find((x) => x.key === beneficiaryKey)!.name} — March Saving`,
        'Mobile Money Deposit',
        `UGX ${total.toLocaleString('en-US')}`,
        paidOn,
      );
      const hash = saveReceiptFile(relPath, svg);
      const depRes = await client.query(
        `INSERT INTO deposits (group_id, fiscal_year_id, submitted_by, total_amount, paid_on, receipt_path, receipt_hash, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $3) RETURNING id`,
        [groupId, fy2027Id, profileIds[submitterKey], total, paidOn, relPath, hash],
      );
      for (const line of lines) {
        await client.query(
          `INSERT INTO deposit_lines (group_id, deposit_id, beneficiary_membership_id, type, amount, for_month, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [groupId, depRes.rows[0].id, mem2027Ids[beneficiaryKey], line.type, line.amount, line.forMonth, profileIds[submitterKey]],
        );
      }
    };

    await addPendingDeposit2027('joan', 'joan', '2027-03-18', [{ type: 'saving', amount: 100_000, forMonth: 3 }]);
    await addPendingDeposit2027('esther', 'esther', '2027-03-19', [{ type: 'saving', amount: 200_000, forMonth: 3 }]);

    // Seed an active 2027 loan for Joan (500,000 disbursed Feb 2027) and a pending loan request from Christine (300,000)
    const joanReqRes = await client.query(
      `INSERT INTO loan_requests (group_id, fiscal_year_id, membership_id, amount, status, decided_by, decided_at, created_by)
       VALUES ($1, $2, $3, 500000, 'disbursed', $4, '2027-02-09T10:00:00+03:00', $5) RETURNING id`,
      [groupId, fy2027Id, mem2027Ids.joan, profileIds.arnold, profileIds.joan],
    );
    const loanReceiptPath = '2027/loan-joan-500000.svg';
    saveReceiptFile(
      loanReceiptPath,
      createDemoReceiptSvg('Joan — Loan Payout', 'Transfer from Unit Trust', 'UGX 500,000', '2027-02-10'),
    );
    const joanLoanRes = await client.query(
      `INSERT INTO loans (group_id, fiscal_year_id, membership_id, loan_request_id, principal, disbursed_on, disbursement_receipt_path, status, approved_by, created_by)
       VALUES ($1, $2, $3, $4, 500000, '2027-02-10', $5, 'active', $6, $6) RETURNING id`,
      [groupId, fy2027Id, mem2027Ids.joan, joanReqRes.rows[0].id, loanReceiptPath, profileIds.arnold],
    );
    const joanLoanId = joanLoanRes.rows[0].id;
    await client.query(
      `INSERT INTO ledger_entries (group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by)
       VALUES
         ($1, $2, $3, 'loan_disbursed', 500000, 2, 'loan', $4, $5),
         ($1, $2, $3, 'loan_interest_charged', 10000, 2, 'loan', $4, $5),
         ($1, $2, $3, 'loan_interest_charged', 10000, 3, 'loan', $4, $5)`,
      [groupId, fy2027Id, mem2027Ids.joan, joanLoanId, profileIds.arnold],
    );

    // Pending loan request from Christine
    await client.query(
      `INSERT INTO loan_requests (group_id, fiscal_year_id, membership_id, amount, status, created_by)
       VALUES ($1, $2, $3, 300000, 'pending', $4)`,
      [groupId, fy2027Id, mem2027Ids.christine, profileIds.christine],
    );

    // Seed Jan-Feb 2027 unit trust statement & expense
    const ut2027Res = await client.query(
      `INSERT INTO unit_trust_statements (group_id, fiscal_year_id, period_end, interest_amount, closing_balance, created_by)
       VALUES ($1, $2, '2027-02-28', 42500, 3245315, $3) RETURNING id`,
      [groupId, fy2027Id, profileIds.arnold],
    );
    await client.query(
      `INSERT INTO ledger_entries (group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by)
       VALUES ($1, $2, NULL, 'unit_trust_interest', 42500, 2, 'unit_trust', $3, $4)`,
      [groupId, fy2027Id, ut2027Res.rows[0].id, profileIds.arnold],
    );
    const exp2027Res = await client.query(
      `INSERT INTO expenses (group_id, fiscal_year_id, spent_on, category, amount, note, created_by)
       VALUES ($1, $2, '2027-02-10', 'withdraw_fee', 2185, 'Loan payout withdrawal fee', $3) RETURNING id`,
      [groupId, fy2027Id, profileIds.arnold],
    );
    await client.query(
      `INSERT INTO ledger_entries (group_id, fiscal_year_id, membership_id, type, amount, effective_month, source_type, source_id, created_by)
       VALUES ($1, $2, NULL, 'group_expense', 2185, 2, 'expense', $3, $4)`,
      [groupId, fy2027Id, exp2027Res.rows[0].id, profileIds.arnold],
    );

    // Seed friendly notifications
    await client.query(
      `INSERT INTO notifications (group_id, profile_id, kind, title, body, created_by)
       VALUES
         ($1, $2, 'deposit_verified', 'February saving verified', 'Your UGX 200,000 for February is verified. You are up to date.', $3),
         ($1, $4, 'deposit_verified', 'February saving verified', 'Joan paid UGX 200,000 for your February saving. It is verified.', $2),
         ($1, $5, 'saving_due', 'March saving due soon', 'March saving of UGX 100,000 is due by 31 Mar 2027.', $2)`,
      [groupId, profileIds.arnold, profileIds.keren, profileIds.sam, profileIds.joan],
    );

    await client.query('COMMIT');
    console.log('Seed complete!');
    console.log('Demo accounts (password for all: FamSaving2027!):');
    console.log('  Treasurer 1: Arnold   | phone: 0772100001 | email: arnold@famsaving.family');
    console.log('  Treasurer 2: Keren    | phone: 0772100002 | email: keren@famsaving.family');
    console.log('  Member:      Joan     | phone: 0772100003 | email: joan@famsaving.family');
    console.log('  Invite code: FAM2027');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
