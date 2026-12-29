import { Bot, Database, RefreshCw, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import api from '../../api/axios';
import { useFibreMessage } from '../lib/fibreTechApi';
import { LineGroupSettingsPanel } from './LineGroupSettingsPanel';
import { Messages } from './Messages';

const endpoint = '/fibre/admin/settings';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_MODEL_PRESETS = [
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash (แนะนำ)' },
  { id: 'gemini-2.5-flash-lite', label: 'gemini-2.5-flash-lite' },
  { id: 'gemini-2.0-flash', label: 'gemini-2.0-flash' },
];

function storageDescription(settings) {
  const { provider, photoProvider } = settings.storage || {};
  if (photoProvider === 'zcom') {
    return 'รูปหลักฐานเก็บบน Z.com (photos.bonusais.com) · ข้อมูลงานและไฟล์ Excel เก็บใน MySQL';
  }
  if (photoProvider === 'incomplete') {
    return 'ยังตั้งค่าที่เก็บรูป Z.com ไม่ครบ · ข้อมูลงานและไฟล์ Excel เก็บใน MySQL';
  }
  if (provider === 'mysql') {
    return 'รูป ข้อมูลงาน และไฟล์ Excel เก็บในฐานข้อมูล MySQL บนเซิร์ฟเวอร์นี้';
  }
  return settings.mode === 'demo'
    ? 'โหมดทดลองเก็บรูปและทะเบียนไว้บนเครื่อง'
    : 'เก็บข้อมูลบน MySQL ของ Z.com';
}

export function SystemSettingsPanel() {
  const [loaded, setLoaded] = useState(null);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(DEFAULT_GEMINI_MODEL);
  const [mode, setMode] = useState('off');
  const [billing, setBilling] = useState(false);
  const [busy, setBusy] = useState('');
  const loadMessage = useFibreMessage();
  const storageMessage = useFibreMessage();
  const geminiMessage = useFibreMessage();

  useEffect(() => {
    let active = true;
    api.get(endpoint)
      .then(({ data: settings }) => {
        if (!active) return;
        setLoaded(settings);
        setModel(settings.gemini?.model || DEFAULT_GEMINI_MODEL);
        setMode(settings.gemini?.mode || 'off');
      })
      .catch((problem) => {
        if (active) loadMessage.fail(problem);
      });
    return () => { active = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveGemini(event, removeKey = false) {
    event?.preventDefault();
    if (removeKey) {
      const result = await Swal.fire({
        title: 'ยืนยันการลบคีย์ Gemini?',
        text: 'ระบบจะลบ API Key และปิดการตรวจรูปอัตโนมัติทันที',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#be123c',
        cancelButtonColor: '#64748b',
        confirmButtonText: 'ลบคีย์และปิดการตรวจ',
        cancelButtonText: 'ยกเลิก',
        reverseButtons: true,
      });
      if (!result.isConfirmed) return;
    }

    setBusy('gemini');
    geminiMessage.clear();
    try {
      const { data: settings } = await api.post(`${endpoint}/gemini`, {
        model: model.trim() || DEFAULT_GEMINI_MODEL,
        mode: removeKey ? 'off' : mode,
        billingConfirmed: billing,
        ...(removeKey ? { removeKey: true } : apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setLoaded(settings);
      setModel(settings.gemini?.model || DEFAULT_GEMINI_MODEL);
      setApiKey('');
      setMode(settings.gemini?.mode || 'off');
      setBilling(false);
      geminiMessage.inform(removeKey ? 'ลบคีย์และปิดการตรวจรูปแล้ว' : 'บันทึกการตั้งค่า Gemini แล้ว');
    } catch (problem) {
      const detail = problem?.response?.data?.error
        || problem?.response?.data?.message
        || (problem instanceof Error ? problem.message : 'บันทึกการตั้งค่า Gemini ไม่สำเร็จ');
      geminiMessage.fail(new Error(detail));
    } finally {
      setBusy('');
    }
  }

  async function testGemini(compare = false) {
    setBusy('gemini-test');
    geminiMessage.clear();
    try {
      const { data } = await api.post(`${endpoint}/gemini-health`, { compare });
      const results = data?.results || [];
      const summary = results
        .map((result) => `${result.model} · ${result.error ?? `อ่านรูปทดสอบได้ ${result.checked} รูป`}`)
        .join(' | ');
      if (results.some((result) => result.checked)) geminiMessage.inform(summary);
      else geminiMessage.fail(new Error(summary || 'ทดสอบ Gemini ไม่สำเร็จ'));
    } catch (problem) {
      geminiMessage.fail(problem);
    } finally {
      setBusy('');
    }
  }

  const needsBilling = mode === 'production' && (loaded?.gemini?.mode !== 'production' || Boolean(apiKey.trim()));

  return (
    <>
      <Messages {...loadMessage} />
      {!loaded && !loadMessage.error && <p role="status" className="muted">กำลังเปิดการตั้งค่า</p>}
      {loaded && (
        <div className="settings-grid">
          <LineGroupSettingsPanel />

          <section className="panel settings-panel">
            <div className="section-heading">
              <span className="section-icon"><Database size={20} aria-hidden="true" /></span>
              <div>
                <h2>ที่เก็บข้อมูล</h2>
                <p>{storageDescription(loaded)}</p>
              </div>
            </div>
            {loaded.storage?.photoProvider === 'zcom' && (
              <>
                <button
                  type="button"
                  className="button secondary"
                  disabled={Boolean(busy)}
                  onClick={async () => {
                    setBusy('connection');
                    storageMessage.clear();
                    try {
                      await api.post(`${endpoint}/photo-health`);
                      storageMessage.inform('เชื่อมต่อ Z.com สำเร็จ');
                    } catch (problem) {
                      storageMessage.fail(problem);
                    } finally {
                      setBusy('');
                    }
                  }}
                >
                  <RefreshCw size={17} aria-hidden="true" />
                  {busy === 'connection' ? 'กำลังตรวจการเชื่อมต่อ' : 'ตรวจการเชื่อมต่อ Z.com'}
                </button>
                <Messages {...storageMessage} />
              </>
            )}
            <p className="muted settings-help">
              จัดการคีย์และการเชื่อมต่อผ่านไฟล์ <code>.env</code> บนเซิร์ฟเวอร์ Z.com เพื่อความปลอดภัย
            </p>
          </section>

          <form className="panel settings-panel" onSubmit={(event) => void saveGemini(event)}>
            <div className="section-heading">
              <span className="section-icon orange"><Bot size={20} aria-hidden="true" /></span>
              <div>
                <h2>Gemini ตรวจรูป</h2>
                <p>
                  {loaded.gemini?.enabled ? 'เปิดตรวจรูปอยู่' : 'ปิดการตรวจรูป'} ·{' '}
                  {loaded.gemini?.keyConfigured ? 'มีคีย์ตั้งค่าไว้' : 'ยังไม่มีคีย์'}
                </p>
              </div>
            </div>
            <label className="field">
              <span>คีย์ Gemini ใหม่</span>
              <input
                type="password"
                value={apiKey}
                autoComplete="new-password"
                maxLength={512}
                disabled={Boolean(busy)}
                onChange={(event) => {
                  setApiKey(event.target.value);
                  setBilling(false);
                }}
                placeholder={loaded.gemini?.keyConfigured ? 'เว้นว่างเพื่อใช้คีย์เดิม' : 'วาง API key ของ Gemini'}
              />
            </label>
            <div className="field">
              <label htmlFor="gemini-model-input">ชื่อรุ่น Gemini</label>
              <input
                id="gemini-model-input"
                value={model}
                placeholder={DEFAULT_GEMINI_MODEL}
                onChange={(event) => setModel(event.target.value)}
                maxLength={100}
                disabled={Boolean(busy)}
                required
              />
              <div
                className="admin-date-filters"
                role="group"
                aria-label="เลือกรุ่น Gemini ที่แนะนำ"
                style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}
              >
                {GEMINI_MODEL_PRESETS.map((preset) => {
                  const active = model.trim() === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`date-pill${active ? ' active' : ''}`}
                      aria-pressed={active}
                      disabled={Boolean(busy)}
                      onClick={() => setModel(preset.id)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="field">
              <span id="gemini-mode-label">การตรวจรูป</span>
              <select
                aria-labelledby="gemini-mode-label"
                value={mode}
                disabled={Boolean(busy)}
                onChange={(event) => {
                  setMode(event.target.value);
                  setBilling(false);
                }}
              >
                <option value="off">ปิด ให้แอดมินตรวจเอง</option>
                {(loaded.mode === 'demo' || loaded.gemini?.mode === 'demo') && (
                  <option value="demo">เปิดเฉพาะรูปสมมติ</option>
                )}
                {loaded.mode === 'live' && !loaded.syntheticPilot && (
                  <option value="production">เปิดตรวจรูปงานจริง</option>
                )}
              </select>
            </label>
            {needsBilling && (
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={billing}
                  disabled={Boolean(busy)}
                  onChange={(event) => setBilling(event.target.checked)}
                />
                ยืนยันว่าคีย์นี้เปิดการเรียกเก็บเงินและใช้กับรูปงานจริงได้
              </label>
            )}
            <Messages {...geminiMessage} />
            <div className="settings-actions">
              <button
                type="submit"
                className="button primary"
                disabled={Boolean(busy) || (needsBilling && (!billing || (!apiKey.trim() && !loaded.gemini?.productionKeyConfigured)))}
              >
                <Save size={17} aria-hidden="true" />{busy === 'gemini' ? 'กำลังบันทึก' : 'บันทึก Gemini'}
              </button>
              {loaded.gemini?.enabled && (
                <>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={Boolean(busy)}
                    onClick={() => void testGemini()}
                  >
                    <Bot size={17} aria-hidden="true" />{busy === 'gemini-test' ? 'กำลังอ่านรูปทดสอบ' : 'ทดสอบ Gemini'}
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={Boolean(busy)}
                    onClick={() => void testGemini(true)}
                  >
                    เทียบกับ Flash-Lite
                  </button>
                </>
              )}
              {loaded.gemini?.keyConfigured && mode === 'off' && (
                <button
                  type="button"
                  className="button danger-soft"
                  disabled={Boolean(busy)}
                  onClick={() => void saveGemini(undefined, true)}
                >
                  ลบคีย์และปิดการตรวจ
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </>
  );
}
