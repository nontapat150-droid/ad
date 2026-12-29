import { AlertTriangle, Camera, CheckCircle2, ChevronDown, FileCheck2, LoaderCircle, Plus, RotateCcw, Send, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import '../styles/fibre.css';
import { FibreTechGate } from '../fibre/components/FibreTechGate';
import { ImageLightbox } from '../fibre/components/ImageLightbox';
import { Messages } from '../fibre/components/Messages';
import { TechnicianHistory } from '../fibre/components/TechnicianHistory';
import { GEMINI_LABELS } from '../fibre/lib/ai-review';
import { IMAGE_BYTES, MATCH_LABELS, NOTE_FIELDS, normalizeNonCode } from '../fibre/lib/domain';
import { fibreMediaUrl, formatDate, techApi, techPost, useFibreMessage } from '../fibre/lib/fibreTechApi';
import { deriveJobStatus, JOB_STATUS_LABELS } from '../fibre/lib/job-state';
import { noteLabel } from '../fibre/lib/labels';

const steps = [
  ['photos', 'อัปโหลดรูป'],
  ['result', 'ตรวจผลและส่งงาน'],
];

const emptyManual = { orderNo: '', accessNumber: '', U: '', AC: '', AD: '', T: '', Q: '' };
const manualFieldKeys = new Set(['orderNo', 'accessNumber', 'U', 'AC', 'AD', 'T', 'Q']);

function parseManualDecimal(raw, label) {
  const cleaned = String(raw ?? '').trim().replace(/[๐-๙]/gu, (d) => String(d.charCodeAt(0) - 0x0e50)).replace(',', '.');
  if (!cleaned) return undefined;
  if (!/^[+-]?\d+(?:\.\d+)?$/u.test(cleaned)) throw new Error(`กรุณากรอก${label}เป็นตัวเลขที่ถูกต้อง`);
  const num = Number(cleaned);
  if (!Number.isFinite(num)) throw new Error(`กรุณากรอก${label}เป็นตัวเลขที่ถูกต้อง`);
  return num;
}

function buildManualPayload(manual) {
  const orderNo = manual.orderNo.trim().replace(/\s+/gu, '');
  const accessNumber = manual.accessNumber.trim().replace(/\s+/gu, '');
  const AD = manual.AD.trim();
  const uRaw = parseManualDecimal(manual.U, 'ค่า L2 (dBm)');
  const acRaw = parseManualDecimal(manual.AC, 'ค่า L3 (dBm)');
  const tRaw = parseManualDecimal(manual.T, 'ระยะสายที่อนุมัติ (เมตร)');
  const qRaw = parseManualDecimal(manual.Q, 'ค่าแรกเข้า (บาท)');
  const U = uRaw === undefined ? undefined : (uRaw > 0 ? -Math.abs(uRaw) : uRaw);
  const AC = acRaw === undefined ? undefined : (acRaw > 0 ? -Math.abs(acRaw) : acRaw);
  if (U !== undefined && (U < -100 || U >= 0)) throw new Error('ค่า L2 (dBm) ต้องอยู่ระหว่าง -100 ถึง 0');
  if (AC !== undefined && (AC < -100 || AC >= 0)) throw new Error('ค่า L3 (dBm) ต้องอยู่ระหว่าง -100 ถึง 0');
  if (tRaw !== undefined && (tRaw < 0 || tRaw > 100_000)) throw new Error('ระยะสายต้องอยู่ระหว่าง 0 ถึง 100,000 เมตร');
  if (qRaw !== undefined && (qRaw < 0 || qRaw > 100_000)) throw new Error('ค่าแรกเข้าต้องอยู่ระหว่าง 0 ถึง 100,000 บาท');
  const payload = {
    ...(orderNo ? { orderNo } : {}),
    ...(accessNumber ? { accessNumber } : {}),
    ...(U !== undefined ? { U } : {}),
    ...(AC !== undefined ? { AC } : {}),
    ...(AD ? { AD } : {}),
    ...(tRaw !== undefined ? { T: tRaw } : {}),
    ...(qRaw !== undefined ? { Q: qRaw } : {}),
  };
  return Object.keys(payload).length ? payload : undefined;
}

function PhotoResult({ report, job, manual, editable, onManualChange }) {
  const fields = report.photoData?.fields ?? {};
  const conflicts = report.photoData?.conflicts ?? [];
  const values = report.suggestions ?? {};

  const statusText = (key, value, category) => {
    if (value !== undefined && value !== null && value !== '') return String(value);
    if (conflicts.includes(key) || report.checks?.some((check) => check.category === category && check.summary.includes('ต่างกัน'))) {
      return 'ข้อมูลขัดกัน';
    }
    if (report.checks?.some((check) => check.category === category && check.status === 'uncertain')) {
      return 'อ่านไม่ชัด';
    }
    return 'ไม่พบในรูป';
  };

  const rows = [
    { label: 'ชื่อลูกค้า', key: 'customerName', value: fields.customerName },
    { label: 'Order No.', key: 'orderNo', value: fields.orderNo || (!editable ? job.fields?.orderNo : '') },
    ...(fields.ttNo ? [{ label: 'TT No.', key: 'ttNo', value: fields.ttNo }] : []),
    { label: 'เลข NON (Access Number)', key: 'accessNumber', value: fields.accessNumber || (!editable ? job.fields?.accessNumber : '') },
    { label: 'ประเภทงาน', key: 'orderType', value: fields.orderType },
    { label: 'แพ็กเกจหลัก', key: 'package', value: fields.package },
    { label: 'L2 (dBm)', key: 'U', value: values.U ?? (!editable ? job.manualValues?.U : undefined), category: 'l2' },
    { label: 'L3 (dBm)', key: 'AC', value: values.AC ?? (!editable ? job.manualValues?.AC : undefined), category: 'l3' },
    { label: 'ชื่อจุด L3', key: 'AD', conflictKey: 'l3', value: values.AD ?? (!editable ? (job.manualValues?.AD ?? job.fields?.l3) : undefined) },
    { label: 'ระยะสายที่อนุมัติ (เมตร)', key: 'T', value: values.T ?? (!editable ? job.manualValues?.T : undefined), category: 'cable' },
    { label: 'ค่าแรกเข้า (บาท)', key: 'Q', value: values.Q ?? (!editable ? job.manualValues?.Q : undefined), category: 'entry_fee' },
  ];

  const orderStatus = report.photoData?.fibreMatch;
  const orderLabels = {
    match: 'Order No. ตรงกับงาน',
    different: 'Order No. ไม่ตรงกับงาน',
    missing: 'ยังไม่มีข้อมูล Order No. สำหรับเทียบ',
    uncertain: 'พบเลข Order No. ต่างกันหลายค่า จึงยังเทียบไม่ได้',
  };

  return (
    <>
      <dl className="photo-result-grid">
        {rows.map(({ label, key, conflictKey, value, category }) => {
          const missing = value === undefined || value === null || value === '';
          const allowEdit = editable && manualFieldKeys.has(key);
          return (
            <div key={key}>
              <dt>{label}</dt>
              {allowEdit ? (
                <dd className="photo-result-input-wrap">
                  {missing ? (
                    <span className="photo-result-warning">
                      {statusText(conflictKey ?? key, value, category)} · กรอกเพิ่มได้
                    </span>
                  ) : (
                    <span style={{ fontSize: '0.75rem', color: '#15803d', fontWeight: 500 }}>
                      AI อ่านได้ · แก้ไขได้
                    </span>
                  )}
                  <input
                    className="photo-result-input"
                    name={`manual-${key}`}
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={`กรอก${label}`}
                    inputMode={key === 'U' || key === 'AC' || key === 'T' || key === 'Q' ? 'decimal' : key === 'accessNumber' ? 'numeric' : 'text'}
                    placeholder={
                      key === 'U' || key === 'AC' ? 'เช่น -17.5 (ใส่ 17.5 ระบบเติมลบให้)' :
                      key === 'T' ? 'เช่น 120' :
                      key === 'Q' ? 'เช่น 800 หรือ 0' :
                      key === 'accessNumber' ? 'เช่น 8807221415' :
                      key === 'AD' ? 'เช่น L3-26-0746' : 'เช่น P2612231029175484'
                    }
                    maxLength={80}
                    value={manual[key]}
                    onChange={(event) => onManualChange(key, event.target.value)}
                  />
                </dd>
              ) : (
                <dd className={missing ? 'photo-result-warning' : undefined}>
                  {statusText(conflictKey ?? key, value, category)}
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      {orderStatus && (orderStatus !== 'missing' || !fields.orderNo) && (
        <p className={orderStatus === 'match' ? undefined : 'photo-result-warning'}>
          {orderLabels[orderStatus]}
        </p>
      )}
      <details className="tech-more">
        <summary>ดูหลักฐานและเลขเครื่อง <ChevronDown size={16} aria-hidden="true" /></summary>
        <ul className="photo-result-list">
          {report.checks?.map((check) => (
            <li key={check.category}>
              <strong>{GEMINI_LABELS[check.category] || check.category}</strong> {check.summary}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

function targetScale(width, height) {
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  const isTallScreenshot = longSide / Math.max(1, shortSide) >= 2.1;
  if (isTallScreenshot) {
    return Math.min(1, 1280 / shortSide, 3200 / longSide);
  }
  return Math.min(1, 2048 / longSide);
}

async function compress(file, jpegOnly) {
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error('เปิดรูปไม่ได้ กรุณาเลือก JPEG, PNG หรือ WebP');
  }
  try {
    const initialScale = targetScale(image.width, image.height);
    const acceptableMime = file.type === 'image/jpeg' || (!jpegOnly && ['image/png', 'image/webp'].includes(file.type));
    // Keep original crisp bytes without lossy re-compression when already within limits and dimensions
    if (acceptableMime && file.size <= IMAGE_BYTES && initialScale === 1) {
      return file;
    }
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('เครื่องนี้บีบอัดรูปไม่ได้');
    let scale = initialScale;
    for (let attempt = 0; attempt < 10; attempt++) {
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      // Preserve crisp text/meter/sticker digits (start 0.90, floor 0.68) before downscaling further
      const quality = Math.max(0.68, 0.90 - attempt * 0.04);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality)
      );
      if (blob && blob.size <= IMAGE_BYTES) {
        return new File([blob], `${file.name.replace(/\.[^.]*$/u, '') || 'evidence'}.jpg`, { type: 'image/jpeg' });
      }
      if (attempt >= 2) scale *= 0.84;
    }
    throw new Error('บีบอัดรูปไม่ได้ กรุณาถ่ายหรือเลือกรูปใหม่');
  } finally {
    image.close();
  }
}

export default function LiffCloseoutPage() {
  return (
    <FibreTechGate>
      {(actor, mode) => <Technician demo={mode === 'demo'} displayName={actor.displayName} />}
    </FibreTechGate>
  );
}

function Technician({ demo, displayName }) {
  const [view, setView] = useState(null);
  const [step, setStep] = useState('photos');
  const [fields, setFields] = useState(null);
  const [job, setJob] = useState(null);
  const [draftId, setDraftId] = useState('');
  const [queued, setQueued] = useState([]);
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const [manual, setManual] = useState(emptyManual);
  const [report, setReport] = useState(null);
  const [reading, setReading] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const [geminiReady, setGeminiReady] = useState(null);
  const [dupState, setDupState] = useState({ key: '', duplicateOrder: null, sameNonCount: 0, sameNonOrders: [] });
  const ackRef = useRef(null);
  const queuedRef = useRef([]);
  const unmountedRef = useRef(false);
  const message = useFibreMessage();

  useEffect(() => {
    queuedRef.current = queued;
  }, [queued]);

  // Revoke any remaining blob preview URLs when leaving /liff
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      for (const item of queuedRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const photoFlow = !job || job.photoOnly === true;
  const uploading = queued.some((item) => item.state === 'uploading');
  const editable = !job || job.state === 'draft' || job.state === 'pending_match';
  const effectiveOrderNo = String(
    (manual.orderNo || report?.photoData?.fields?.orderNo || job?.fields?.orderNo || ''),
  ).trim().replace(/\s+/gu, '');
  const effectiveNon = String(
    (manual.accessNumber || report?.photoData?.fields?.accessNumber || job?.fields?.accessNumber || ''),
  ).trim().replace(/\s+/gu, '');

  const dupKey = job?.state === 'draft' && (effectiveOrderNo || effectiveNon)
    ? `${job.id}|${effectiveOrderNo}|${effectiveNon}`
    : '';
  const dupCheck = dupKey && dupState.key === dupKey
    ? dupState
    : { duplicateOrder: null, sameNonCount: 0, sameNonOrders: [] };

  useEffect(() => {
    if (!dupKey || !job) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        excludeId: job.id,
        ...(effectiveOrderNo ? { orderNo: effectiveOrderNo } : {}),
        ...(effectiveNon ? { accessNumber: effectiveNon } : {}),
      });
      techApi(`/tech/check-duplicate?${params}`)
        .then((res) => {
          if (alive && res) setDupState({ key: dupKey, ...res });
        })
        .catch(() => {});
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [dupKey, job, effectiveOrderNo, effectiveNon]);

  useEffect(() => {
    if (demo) return undefined;
    let alive = true;
    techApi('/tech/closeout-mode')
      .then((result) => {
        if (alive) setGeminiReady(result.photoOnly);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [demo]);

  useEffect(() => {
    function syncView() {
      const params = new URLSearchParams(window.location.search);
      let requested = params.get('view');
      if (!requested) {
        const rawState = params.get('liff.state');
        if (rawState) {
          const queryPart = rawState.split('?')[1] ?? '';
          requested = new URLSearchParams(queryPart).get('view');
        }
      }
      setView(requested === 'jobs' || requested === 'help' || requested === 'menu' ? requested : 'new');
    }
    syncView();
    window.addEventListener('popstate', syncView);
    return () => window.removeEventListener('popstate', syncView);
  }, []);

  function show(next) {
    if (view === next) return;
    const url = new URL(window.location.href);
    if (next === 'new') url.searchParams.delete('view');
    else url.searchParams.set('view', next);
    window.history.pushState(null, '', url);
    setView(next);
  }

  function clearQueued() {
    setQueued((list) => {
      for (const item of list) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      queuedRef.current = [];
      return [];
    });
  }

  function openJob(next) {
    setJob(next);
    setDraftId(next.id);
    setFields(next.fields);
    clearQueued();
    setAck(false);
    setManual({
      orderNo: next.fields?.orderNo || '',
      accessNumber: next.fields?.accessNumber || '',
      U: next.manualValues?.U !== undefined && next.manualValues?.U !== null ? String(next.manualValues.U) : '',
      AC: next.manualValues?.AC !== undefined && next.manualValues?.AC !== null ? String(next.manualValues.AC) : '',
      AD: String(next.manualValues?.AD ?? next.fields?.l3 ?? ''),
      T: next.manualValues?.T !== undefined && next.manualValues?.T !== null ? String(next.manualValues.T) : '',
      Q: next.manualValues?.Q !== undefined && next.manualValues?.Q !== null ? String(next.manualValues.Q) : '',
    });
    setReport(null);
    message.clear();
    setStep(!next.photoOnly && next.state === 'pending_match' ? 'result' : 'photos');
    show('new');
    if (next.photoOnly) void loadExistingReport(next.id);
  }

  function reset() {
    setJob(null);
    setDraftId('');
    setFields(null);
    clearQueued();
    setAck(false);
    setManual(emptyManual);
    setReport(null);
    message.clear();
    setStep('photos');
  }

  async function save() {
    if (!job || !fields || busy || uploading) return;
    setBusy(true);
    message.clear();
    try {
      const saved = await techPost('/tech/draft', { id: job.id, rawNote: job.rawNote, fields });
      setJob(saved);
      setFields(saved.fields);
      message.inform('บันทึกข้อมูลแล้ว');
      setStep('photos');
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy(false);
    }
  }

  async function uploadOne(jobId, item, jpegOnly) {
    let prepared = item.prepared;
    try {
      prepared ??= await compress(item.file, jpegOnly);
      const form = new FormData();
      form.set('file', prepared);
      if (item.category !== 'auto') form.set('category', item.category);
      const saved = await techApi(`/tech/upload/${encodeURIComponent(jobId)}/${encodeURIComponent(item.id)}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(35_000),
      });
      setJob((current) =>
        current?.id === jobId
          ? { ...current, evidence: [...current.evidence.filter((photo) => photo.id !== saved.id), saved] }
          : current
      );
      setQueued((list) => {
        const target = list.find((next) => next.id === item.id);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        const nextList = list.filter((next) => next.id !== item.id);
        queuedRef.current = nextList;
        return nextList;
      });
      return true;
    } catch (problem) {
      setQueued((list) => {
        const nextList = list.map((next) => (next.id === item.id ? { ...item, prepared, state: 'failed' } : next));
        queuedRef.current = nextList;
        return nextList;
      });
      message.fail(problem);
      return false;
    }
  }

  async function addFiles(event, retryId, retryCategory) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length || busy || uploading || (job && job.state !== 'draft')) return;
    setAck(false);
    setReport(null);
    message.clear();
    let draft = job;
    if (!draft) {
      const id = draftId || crypto.randomUUID();
      setDraftId(id);
      setBusy(true);
      try {
        draft = await techPost('/tech/photo-draft', { id });
        setJob(draft);
      } catch (problem) {
        message.fail(problem);
        return;
      } finally {
        setBusy(false);
      }
    }
    const items = files.map((file) => ({
      id: retryId ?? crypto.randomUUID(),
      file,
      category: retryCategory ?? 'auto',
      state: 'uploading',
      previewUrl: URL.createObjectURL(file),
    }));
    const uploadingJob = draft;
    setQueued((list) => {
      const nextList = [...list, ...items];
      queuedRef.current = nextList;
      return nextList;
    });
    let uploadedAll = true;
    for (let offset = 0; offset < items.length; offset += 2) {
      const results = await Promise.all(
        items.slice(offset, offset + 2).map((item) => uploadOne(uploadingJob.id, item, Boolean(uploadingJob.photoOnly)))
      );
      uploadedAll = uploadedAll && results.every(Boolean);
      if (offset + 2 < items.length) await new Promise((resolve) => setTimeout(resolve, 150));
    }
    // Use queuedRef (never stale closure `queued`) to verify no remaining failed/reserved items
    const otherFailed =
      queuedRef.current.some((item) => item.state === 'failed' && item.id !== retryId)
      || uploadingJob.evidence.some((item) => item.state === 'reserved' && item.id !== retryId);
    if (uploadingJob.photoOnly && uploadedAll && !otherFailed && !unmountedRef.current) {
      await analyze(uploadingJob.id);
    }
  }

  function showReport(next) {
    setReport(next);
    if (next.state === 'complete') {
      const f = next.photoData?.fields ?? {};
      const v = next.suggestions ?? {};
      setManual((prev) => ({
        orderNo: prev.orderNo || (f.orderNo ? String(f.orderNo) : ''),
        accessNumber: prev.accessNumber || (f.accessNumber ? String(f.accessNumber) : (f.non ? String(f.non) : '')),
        U: prev.U || (v.U !== undefined && v.U !== null ? String(v.U) : ''),
        AC: prev.AC || (v.AC !== undefined && v.AC !== null ? String(v.AC) : ''),
        AD: prev.AD || (v.AD !== undefined && v.AD !== null ? String(v.AD) : ''),
        T: prev.T || (v.T !== undefined && v.T !== null ? String(v.T) : ''),
        Q: prev.Q || (v.Q !== undefined && v.Q !== null ? String(v.Q) : ''),
      }));
      setStep('result');
    }
    if (next.state === 'error') message.fail(new Error(next.error || 'AI อ่านรูปไม่สำเร็จ กรุณาลองใหม่'));
  }

  async function waitForReport(id, after) {
    let consecutiveErrors = 0;
    for (let attempt = 0; attempt < 210; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (unmountedRef.current) return;
      try {
        const next = await techApi(`/tech/analysis/${encodeURIComponent(id)}`);
        consecutiveErrors = 0;
        if (next?.state === 'running') {
          setReport(next);
          continue;
        }
        if (next && (!after || next.startedAt !== after)) {
          showReport(next);
          return;
        }
      } catch {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          throw new Error('สัญญาณเน็ตขาดช่วง รูปที่อัปโหลดแล้วยังอยู่ครบ แตะ "ให้ AI อ่านรูป" เพื่อดูผลต่อได้ทันที');
        }
      }
    }
    throw new Error('AI ใช้เวลานานกว่าปกติ รูปที่อัปโหลดแล้วยังอยู่ครบ แตะ "ให้ AI อ่านรูป" เพื่อดูผลอีกครั้ง');
  }

  async function loadExistingReport(id) {
    setBusy(true);
    try {
      const next = await techApi(`/tech/analysis/${encodeURIComponent(id)}`);
      if (next?.state === 'running') {
        setReading(true);
        await waitForReport(id);
      } else if (next) {
        showReport(next);
      }
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy(false);
      setReading(false);
    }
  }

  async function analyze(id, forceRetry = false) {
    setBusy(true);
    setReading(true);
    message.clear();
    try {
      const previous = await techApi(`/tech/analysis/${encodeURIComponent(id)}`);
      const retry = forceRetry || previous?.state === 'error';
      if (forceRetry) {
        setManual(emptyManual);
        setAck(false);
      }
      const next = await techPost(`/tech/analyze/${encodeURIComponent(id)}`, { retry });
      if (next) showReport(next);
      else await waitForReport(id, retry && previous?.state !== 'running' ? previous?.startedAt : undefined);
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy(false);
      setReading(false);
    }
  }

  async function reopen() {
    if (!job) return;
    setBusy(true);
    message.clear();
    try {
      const next = await techPost(`/tech/reopen-photo-draft/${encodeURIComponent(job.id)}`);
      setJob(next);
      setAck(false);
      setStep('photos');
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy(false);
    }
  }

  async function removeEvidence(id) {
    if (!job || busy || uploading) return;
    if (job.evidence.some((item) => item.id === id && item.state === 'ready') && !window.confirm('ต้องการลบรูปนี้หรือไม่?')) return;
    try {
      const next = await techPost(`/tech/remove/${encodeURIComponent(job.id)}/${encodeURIComponent(id)}`);
      setJob(next);
      setQueued((list) => {
        const target = list.find((item) => item.id === id);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        const nextList = list.filter((item) => item.id !== id);
        queuedRef.current = nextList;
        return nextList;
      });
      setAck(false);
      setReport(null);
    } catch (problem) {
      message.fail(problem);
    }
  }

  async function deleteCurrentDraft() {
    if (!job || job.state !== 'draft' || busy || uploading) return;
    if (!window.confirm('ต้องการลบงานที่ทำค้างนี้หรือไม่?')) return;
    setBusy(true);
    message.clear();
    try {
      await techPost(`/tech/delete-draft/${encodeURIComponent(job.id)}`);
      reset();
      message.inform('ลบงานที่ค้างแล้ว');
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!job || busy || uploading) return;
    let manualPayload;
    try {
      manualPayload = job.photoOnly ? buildManualPayload(manual) : undefined;
    } catch (problem) {
      message.fail(problem);
      return;
    }
    setBusy(true);
    message.clear();
    try {
      const next = await techPost(`/tech/submit/${encodeURIComponent(job.id)}`, {
        confirmMissing: ack,
        uploadFailed: queuedRef.current.some((item) => item.state === 'failed'),
        ...(manualPayload ? { manual: manualPayload } : {}),
      });
      if (next.duplicateDeleted) {
        reset();
        message.inform('พบงานซ้ำ (เลข NON และ Order No. ตรงกับงานที่ส่งแล้ว) ระบบลบรายการล่าสุดออกแล้ว');
      } else {
        setJob(next);
        clearQueued();
        message.inform(next.state === 'pending_match' ? 'ส่งงานแล้ว แอดมินจะหาแถวของงานนี้ใน Excel' : 'ส่งงานแล้ว');
      }
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy(false);
    }
  }

  function edit(key, value) {
    setFields((current) => (current ? { ...current, [key]: value } : current));
  }

  function editManual(key, value) {
    setManual((current) => ({ ...current, [key]: value }));
  }

  const ready = job?.evidence.filter((item) => item.state === 'ready') ?? [];
  const unsent = job?.evidence.filter((item) => item.state === 'reserved' && !queued.some((next) => next.id === item.id)) ?? [];
  const needsConfirm = !ready.length || queued.some((item) => item.state === 'failed') || unsent.length > 0;
  const dirty = Boolean(job) && JSON.stringify(job.fields) !== JSON.stringify(fields);
  const hasManualInput = Object.values(manual).some((v) => v.trim() !== '');
  const resultMissingMatch = Boolean(report) && !report.photoData?.fields?.accessNumber && !normalizeNonCode(manual.accessNumber);
  const confirmResult = needsConfirm || resultMissingMatch;
  const mustAck = photoFlow ? confirmResult : needsConfirm;
  const closer = job?.submittedAt ? job.ownerName : displayName;
  const failedCount = queued.filter((item) => item.state === 'failed').length;
  const batchTotal = ready.length + queued.length;
  const uploadPercent = batchTotal > 0 ? Math.min(100, Math.round((ready.length / batchTotal) * 100)) : 0;
  const aiTotal = report?.totalCount ?? ready.length;
  const aiDone = report?.state === 'running' ? (report.processedCount ?? 0) : report?.state === 'complete' ? aiTotal : 0;
  const aiPercent = aiTotal > 0 ? Math.min(100, Math.round((aiDone / aiTotal) * 100)) : 0;
  const jobStatus = job ? deriveJobStatus(job, report) : null;

  useEffect(() => {
    if (!uploading && !dirty && !hasManualInput) return undefined;
    const onBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [uploading, dirty, hasManualInput]);

  async function closeToLine() {
    try {
      const { default: liff } = await import('@line/liff');
      if (liff.isInClient()) {
        liff.closeWindow();
        return;
      }
    } catch {
      // fallback to history tab
    }
    show('jobs');
  }

  async function retryAllFailed() {
    if (!job || busy || uploading) return;
    const failed = queuedRef.current.filter((item) => item.state === 'failed');
    if (!failed.length) return;
    setReport(null);
    setAck(false);
    message.clear();
    setQueued((list) => {
      const nextList = list.map((item) => (item.state === 'failed' ? { ...item, state: 'uploading' } : item));
      queuedRef.current = nextList;
      return nextList;
    });
    let allOk = true;
    for (let offset = 0; offset < failed.length; offset += 2) {
      const results = await Promise.all(
        failed.slice(offset, offset + 2).map((item) => uploadOne(job.id, item, Boolean(job.photoOnly)))
      );
      allOk = allOk && results.every(Boolean);
      if (offset + 2 < failed.length) await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const stillFailed = queuedRef.current.some((item) => item.state === 'failed');
    if (job.photoOnly && allOk && !stillFailed && unsent.length === 0 && !unmountedRef.current) {
      await analyze(job.id);
    }
  }

  const showStickyBar =
    view === 'new' && (
      uploading
      || failedCount > 0
      || (step === 'photos' && (!job || job.state === 'draft'))
      || (step === 'result' && job?.state === 'draft' && (photoFlow ? report?.state === 'complete' : Boolean(fields)))
      || Boolean(job?.submittedAt)
    );

  if (!view) return <main className="tech-layout"><p role="status">กำลังเปิดหน้าช่าง…</p></main>;

  return (
    <main className="tech-layout">
      {view === 'menu' && (
        <section className="panel form-panel tech-home-card">
          <div className="section-heading compact-heading">
            <span className="section-icon"><Camera size={22} aria-hidden="true" /></span>
            <div>
              <h1>เมนูช่าง Fibre</h1>
              <p className="muted">เลือกการทำงานที่ต้องการ</p>
            </div>
          </div>
          <div className="tech-home-actions">
            <button type="button" className="button primary" onClick={() => show('new')}>
              <Plus size={18} aria-hidden="true" />ปิดงานใหม่
            </button>
            <button type="button" className="button secondary" onClick={() => show('jobs')}>
              <FileCheck2 size={18} aria-hidden="true" />งานทั้งหมด
            </button>
            <button type="button" className="button secondary" onClick={() => show('help')}>วิธีใช้งาน</button>
          </div>
        </section>
      )}
      {view !== 'menu' && (
        <nav className="section-tabs tech-menu" aria-label="เมนูช่าง">
          {[['new', 'ปิดงานใหม่'], ['jobs', 'งานทั้งหมด'], ['help', 'วิธีใช้งาน']].map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-current={view === id ? 'page' : undefined}
              disabled={busy || uploading}
              onClick={() => show(id)}
            >
              {id === 'new' && job ? 'กลับไปหน้าปิดงาน' : label}
            </button>
          ))}
        </nav>
      )}
      {view === 'jobs' && <TechnicianHistory onContinue={openJob} />}
      {view === 'help' && (
        <section className="panel form-panel">
          <h1>วิธีปิดงาน</h1>
          <ol>
            <li>เลือกรูปทั้งหมดในหน้า <b>ปิดงานใหม่</b> แล้วรอให้ AI อ่านรูป</li>
            <li>ตรวจสอบหรือแก้ไขข้อมูลที่อ่านได้ หากขาดให้เพิ่มรูปหรือกรอกเลขเพิ่ม แล้วกด <b>ส่งให้แอดมิน</b></li>
            <li>แท็บ <b>งานทั้งหมด</b> ใช้ค้นหาและดูงานของช่างทุกคนได้ (แก้ไข/ลบได้เฉพาะงานของคุณ)</li>
          </ol>
          <button type="button" className="button primary" onClick={() => show('new')}>ไปหน้าปิดงาน</button>
        </section>
      )}
      {view === 'new' && (
        <>
          <div className="page-heading tech-page-head">
            <div>
              <h1>ปิดงาน</h1>
              <p>{closer ? <>ผู้ปิดงาน <b>{closer}</b></> : !job?.submittedAt ? 'เปิดจากกลุ่ม LINE ก่อนส่งงาน' : 'ตรวจข้อมูลก่อนส่ง'}</p>
            </div>
            {job && (
              <div className="tech-head-actions">
                {job.state === 'draft' && (
                  <button type="button" className="button danger-soft small" onClick={() => void deleteCurrentDraft()} disabled={busy || uploading}>
                    <Trash2 size={15} aria-hidden="true" />ลบงานค้าง
                  </button>
                )}
                <button type="button" className="button secondary small" onClick={reset} disabled={busy || uploading}>
                  <Plus size={16} aria-hidden="true" />งานใหม่
                </button>
              </div>
            )}
          </div>
          <nav className="section-tabs tech-steps" aria-label="ขั้นตอนส่งงาน">
            {steps.map(([id, label], index) => (
              <button
                key={id}
                type="button"
                aria-current={step === id ? 'step' : undefined}
                disabled={busy || uploading || (id === 'result' && photoFlow && report?.state !== 'complete')}
                onClick={() => { setStep(id); message.clear(); }}
              >
                <span className="step-number">{index + 1}</span>{label}
              </button>
            ))}
          </nav>
          <Messages {...message} />
          {reading && (
            <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ai-progress-title">
              <div className="modal-card">
                <LoaderCircle size={32} className="spin modal-spinner" aria-hidden="true" />
                <h2 id="ai-progress-title">AI กำลังประมวลผลรูปภาพ…</h2>
                <p className="muted">กรุณารอสักครู่ ระบบกำลังอ่านข้อมูลจากรูปหลักฐาน</p>
                <div className="progress-track" role="progressbar" aria-valuenow={aiPercent} aria-valuemin={0} aria-valuemax={100}>
                  <div className="progress-fill" style={{ width: `${aiPercent}%` }} />
                </div>
                <p className="progress-label"><strong>{aiPercent}%</strong> ({aiDone} / {aiTotal} รูป)</p>
              </div>
            </div>
          )}
          {job?.submittedAt && message.notice.startsWith('ส่งงานแล้ว') && (
            <div className="status-line">
              <span>{job.photoOnly ? `เลข NON ${job.fields?.accessNumber || ''}` : `เลขงาน ${job.fields?.orderNo || ''}`}</span>
              <button type="button" className="button secondary small" onClick={() => show('jobs')}>ดูงานทั้งหมด</button>
            </div>
          )}
          {job?.status === 'REJECTED' && job.statusReason && (
            <div className="banner error" role="alert">แอดมินตีกลับให้แก้ไข: {job.statusReason}</div>
          )}
          {job && jobStatus && (
            <div className="status-line">
              <span className={`status ${job.state} status-${jobStatus.toLowerCase()}`}>{JOB_STATUS_LABELS[jobStatus]}</span>
              {job.reason && <span>{MATCH_LABELS[job.reason]}</span>}
            </div>
          )}
          {job?.photoOnly && job.state === 'pending_match' && (
            <button type="button" className="button secondary" disabled={busy} onClick={() => void reopen()}>
              แก้รูปเพื่อจับคู่งาน
            </button>
          )}
          {step === 'result' && !photoFlow && fields && (
            <section className="panel form-panel">
              <div className="section-heading">
                <span className="section-icon"><FileCheck2 size={20} aria-hidden="true" /></span>
                <div>
                  <h2>เช็กข้อมูลก่อนส่ง</h2>
                  <p>แก้เลขออเดอร์หรือเลขปิดเคสได้ตรงนี้</p>
                </div>
              </div>
              <div className="field-grid">
                {['orderNo', 'accessNumber'].map((key) => (
                  <label className="field" key={key}>
                    <span>{noteLabel[key]}</span>
                    <input
                      name={key}
                      autoComplete="off"
                      spellCheck={false}
                      value={fields[key] ?? ''}
                      readOnly={!editable}
                      maxLength={80}
                      onChange={(event) => edit(key, event.target.value)}
                      required
                    />
                  </label>
                ))}
              </div>
              <details className="tech-more">
                <summary>ข้อมูลอื่นจากโน้ต <ChevronDown size={16} aria-hidden="true" /></summary>
                <div className="field-grid">
                  {NOTE_FIELDS.filter(([key]) => key !== 'orderNo' && key !== 'accessNumber').map(([key]) => (
                    <label className="field" key={key}>
                      <span>{noteLabel[key]}</span>
                      <input
                        name={key}
                        autoComplete="off"
                        spellCheck={false}
                        readOnly={!editable}
                        value={fields[key] ?? ''}
                        maxLength={1500}
                        onChange={(event) => edit(key, event.target.value)}
                      />
                    </label>
                  ))}
                </div>
              </details>
              {editable && dirty && (
                <button type="button" className="button primary" onClick={() => void save()} disabled={busy || uploading}>
                  {busy ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <FileCheck2 size={18} aria-hidden="true" />}
                  บันทึกแล้วไปแนบรูป
                </button>
              )}
              {job?.state === 'draft' && (
                <div className="submit-block">
                  <p className="muted">แนบแล้ว {ready.length} รูป</p>
                  {needsConfirm && (
                    <label className="checkbox">
                      <input ref={ackRef} type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} />
                      {ready.length ? 'ส่งงานเท่าที่มีรูป' : 'ส่งงานโดยไม่มีรูป'}
                    </label>
                  )}
                </div>
              )}
            </section>
          )}
          {step === 'photos' && (
            <section className="panel form-panel">
              <div className="section-heading">
                <span className="section-icon orange"><Camera size={21} aria-hidden="true" /></span>
                <div>
                  <h2>{!job || job.state === 'draft' ? 'อัปโหลดรูปปิดงาน' : 'รูปที่แนบ'}</h2>
                  <p>{ready.length} รูปที่บันทึกแล้ว</p>
                </div>
              </div>
              {(!job || job.state === 'draft') && (
                <div className="upload-toolbar">
                  <p className="muted">
                    {photoFlow
                      ? 'เลือกได้หลายรูปพร้อมกัน ระบบจะอ่านรูปแล้วเปิดหน้าตรวจผลให้อัตโนมัติ'
                      : 'เลือกได้หลายรูปพร้อมกัน'}
                  </p>
                  {photoFlow && geminiReady === false && (
                    <p className="photo-result-warning">
                      ยังไม่ได้เปิด Gemini อัปโหลดรูปเก็บไว้ได้ แล้วให้แอดมินเปิดการอ่านรูปก่อนส่งงาน
                    </p>
                  )}
                  <label className={`button secondary file-button${uploading || busy ? ' disabled' : ''}`}>
                    <Plus size={18} aria-hidden="true" />เลือกรูป
                    <input type="file" accept="image/*" multiple disabled={uploading || busy} onChange={(event) => void addFiles(event)} />
                  </label>
                </div>
              )}
              {job && (
                <div className="upload-grid">
                  {ready.map((item) => {
                    const url = fibreMediaUrl(job.id, item.id);
                    return (
                      <div className="upload-tile" key={item.id}>
                        <button
                          type="button"
                          className="upload-tile-link"
                          title={item.filename}
                          onClick={() => setPreviewImage({ url, title: item.filename })}
                        >
                          <img className="upload-tile-img" src={url} alt={item.filename} width={160} height={160} loading="lazy" />
                        </button>
                        <span className="upload-tile-badge ok" aria-label="อัปโหลดแล้ว">
                          <CheckCircle2 size={14} aria-hidden="true" />
                        </span>
                        {job.state === 'draft' && (
                          <button
                            type="button"
                            className="upload-tile-remove"
                            aria-label={`นำรูปออก ${item.filename}`}
                            disabled={uploading || busy}
                            onClick={() => void removeEvidence(item.id)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {queued.map((item) => (
                    <div className={`upload-tile${item.state === 'failed' ? ' is-failed' : ''}`} key={item.id}>
                      {item.previewUrl && (
                        <img className="upload-tile-img" src={item.previewUrl} alt={item.file.name} width={160} height={160} />
                      )}
                      <span className={`upload-tile-badge ${item.state === 'uploading' ? 'busy' : 'fail'}`}>
                        {item.state === 'uploading' ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : '!'}
                      </span>
                      {item.state === 'failed' && (
                        <>
                          <button
                            type="button"
                            className="upload-tile-retry"
                            disabled={uploading || busy}
                            onClick={async () => {
                              setReport(null);
                              setAck(false);
                              setQueued((list) => {
                                const nextList = list.map((next) => (next.id === item.id ? { ...next, state: 'uploading' } : next));
                                queuedRef.current = nextList;
                                return nextList;
                              });
                              const ok = await uploadOne(job.id, item, Boolean(job.photoOnly));
                              // Use queuedRef to check if any failed/uploading items remain
                              const hasRemaining = queuedRef.current.length > 0;
                              if (job.photoOnly && ok && !hasRemaining && unsent.length === 0 && !unmountedRef.current) {
                                await analyze(job.id);
                              }
                            }}
                          >
                            <RotateCcw size={13} aria-hidden="true" />ลองใหม่
                          </button>
                          <button
                            type="button"
                            className="upload-tile-remove"
                            aria-label={`นำรูปออก ${item.file.name}`}
                            disabled={uploading || busy}
                            onClick={() => void removeEvidence(item.id)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                  {unsent.map((item) => (
                    <div className="upload-tile is-failed" key={item.id}>
                      <div className="upload-tile-placeholder">{item.filename}</div>
                      <label className="upload-tile-retry file-button">
                        เลือกไฟล์
                        <input
                          type="file"
                          accept="image/*"
                          disabled={uploading || busy}
                          onChange={(event) => void addFiles(event, item.id, item.category)}
                        />
                      </label>
                      <button
                        type="button"
                        className="upload-tile-remove"
                        aria-label={`นำรูปออก ${item.filename}`}
                        onClick={() => void removeEvidence(item.id)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
          {step === 'result' && job && report?.state === 'complete' && (
            <section className="panel form-panel">
              <div className="section-heading">
                <span className="section-icon"><FileCheck2 size={20} aria-hidden="true" /></span>
                <div>
                  <h2>ตรวจผลจากรูป</h2>
                  <p>AI อ่านแล้ว {report.imageCount} รูป{job.state === 'draft' ? ' · ตรวจสอบและแก้ไขเลขได้ก่อนส่ง' : ''}</p>
                </div>
              </div>
              <PhotoResult report={report} job={job} manual={manual} editable={job.state === 'draft'} onManualChange={editManual} />
              {job.state === 'draft' && (() => {
                const unclearCritical = [];
                if (!effectiveOrderNo) unclearCritical.push('Order No.');
                else if (!/^P\d{16}$/i.test(effectiveOrderNo.trim())) {
                  unclearCritical.push('Order No. (ต้องขึ้นต้น P + ตัวเลข 16 หลัก เช่น P2612231029175484)');
                }
                if (!effectiveNon) unclearCritical.push('เลข NON');
                const l2Check = report.checks?.find((c) => c.category === 'l2');
                if (l2Check?.status === 'uncertain' && report.suggestions?.U === undefined && !manual.U.trim()) {
                  unclearCritical.push('ค่า L2 (dBm)');
                }
                const l3Check = report.checks?.find((c) => c.category === 'l3');
                if (l3Check?.status === 'uncertain' && report.suggestions?.AC === undefined && !manual.AC.trim()) {
                  unclearCritical.push('ค่า L3 (dBm)');
                }
                if (!unclearCritical.length) return null;
                return (
                  <div className="banner error" role="alert">
                    <strong><AlertTriangle size={15} aria-hidden="true" /> อ่านข้อมูลไม่ชัด: {unclearCritical.join(', ')}</strong>
                    <br />
                    กรุณาตรวจสอบ ถ่ายรูปเพิ่มให้ชัด หรือกรอกค่าในช่องด้านบนก่อนกดส่งงาน
                  </div>
                );
              })()}
              {job.state === 'draft' && dupCheck.duplicateOrder && (
                <div className="banner error" role="alert">
                  <strong>พบงานซ้ำ! เลข Order No. {dupCheck.duplicateOrder.orderNo || effectiveOrderNo} ถูกปิดงานไปแล้ว</strong>
                  <br />
                  {dupCheck.duplicateOrder.ownerName ? `ปิดโดย ${dupCheck.duplicateOrder.ownerName}` : 'ปิดงานไว้แล้วในระบบ'}
                  {dupCheck.duplicateOrder.submittedAt ? ` · ${formatDate(dupCheck.duplicateOrder.submittedAt)}` : ''}
                  <br />
                  เลข NON ซ้ำได้ แต่เลข Order No. ห้ามซ้ำ กรุณาตรวจสอบ/แก้ไขเลข Order No. หรือลบงานที่ค้างนี้
                </div>
              )}
              {job.state === 'draft' && !dupCheck.duplicateOrder && dupCheck.sameNonCount > 0 && (
                <div className="banner notice" role="status">
                  <strong>เลข NON {effectiveNon} เคยปิดงานแล้ว {dupCheck.sameNonCount} รายการ</strong>
                  {dupCheck.sameNonOrders?.length ? ` (Order No. เดิม: ${dupCheck.sameNonOrders.join(', ')})` : ''}
                  {' '}· Order No. คนละเลข สามารถส่งเป็นงานใหม่ได้
                </div>
              )}
              {report.needsReview && report.reviewFlags?.length ? (
                <div className="ai-review-flags" role="status">
                  <strong>
                    <AlertTriangle size={16} aria-hidden="true" /> พบรูปที่อาจไม่ชัด ({report.reviewFlags.length} จุด) · แนะนำถ่ายเพิ่มก่อนส่ง
                  </strong>
                  <ul>
                    {report.reviewFlags.map((flag, index) => <li key={index}>{flag}</li>)}
                  </ul>
                </div>
              ) : null}
              {job.state === 'draft' && (resultMissingMatch || confirmResult) && (
                <div className="submit-block">
                  {resultMissingMatch && (
                    <p className="photo-result-warning">ยังขาดเลขสำหรับจับคู่ Excel เพิ่มรูปได้ หรือส่งให้แอดมินตรวจ</p>
                  )}
                  {confirmResult && (
                    <label className="checkbox">
                      <input ref={ackRef} type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} />
                      ยืนยันส่งงานเท่าที่มีข้อมูล
                    </label>
                  )}
                </div>
              )}
            </section>
          )}
          {showStickyBar && (
            <div className="tech-sticky-bar" role="region" aria-label="ปุ่มดำเนินการหลัก">
              {uploading && (
                <div className="tech-upload-progress" role="status" aria-live="polite">
                  <div className="tech-upload-status">
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                    <span>กำลังอัปโหลดรูป… บันทึกแล้ว {ready.length} / {batchTotal} รูป</span>
                  </div>
                  <div className="progress-track" aria-hidden="true">
                    <div className="progress-fill" style={{ width: `${uploadPercent}%` }} />
                  </div>
                </div>
              )}
              {failedCount > 0 && !uploading && (
                <button type="button" className="button danger-soft" disabled={busy} onClick={() => void retryAllFailed()}>
                  <RotateCcw size={18} aria-hidden="true" />ส่งรูปที่ค้างทั้งหมด ({failedCount} รูป)
                </button>
              )}
              {step === 'photos' && (!job || job.state === 'draft') && (
                <div className="tech-sticky-row">
                  <label className={`button secondary file-button${uploading || busy ? ' disabled' : ''}`}>
                    <Camera size={18} aria-hidden="true" />
                    {ready.length ? 'เพิ่มรูป' : 'เลือกรูป'}
                    <input type="file" accept="image/*" multiple disabled={uploading || busy} onChange={(event) => void addFiles(event)} />
                  </label>
                  {job && photoFlow && ready.length > 0 && (
                    <button type="button" className="button primary" disabled={busy || uploading} onClick={() => void analyze(job.id)}>
                      ให้ AI อ่านรูป ({ready.length})
                    </button>
                  )}
                </div>
              )}
              {step === 'result' && job?.state === 'draft' && (photoFlow ? report?.state === 'complete' : Boolean(fields)) && (
                <div className="tech-sticky-row">
                  {photoFlow && ready.length > 0 && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy || uploading}
                      onClick={() => void analyze(job.id, true)}
                    >
                      <RotateCcw size={16} aria-hidden="true" />อ่านรูปอีกครั้ง
                    </button>
                  )}
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy || uploading || Boolean(dupCheck.duplicateOrder) || (!photoFlow && dirty)}
                    onClick={() => {
                      if (dupCheck.duplicateOrder) {
                        message.fail(new Error(`พบงานซ้ำ! เลข Order No. "${dupCheck.duplicateOrder.orderNo || effectiveOrderNo}" ถูกปิดงานไปแล้ว`));
                        return;
                      }
                      if (mustAck && !ack) {
                        message.fail(new Error('กรุณาติ๊กยืนยันด้านบนก่อนกดส่งงาน'));
                        ackRef.current?.focus();
                        ackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        return;
                      }
                      void submit();
                    }}
                  >
                    <Send size={17} aria-hidden="true" />ส่งให้แอดมิน
                  </button>
                </div>
              )}
              {job?.submittedAt && (
                <div className="tech-sticky-row">
                  <button type="button" className="button secondary" onClick={() => show('jobs')}>ดูงานทั้งหมด</button>
                  <button type="button" className="button primary" onClick={() => void closeToLine()}>เสร็จสิ้น · กลับไปแชท LINE</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      <ImageLightbox image={previewImage} onClose={() => setPreviewImage(null)} />
    </main>
  );
}
