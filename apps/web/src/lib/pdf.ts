import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatOwedUgx, formatShortDate, formatUgx } from '@famsaving/engine';

export interface StatementPdfInput {
  groupName: string;
  year: number;
  status: 'open' | 'closing' | 'closed';
  memberName: string;
  phone: string;
  monthlyCommitment: number;
  savings: number;
  principalOwed: number;
  interestOwed: number;
  feesOwed: number;
  shareMonths: number;
  totalShareMonths: number;
  poolAShare: number;
  poolBShare: number;
  payoutExact: number;
  payoutRounded: number;
  closedAt: string | null;
  closedByName: string | null;
  approvedByName: string | null;
}

const GREEN = rgb(0.082, 0.369, 0.231); // #155E3B
const GOLD = rgb(0.949, 0.702, 0.239); // #F2B33D
const CREAM = rgb(0.984, 0.973, 0.945); // #FBF8F1
const INK = rgb(0.09, 0.137, 0.11); // #17231C
const MUTED = rgb(0.31, 0.369, 0.333); // #4F5E55
const LINE = rgb(0.89, 0.871, 0.824); // #E3DED2
const DANGER = rgb(0.706, 0.137, 0.094); // #B42318
const WHITE = rgb(1, 1, 1);

/**
 * Standard Helvetica in pdf-lib uses WinAnsi encoding, which rejects characters
 * like Unicode minus (U+2212) emitted by formatOwedUgx / formatUgx for negative values.
 */
function toPdfText(text: string): string {
  return text
    .replace(/\u2212/g, '-')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '·')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

export async function generateYearEndStatementPdf(input: StatementPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Cream page background
  page.drawRectangle({ x: 0, y: 0, width, height, color: CREAM });

  // Top brand header bar
  page.drawRectangle({ x: 0, y: height - 108, width, height: 108, color: GREEN });
  page.drawText('FamSaving', {
    x: 48,
    y: height - 54,
    size: 26,
    font: fontBold,
    color: GOLD,
  });
  page.drawText('Save together. Grow together.', {
    x: 48,
    y: height - 76,
    size: 11,
    font: fontRegular,
    color: CREAM,
  });
  const docTag = toPdfText(
    input.status === 'closed' ? `FINAL ${input.year} STATEMENT` : `DRAFT ${input.year} STATEMENT`,
  );
  const tagWidth = fontBold.widthOfTextAtSize(docTag, 11);
  page.drawText(docTag, {
    x: width - 48 - tagWidth,
    y: height - 58,
    size: 11,
    font: fontBold,
    color: CREAM,
  });

  // Member details block
  let y = height - 150;
  page.drawText(toPdfText(input.groupName), { x: 48, y, size: 12, font: fontRegular, color: MUTED });
  y -= 24;
  page.drawText(toPdfText(input.memberName), { x: 48, y, size: 22, font: fontBold, color: INK });
  y -= 20;
  page.drawText(
    toPdfText(`Phone: ${input.phone}   ·   Monthly saving commitment: ${formatUgx(input.monthlyCommitment)}`),
    { x: 48, y, size: 11, font: fontRegular, color: MUTED },
  );

  // Gold payout hero card
  y -= 92;
  page.drawRectangle({ x: 48, y, width: width - 96, height: 76, color: GOLD });
  page.drawText(input.status === 'closed' ? 'Final year-end payout' : 'Projected year-end payout', {
    x: 68,
    y: y + 48,
    size: 11,
    font: fontBold,
    color: INK,
  });
  page.drawText(toPdfText(formatUgx(input.payoutRounded)), {
    x: 68,
    y: y + 16,
    size: 28,
    font: fontBold,
    color: input.payoutRounded < 0 ? DANGER : INK,
  });
  const exactNote = toPdfText(`Exact before rounding: ${formatUgx(input.payoutExact)}`);
  const exactW = fontRegular.widthOfTextAtSize(exactNote, 10);
  page.drawText(exactNote, {
    x: width - 68 - exactW,
    y: y + 24,
    size: 10,
    font: fontRegular,
    color: INK,
  });

  // Breakdown card
  y -= 32;
  const cardHeight = 310;
  page.drawRectangle({
    x: 48,
    y: y - cardHeight,
    width: width - 96,
    height: cardHeight,
    color: WHITE,
    borderColor: LINE,
    borderWidth: 1,
  });

  let rowY = y - 34;
  page.drawText('Year-end breakdown', { x: 68, y: rowY, size: 14, font: fontBold, color: INK });
  rowY -= 18;

  const pct =
    input.totalShareMonths > 0
      ? `${((input.shareMonths / input.totalShareMonths) * 100).toFixed(1)}%`
      : '0.0%';

  const rows: Array<{ label: string; value: string; danger?: boolean; bold?: boolean }> = [
    { label: 'Savings credited', value: formatUgx(input.savings) },
    {
      label: 'Loan principal owed',
      value: input.principalOwed > 0 ? formatOwedUgx(input.principalOwed) : 'UGX 0',
      danger: input.principalOwed > 0,
    },
    {
      label: 'Loan interest owed',
      value: input.interestOwed > 0 ? formatOwedUgx(input.interestOwed) : 'UGX 0',
      danger: input.interestOwed > 0,
    },
    {
      label: 'Late fees owed',
      value: input.feesOwed > 0 ? formatOwedUgx(input.feesOwed) : 'UGX 0',
      danger: input.feesOwed > 0,
    },
    {
      label: `Your share of loan interest and fees (${input.shareMonths} shares · ${pct})`,
      value: formatUgx(input.poolAShare),
    },
    {
      label: 'Your share of unit trust interest',
      value: formatUgx(input.poolBShare),
    },
    {
      label: 'Year-end payout (rounded to nearest UGX 100)',
      value: formatUgx(input.payoutRounded),
      danger: input.payoutRounded < 0,
      bold: true,
    },
  ];

  for (const r of rows) {
    rowY -= 32;
    page.drawLine({
      start: { x: 68, y: rowY + 20 },
      end: { x: width - 68, y: rowY + 20 },
      thickness: 0.75,
      color: LINE,
    });
    const font = r.bold ? fontBold : fontRegular;
    const labelText = toPdfText(r.label);
    const valText = toPdfText(r.value);
    page.drawText(labelText, { x: 68, y: rowY, size: 11, font, color: INK });
    const valW = fontBold.widthOfTextAtSize(valText, 11);
    page.drawText(valText, {
      x: width - 68 - valW,
      y: rowY,
      size: 11,
      font: fontBold,
      color: r.danger ? DANGER : INK,
    });
  }

  // Sign-off footer
  const footerY = 120;
  page.drawLine({
    start: { x: 48, y: footerY + 46 },
    end: { x: width - 48, y: footerY + 46 },
    thickness: 1,
    color: LINE,
  });

  if (input.status === 'closed') {
    const closeDate = input.closedAt ? formatShortDate(input.closedAt.slice(0, 10)) : `${input.year}`;
    page.drawText(toPdfText(`Closed on ${closeDate}`), {
      x: 48,
      y: footerY + 24,
      size: 11,
      font: fontBold,
      color: GREEN,
    });
    page.drawText(
      toPdfText(
        `Prepared by: ${input.closedByName ?? 'Treasurer'}   ·   Approved by: ${input.approvedByName ?? 'Second Treasurer'}`,
      ),
      { x: 48, y: footerY + 6, size: 10, font: fontRegular, color: MUTED },
    );
  } else {
    page.drawText(
      toPdfText('Draft statement - figures will lock when the fiscal year is closed by two treasurers.'),
      {
        x: 48,
        y: footerY + 20,
        size: 10,
        font: fontRegular,
        color: MUTED,
      },
    );
  }

  page.drawText('Generated by FamSaving from verified group ledger entries.', {
    x: 48,
    y: 52,
    size: 9,
    font: fontRegular,
    color: MUTED,
  });

  return doc.save();
}
