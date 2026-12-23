import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listAgents, listSuppliers } from '@/server/services/catalog';
import { listReminders, type ReminderItem } from '@/server/services/reminders';
import { todayKL } from '@/server/time';
import { money } from '@/components/fmt';
import { NewReminderForm, ReminderButtons } from '@/components/ReminderControls';
import { Countdown } from '@/components/Countdown';

export const dynamic = 'force-dynamic';

/** Filters, in the same spirit as the team's Reminder Hub. */
const FILTERS: [string, string, (r: ReminderItem) => boolean][] = [
  ['all', '全部 All', () => true],
  ['overdue', '已逾期 Overdue', (r) => r.overdue],
  ['submit', '7 天内递交 Submit', (r) => r.kind === 'submit'],
  ['unpaid', '尾款未付 Unpaid', (r) => r.kind === 'collection'],
  ['follow', '跟进 Follow-up', (r) => r.kind === 'follow_up'],
  ['visa', '签证即将到期 Visa', (r) => r.kind === 'pass_expiry'],
  ['passport', '护照预警 Passport', (r) => r.kind === 'passport_expiry'],
  ['payout', '要付的钱 Pay out', (r) => r.kind === 'supplier_payment' || r.kind === 'agent_payout'],
  ['other', '其他 Other', (r) => r.kind === 'custom'],
];

const KIND_TAG: Record<ReminderItem['kind'], string> = {
  submit: '递交 Submit',
  collection: '尾款未付 Unpaid',
  follow_up: '跟进 Follow-up',
  pass_expiry: '签证 Visa',
  passport_expiry: '护照 Passport',
  supplier_payment: '付供应商 Pay supplier',
  agent_payout: '付代理 Pay agent',
  custom: '提醒 Reminder',
};
const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function tone(r: ReminderItem, today: string): string {
  if (r.overdue) return 't-red';
  if (r.noDate) return 't-amber';
  const days = (Date.parse(r.dueOn) - Date.parse(today)) / 86_400_000;
  if (days <= 7) return 't-amber';
  return 't-blue';
}

function action(r: ReminderItem): string {
  if (r.kind === 'collection') return '去收款 Record payment';
  if (r.kind === 'submit') return '已递交 → 改阶段 Update';
  if (r.kind === 'follow_up') return '更新跟进 Update';
  return '打开订单 Open';
}

export default async function RemindersPage({ searchParams }: { searchParams: Promise<{ f?: string; q?: string }> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const sp = await searchParams;
  const db = getDb();
  const today = todayKL();
  const all = await listReminders(db, user);
  const canMoney = user.role !== 'staff';
  const [suppliers, agents] = canMoney ? await Promise.all([listSuppliers(db), listAgents(db)]) : [[], []];

  const f = FILTERS.find(([k]) => k === sp.f) ?? FILTERS[0]!;
  const q = sp.q?.trim().toLowerCase().slice(0, 100) ?? '';
  const filtered = all.filter(f[2]).filter((r) => !q || `${r.title} ${r.orderNo ?? ''} ${r.staffName ?? ''} ${r.detail ?? ''}`.toLowerCase().includes(q));
  const shown = filtered.slice(0, 200);
  const count = (key: string) => all.filter(FILTERS.find(([k]) => k === key)![2]).length;
  const owed = (['RM', 'RMB'] as const).map((c) => [c, all.filter((i) => i.kind === 'collection' && i.currency === c).reduce((s, i) => s + Number(i.amount), 0)] as const);
  const nextSubmit = all.filter((r) => r.kind === 'submit' && !r.overdue)[0];
  const href = (key: string) => `/reminders?f=${key}${q ? `&q=${encodeURIComponent(q)}` : ''}`;

  return (
    <>
      <p className="rh-eyebrow">提醒 Reminders · {today}（{WD[new Date(`${today}T00:00:00Z`).getUTCDay()]}）</p>
      <h1>今天要跟进 {all.length} 件</h1>

      <section className="rh-status" aria-label="提醒汇总">
        <div className="rh-stats">
          <Link className="rh-stat" href={href('overdue')}><span className="rh-num">{count('overdue')}</span><span className="rh-lbl">已逾期 Overdue</span></Link>
          <Link className="rh-stat" href={href('submit')}><span className="rh-num">{count('submit')}</span><span className="rh-lbl">7 天内递交 Submit</span></Link>
          <Link className="rh-stat" href={href('visa')}><span className="rh-num">{count('visa')}</span><span className="rh-lbl">签证 3 个月内到期</span></Link>
          <Link className="rh-stat" href={href('passport')}><span className="rh-num">{count('passport')}</span><span className="rh-lbl">护照不足 6 个月</span></Link>
          <Link className="rh-stat" href={href('unpaid')}><span className="rh-num">{count('unpaid')}</span><span className="rh-lbl">尾款未付 Unpaid</span></Link>
          <Link className="rh-stat" href={href('follow')}><span className="rh-num">{count('follow')}</span><span className="rh-lbl">今天跟进 Follow-up</span></Link>
        </div>
        <div className="rh-next">
          <span>要收 To collect：<b>{owed.map(([c, v]) => money(c, v)).join(' · ')}</b></span>
          {nextSubmit && <span>下一项递交 Next submission：<b>{nextSubmit.title.replace(/^递交 Submit: /, '')}</b> · {nextSubmit.detail}</span>}
        </div>
      </section>

      <nav className="rh-filters" aria-label="筛选">
        {FILTERS.map(([k, label]) => (
          <Link key={k} href={href(k)} className={`rh-chip ${f[0] === k ? 'on' : ''}`} aria-current={f[0] === k ? 'page' : undefined}>{label} <b>{k === 'all' ? all.length : count(k)}</b></Link>
        ))}
      </nav>
      <form className="inline">
        <input type="hidden" name="f" value={f[0]} />
        <label style={{ flex: 1, minWidth: 260 }}>搜索 Search<input name="q" defaultValue={sp.q ?? ''} placeholder="姓名、订单号、员工 Name, order, staff" /></label>
        <button className="secondary">找 Find</button>
      </form>
      <p className="muted" style={{ margin: '0 0 8px' }}>{filtered.length} 件{filtered.length > shown.length ? `，先显示前 ${shown.length} 件 showing the first ${shown.length}` : ''}</p>

      <div className="rh-list">
        {shown.length === 0 && <div className="rh-row"><div /><div><p className="rh-name">没有提醒 Nothing here</p></div></div>}
        {shown.map((r) => {
          const d = r.noDate ? null : new Date(`${r.dueOn}T00:00:00Z`);
          return (
            <article className="rh-row" key={r.key}>
              <div>
                <div className="rh-when-t" style={r.overdue ? { color: 'var(--red)' } : undefined}>{d ? r.dueOn.slice(5) : '—'}</div>
                <div className="rh-when-d">{d ? `${r.dueOn.slice(0, 4)} · ${WD[d.getUTCDay()]}` : '未设日期 No date'}{r.at && <> · <b>{new Date(Date.parse(r.at) + 8 * 3600_000).toISOString().slice(11, 16)}</b></>}</div>
                {r.at && <div style={{ marginTop: 6 }}><Countdown at={r.at} /></div>}
              </div>
              <div>
                <h3 className="rh-name">{r.title}</h3>
                <p className="rh-meta">
                  {r.orderNo && <><span>订单 </span>{r.orderNo} · </>}
                  {r.staffName && <><span>跟进 </span>{r.staffName} · </>}
                  {r.currency && r.amount && <><span>金额 </span><b>{money(r.currency, r.amount)}</b></>}
                </p>
                <div className="rh-tags">
                  <span className={`rh-tag ${tone(r, today)}`}>{r.overdue ? '已逾期 · ' : ''}{KIND_TAG[r.kind]}</span>
                  {r.detail && <span className="rh-tag t-blue">{r.detail}</span>}
                </div>
              </div>
              <div className="rh-acts">
                {r.reminderId ? <ReminderButtons id={r.reminderId} /> : r.orderId ? <Link className="btn secondary" href={`/orders/${r.orderId}`}>{action(r)} →</Link> : null}
              </div>
            </article>
          );
        })}
      </div>

      <h2>添加提醒 Add a reminder</h2>
      <div className="card"><NewReminderForm canMoney={canMoney} today={today} suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))} agents={agents.map((s) => ({ id: s.id, name: s.name }))} /></div>
    </>
  );
}
