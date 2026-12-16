import path from 'node:path';
import ExcelJS from 'exceljs';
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

/**
 * One-off 2026 workbook verification & discrepancy report script.
 * Reads Savings, Late Fees, Loan Schedules, and Source Data sheets, preserves recorded
 * historical interest (does not silently overwrite), and outputs any discrepancies
 * between recorded workbook numbers and the reducing-balance / formula engine.
 */
async function main() {
  const inputPath = process.argv[2] ?? path.resolve(process.cwd(), 'fixtures/FAM_savings_2026-1.xlsx');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(inputPath);

  const settings: FiscalYearSettings = { ...DEFAULT_FISCAL_YEAR_SETTINGS, year: 2026 };
  const savingsSheet = wb.getWorksheet('Savings');
  const lateFeesSheet = wb.getWorksheet('Late Fees');
  const loansSheet = wb.getWorksheet('Loan Schedules');
  const sourceSheet = wb.getWorksheet('Source Data');
  const summarySheet = wb.getWorksheet('Summary');

  if (!savingsSheet || !lateFeesSheet || !loansSheet || !sourceSheet) {
    throw new Error('Workbook missing required sheets (Savings, Late Fees, Loan Schedules, Source Data)');
  }

  const members: MemberRecord[] = [];
  const entries: LedgerEntry[] = [];
  let seq = 1;

  // Parse Savings
  savingsSheet.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const name = String(row.getCell(1).value ?? '').trim();
    if (!name) return;
    const commitment = Number(row.getCell(2).value ?? 100_000);
    const id = name.toLowerCase();
    members.push({ membershipId: id, name, monthlyCommitment: commitment, status: 'active', joinedMonth: 1, leftMonth: null });
    for (let m = 1; m <= 12; m++) {
      const val = Number(row.getCell(2 + m).value ?? 0);
      if (val > 0) {
        entries.push({
          id: `imp-${seq++}`,
          membershipId: id,
          type: 'saving',
          amount: val,
          effectiveMonth: m,
          sourceType: 'import',
          sourceId: null,
          reversesEntryId: null,
        });
      }
    }
  });

  // Parse Late Fees
  lateFeesSheet.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const name = String(row.getCell(1).value ?? '').trim();
    if (!name) return;
    const id = name.toLowerCase();
    const charged = Number(row.getCell(2).value ?? 0);
    const paid = Number(row.getCell(3).value ?? 0);
    if (charged > 0) {
      entries.push({ id: `imp-${seq++}`, membershipId: id, type: 'late_fee_charged', amount: charged, effectiveMonth: 6, sourceType: 'import', sourceId: null, reversesEntryId: null });
    }
    if (paid > 0) {
      entries.push({ id: `imp-${seq++}`, membershipId: id, type: 'late_fee_paid', amount: paid, effectiveMonth: 6, sourceType: 'import', sourceId: null, reversesEntryId: null });
    }
  });

  // Parse Loan Schedules — preserve recorded interest, log discrepancies
  const discrepancies: string[] = [];
  loansSheet.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const name = String(row.getCell(1).value ?? '').trim();
    if (!name) return;
    const id = name.toLowerCase();
    const principal = Number(row.getCell(2).value ?? 0);
    const disbursedMonth = Number(row.getCell(3).value ?? 1);
    const disbursedOn = String(row.getCell(4).value ?? '2026-01-01');
    const repayments = JSON.parse(String(row.getCell(5).value ?? '[]')) as LoanRepaymentEvent[];
    const recordedInterest = Number(row.getCell(6).value ?? 0);
    const recordedOwed = Number(row.getCell(7).value ?? 0);

    const loan: LoanRecord = { id: `loan-${id}`, membershipId: id, principal, disbursedMonth, disbursedOn, status: recordedOwed === 0 ? 'repaid' : 'active' };
    const recomputed = computeLoanSchedule(loan, repayments, settings, 11);

    if (recomputed.totalInterestCharged !== recordedInterest) {
      discrepancies.push(
        `Loan interest difference for ${name}: workbook recorded UGX ${recordedInterest.toLocaleString()}, reducing-balance engine gives UGX ${recomputed.totalInterestCharged.toLocaleString()} (diff UGX ${(recomputed.totalInterestCharged - recordedInterest).toLocaleString()}). Imported recorded amount.`,
      );
    }

    entries.push({ id: `imp-${seq++}`, membershipId: id, type: 'loan_disbursed', amount: principal, effectiveMonth: disbursedMonth, sourceType: 'loan', sourceId: loan.id, reversesEntryId: null });
    entries.push({ id: `imp-${seq++}`, membershipId: id, type: 'loan_interest_charged', amount: recordedInterest, effectiveMonth: disbursedMonth, sourceType: 'loan', sourceId: loan.id, reversesEntryId: null });

    const totalRepaid = principal + recordedInterest - recordedOwed;
    const interestPaid = Math.min(totalRepaid, recordedInterest);
    const principalPaid = totalRepaid - interestPaid;
    if (interestPaid > 0) {
      entries.push({ id: `imp-${seq++}`, membershipId: id, type: 'loan_repayment_interest', amount: interestPaid, effectiveMonth: 11, sourceType: 'loan', sourceId: loan.id, reversesEntryId: null });
    }
    if (principalPaid > 0) {
      entries.push({ id: `imp-${seq++}`, membershipId: id, type: 'loan_repayment_principal', amount: principalPaid, effectiveMonth: 11, sourceType: 'loan', sourceId: loan.id, reversesEntryId: null });
    }
  });

  // Parse Source Data
  sourceSheet.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const kind = String(row.getCell(1).value ?? '').trim();
    const amount = Number(row.getCell(3).value ?? 0);
    const count = Number(row.getCell(4).value ?? 1);
    for (let i = 0; i < count; i++) {
      if (kind === 'unit_trust_interest') {
        entries.push({ id: `imp-${seq++}`, membershipId: null, type: 'unit_trust_interest', amount, effectiveMonth: 12, sourceType: 'import', sourceId: null, reversesEntryId: null });
      } else if (kind === 'group_expense') {
        entries.push({ id: `imp-${seq++}`, membershipId: null, type: 'group_expense', amount, effectiveMonth: 12, sourceType: 'import', sourceId: null, reversesEntryId: null });
      }
    }
  });

  const computed = computeGroupSummary(members, entries, settings);

  // Compare against Summary sheet typed payouts if present
  if (summarySheet) {
    summarySheet.eachRow((row, rowNum) => {
      if (rowNum === 1) return;
      const name = String(row.getCell(1).value ?? '').trim();
      const workbookPayout = Number(row.getCell(9).value ?? 0);
      const m = computed.members.find((x) => x.name === name);
      if (m && m.payoutRounded !== workbookPayout) {
        discrepancies.push(
          `Summary payout rounding difference for ${name}: workbook typed UGX ${workbookPayout.toLocaleString()}, nearest-100 formula gives UGX ${m.payoutRounded.toLocaleString()} (exact UGX ${m.payoutExactWhole.toLocaleString()}).`,
        );
      }
    });
  }

  console.log('=== 2026 Import Verification Report ===');
  console.log(`Members:      ${computed.members.length}`);
  console.log(`Savings:      UGX ${computed.totalSavings.toLocaleString()}`);
  console.log(`Pool A:       UGX ${computed.poolA.toLocaleString()}`);
  console.log(`Pool B:       UGX ${computed.poolB.toLocaleString()}`);
  console.log(`Share-months: ${computed.totalShareMonths}`);
  console.log(`Exact payout: UGX ${computed.totalPayoutExact.toLocaleString()}`);
  console.log(`Discrepancies (${discrepancies.length}):`);
  for (const d of discrepancies) {
    console.log(`  - ${d}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
