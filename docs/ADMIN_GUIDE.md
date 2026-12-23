# 管理员指南 Admin guide

## 1. Railway 部署 Deploy on Railway（一步一步 step by step）
只用 GitHub + Railway。不需要 Supabase 或 Vercel。Only GitHub + Railway are needed.

1. 打开 railway.com → 用 GitHub 登录 → **New Project** → **Deploy from GitHub repo** → 选 `CXCONSULTANTSOLUTION/CXCONSULTANT`（第一次要按 "Configure GitHub App" 允许 Railway 看这个仓库）。
2. 同一个项目里按 **+ New → Database → Add PostgreSQL**。
3. 点网站服务 → **Settings**：
   - **Source → Branch**：选 `main`（或你推上去的分支）。
   - **Networking → Generate Domain**，得到网址，例如 `https://cxconsultant-production.up.railway.app`。
   - **Deploy → Healthcheck Path** 填 `/api/health`。
   - **Region** 选 Singapore（离马来西亚最近）。
4. 点网站服务 → **Variables**，自己输入下面的变量（不要发到聊天里）。Type these yourself on the service's Variables page — never paste them into chat:

| 名称 Name | 说明 What |
|---|---|
| `DATABASE_URL` | 选 "Add reference" → Postgres → `DATABASE_URL` |
| `SESSION_SECRET` | 64 个随机字符 64 random characters |
| `APP_BASE_URL` | 网站地址 e.g. `https://cx.up.railway.app` |
| `TZ` | `Asia/Kuala_Lumpur` |
| `BOOTSTRAP_BOSS_USERNAME` | `adam` |
| `OPENAI_API_KEY` | OpenAI 的 API key（platform.openai.com → API keys）|
| `AI_MODEL` | 便宜、看得懂中文和截图的型号，例如 `gpt-5-mini`（不填就用这个）A current low-cost model that reads Chinese and images |
| `TELEGRAM_BOT_TOKEN` | BotFather 给的 token |
| `TELEGRAM_BOT_USERNAME` | 机器人的用户名，例如 `cx_solutions_bot` |
| `TELEGRAM_WEBHOOK_SECRET` | 32 个随机字符（字母数字）32 random letters/digits |
| `CRON_SECRET` | 另外 32 个随机字符 another 32 random characters |

   AI 和 Telegram 的变量可以以后再加。The AI and Telegram variables can be added later.
   随机字符可以这样生成 Random values: on any computer run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, or use a password manager's generator.
5. 按 **Deploy**（改了变量 Railway 会自动重新部署）。每次部署都会自动更新数据库结构。Every deploy updates the database tables automatically.
6. 打开 **Deployments → View Logs**，找到 `/reset/...` 链接（24 小时有效），用它设置老板 adam 的密码。After the first deploy, open the `/reset/...` link printed in the logs (valid 24h) to set the Boss password.
7. 用 adam 登录 → **导入核对 → 导入 Excel**，一起选 `CX_2026.xlsx`、知识库 xlsx、`客户数据_….xls`，按导入（1–3 分钟）。页面会显示新员工账号的临时密码（只显示一次）。Log in → Import review → Import spreadsheets.
8. **Postgres → Backups**：开每日备份。Turn on daily backups.
9. 以后每次推代码到 GitHub 的这个分支，Railway 会自动重新部署。Every push to the branch redeploys.

## 1b. AI 和 Telegram 设置 AI and Telegram (Phase 4)
1. **OpenAI**：在 platform.openai.com 建 API key，设一个每月上限（例如 USD 30）。在 Railway Variables 填 `OPENAI_API_KEY`。Create a key, set a monthly limit, type it into Railway.
2. **Telegram 机器人**：在 Telegram 找 @BotFather → `/newbot` → 记下 token 和用户名，填到 `TELEGRAM_BOT_TOKEN`、`TELEGRAM_BOT_USERNAME`；自己编一个 `TELEGRAM_WEBHOOK_SECRET`。Create the bot with BotFather and type the values into Railway.
3. 重新部署后，老板登录 → 右上角名字「⚙ 我的设置」→ 按「连接机器人 Connect the bot」一次，再按「连接 Telegram」。Redeploy, then in My settings press "Connect the bot" once and "Link Telegram".
4. 每个员工在「我的设置」按「连接 Telegram」，在 Telegram 按 Start。Each person links their own Telegram from My settings.
5. **定时任务 Cron**：Railway 项目里再加一个服务（同一个 GitHub 仓库）→ Settings → **Cron Schedule** 填 `*/5 * * * *`（每 5 分钟，即时提醒更准时），**Start Command** 填 `npm run cron`，Variables 只要 `APP_BASE_URL` 和 `CRON_SECRET`（和网站服务一样）。It sends the live reminders (submissions, balances, follow-ups), re-sends overdue decisions, the Boss's daily summary (default 20:00) and the staff 09:00 list. Railway's shortest cron interval is 5 minutes.
6. AI 用量：老板在「知识库」页底部看每人本月用了多少。每人每天默认最多 200 次。AI usage per person is at the bottom of the Knowledge page; the default cap is 200 drafts per person per day.

## 2. 账号 Accounts
- 老板在 `/users` 建账号，临时密码只显示一次，员工第一次登录必须改密码。The Boss creates accounts at `/users`. The temporary password is shown once and must be changed at first login.
- 忘记密码：在 `/users` 点「重设链接」，把链接发给员工（24 小时有效）。Forgotten password: click "Reset link" and send it to the person (valid 24h).
- 员工离职：点「停用」，会立即登出。Someone leaves: click "Turn off" — they are logged out at once.

## 3. 导入旧数据 Import
**网页（推荐）**：老板在「导入核对 → 导入 Excel」上传 `CX_2026.xlsx`、`客户数据_*.xls`（可以多个）和知识库 xlsx。可以重复导入；在系统里改过的订单不会被覆盖。
- 导入后可以下载 `name_map.csv`（代理、员工、产品、供应商的拼写）。改 `maps_to` 栏，再和 Excel 一起上传导入一次。
- 第一次导入会建员工账号，临时密码只在结果页显示一次。
- 核对结果在「导入核对」页（表里的利润 vs 系统利润，差异原因）。
- Reminder Hub 的记录：「导入核对 → 从 Reminder Hub 导入」，上传它的「导出 CSV」。

**命令行（开发用）** Command line: put the files in `data/` and run `npm run import`. It writes `data/name_map.csv`, `data/reconciliation*.csv` and `data/initial_passwords.txt` (mode 600; hand out, then delete).

## 4. 备份 Backup and restore
- Railway Postgres → **Backups** → turn on daily backups.
- Manual backup: `pg_dump "$DATABASE_URL" -Fc -f cx_$(date +%F).dump`
- Restore into a new database: `pg_restore -d "$NEW_DATABASE_URL" --no-owner cx_YYYY-MM-DD.dump`
- Test a restore once a month.

## 5. Known advisory
`exceljs` (used to read the spreadsheets) has `npm audit` advisories through its zip libraries. The app only reads files the Boss uploads and never unzips anything to disk. It will be replaced or upgraded when a fixed version ships.
