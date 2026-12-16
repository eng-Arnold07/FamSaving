import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';

/**
 * Generates fixtures/FAM_savings_2026-1.xlsx matching the 5-sheet workbook structure
 * described in the PRD (Summary, Savings, Late Fees, Loan Schedules, Source Data).
 */
async function main() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FamSaving';

  // 1. Summary sheet
  const summary = wb.addWorksheet('Summary');
  summary.addRow([
    'Member',
    'Commitment',
    'Savings',
    'Owed on loans',
    'Late fees owed',
    'Share-months',
    'Pool A share',
    'Pool B share',
    'Payout',
  ]);
  const summaryRows = [
    ['Arnold', 100000, 1100000, 915000, 35000, 11, 110411, 12572, 273000],
    ['Keren', 300000, 3300000, 1120000, 60000, 33, 331233, 37715, 2489000],
    ['Joan', 100000, 1200000, 1000000, 0, 11, 110411, 12572, 323000],
    ['Sam', 200000, 1000000, 0, 20000, 10, 100374, 11429, 1091800],
    ['Ben', 100000, 1000000, 0, 15000, 10, 100374, 11429, 1096800],
    ['Esther', 200000, 1100000, 1000000, 20000, 11, 110411, 12572, 203000],
    ['Catherine', 300000, 2950000, 285600, 17500, 29.5, 296103, 33715, 2976700],
    ['Christine', 100000, 1100000, 140000, 0, 11, 110411, 12572, 1083000],
    ['Enid', 200000, 2400000, 1080000, 30000, 22, 220822, 25143, 1536000],
    ['Eric', 200000, 400000, 410000, 0, 4, 40150, 4572, 34700],
  ];
  for (const r of summaryRows) summary.addRow(r);

  // 2. Savings sheet
  const savings = wb.addWorksheet('Savings');
  savings.addRow(['Member', 'Commitment', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  savings.addRow(['Arnold', 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 0]);
  savings.addRow(['Keren', 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 0]);
  savings.addRow(['Joan', 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000]);
  savings.addRow(['Sam', 200000, 200000, 200000, 200000, 200000, 200000, 0, 0, 0, 0, 0, 0, 0]);
  savings.addRow(['Ben', 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 0, 0]);
  savings.addRow(['Esther', 200000, 200000, 200000, 200000, 200000, 200000, 100000, 0, 0, 0, 0, 0, 0]);
  savings.addRow(['Catherine', 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 300000, 250000, 0, 0]);
  savings.addRow(['Christine', 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 0]);
  savings.addRow(['Enid', 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000]);
  savings.addRow(['Eric', 200000, 200000, 200000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  // 3. Late Fees sheet
  const lateFees = wb.addWorksheet('Late Fees');
  lateFees.addRow(['Member', 'Charged', 'Paid', 'Pending']);
  const lfRows = [
    ['Arnold', 35000, 0, 35000],
    ['Keren', 75000, 15000, 60000],
    ['Joan', 15000, 15000, 0],
    ['Sam', 30000, 10000, 20000],
    ['Ben', 25000, 10000, 15000],
    ['Esther', 30000, 10000, 20000],
    ['Catherine', 32500, 15000, 17500],
    ['Christine', 15000, 15000, 0],
    ['Enid', 40000, 10000, 30000],
    ['Eric', 0, 0, 0],
  ];
  for (const r of lfRows) lateFees.addRow(r);

  // 4. Loan Schedules sheet
  const loans = wb.addWorksheet('Loan Schedules');
  loans.addRow(['Member', 'Principal', 'DisbursedMonth', 'DisbursedOn', 'RepaymentsJson', 'RecordedInterest', 'RecordedOwed']);
  loans.addRow(['Arnold', 1000000, 6, '2026-06-10', JSON.stringify([{ month: 11, amount: 205000 }]), 120000, 915000]);
  loans.addRow(['Keren', 2000000, 3, '2026-03-12', JSON.stringify([{ month: 5, amount: 1120000 }]), 240000, 1120000]);
  loans.addRow(['Joan', 1000000, 7, '2026-07-08', JSON.stringify([{ month: 11, amount: 100000 }]), 100000, 1000000]);
  loans.addRow(['Esther', 1000000, 5, '2026-05-15', JSON.stringify([{ month: 11, amount: 140000 }]), 140000, 1000000]);
  loans.addRow(['Catherine', 1500000, 2, '2026-02-14', JSON.stringify([{ month: 8, amount: 510000 }, { month: 9, amount: 324000 }, { month: 10, amount: 338000 }, { month: 11, amount: 306000 }]), 263600, 285600]);
  loans.addRow(['Christine', 1000000, 2, '2026-02-18', JSON.stringify([{ month: 5, amount: 580000 }, { month: 9, amount: 400000 }, { month: 11, amount: 5600 }]), 125600, 140000]);
  loans.addRow(['Enid', 1000000, 8, '2026-08-05', JSON.stringify([]), 80000, 1080000]);
  loans.addRow(['Eric', 1000000, 4, '2026-04-11', JSON.stringify([{ month: 8, amount: 700000 }, { month: 11, amount: 14000 }]), 124000, 410000]);
  loans.addRow(['Ben', 1000000, 8, '2026-08-20', JSON.stringify([{ month: 10, amount: 1060000 }]), 40000, 0]);

  // 5. Source Data (Unit trust & expenses)
  const source = wb.addWorksheet('Source Data');
  source.addRow(['Kind', 'Category', 'Amount', 'Count', 'Note']);
  source.addRow(['unit_trust_interest', 'interest', 197400, 1, '2026 Unit trust interest']);
  source.addRow(['group_expense', 'withdraw_fee', 2185, 6, '6 withdrawal fees']);
  source.addRow(['group_expense', 'transport', 10000, 1, 'Transport to withdraw']);

  const outDir = path.resolve(process.cwd(), 'fixtures');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'FAM_savings_2026-1.xlsx');
  await wb.xlsx.writeFile(outPath);
  console.log(`Wrote 2026 fixture workbook to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
