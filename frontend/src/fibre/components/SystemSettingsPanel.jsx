import { AlertCircle, Bot, CheckCircle2, Database, Plus, RefreshCw, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import api from '../../api/axios';
import { useFibreMessage } from '../lib/fibreTechApi';
import { LineGroupSettingsPanel } from './LineGroupSettingsPanel';
import { Messages } from './Messages';

const endpoint = '/fibre/admin/settings';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const MAX_ROTATION_MODELS = 10;
const MODEL_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const GEMINI_PRESETS = [
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (แนะนำ)' },
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash' },
  { id: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite' },
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' },
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
  { id: 'gemini-2.5-flash-lite', label: 'gemini-2.5-flash-lite' },
  { id: 'gemini-2.0-flash', label: 'gemini-2.0-flash' },
  { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
];
const DEFAULT_MODEL_IDS = GEMINI_PRESETS.map((item) => item.id);
const PRESET_LABEL_MAP = new Map(GEMINI_PRESETS.map((item) => [item.id, item.label]));

function mergeUnique(items) {
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const value = String(raw ?? '').trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function normalizeRotationModels(list, primary) {
  const trimmedPrimary = String(primary ?? '').trim() || DEFAULT_GEMINI_MODEL;
  return mergeUnique([trimmedPrimary, ...(Array.isArray(list) ? list : [])]).slice(0, MAX_ROTATION_MODELS);
}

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
  const [rotationModels, setRotationModels] = useState(DEFAULT_MODEL_IDS);
  const [presetModels, setPresetModels] = useState(DEFAULT_MODEL_IDS);
  const [customModel, setCustomModel] = useState('');
  const [mode, setMode] = useState('off');
  const [billing, setBilling] = useState(false);
  const [busy, setBusy] = useState('');
  const [testResults, setTestResults] = useState([]);
  const loadMessage = useFibreMessage();
  const storageMessage = useFibreMessage();
  const geminiMessage = useFibreMessage();

  function applyGeminiSettings(settings) {
    const nextPrimary = settings.gemini?.model || DEFAULT_GEMINI_MODEL;
    const savedPool = Array.isArray(settings.gemini?.models) && settings.gemini.models.length
      ? settings.gemini.models
      : DEFAULT_MODEL_IDS;
    const mergedPresets = mergeUnique([
      ...DEFAULT_MODEL_IDS,
      ...(Array.isArray(settings.gemini?.presetModels) ? settings.gemini.presetModels : []),
      ...savedPool,
      nextPrimary,
    ]);
    setLoaded(settings);
    setModel(nextPrimary);
    setRotationModels(normalizeRotationModels(savedPool, nextPrimary));
    setPresetModels(mergedPresets);
    setMode(settings.gemini?.mode || 'off');
  }

  useEffect(() => {
    let active = true;
    api.get(endpoint)
      .then(({ data: settings }) => {
        if (!active) return;
        applyGeminiSettings(settings);
      })
      .catch((problem) => {
        if (active) loadMessage.fail(problem);
      });
    return () => { active = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const activePrimary = model.trim() || DEFAULT_GEMINI_MODEL;
  const availableModels = mergeUnique([...presetModels, ...rotationModels, activePrimary]);
  const selectedPool = normalizeRotationModels(rotationModels, activePrimary);

  function selectPrimaryModel(nextId) {
    const id = nextId.trim();
    if (!id) return;
    setModel(id);
    setPresetModels((current) => mergeUnique([...current, id]));
    setRotationModels((current) => normalizeRotationModels(current, id));
  }

  function toggleRotationModel(id) {
    if (id === activePrimary) return;
    setRotationModels((current) => {
      const normalized = normalizeRotationModels(current, activePrimary);
      if (normalized.includes(id)) {
        return normalized.filter((item) => item !== id);
      }
      if (normalized.length >= MAX_ROTATION_MODELS) {
        geminiMessage.fail(new Error(`เลือกรุ่นสลับอัตโนมัติได้สูงสุด ${MAX_ROTATION_MODELS} รุ่น`));
        return normalized;
      }
      geminiMessage.clear();
      return [...normalized, id];
    });
  }

  function addCustomModel() {
    const candidate = customModel.trim();
    if (!candidate) return;
    if (candidate.length > 80 || !MODEL_ID_PATTERN.test(candidate)) {
      geminiMessage.fail(new Error('ชื่อรุ่นใช้ได้เฉพาะตัวอักษรภาษาอังกฤษ ตัวเลข . _ - (สูงสุด 80 ตัวอักษร)'));
      return;
    }
    setPresetModels((current) => mergeUnique([...current, candidate]));
    setRotationModels((current) => {
      const normalized = normalizeRotationModels(current, activePrimary);
      if (normalized.includes(candidate)) return normalized;
      if (normalized.length >= MAX_ROTATION_MODELS) {
        geminiMessage.fail(new Error(`เพิ่มชื่อรุ่นได้สูงสุด ${MAX_ROTATION_MODELS} รุ่นในรายการสลับ`));
        return normalized;
      }
      geminiMessage.clear();
      return [...normalized, candidate];
    });
    setCustomModel('');
  }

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
      const primary = model.trim() || DEFAULT_GEMINI_MODEL;
      const models = normalizeRotationModels(rotationModels, primary);
      const { data: settings } = await api.post(`${endpoint}/gemini`, {
        model: primary,
        models,
        mode: removeKey ? 'off' : mode,
        billingConfirmed: billing,
        ...(removeKey ? { removeKey: true } : apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      applyGeminiSettings(settings);
      setApiKey('');
      setBilling(false);
      setTestResults([]);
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

  async function testGemini({ compare = false, testPool = false } = {}) {
    setBusy(testPool ? 'gemini-pool' : 'gemini-test');
    setTestResults([]);
    geminiMessage.clear();
    try {
      const { data } = await api.post(`${endpoint}/gemini-health`, {
        compare,
        testPool,
        ...(testPool ? { models: selectedPool } : {}),
      });
      const results = Array.isArray(data?.results) ? data.results : [];
      setTestResults(results);
      if (!results.length) {
        geminiMessage.fail(new Error('ทดสอบ Gemini ไม่สำเร็จ'));
        return;
      }
      const passedCount = results.filter((result) => result.checked).length;
      if (testPool) {
        if (passedCount > 0) geminiMessage.inform(`ทดสอบครบ ${results.length} รุ่น · ใช้งานได้ ${passedCount}/${results.length} รุ่น`);
        else geminiMessage.fail(new Error(`ทดสอบครบ ${results.length} รุ่น · ไม่มีรุ่นที่ใช้งานได้`));
        return;
      }
      const summary = results
        .map((result) => `${result.model} · ${result.error ?? `อ่านรูปทดสอบได้ ${result.checked} รูป`}`)
        .join(' | ');
      if (passedCount > 0) geminiMessage.inform(summary);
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
              <label htmlFor="gemini-model-input">ชื่อรุ่นหลัก Gemini</label>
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
                aria-label="เลือกรุ่นหลัก Gemini"
                style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}
              >
                {availableModels.map((id) => {
                  const active = activePrimary === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`date-pill${active ? ' active' : ''}`}
                      aria-pressed={active}
                      disabled={Boolean(busy)}
                      onClick={() => selectPrimaryModel(id)}
                    >
                      {PRESET_LABEL_MAP.get(id) || id}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="field">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span>รุ่นที่เปิดให้สลับอัตโนมัติเมื่อติดโควตา / error ({selectedPool.length}/{MAX_ROTATION_MODELS})</span>
                <div className="admin-date-filters" style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="date-pill"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      geminiMessage.clear();
                      setRotationModels(normalizeRotationModels(availableModels, activePrimary));
                    }}
                  >
                    เลือกทุกรุ่น
                  </button>
                  <button
                    type="button"
                    className="date-pill"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      geminiMessage.clear();
                      setRotationModels([activePrimary]);
                    }}
                  >
                    ใช้เฉพาะรุ่นหลัก
                  </button>
                </div>
              </div>
              <div
                className="admin-date-filters"
                role="group"
                aria-label="เลือกรุ่นที่เปิดให้สลับอัตโนมัติ"
                style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}
              >
                {availableModels.map((id) => {
                  const isPrimary = id === activePrimary;
                  const included = selectedPool.includes(id);
                  return (
                    <button
                      key={`pool-${id}`}
                      type="button"
                      className={`date-pill${included ? ' active' : ''}`}
                      aria-pressed={included}
                      disabled={Boolean(busy) || isPrimary}
                      title={isPrimary ? 'รุ่นหลักจะถูกเลือกไว้เสมอ' : included ? 'คลิกเพื่อนำออกจากรายการสลับ' : 'คลิกเพื่อเพิ่มเข้าสู่รายการสลับ'}
                      onClick={() => toggleRotationModel(id)}
                    >
                      {id}{isPrimary ? ' · หลัก' : ''}
                    </button>
                  );
                })}
              </div>
              <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                <input
                  value={customModel}
                  placeholder="เพิ่มชื่อรุ่นเอง เช่น gemini-2.5-flash-preview"
                  aria-label="เพิ่มชื่อรุ่น Gemini เอง"
                  maxLength={80}
                  disabled={Boolean(busy)}
                  onChange={(event) => setCustomModel(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addCustomModel();
                    }
                  }}
                />
                <button
                  type="button"
                  className="button secondary"
                  disabled={Boolean(busy) || !customModel.trim()}
                  onClick={addCustomModel}
                  style={{ whiteSpace: 'nowrap' }}
                >
                  <Plus size={16} aria-hidden="true" />
                  เพิ่มรุ่น
                </button>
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
                    onClick={() => void testGemini({ compare: true })}
                  >
                    เทียบกับ Flash-Lite
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={Boolean(busy)}
                    onClick={() => void testGemini({ testPool: true })}
                  >
                    <RefreshCw size={16} aria-hidden="true" />
                    {busy === 'gemini-pool' ? 'กำลังทดสอบทุกรุ่น…' : 'ทดสอบทุกรุ่นในชุดสลับ'}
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
            {testResults.length > 0 && (
              <ul
                role="list"
                aria-label="ผลการทดสอบรุ่น Gemini"
                style={{
                  listStyle: 'none',
                  margin: '12px 0 0',
                  padding: 0,
                  display: 'grid',
                  gap: '8px',
                }}
              >
                {testResults.map((result) => {
                  const ok = Boolean(result.checked);
                  return (
                    <li
                      key={result.model}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px',
                        padding: '8px 12px',
                        borderRadius: '10px',
                        fontSize: '13.5px',
                        border: ok ? '1px solid #bbf7d0' : '1px solid #fecdd3',
                        background: ok ? '#f0fdf4' : '#fff1f2',
                        color: ok ? '#166534' : '#9f1239',
                      }}
                    >
                      {ok
                        ? <CheckCircle2 size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                        : <AlertCircle size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />}
                      <div style={{ minWidth: 0, wordBreak: 'break-word' }}>
                        <strong>{result.model}</strong>{' · '}
                        {ok ? `ใช้งานได้ (อ่านรูปทดสอบได้ ${result.checked} รูป)` : (result.error || 'ไม่สำเร็จ')}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </form>
        </div>
      )}
    </>
  );
}
