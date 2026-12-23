import { eq } from 'drizzle-orm';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { AlertPrefsForm, TelegramLink, ToneForm, WebhookSetup } from '@/components/MySettings';
import { InstallApp } from '@/components/PwaSetup';
import { DEFAULT_PREFS } from '@/server/services/liveAlerts';

export const dynamic = 'force-dynamic';

export default async function MePage() {
  const user = await requirePageUser();
  const [me] = await getDb().select({ chat: users.telegramChatId, tone: users.toneSignoff, prefs: users.alertPrefs }).from(users).where(eq(users.id, user.id)).limit(1);
  const configured = !!process.env.TELEGRAM_BOT_TOKEN && !!process.env.TELEGRAM_BOT_USERNAME;
  return (
    <>
      <h1>我的设置 My settings · {user.name}</h1>
      <h2>装到手机 Install on your phone</h2>
      <div className="card"><p className="muted" style={{ marginTop: 0 }}>装好后手机主屏幕会有一个 CX 图标，打开就是全屏，像普通 app 一样。Adds a CX icon to your home screen that opens full-screen.</p><InstallApp /></div>
      <h2>Telegram 通知 Notifications</h2>
      <div className="card">
        <p className="muted">
          {user.role === 'agent'
            ? '连接后：你确认对账单、老板回复你的问题时会通知你。Linked: answers to your questions.'
            : user.role === 'boss'
            ? '连接后：新上报会发给你，可以直接按「批准/拒绝」；每天晚上收到总结（今天收款、还欠多少、待决定）。Linked: new escalations with Approve/Reject buttons, and a daily summary.'
            : '连接后：老板的决定、每天早上要收的款和要跟进的客户会发给你。Linked: the Boss’s decisions and your morning to-do list.'}
        </p>
        {configured ? <TelegramLink linked={!!me?.chat} /> : <p className="warn">Telegram 还没设置：老板要先在 Railway 加 TELEGRAM_BOT_TOKEN 和 TELEGRAM_BOT_USERNAME。Telegram is not set up yet.</p>}
        {user.role === 'boss' && configured && <p style={{ marginTop: 10 }}>第一次设置或换了网址后按一次 Press once after first setup: <WebhookSetup /></p>}
      </div>
      {(user.role === 'boss' || user.role === 'staff') && (
        <>
          <h2>即时提醒 Live reminders (Telegram)</h2>
          <div className="card"><AlertPrefsForm value={{ ...DEFAULT_PREFS, ...(me?.prefs ?? {}) }} isBoss={user.role === 'boss'} /></div>
        </>
      )}
      {(user.role === 'boss' || user.role === 'staff') && (
        <>
          <h2>AI 回复的语气 AI reply style</h2>
          <div className="card"><ToneForm value={me?.tone ?? null} /></div>
        </>
      )}
    </>
  );
}
