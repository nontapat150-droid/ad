import { LoaderCircle, RadioTower, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TAG_FIRST_MESSAGE } from '../lib/domain';
import { lineToken, techApi, techPost } from '../lib/fibreTechApi';
import { Messages } from './Messages';

export function FibreTechHeader({ actor, mode }) {
  return (
    <header className="app-header">
      <span className="brand">
        <span className="brand-icon"><RadioTower size={21} aria-hidden="true" /></span>
        <span>ปิดงาน <b>Fibre</b></span>
      </span>
      <div className="header-right tech-header-right">
        {mode === 'demo' && <span className="mode-label"><span />ข้อมูลสมมติ</span>}
        {actor?.displayName && (
          <span className="tech-header-name" dir="auto">{actor.displayName}</span>
        )}
      </div>
    </header>
  );
}

/**
 * Silent LINE LIFF authentication gate for technician routes (/liff).
 * Uses only /api/fibre/session + fibre_pilot HttpOnly cookie — no password form,
 * no BO/ad admin tokens, and no redirect to /login.
 */
export function FibreTechGate({ children }) {
  const [session, setSession] = useState(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    async function initialize() {
      try {
        const next = await techApi('/session');
        if (!alive) return;
        const params = new URLSearchParams(window.location.search);
        if (next.mode === 'live') {
          setSession({ ...next, actor: null });
          const ticket = params.get('ticket');
          if (!ticket && !params.has('liff.state')) {
            throw new Error(TAG_FIRST_MESSAGE);
          }
          const idToken = await lineToken(next.liffId, true);
          if (!idToken || !alive) return;
          const refreshedTicket = new URLSearchParams(window.location.search).get('ticket');
          if (!refreshedTicket || refreshedTicket.length > 128) {
            throw new Error(TAG_FIRST_MESSAGE);
          }
          const response = await techPost('/session', { idToken, ticket: refreshedTicket });
          if (alive) setSession({ ...next, actor: response.actor });
        } else {
          setSession(next);
        }
      } catch (problem) {
        if (alive) setError(problem instanceof Error ? problem.message : 'เปิดระบบไม่สำเร็จ');
      } finally {
        if (alive) setPending(false);
      }
    }
    void initialize();
    return () => { alive = false; };
  }, []);

  async function enterDemo() {
    if (!session) return;
    setPending(true);
    setError('');
    try {
      const next = await techPost('/session', { role: 'tech' });
      setSession({ ...session, actor: next.actor });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setPending(false);
    }
  }

  if (session?.actor?.role === 'tech') {
    return (
      <div className="fibre-scope fibre-liff-theme" data-fibre-light="true">
        <FibreTechHeader actor={session.actor} mode={session.mode} />
        {children(session.actor, session.mode)}
      </div>
    );
  }

  return (
    <div className="fibre-scope fibre-liff-theme" data-fibre-light="true">
      <FibreTechHeader actor={session?.actor ?? undefined} mode={session?.mode} />
      <main className="gate">
        <section className="panel gate-panel">
          <span className="section-icon"><Wrench aria-hidden="true" /></span>
          <h1>ส่งงานติดตั้ง</h1>
          {pending && (
            <p className="inline muted" role="status">
              <LoaderCircle className="spin" size={18} aria-hidden="true" />กำลังยืนยันบัญชี LINE…
            </p>
          )}
          <Messages
            error={error || (session?.actor && session.mode === 'live' ? 'บัญชีนี้ไม่มีสิทธิ์เปิดหน้านี้' : '')}
            notice=""
          />
          {!pending && session?.mode === 'demo' && (
            <button type="button" className="button primary" onClick={() => void enterDemo()}>
              ทดลองเป็นช่าง
            </button>
          )}
          {!pending && session?.mode === 'live' && !session.actor && (
            error === TAG_FIRST_MESSAGE ? (
              <button
                type="button"
                className="button primary"
                onClick={async () => {
                  try {
                    const { default: liff } = await import('@line/liff');
                    if (liff.isInClient()) {
                      liff.closeWindow();
                      return;
                    }
                  } catch {
                    // ignore outside LIFF
                  }
                  window.location.reload();
                }}
              >
                กลับไปแชท LINE
              </button>
            ) : (
              <button type="button" className="button secondary" onClick={() => window.location.reload()}>
                ลองเปิดใหม่
              </button>
            )
          )}
        </section>
      </main>
    </div>
  );
}
