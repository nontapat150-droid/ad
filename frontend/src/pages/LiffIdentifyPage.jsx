import { useEffect, useState } from 'react';
import '../styles/fibre.css';
import { FibreTechHeader } from '../fibre/components/FibreTechGate';
import { Messages } from '../fibre/components/Messages';
import { lineToken, techApi, techPost } from '../fibre/lib/fibreTechApi';

export default function LiffIdentifyPage() {
  const [id, setId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const session = await techApi('/session');
        if (session.mode !== 'live') throw new Error('หน้านี้ใช้ตั้งค่าบัญชี LINE ทดสอบ');
        const idToken = await lineToken(session.liffId);
        if (idToken) {
          const result = await techPost('/session/identify', { idToken });
          if (alive) setId(result.id);
        }
      } catch (problem) {
        if (alive) setError(problem instanceof Error ? problem.message : 'อ่านรหัสบัญชีไม่ได้');
      }
    })();
    return () => { alive = false; };
  }, []);

  return (
    <div className="fibre-scope fibre-liff-theme" data-fibre-light="true">
      <FibreTechHeader />
      <main className="gate">
        <section className="panel gate-panel">
          <h1>รหัสบัญชี LINE</h1>
          <Messages error={error} notice="" />
          {id ? (
            <label className="field">
              <span>คัดลอกรหัสนี้ให้ผู้ดูแลระบบ</span>
              <input readOnly value={id} onFocus={(event) => event.currentTarget.select()} />
            </label>
          ) : !error && (
            <p role="status">กำลังยืนยันบัญชี LINE…</p>
          )}
        </section>
      </main>
    </div>
  );
}
