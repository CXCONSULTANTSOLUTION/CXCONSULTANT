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

## AI 回复、上报、知识库、Telegram (Phase 4)

### 员工 Staff
- **💬 AI 回复**：左边选客户（或「新客户」），在订单下拉选订单。把客户在微信/WhatsApp 说的话贴进来（也可以按 📎 加截图），按「帮我回」。
- AI 写的是**草稿**（黄色框），改好后按「📋 复制并保存」，再去微信/WhatsApp 粘贴发送。系统不会自己登录或发送任何微信/WhatsApp。
- 草稿下面的按钮：「阶段 → 06 资料收集」「3 天后跟进」，按一下就更新订单。
- 客户问「能不能保证批」这类问题，AI 会直接礼貌回答，**不用**上报。只有：没有价格、要折扣、要退款、投诉、AI 不知道答案，才会自动上报老板。
- **要存进知识库吗？** 你改了 AI 的回复以后，AI 会问要不要存。按「保存」：普通资料（文件、步骤、时间）马上生效；**有价格、费用、折扣的要老板批准**。
- **⚡ 告诉 AI**：打「Tan Ah Kow paid」或「陈大文 已付 RM 500」→ 出现确认卡，选订单和账户，按「确认」才会记录收款、开收据；全部付清的订单自动变成已付清。收款不能修改，记错了请老板冲销。
- **上报老板**：订单页最下面「上报老板」，可以问问题或申请退款（员工不能自己退款）。「上报」页面看老板的决定。
- **我的设置 ⚙**：连接 Telegram（老板的决定、每天早上 9 点的收款和跟进提醒会发给你）；写你的语气和落款，AI 会照着写。

### 老板 Boss
- **待决定**：最老的在上面，红框是超时（按办公时间算，默认 2 小时）。批准 / 改后批准（填新价格或金额）/ 拒绝 / 打给我。决定会自动执行：批准价格会更新产品价格；退款会开退款收据；合规/暂停服务被拒绝会取消订单。
- 你写了回复文字的话，AI 会问「要把你的回答存进知识库吗？」，按保存就全员生效。
- **Telegram**：新上报会发到你的 Telegram，可以直接按「✅ 批准 / ❌ 拒绝」；要改价请按「打开」到系统里改。每天晚上收到总结：今天收款（RM、RMB 分开）、客户还欠、待决定、新亏本单、待批价格。
- **知识库**：「待批」是员工建议的含价格条目（按出现次数排序），可以批准、改后批准、拒绝。「已批准」里写着「员工直接加入」的，可以按「撤销」，被替换的旧答案会自动恢复。页底有每人的 AI 用量。

## 提醒（和以前 Reminder Hub 一样）Reminders
- **递交时间 Submit by**：开单或改订单时填日期和时间。7 天内要递交、已经逾期的都会出现在「提醒」最上面，并在每天早上 9 点的 Telegram 里。订单改到「07 提交」阶段后就不再提醒。
- **签证到期**：订单页「客户证件」填签证到期日，到期前 3 个月开始提醒（过期 60 天内也会显示）。
- **护照有效期**：护照剩下不到 6 个月就提醒，提醒客户换护照。
- **尾款未付**：和以前一样在「收款」那一组；「客户欠款」页按客户列出。

## 代理入口 Agent portal
- 老板在「账号 Users」新建账号，角色选「代理 Agent」，再选是哪个代理。把临时密码给代理，他第一次登录要改密码。
- 代理登录后只看到：自己介绍的客户和进度、每单的分成、每月对账单、已经付了多少。看不到售价、成本、利润、别的代理、客户电话和护照。
- 代理在对账单上可以按「确认无误」（老板的结算页会显示「代理本人已确认」，Telegram 也会通知老板），或者按「有问题」写下问题，问题会进老板的「待决定」。
- ⚠️ 给代理开账号之前，先在「结算」把以前已经付清的月份标成「系统外已结清」，不然代理会看到旧月份都还没付。

## 从旧的 Reminder Hub 导入 Import from Reminder Hub（老板）
1. 在旧的 Reminder Hub 登录，筛选选「全部」，按「导出 CSV」。这个文件只有护照后 4 位。
2. 在新系统「导入核对」页按「从 Reminder Hub 导入」，选这个文件，先按「预览」。
3. 预览会告诉你：哪些案子对上了现有订单（只补递交时间和证件到期日，已提交的订单阶段改到 07），哪些会新建订单（押金和已付尾款记成 IMP- 收据），哪些是新客户。
4. 没问题再按「导入」。可以重复导入，不会重复建订单或收款。

## 资料清单 Document checklist
- 每张订单都有「资料清单」，开单时按产品自动带出要的资料（来自知识库）。客户发来一份就打勾，可以自己加一项或删除。
- 进度条显示收到几份；新订单如果已经到「07 提交」还缺资料，会显示红色提醒。
- AI 回复时知道还缺什么，可以直接写「我们还差雇主信」。

## 成交过 Proven answers
- AI 用某个知识库答案回复了客户，之后这个客户的订单付清了，这个答案会标「✓ 成交过」。AI 以后会优先用成交过的答案。

## 即时提醒 Live reminders
- **Telegram**（要先在「我的设置」连接 Telegram）：
  - 递交时间：24 小时前、2 小时前、逾期各提醒一次。
  - 尾款：到期当天、过期第二天各提醒一次。跟进日：当天提醒。
  - 老板：客户付清时马上收到「✅ 付清」。
  - 每条提醒有「打开」和「⏰ 1 小时后再提醒」按钮。
  - 在「我的设置 → 即时提醒」可以关掉某种提醒，设安静时间（默认 22:00–08:00，安静时间内的提醒会等到早上再发）。
- **系统里的 🔔**：右上角铃铛显示现在要做的事（24 小时内要递交、今天要收的尾款、今天跟进、老板超时的决定），每分钟自动更新。可以按「开启桌面通知」，电脑开着系统时会弹出通知。
- 「提醒」页的递交时间会倒数：还有 1 小时 20 分钟 → 已逾期 5 分钟。

## 装到手机 Install on your phone
- **iPhone**：用 Safari 打开系统（微信里打开的不行）→ 按下面的分享按钮 ⬆︎ →「添加到主屏幕」→「添加」。
- **安卓**：用 Chrome 打开 → 「我的设置」里按「📲 安装到手机」，或按右上角 ⋮ →「安装应用」。
- 装好后主屏幕有一个橙色的 CX 图标，打开是全屏，像普通 app。没有网络时会显示「没有网络」页面。
- 手机上菜单收在右上角 ☰ 里；🔔 和 ＋ 新订单一直在上面。
- 提醒还是用 Telegram 发到手机，这样最可靠（iPhone 上网页通知不稳定）。

## 新增 (2026-12-23)
- **敏感个案**：客户消息、订单备注或产品名有逾期、黑名单、被捕等，系统会自动上报老板。「拒绝」不会取消订单，要取消请在订单里改状态。
- **AI 学习**：员工用 AI 草稿后按「复制并保存」，AI 会学大家怎么改、怎么回。价格不会学。
- **订单**多了申请号（可以搜索），**客户**多了年龄和所在地。
- **知识库**多了资料清单、历史通告、版本更新（重新导入知识库文件后才会出现）。

## 从小叮当系统（Supabase）导入 Import from the current system
1. 在 supabase.com 打开项目 → 左边 **Table Editor**。
2. 依次打开 **customers**、**projects**、**finance**、**claims** → 右上 **Export → Export as CSV**。文件名保持以表名开头（例如 customers_rows.csv）。
3. **customers 先处理护照**：用 Excel 打开，把 passport 栏改成只留后 4 位（或整栏删掉），再保存为 CSV。系统本来就只存后 4 位，这样完整护照号不会离开 Supabase。
4. 新系统「导入核对 → 从小叮当系统导入」，一起选 4 个文件，先按「预览」：
   - customers：系统里已有的订单（同一个 NO = customer_no）会更新，新的才新建；已删除的跳过；在新系统改过的订单不会被覆盖。如果号码对应的名字对不上，会停下来不导入。
   - projects：对上现有产品就补上本钱；负数本钱 = RMB。
   - finance：已付款 → 开销；未付 → 提醒；「代理分成 / 本钱 / 供应商」这类不导入（已经算在订单利润里，避免重复），列在预览里给你看。
   - claims：每笔报销记成开销「报销 Claims」。
5. 没问题再按「导入」。可以重复导入，不会重复。
6. 切换以后，团队只用新系统录单，不要两边都录。
