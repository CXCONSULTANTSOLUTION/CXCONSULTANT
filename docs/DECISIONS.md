# Decisions (from the owner) / 决定记录

| # | 决定 Decision | Where it shows in the app |
|---|---|---|
| 1 | 叮当 = ADAM = 老板 Boss. | Login `adam`, staff name `ADAM`. Aliases 叮当 / ADM map to ADAM on import. |
| 2 | 押金 = deposit actually received. 余额 = what the customer still owes. A filled 支付日期 means paid in full. | Import: 押金 → deposit payment; 支付日期 → balance payment for the rest. |
| 3 | Log in with username + password. Boss sets up accounts. | `/users`. Temporary password shown once; it must be changed at first login. |
| 4 | Track P&L and cash: **seeing money in and money out is the top priority.** | `/money` (资金流水): in/out per month or day, where money came from, where it went, account balances, CSV. |
| 5 | **RM is RM, RMB is RMB. Never convert, never add them together.** | There are no exchange rates in the app. Every total is shown once per currency. (The old system added RMB into MYR totals and into the bonus pool.) |
| 6 | Follow the knowledge base's 合规复核 mark (changed 2026-12-23; it was ignored before). | Those products import as "compliance review": the AI never quotes them, the new-order form shows no price, and each new order asks the Boss. 暂停服务 still makes a product "not offered". |
| 7 | Small questions such as "can you guarantee approval?" are answered by staff, **not escalated**. | Phase 4 AI rules: escalate only for no price, a discount over the limit, refunds and real complaints. |
| 8 | Reminders for payment collection, etc. | Phase 2: balance due date + follow-up date reminders in the app. Phase 4: Telegram. The reminder-hub repo will be checked once Claude can access it. |
| 9 | Clicking a dashboard number shows the orders behind it. | Owed cards → `/owed` (per customer, unpaid orders). Negative profit → `/orders?negativeProfit=1` with a "why" column, biggest loss first. |
| 10 | AI reply screen should feel like WhatsApp chat. | Phase 4: customer list on the left; chat bubbles (customer grey/left, AI drafts green/right with Copy / Edit / Send to Boss); message box at the bottom. |
| 11 | Telling the AI "Tan Ah Kow paid" should record the payment. | Phase 4: the AI finds the customer's open orders and shows a **confirm card** in the chat (order, amount, account). One click records the payment, issues the receipt number and marks the order paid. It never saves without that click: payments cannot be edited, and names can repeat. |

| 12 | Bonus pool is worked out per currency. | P&L: bonus % × gross profit separately for RM and RMB. The old system's 4,431 mixed RM 39,335 and RMB 4,970. |
| 13 | Past months' agent and supplier payments were never recorded. | Settlements: the Boss can close history before a month as "settled outside the app". This makes no money-out record and doesn't change the P&L. |
| 14 | The AI should ask "save to knowledge base?" instead of a save button. | Phase 4: when a chat contains a new or changed fact, the AI shows a confirm card (Save / Edit / No), with the old entry beside the new one when they conflict. It stays quiet for tone or typo edits, one-off customer details, personal data, and cost or profit figures. |
| 15 | Pricing: only the Boss can approve. | Phase 4: any entry with a price, fee or discount goes to the Boss's approval queue, even when staff confirm the card. Only a Boss save makes it live. This is checked on the server. Non-price facts (documents, steps, processing times) that staff confirm go live straight away and are logged; the Boss can undo them. |
| 16 | Build the agent portal. | Agents log in and see only their own referred orders (customer name, product, stage, whether the customer paid), their own share per order and per month, payments made to them, and their statement. They can press Agree or send a question. They never see sell price, cost, CX profit, other agents, customer contact details or passport numbers. The Boss creates the login at Users (role Agent, then choose the agent). |
| 17 | Reminders should cover what the team's Reminder Hub tracked. | Added: 递交时间 (submit by, date and time) with reminders 7 days ahead and when late, until the order reaches 07 提交; visa expiry 3 months ahead (was 30 days); passport expiry when less than 6 months are left; all in the 9am Telegram message. Unpaid balances were already covered. |
| 18 | Bring in the Reminder Hub records. | Boss import page that reads Reminder Hub's own CSV export (passport last 4 only). Customers match on name + last 4; a case matches the customer's order for the same product opened within 120 days before the submission date and gets its submit time (and stage 07 when 已提交). Unmatched cases become new RM orders with their deposit and paid balance as IMP- receipts. The later expiry date wins. Preview first; re-running adds nothing twice. |
| 19 | Use the team's Reminder Hub look. | App-wide: white page, black ink, square corners, coral #FF5A36 accent, toned tags. The Reminders page uses the Reminder Hub layout. The AI chat keeps its WhatsApp look. |
| 20 | Build the document checklist and the "proven" mark (not the erase button). | Each order gets a checklist from its product's documents (knowledge base), seeded when the order is created, when its product changes, or when it is first opened. Staff tick, add and remove items; the AI is told what is received and what is missing. An approved answer is marked proven (成交过) when an order whose customer received it is paid in full; proven answers rank higher for the AI. |
| 21 | They want live reminders. | Telegram alerts at the moment something is due (submission 24 h / 2 h / late, balance due today and the day after, follow-up today; Boss told at once when an order is paid in full), each sent once, with Open and "remind me in 1 hour"; per-person alert types and quiet hours. In the app: a 🔔 bell that refreshes every minute, optional desktop notifications, and live countdowns. The scheduled job runs every 5 minutes. |
| 22 | Web app or phone app? | Stay a web app: works on any phone or computer with no install; Telegram does phone alerts. An installable home-screen icon can be added later if wanted. |
| 23 | Make it installable on phones. | PWA: app name, CX icon (incl. maskable and Apple touch icon), coral theme colour, standalone display, shortcuts, and a small service worker that only shows an offline page. Pages and data are never cached on the phone. On phones the menu folds into ☰ and the header keeps the bell and ＋. |
| 24 | Merge the current system (xdd-crm on Supabase) without duplicates. | Boss page imports the Supabase CSV exports. customers → orders through the same importer as the 客户数据 export (customer_no = NO, same import key), deleted rows skipped, passport last 4 only, stops if numbers point at different customers. projects → products (negative cost = RMB). finance → expenses (paid) or reminders (unpaid); agent-share / supplier / cost rows are not imported because order profit already counts them. claims → expenses "报销 Claims". Re-importing adds nothing. Not merged: user_roles, audit_logs, WhatsApp intake log, AI meetings/tasks. |

## Phase 4 build notes
- The AI only drafts. Staff copy the reply into WeChat/WhatsApp themselves; the app never logs into or automates any chat account.
- What the AI receives: approved prices (products under compliance review, not offered or unpriced are marked "do not quote"), the 20 most relevant approved Q&A, the order's product and stage, and this customer's last 20 messages. Phone, passport and IC numbers and the customer's name are removed first. It never receives cost, agent share, profit or other customers' data (tested).
- The AI asks "save to knowledge base?" only when staff changed its draft in substance, or when the Boss answers an escalation in words. An unchanged draft came from saved facts, so there is nothing new to keep.
- "Tan Ah Kow paid" is read by fixed rules, not by the AI, so the same words always do the same thing. It shows a confirm card listing only orders the person can see. 元 and 块 don't set the currency, because Malaysians use them for ringgit too.
- Telegram Approve/Reject buttons work only from a chat linked to a Boss account. Changing a price or amount opens the app.
- Escalations become overdue after `decision_sla_hours` (2) of office hours (Mon–Sat 09:00–18:00). They are re-sent to the Boss once per period.

## Accounting rules found in the data
- **Adj Cost** in CX_2026 is a deduction from what the customer pays (the sheet's BALANCE = J+K−L−N), not extra cost.
- **Extra Fee** is a pass-through charged to the customer (e.g. PTKS fines). It counts in the total and in profit, so those orders no longer show false losses.
- Profit = sell + extra − cost − agent share (分成利润), in the order's own currency. The old export's 利润 ignores the share and the extra fee.
- Balance payments are **not invented** for the export. Orders marked 已完成 that only have a deposit are listed separately ("old sheet orders with no payment recorded") so the Boss can confirm them. CX_2026 rows with no deposit and no 支付日期 are listed the same way.
- Orders with sell price 0 are a missing price, not a loss. They are in the "sell price 0" review list, not the negative-profit list.

## Added 2026-12-23
- **Sensitive cases (R08)**: 逾期, 黑名单, 被捕/诉讼 and past refusals always go to the Boss, by fixed words (`src/server/domain/sensitive.ts`) in customer messages, order notes and product names. This overrides decision 7 for these topics.
- **Learning from replies** (`src/server/services/learning.ts`): up to 4 past "AI draft → what staff sent" pairs go into the prompt as examples of tone only. Pairs with prices, sensitive cases or products under review/paused are left out; the customer's name and personal numbers are removed.
- **KB sheets 05, 06, 09** are shown under 知识库 as reference. Only 05 is given to the AI. Importing again replaces them.
- Age is stored with the date it was noted.
