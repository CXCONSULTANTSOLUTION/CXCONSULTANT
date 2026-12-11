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
| `OPENAI_API_KEY`, `AI_MODEL` | Phase 4 才需要 only from Phase 4 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Phase 4 才需要 only from Phase 4 |

4. 部署后，看 Deploy Logs 里的 `/reset/...` 链接（24 小时有效），用它设置老板密码。After the first deploy, open the `/reset/...` link printed in Deploy Logs (valid 24h) to set the Boss password.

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
