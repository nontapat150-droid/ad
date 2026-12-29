import { LoaderCircle, RadioTower, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TAG_FIRST_MESSAGE } from '../lib/domain';
import { techApi, techPost } from '../lib/fibreTechApi';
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

const VALID_TECH_VIEWS = new Set(['jobs', 'help', 'menu']);

function parseEntryParams(search = window.location.search) {
  const params = new URLSearchParams(search);
  const rawState = params.get('liff.state') || '';
  let stateParams = new URLSearchParams();
  if (rawState) {
    const queryPart = rawState.split('?')[1] ?? '';
    stateParams = new URLSearchParams(queryPart);
  }
  const ticket = params.get('ticket') || stateParams.get('ticket') || '';
  const view = params.get('view') || stateParams.get('view') || '';
  return {
    ticket,
    view: VALID_TECH_VIEWS.has(view) ? view : '',
    hasLiffState: Boolean(rawState),
  };
}

function cleanTechUrl(view) {
  const params = new URLSearchParams();
  if (view) params.set('view', view);
  const query = params.toString();
  window.history.replaceState(null, '', `/liff${query ? `?${query}` : ''}`);
}

/**
 * Direct-entry authentication gate for technician routes (/liff).
 * Exchanges signed LINE bot tickets via POST /api/fibre/session (or reuses an
 * existing fibre_pilot HttpOnly cookie) — zero /login redirect, zero OAuth prompt.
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
        if (next.mode === 'live') {
          const { ticket, view, hasLiffState } = parseEntryParams(window.location.search);
          if (ticket && ticket.length <= 512) {
            try {
              const response = await techPost('/session', { ticket });
              if (!alive) return;
              cleanTechUrl(view);
              setSession({ ...next, actor: response.actor });
              return;
            } catch (ticketError) {
              if (!alive) return;
              if (next.actor?.role === 'tech') {
                cleanTechUrl(view);
                setSession(next);
                return;
              }
              setSession({ ...next, actor: null });
              throw ticketError;
            }
          }
          if (next.actor?.role === 'tech') {
            if (hasLiffState) cleanTechUrl(view);
            setSession(next);
            return;
          }
          setSession({ ...next, actor: null });
          throw new Error(TAG_FIRST_MESSAGE);
        }
        setSession(next);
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
