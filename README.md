# FamSaving

**Save together. Grow together.**

Mobile-first PWA for our family savings group: members log deposits with proof of payment, treasurers verify receipts and manage loans, and the calculation engine computes every member's year-end payout automatically from an immutable PostgreSQL ledger.

## Architecture

- **`packages/engine`** — Pure, framework-free TypeScript calculation engine with exact `BigInt` rational arithmetic, integer UGX money handling, 100% branch coverage, and the 2026 Summary & Loan Schedules golden tests.
- **`db/`** — PostgreSQL 16 schema (`001_init.sql`) with Row Level Security (RLS) forced on all 15 tables, non-superuser `famsaving_app` role, immutable `ledger_entries` trigger, database-enforced Separation of Duties (no self-verification of deposits, no self-approval of loans, two-treasurer year-end close & promotions), automatic audit logging triggers, and `seed.ts` (2026 closed fiscal year + 2027 open fiscal year).
- **`scripts/`** — 2026 workbook fixture generator (`generate-2026-fixture.ts`) and verification importer (`import-2026.ts`) producing an explicit discrepancy report.
- **`apps/web`** — Next.js 15 (App Router, TypeScript) PWA styled with the official FamSaving design tokens (`DM Sans`, FamSaving Green `#155E3B`, Cream `#FBF8F1`, Coin Gold `#F2B33D`, Owed Red `#B42318`), offline draft persistence + offline deposit queue (IndexedDB + Service Worker), on-device receipt photo compression & readability check, PDF year-end statements, and full-year `.xlsx` / `.csv` exports.

## Quick Start

```bash
# 1. Start PostgreSQL
npm run db:up

# 2. Install dependencies
npm install

# 3. Run migrations and seed 2026 (closed) + 2027 (open)
npm run db:reset

# 4. Start the web app
npm run dev
```

Open `http://localhost:3000`.

### Seeded Demo Accounts (password for all: `FamSaving2027!`)

| Name | Role | Phone | Email |
| --- | --- | --- | --- |
| Arnold | Treasurer 1 | `0772100001` | `arnold@famsaving.family` |
| Keren | Treasurer 2 | `0772100002` | `keren@famsaving.family` |
| Joan | Member | `0772100003` | `joan@famsaving.family` |

Group invite code: `FAM2027` (or invite link `/signup?invite=FAM2027`).

## Testing & Verification

```bash
# Calculation engine (100% statement/branch/function/line coverage + 2026 golden tests)
npm run test:engine:coverage

# PostgreSQL RLS, Separation of Duties, Immutability & Close Guard tests
npm run test:db

# Generate & verify 2026 Excel workbook fixture import
npm run fixture:2026 && npm run import:2026

# Production build
npm run build
```
