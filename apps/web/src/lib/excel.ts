import ExcelJS from 'exceljs';
import { getMonthShortName } from '@famsaving/engine';
import { adminPool } from './db';
import { loadFiscalYearState } from './server-data';

export async function generateFullYearExcel(fiscalYearId: string): Promise<Buffer> {
  const state = await loadFiscalYearState(fiscalYearId);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FamSaving';
  wb.created = new Date();

  const headerStyle = (row: ExcelJS.Row) => {
    row.font = { bold: true, color: { argb: 'FFFBF8F1' } };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF155E3B' } };
  };

  // 1. Summary
  const summary = wb.addWorksheet('Summary');
  headerStyle(
    summary.addRow([
      'Member',
      'Status',
      'Commitment (UGX)',
      'Savings (UGX)',
      'Loan Principal Owed (UGX)',
      'Loan Interest Owed (UGX)',
      'Late Fees Owed (UGX)',
      'Share-Months',
      'Pool A Share (UGX)',
      'Pool B Share (UGX)',
      'If Closed Today (UGX)',
      'Projected Payout (UGX)',
    ]),
  );

  for (const m of state.closedToday.members) {
    const proj = state.projectedYearEnd.members.find((p) => p.membershipId === m.membershipId);
    summary.addRow([
      m.name,
      m.status,
      m.monthlyCommitment,
      m.savingsTotal,
      m.principalOwed,
      m.interestOwed,
      m.feesOwed,
      m.shareMonths,
      m.poolAShareRounded,
      m.poolBShareRounded,
      m.payoutRounded,
      proj?.payoutRounded ?? m.payoutRounded,
    ]);
  }
  const totalsRow = summary.addRow([
    'TOTAL',
    '',
    state.closedToday.members.reduce((s, m) => s + m.monthlyCommitment, 0),
    state.closedToday.totalSavings,
    state.closedToday.totalPrincipalOwed,
    state.closedToday.totalLoanInterestOwed,
    state.closedToday.totalLateFeesOwed,
    state.closedToday.totalShareMonths,
    state.closedToday.poolA,
    state.closedToday.poolB,
    state.closedToday.totalPayoutRounded,
    state.projectedYearEnd.totalPayoutRounded,
  ]);
  totalsRow.font = { bold: true };

  // 2. Savings by Month
  const savings = wb.addWorksheet('Savings');
  headerStyle(
    savings.addRow([
      'Member',
      'Commitment (UGX)',
      ...Array.from({ length: 12 }, (_, i) => getMonthShortName(i + 1)),
      'Total (UGX)',
    ]),
  );
  for (const m of state.closedToday.members) {
    savings.addRow([
      m.name,
      m.monthlyCommitment,
      ...Array.from({ length: 12 }, (_, i) => m.savingsByMonth[i + 1] ?? 0),
      m.savingsTotal,
    ]);
  }

  // 3. Late Fees
  const lateFees = wb.addWorksheet('Late Fees');
  headerStyle(lateFees.addRow(['Member', 'Charged (UGX)', 'Paid (UGX)', 'Pending (UGX)']));
  for (const m of state.closedToday.members) {
    lateFees.addRow([m.name, m.feesCharged, m.feesPaid, m.feesOwed]);
  }

  // 4. Loan Schedules
  const loansSheet = wb.addWorksheet('Loan Schedules');
  headerStyle(
    loansSheet.addRow([
      'Member',
      'Disbursed On',
      'Principal (UGX)',
      'Month',
      'Opening Principal',
      'Interest Charged',
      'Repayment',
      'Interest Paid',
      'Principal Paid',
      'Closing Principal',
      'Closing Interest Owed',
    ]),
  );
  const nameByMem = new Map(state.members.map((m) => [m.membershipId, m.name]));
  for (const loan of state.loans) {
    for (const row of loan.schedule.months) {
      loansSheet.addRow([
        nameByMem.get(loan.membershipId) ?? '',
        loan.disbursedOn,
        loan.principal,
        getMonthShortName(row.month),
        row.openingPrincipal,
        row.interestCharged,
        row.repaymentTotal,
        row.interestPaid,
        row.principalPaid,
        row.closingPrincipal,
        row.closingInterestOwed,
      ]);
    }
  }

  // 5. Unit Trust & Expenses
  const utSheet = wb.addWorksheet('Unit Trust & Expenses');
  const [utRows, expRows, depRows] = await Promise.all([
    adminPool.query(
      `SELECT period_end::text, interest_amount, closing_balance, statement_path
       FROM unit_trust_statements WHERE fiscal_year_id = $1 ORDER BY period_end ASC`,
      [fiscalYearId],
    ),
    adminPool.query(
      `SELECT spent_on::text, category, amount, note, receipt_path
       FROM expenses WHERE fiscal_year_id = $1 ORDER BY spent_on ASC`,
      [fiscalYearId],
    ),
    adminPool.query(
      `SELECT d.id, d.paid_on::text, p.full_name AS submitted_by, d.total_amount, d.status, d.receipt_path,
              rp.full_name AS reviewed_by
       FROM deposits d
       JOIN profiles p ON p.id = d.submitted_by
       LEFT JOIN profiles rp ON rp.id = d.reviewed_by
       WHERE d.fiscal_year_id = $1
       ORDER BY d.paid_on ASC`,
      [fiscalYearId],
    ),
  ]);

  headerStyle(utSheet.addRow(['Type', 'Date', 'Category', 'Amount (UGX)', 'Closing Balance', 'Note / File']));
  for (const u of utRows.rows) {
    utSheet.addRow(['Unit trust interest', u.period_end, 'interest', Number(u.interest_amount), u.closing_balance ? Number(u.closing_balance) : '', u.statement_path ?? '']);
  }
  for (const e of expRows.rows) {
    utSheet.addRow(['Group expense', e.spent_on, e.category, Number(e.amount), '', e.note ?? '']);
  }

  // 6. Receipts Index
  const receipts = wb.addWorksheet('Receipts Index');
  headerStyle(
    receipts.addRow(['Deposit ID', 'Paid On', 'Submitted By', 'Amount (UGX)', 'Status', 'Reviewed By', 'Receipt Path']),
  );
  for (const d of depRows.rows) {
    receipts.addRow([
      d.id,
      d.paid_on,
      d.submitted_by,
      Number(d.total_amount),
      d.status,
      d.reviewed_by ?? '',
      d.receipt_path,
    ]);
  }

  // 7. Ledger Entries
  const ledgerSheet = wb.addWorksheet('Ledger');
  headerStyle(
    ledgerSheet.addRow(['Entry ID', 'Member', 'Type', 'Amount (UGX)', 'Effective Month', 'Source Type', 'Reverses Entry']),
  );
  for (const le of state.ledgerEntries) {
    ledgerSheet.addRow([
      le.id,
      le.membershipId ? (nameByMem.get(le.membershipId) ?? '') : 'Group',
      le.type,
      le.amount,
      getMonthShortName(le.effectiveMonth),
      le.sourceType,
      le.reversesEntryId ?? '',
    ]);
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function generateGroupOverviewCsv(fiscalYearId: string): Promise<string> {
  const state = await loadFiscalYearState(fiscalYearId);
  const header = [
    'Member',
    'Commitment',
    'Savings',
    'LoanBalance',
    'LateFeesPending',
    'ShareMonths',
    'PoolAShare',
    'PoolBShare',
    'ProjectedPayout',
    'PayoutIfClosedToday',
  ];
  const lines = [header.join(',')];
  for (const m of state.closedToday.members) {
    const proj = state.projectedYearEnd.members.find((p) => p.membershipId === m.membershipId);
    const row = [
      `"${m.name.replace(/"/g, '""')}"`,
      m.monthlyCommitment,
      m.savingsTotal,
      m.loanTotalOwed,
      m.feesOwed,
      m.shareMonths,
      m.poolAShareRounded,
      m.poolBShareRounded,
      proj?.payoutRounded ?? m.payoutRounded,
      m.payoutRounded,
    ];
    lines.push(row.join(','));
  }
  return lines.join('\n');
}
