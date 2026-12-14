# 使用指南 User guide

## 登录 Log in
Use your username and password. The first time, you must change your password (at least 10 characters, letters and digits).

## 员工 Staff
- **首页 Dashboard**: what your customers still owe (RM and RMB separately) and the follow-ups due. Click a number to see the orders.
- **订单 Orders**: your own orders only. Search by order number, customer or product.
- **客户欠款 Owed by customer**: each customer who still owes, with their unpaid orders.
- **产品 Products**: prices, documents needed and processing time.

## 订单和收款 Orders and payments (Phase 2)
- **+ 新订单 New order** (top right): pick or add the customer (only the last 4 passport characters are saved), choose the product (price and currency fill in), and enter any deposit already received.
- On an order: update the stage, follow-up date and **balance due date**; record a payment. "Full balance" collects everything still owed in one click. Amounts above what is owed are refused. The receipt opens ready to print or save as PDF.
- Mistakes: only the Boss can reverse a payment (with a reason). Nothing is deleted.
- **提醒 Reminders**: money to collect (balance due within 7 days, overdue, or orders at the balance stage), follow-ups due, passes expiring within 30 days, and your own reminders. Boss/finance can add supplier-payment and agent-payout reminders.

## 老板 / 财务 Boss and Finance
- **Old-sheet orders**: on 客户欠款 → "old sheet orders with nothing recorded", the Boss can click **Mark paid** for each order the customer has already paid.
- **资金流水 Money**: money in and out per month or day, where money came from (account or method), where it went (suppliers, agent shares, expenses, bonus, owner drawings) and account balances. Export to CSV.
  - Boss only: record money out, and add bank/e-wallet/cash accounts. Mistakes are reversed, never deleted.
- **亏本订单 Orders losing money**: the biggest loss first, with the reason (cost above price, or agent share above margin).
- **导入核对 Import review**: lists to clean up after import, and the reconciliation with the old sheets.
- RM and RMB are never added together anywhere.

## 损益、结算、导出 P&L, settlements and exports (Phase 3)
- **损益 P&L** (Boss/finance):
  - month by month, separately for RM and RMB: revenue → cost → agent share → gross profit → expenses → bonus → net profit;
  - expenses by category, staff results with the bonus pool (bonus % of gross profit, worked out per currency), and gross profit by product.
  - Sales count in the month the order was opened. Expenses count in the month they were paid. Owner drawings are shown but are not an expense.
- **结算 Settlements**: what each agent (分成) or supplier (成本) is owed per month and currency, what has been paid, and what is outstanding. Open a line to see the statement with all its orders, and print it to send.
  - Boss: record the payment (it appears in Money out), mark the statement agreed, or mark it "settled outside the app".
  - "Close history before…" marks every older open month as settled outside the app in one step. Use it for months the old sheets never recorded payments for.
- **导出 Export**: Excel or CSV for orders, payments in, money out, P&L and settlements, for any date range. Staff can export only their own orders, without cost or profit. Every export is logged.
