# 管理员指南 Admin guide

## 1. Railway 部署 Deploy on Railway
1. 新建项目 → 添加 **PostgreSQL**。New project → add PostgreSQL.
2. 添加服务 → 选 GitHub 仓库 `CXCONSULTANT`。Add a service from the GitHub repo.
3. 在服务的 **Variables** 页面自己输入以下变量（不要发到聊天里）。Type these yourself on the service's Variables page — never paste them into chat:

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

4. 部署后，看 Deploy Logs 里的 `/reset/...` 链接（24 小时有效），用它设置老板密码。After the first deploy, open the `/reset/...` link printed in Deploy Logs (valid 24h) to set the Boss password.

## 1b. AI 和 Telegram 设置 AI and Telegram (Phase 4)
1. **OpenAI**：在 platform.openai.com 建 API key，设一个每月上限（例如 USD 30）。在 Railway Variables 填 `OPENAI_API_KEY`。Create a key, set a monthly limit, type it into Railway.
2. **Telegram 机器人**：在 Telegram 找 @BotFather → `/newbot` → 记下 token 和用户名，填到 `TELEGRAM_BOT_TOKEN`、`TELEGRAM_BOT_USERNAME`；自己编一个 `TELEGRAM_WEBHOOK_SECRET`。Create the bot with BotFather and type the values into Railway.
3. 重新部署后，老板登录 → 右上角名字「⚙ 我的设置」→ 按「连接机器人 Connect the bot」一次，再按「连接 Telegram」。Redeploy, then in My settings press "Connect the bot" once and "Link Telegram".
4. 每个员工在「我的设置」按「连接 Telegram」，在 Telegram 按 Start。Each person links their own Telegram from My settings.
5. **定时任务 Cron**：Railway 项目里再加一个服务（同一个 GitHub 仓库）→ Settings → **Cron Schedule** 填 `*/15 * * * *`，**Start Command** 填 `npm run cron`，Variables 只要 `APP_BASE_URL` 和 `CRON_SECRET`（和网站服务一样）。It re-sends overdue decisions, sends the Boss's daily summary (default 20:00) and the staff 09:00 reminders.
6. AI 用量：老板在「知识库」页底部看每人本月用了多少。每人每天默认最多 200 次。AI usage per person is at the bottom of the Knowledge page; the default cap is 200 drafts per person per day.

## 2. 账号 Accounts
- 老板在 `/users` 建账号，临时密码只显示一次，员工第一次登录必须改密码。The Boss creates accounts at `/users`. The temporary password is shown once and must be changed at first login.
- 忘记密码：在 `/users` 点「重设链接」，把链接发给员工（24 小时有效）。Forgotten password: click "Reset link" and send it to the person (valid 24h).
- 员工离职：点「停用」，会立即登出。Someone leaves: click "Turn off" — they are logged out at once.

## 3. 导入旧数据 Import
Put `CX_2026.xlsx`, `客户数据_*.xls` and the knowledge-base file in `data/`, then run `npm run import`. It can be run again safely. Orders the Boss has edited in the app are not overwritten.

The import writes:
- `data/name_map.csv`: spellings of agents, staff, products and suppliers. Fix a name there and run the import again.
- `data/reconciliation.csv` and `reconciliation_differences.csv`: sheet profit vs app profit, with reasons.
- `data/initial_passwords.txt`: staff temporary passwords (file mode 600). Hand them out, then delete the file.

## 4. 备份 Backup and restore
- Railway Postgres → **Backups** → turn on daily backups.
- Manual backup: `pg_dump "$DATABASE_URL" -Fc -f cx_$(date +%F).dump`
- Restore into a new database: `pg_restore -d "$NEW_DATABASE_URL" --no-owner cx_YYYY-MM-DD.dump`
- Test a restore once a month.

## 5. Known advisory
`exceljs` (used to read the spreadsheets) has `npm audit` advisories through its zip libraries. The app only reads files the Boss uploads and never unzips anything to disk. It will be replaced or upgraded when a fixed version ships.
