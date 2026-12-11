# CX Solutions — orders, payments and money in/out

Internal web app for CX Solutions (Malaysia). Built with Next.js, PostgreSQL and Drizzle. Deploys to Railway.

**Phase 1 (this version):**
- Accounts and logins.
- Import of CX_2026.xlsx, the 客户数据 export and the knowledge base.
- Reconciliation with the old sheets, and review lists.
- Money in/out (资金流水): supplier, agent-share and expense payouts, and account balances.
- Dashboard, orders, owed by customer, products and customers.

RM and RMB are always kept apart.

## Run locally
```bash
npm install
cp .env.example .env    # fill DATABASE_URL and SESSION_SECRET (see docs/ADMIN_GUIDE.md)
npm run migrate         # creates tables; prints a one-time link to set the Boss password
npm run import          # put the spreadsheets in data/ first
npm run dev
```

## Tests
```bash
npm test                # unit + API role checks + concurrency + real-file import (if files are in data/)
npm run typecheck && npm run lint
```
Tests reset a database whose name must contain "test" (default `cx_test` on localhost).

## Security rules built in
- Every permission is checked on the server. Staff API responses never contain cost, agent share or profit, and never another staff member's orders (tested in `tests/api/access.test.ts`).
- Only the last 4 passport characters are stored.
- Payments and payouts can't be edited or deleted; mistakes are reversed. The audit log is append-only (enforced by database triggers).
- Passwords are hashed with argon2id. Logins lock after 5 failed attempts. Sessions use an httpOnly cookie, and every write is checked for same origin.
- Secrets live only in Railway Variables. `.env.example` lists names only.

Docs: [Decisions](docs/DECISIONS.md) · [Admin guide](docs/ADMIN_GUIDE.md) · [User guide](docs/USER_GUIDE.md)
