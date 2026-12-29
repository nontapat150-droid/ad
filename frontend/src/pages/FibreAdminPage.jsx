import {
  AlertTriangle, ArrowDownToLine, ArrowLeft, Bot, ChevronLeft, ChevronRight, CircleCheck, ClipboardCheck, Clock,
  FileSpreadsheet, FolderOpen, Image as ImageIcon, Link2, ListChecks, ListFilter, RefreshCw, Search, Settings, Trash2, UploadCloud, X,
} from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import '../styles/fibre.css';
import api from '../api/axios';
import Sidebar from '../components/Sidebar';
import ThemeToggle from '../components/ThemeToggle';
import { EvidenceReport } from '../fibre/components/EvidenceReport';
import { ImageLightbox } from '../fibre/components/ImageLightbox';
import { Messages } from '../fibre/components/Messages';
import { SystemSettingsPanel } from '../fibre/components/SystemSettingsPanel';
import { GEMINI_LABELS } from '../fibre/lib/ai-review';
import {
  EVIDENCE_TYPES, HEADERS, REJECT_REASONS, REVIEW_FIELDS,
  columnName, normalizeNonCode,
} from '../fibre/lib/domain';
import { fibreMediaUrl, formatAppointment, formatDate, useFibreMessage } from '../fibre/lib/fibreTechApi';
import { deriveJobStatus, JOB_STATUS_LABELS } from '../fibre/lib/job-state';
import { columnLabel, noteLabel, resolveDisplayEntries } from '../fibre/lib/labels';
import {
  bangkokPeriod, bangkokToday, bangkokYmd, buddhistYear, fullMonthLabel,
  monthLabel, monthlyTitle, periodYear, yearlyTitle,
} from '../fibre/lib/period';

const KEY_MAP_COLUMNS = ['B', 'C', 'D', 'E', 'F', 'G', 'I', 'J', 'X', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AR', 'AS'];
const EQUIPMENT_FIELDS = [
  { col: 'AG', index: 32, label: 'Mesh Wi‑Fi' },
  { col: 'AH', index: 33, label: 'IP Camera T3-C3' },
  { col: 'AI', index: 34, label: 'S/N Playbox' },
  { col: 'AJ', index: 35, label: 'ONU' },
  { col: 'AK', index: 36, label: 'Wi‑Fi Router' },
  { col: 'AL', index: 37, label: 'ATA / T3 Camera' },
  { col: 'AM', index: 38, label: 'ซิมการ์ด' },
  { col: 'AS', index: 44, label: 'อุปกรณ์ส่งคืน' },
];

const evidenceLabel = (key) => EVIDENCE_TYPES.find(([value]) => value === key)?.[1] ?? 'รูปหลักฐาน';

const menu = [
  { id: 'jobs', label: 'รายการงาน', Icon: ListChecks },
  { id: 'files', label: 'เพิ่มไฟล์ Excel', Icon: FileSpreadsheet },
  { id: 'exports', label: 'ดาวน์โหลดรายงาน', Icon: ArrowDownToLine },
  { id: 'settings', label: 'ตั้งค่าระบบ', Icon: Settings },
];

const jobTabs = [
  { id: 'evidence', label: 'โน้ตและรูป', Icon: ImageIcon },
  { id: 'ai', label: 'ผลจาก AI', Icon: Bot },
  { id: 'review', label: 'ลงผลตรวจ', Icon: ClipboardCheck },
];

const VALID_VIEWS = new Set(['jobs', 'files', 'exports', 'settings']);
const VALID_STATUSES = new Set(['all', 'waiting_review', 'needs_review', 'closed', 'late', 'unclosed', 'pending_match']);

function readInitialQuery() {
  const params = new URLSearchParams(window.location.search);
  const v = params.get('view');
  const s = params.get('status');
  const d = params.get('date');
  let dateFilter = '';
  if (d === 'today') dateFilter = bangkokToday(0);
  else if (d === 'yesterday') dateFilter = bangkokToday(-1);
  else if (d && /^\d{4}-\d{2}-\d{2}$/u.test(d)) dateFilter = d;
  return {
    view: VALID_VIEWS.has(v) ? v : 'jobs',
    status: VALID_STATUSES.has(s) ? s : 'all',
    search: params.get('q') ?? '',
    dateFilter,
    selectedTechTeam: params.get('team') ?? '',
    initialJobId: (!v || v === 'jobs') ? params.get('job') : null,
  };
}

export default function FibreAdminPage() {
  const [initialQuery] = useState(readInitialQuery);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dashboard, setDashboard] = useState({ batches: [], jobs: [] });
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdated, setLastUpdated] = useState('');
  const [view, setView] = useState(initialQuery.view);
  const [showDetail, setShowDetail] = useState(false);
  const [jobTab, setJobTab] = useState('evidence');
  const [detail, setDetail] = useState(null);
  const [rowDetail, setRowDetail] = useState(null);
  const [selectedBatch, setSelectedBatch] = useState('');
  const [scope, setScope] = useState(null);
  const [candidateId, setCandidateId] = useState('');
  const [review, setReview] = useState({});
  const [image, setImage] = useState('');
  const [imageFailed, setImageFailed] = useState(false);
  const [imageRetry, setImageRetry] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [search, setSearch] = useState(initialQuery.search);
  const [status, setStatus] = useState(initialQuery.status);
  const [dateFilter, setDateFilter] = useState(initialQuery.dateFilter);
  const [selectedTechTeam, setSelectedTechTeam] = useState(initialQuery.selectedTechTeam);
  const [urlSynced, setUrlSynced] = useState(() => !initialQuery.initialJobId);
  const [busy, setBusy] = useState('');
  const [file, setFile] = useState(null);
  const [sheet, setSheet] = useState('');
  const [availableSheets, setAvailableSheets] = useState([]);
  const [loadingSheets, setLoadingSheets] = useState(false);
  const [showSheet, setShowSheet] = useState(false);
  const [manualPeriod, setManualPeriod] = useState('');
  const [showManualPeriod, setShowManualPeriod] = useState(false);
  const [mergePreview, setMergePreview] = useState(null);
  const [selectedConflicts, setSelectedConflicts] = useState([]);
  const [columnMapPreview, setColumnMapPreview] = useState(null);
  const [mediaReady, setMediaReady] = useState(false);
  const detailAnchor = useRef(null);
  const pictureAnchor = useRef(null);
  const reviewAnchor = useRef(null);
  const fileInput = useRef(null);
  const latestDetail = useRef(0);
  const message = useFibreMessage();
  const detailMessage = useFibreMessage();
  const { fail: showMessageError } = message;
  const { fail: showDetailError } = detailMessage;

  const previousReview = detail?.review?.values ?? {};
  const changedReview = Object.entries(review).filter(([field, value]) =>
    String(value ?? '') !== String(previousReview[field] ?? '')
    || (!Object.hasOwn(previousReview, field) && Object.hasOwn(detail?.automaticReview ?? {}, field))
  );

  // Issue short-lived HttpOnly fibre_media cookie so <img> tags can load /api/fibre/media/* securely
  useEffect(() => {
    let alive = true;
    api.post('/fibre/admin/media-session')
      .catch(() => {})
      .finally(() => { if (alive) setMediaReady(true); });
    return () => { alive = false; };
  }, []);

  const applyDashboard = useCallback((next) => {
    setDashboard(next);
    const initial = next.batches?.find((batch) => batch.active)
      ?? [...(next.batches || [])].sort((a, b) => b.period.localeCompare(a.period))[0];
    if (initial) {
      setScope((current) => current ?? { year: periodYear(initial.period), period: initial.period });
      setSelectedBatch((current) => current || initial.id);
    }
    setLastUpdated(new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).format(new Date()));
    setLoaded(true);
  }, []);

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const { data: next } = await api.get('/fibre/admin/dashboard');
      applyDashboard(next);
    } finally {
      if (!silent) setRefreshing(false);
    }
  }, [applyDashboard]);

  useEffect(() => {
    let active = true;
    api.get('/fibre/admin/dashboard')
      .then(({ data: next }) => {
        if (active) applyDashboard(next);
      })
      .catch((problem) => {
        if (active) showMessageError(problem);
      });
    return () => { active = false; };
  }, [applyDashboard, showMessageError]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const poll = () => {
      if (document.visibilityState === 'visible') void refresh(true).catch(() => {});
    };
    const timer = setInterval(poll, 5000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [autoRefresh, refresh]);

  const currentJobId = detail?.job?.id;
  const geminiPending = detail?.geminiPending;
  const jobOpen = view === 'jobs' && showDetail && detail !== null;
  const rowOpen = view === 'jobs' && showDetail && rowDetail !== null;
  const anyDetailOpen = jobOpen || rowOpen;

  const updateListingNonCodes = useCallback((id, nonCodes) => {
    setDashboard((current) => ({
      ...current,
      jobs: current.jobs.map((job) => (job.id === id ? { ...job, nonCodes } : job)),
    }));
  }, []);

  useEffect(() => {
    if (!jobOpen || !currentJobId || !geminiPending) return undefined;
    let active = true;
    let failures = 0;
    let timer;
    const refreshGemini = async () => {
      try {
        const { data: refreshed } = await api.get(`/fibre/admin/job/${encodeURIComponent(currentJobId)}`);
        if (!active) return;
        failures = 0;
        setDetail((current) => (current?.job?.id === currentJobId ? {
          ...current,
          job: refreshed.job ?? current.job,
          row: refreshed.row,
          headers: refreshed.headers,
          candidates: refreshed.candidates,
          duplicateOrderJobs: refreshed.duplicateOrderJobs,
          sameNonCount: refreshed.sameNonCount,
          late: refreshed.late,
          gemini: refreshed.gemini,
          geminiPending: refreshed.geminiPending,
          geminiEnabled: refreshed.geminiEnabled,
          automaticReview: refreshed.automaticReview,
          nonCodes: refreshed.nonCodes,
        } : current));
        if (refreshed.geminiPending) timer = setTimeout(refreshGemini, 2500);
        else {
          updateListingNonCodes(currentJobId, refreshed.nonCodes);
          void refresh(true);
        }
      } catch (problem) {
        if (!active) return;
        if (++failures <= 3) {
          timer = setTimeout(refreshGemini, 1500 * (2 ** failures));
          return;
        }
        showDetailError(problem);
        setDetail((current) => (current?.job?.id === currentJobId ? { ...current, geminiPending: false } : current));
      }
    };
    timer = setTimeout(refreshGemini, 2500);
    return () => { active = false; clearTimeout(timer); };
  }, [currentJobId, geminiPending, jobOpen, updateListingNonCodes, showDetailError, refresh]);

  function confirmLeaveReview() {
    return !changedReview.length || window.confirm('ยังไม่ได้บันทึกผลตรวจที่แก้ไข ต้องการออกจากงานนี้หรือไม่?');
  }

  async function openDetail(id, scroll = true, keepTab = false, force = false) {
    if (scroll && !force && showDetail && detail?.job?.id !== id && !confirmLeaveReview()) return;
    if (scroll && detail?.job?.id === id && changedReview.length) {
      if (search.trim() && !keepTab) setJobTab('evidence');
      setShowDetail(true);
      requestAnimationFrame(() => detailAnchor.current?.focus());
      return;
    }
    const token = ++latestDetail.current;
    detailMessage.clear();
    try {
      const { data: next } = await api.get(`/fibre/admin/job/${encodeURIComponent(id)}`);
      if (token !== latestDetail.current) return;
      setRowDetail(null);
      setDetail(next);
      setReview(next.review?.values ?? {});
      setCandidateId('');
      setImageFailed(false);
      if (scroll) {
        setImageRetry(0);
        setLightboxOpen(false);
        setRejectOpen(false);
      }
      updateListingNonCodes(id, next.nonCodes);
      setImage((current) => (!scroll && next.job.evidence.some((item) => item.id === current)
        ? current
        : next.job.evidence.find((photo) => photo.state === 'ready')?.id ?? ''));
      if (scroll) {
        if (keepTab) setJobTab((current) => (!next.row && current === 'review' ? 'evidence' : current));
        else setJobTab(next.row ? 'review' : 'evidence');
        setShowDetail(true);
        requestAnimationFrame(() => detailAnchor.current?.focus());
      }
    } catch (problem) {
      if (token === latestDetail.current) message.fail(problem);
    }
  }

  // Fixed: reset stale review/candidate/image/modal state when switching from a job detail to a row detail
  async function openRowDetail(rowId) {
    if (showDetail && !confirmLeaveReview()) return;
    const token = ++latestDetail.current;
    detailMessage.clear();
    try {
      const { data: next } = await api.get(`/fibre/admin/row/${encodeURIComponent(rowId)}`);
      if (token !== latestDetail.current) return;
      setDetail(null);
      setReview({});
      setCandidateId('');
      setImage('');
      setImageFailed(false);
      setImageRetry(0);
      setLightboxOpen(false);
      setRejectOpen(false);
      setRowDetail(next);
      setShowDetail(true);
      requestAnimationFrame(() => detailAnchor.current?.focus());
    } catch (problem) {
      if (token === latestDetail.current) message.fail(problem);
    }
  }

  useEffect(() => {
    const id = initialQuery.initialJobId;
    if (!id) return undefined;
    let active = true;
    const token = ++latestDetail.current;
    api.get(`/fibre/admin/job/${encodeURIComponent(id)}`)
      .then(({ data: next }) => {
        if (!active || token !== latestDetail.current) return;
        setRowDetail(null);
        setDetail(next);
        setReview(next.review?.values ?? {});
        setCandidateId('');
        setImageFailed(false);
        setImageRetry(0);
        setLightboxOpen(false);
        setRejectOpen(false);
        updateListingNonCodes(id, next.nonCodes);
        setImage(next.job.evidence.find((photo) => photo.state === 'ready')?.id ?? '');
        setJobTab(next.row ? 'review' : 'evidence');
        setShowDetail(true);
        requestAnimationFrame(() => detailAnchor.current?.focus());
      })
      .catch((problem) => {
        if (active && token === latestDetail.current) showMessageError(problem);
      })
      .finally(() => {
        if (active) setUrlSynced(true);
      });
    return () => { active = false; };
  }, [initialQuery.initialJobId, updateListingNonCodes, showMessageError]);

  useEffect(() => {
    if (!urlSynced) return;
    const url = new URL(window.location.href);
    if (view === 'jobs') url.searchParams.delete('view'); else url.searchParams.set('view', view);
    if (status === 'all') url.searchParams.delete('status'); else url.searchParams.set('status', status);
    if (search.trim()) url.searchParams.set('q', search.trim()); else url.searchParams.delete('q');
    if (dateFilter) url.searchParams.set('date', dateFilter); else url.searchParams.delete('date');
    if (selectedTechTeam) url.searchParams.set('team', selectedTechTeam); else url.searchParams.delete('team');
    if (jobOpen && currentJobId) url.searchParams.set('job', currentJobId); else url.searchParams.delete('job');
    window.history.replaceState(null, '', url);
  }, [urlSynced, view, status, search, dateFilter, selectedTechTeam, jobOpen, currentJobId]);

  useEffect(() => {
    if (!rejectOpen) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) setRejectOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rejectOpen, busy]);

  useEffect(() => {
    if (!changedReview.length) return undefined;
    const onBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [changedReview.length]);

  function navigate(next) {
    if (view === 'jobs' && showDetail && next !== 'jobs' && !confirmLeaveReview()) return;
    if (view === 'jobs' && next !== 'jobs') latestDetail.current++;
    setView(next);
    if (next === 'jobs') setShowDetail(false);
    message.clear();
  }

  function selectScope(next, batches = dashboard.batches) {
    const eligible = batches.filter((batch) => periodYear(batch.period) === next.year && (!next.period || batch.period === next.period));
    setScope(next);
    setSelectedBatch(eligible.find((batch) => batch.active)?.id ?? eligible[0]?.id ?? '');
    latestDetail.current++;
    setDetail(null);
    setRowDetail(null);
    setReview({});
    setShowDetail(false);
  }

  async function commitImport(includeRows, updateExisting = false) {
    if (!file) return;
    const form = new FormData();
    form.set('file', file);
    if (sheet.trim()) form.set('sheet', sheet.trim());
    if (manualPeriod) form.set('period', manualPeriod);
    if (includeRows) form.set('includeRows', JSON.stringify(includeRows));
    if (updateExisting) form.set('updateExisting', '1');
    if (columnMapPreview && Object.keys(columnMapPreview.mapping).length) {
      form.set('columnMap', JSON.stringify(columnMapPreview.mapping));
    }
    const { data: result } = await api.post('/fibre/admin/import', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    await refresh();
    setScope({ year: periodYear(result.period), period: result.period });
    latestDetail.current++;
    setDetail(null);
    setRowDetail(null);
    setReview({});
    setShowDetail(false);
    if (result.id) setSelectedBatch(result.id);
    setFile(null);
    setSheet('');
    setAvailableSheets([]);
    setManualPeriod('');
    setShowSheet(false);
    setShowManualPeriod(false);
    setMergePreview(null);
    setSelectedConflicts([]);
    setColumnMapPreview(null);
    if (fileInput.current) fileInput.current.value = '';
    const parts = [];
    if (result.rowCount > 0) parts.push(`${includeRows ? 'เพิ่มแถวใหม่ ' : 'เพิ่มไฟล์แล้ว '}${result.rowCount} แถว`);
    if (result.updatedCount) parts.push(`อัปเดตหมายเหตุ/อุปกรณ์ส่งคืน ${result.updatedCount} แถว`);
    if (result.matchedCount) parts.push(`จับคู่งานค้างอัตโนมัติ ${result.matchedCount} งาน`);
    message.inform(`${parts.join(' · ') || 'อัปเดตข้อมูลแล้ว'} (ข้อมูลเดิมคงอยู่ครบ)`);
  }

  async function analyzeColumnsWithAi() {
    if (!file || !sheet.trim() || busy) return;
    const form = new FormData();
    form.set('file', file);
    form.set('sheet', sheet.trim());
    setBusy('map-columns');
    message.clear();
    setMergePreview(null);
    try {
      const { data: result } = await api.post('/fibre/admin/import-map-columns', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setColumnMapPreview(result);
      message.inform(result.usedAi
        ? 'AI วิเคราะห์และจับคู่หัวคอลัมน์ให้แล้ว ตรวจสอบก่อนกดยืนยัน'
        : 'จับคู่หัวคอลัมน์เบื้องต้นให้แล้ว ตรวจสอบก่อนกดยืนยัน');
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function importExcel(event) {
    event?.preventDefault();
    if (!file || busy) return;
    const pickedSheet = availableSheets.find((item) => item.name === sheet);
    if (pickedSheet && !pickedSheet.valid && !columnMapPreview) {
      await analyzeColumnsWithAi();
      return;
    }
    const form = new FormData();
    form.set('file', file);
    if (sheet.trim()) form.set('sheet', sheet.trim());
    if (manualPeriod) form.set('period', manualPeriod);
    if (columnMapPreview && Object.keys(columnMapPreview.mapping).length) {
      form.set('columnMap', JSON.stringify(columnMapPreview.mapping));
    }
    setBusy('import');
    message.clear();
    try {
      const { data: preview } = await api.post('/fibre/admin/import-preview', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (!preview.hasExisting) {
        await commitImport();
      } else {
        setMergePreview(preview);
        setSelectedConflicts([]);
      }
    } catch (problem) {
      const msg = problem?.response?.data?.error || problem?.message || '';
      if (msg.startsWith('กรุณาระบุชื่อแท็บ')) setShowSheet(true);
      if (msg.startsWith('กรุณาระบุเดือน')) setShowManualPeriod(true);
      message.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function pickExcelFile(picked) {
    setFile(picked);
    setSheet('');
    setAvailableSheets([]);
    setShowSheet(false);
    setManualPeriod('');
    setShowManualPeriod(false);
    setMergePreview(null);
    setSelectedConflicts([]);
    setColumnMapPreview(null);
    message.clear();
    if (!picked) return;
    const form = new FormData();
    form.set('file', picked);
    setLoadingSheets(true);
    try {
      const { data: result } = await api.post('/fibre/admin/import-sheets', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setAvailableSheets(result.sheets || []);
      const valid = (result.sheets || []).filter((item) => item.valid);
      if (valid.length === 1) setSheet(valid[0].name);
      else if (result.sheets?.length > 0) setShowSheet(true);
    } catch (problem) {
      message.fail(problem);
    } finally {
      setLoadingSheets(false);
    }
  }

  async function confirmMergeImport() {
    if (!mergePreview || busy) return;
    const includeRows = [...mergePreview.add.map((row) => row.row), ...selectedConflicts];
    const hasUpdates = mergePreview.update.length > 0;
    if (!includeRows.length && !hasUpdates) {
      message.fail(new Error('ไม่มีแถวใหม่หรือข้อมูลหมายเหตุ/อุปกรณ์ส่งคืนที่เปลี่ยนแปลง'));
      return;
    }
    setBusy('import');
    message.clear();
    try {
      await commitImport(includeRows, hasUpdates);
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function activate() {
    setBusy('activate');
    message.clear();
    try {
      await api.post(`/fibre/admin/activate/${encodeURIComponent(selectedBatch)}`);
      await refresh();
      message.inform('งานใหม่จะเข้าที่เดือนนี้');
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function removeBatch(targetBatch = selected) {
    if (!targetBatch || busy) return;
    if (!window.confirm(`ต้องการลบไฟล์ "${targetBatch.name}" (${targetBatch.rowCount} แถว) ออกจากระบบหรือไม่?\n(รูปภาพและงานที่ช่างส่งไว้จะยังอยู่)`)) return;
    setBusy('delete-batch');
    message.clear();
    try {
      await api.post(`/fibre/admin/delete-batch/${encodeURIComponent(targetBatch.id)}`);
      const { data: next } = await api.get('/fibre/admin/dashboard');
      setDashboard(next);
      const first = next.batches?.find((batch) => batch.active)
        ?? [...(next.batches || [])].sort((a, b) => b.period.localeCompare(a.period))[0];
      setScope(first ? { year: periodYear(first.period), period: first.period } : null);
      setSelectedBatch(first?.id ?? '');
      latestDetail.current++;
      setDetail(null);
      setRowDetail(null);
      setReview({});
      setShowDetail(false);
      message.inform('ลบไฟล์ Excel แล้ว');
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function exportFile(target = {}) {
    setBusy(target.year ? 'export-year' : 'export');
    message.clear();
    try {
      const urlPath = target.testWorkbook
        ? '/fibre/admin/test-workbook'
        : target.year
          ? `/fibre/admin/export-year/${target.year}`
          : target.month
            ? `/fibre/admin/export-month/${target.month}`
            : `/fibre/admin/export/${encodeURIComponent(target.batchId ?? selectedBatch)}`;
      const response = await api.get(urlPath, { responseType: 'blob' });
      const period = target.month ?? target.period ?? selected?.period;
      const downloadName = target.testWorkbook
        ? 'fibre-test-workbook'
        : target.year
          ? yearlyTitle(target.year)
          : period ? monthlyTitle(period) : 'Follow ติดตั้ง';
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${downloadName}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
      message.inform(`ดาวน์โหลด ${downloadName}.xlsx แล้ว`);
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy('');
    }
  }

  function closeDetail() {
    if (!confirmLeaveReview()) return;
    setShowDetail(false);
  }

  async function removeCurrentJob() {
    if (!detail || busy) return;
    const label = detail.nonCodes?.[0] || detail.job.fields?.accessNumber || detail.job.fields?.orderNo || 'งานนี้';
    if (!window.confirm(`ต้องการลบงาน "${label}" ออกจากระบบหรือไม่?`)) return;
    setBusy('delete-job');
    message.clear();
    detailMessage.clear();
    try {
      await api.post(`/fibre/admin/delete-job/${encodeURIComponent(detail.job.id)}`);
      await refresh();
      setDetail(null);
      setReview({});
      setShowDetail(false);
      message.inform(`ลบงาน ${label} แล้ว`);
    } catch (problem) {
      detailMessage.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function removeCurrentRow() {
    if (!rowDetail || busy) return;
    const label = rowDetail.row.accessNumber || rowDetail.row.orderNo || 'งานนี้';
    if (!window.confirm(`ต้องการลบงาน "${label}" ออกจากรายการหรือไม่?`)) return;
    setBusy('delete-row');
    message.clear();
    detailMessage.clear();
    try {
      await api.post(`/fibre/admin/delete-row/${encodeURIComponent(rowDetail.row.id)}`);
      await refresh();
      setRowDetail(null);
      setReview({});
      setShowDetail(false);
      message.inform(`ลบงาน ${label} แล้ว`);
    } catch (problem) {
      message.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function match() {
    if (!detail || !candidateId) return;
    setBusy('match');
    detailMessage.clear();
    try {
      await api.post(`/fibre/admin/match/${encodeURIComponent(detail.job.id)}`, { rowId: candidateId });
      await Promise.all([refresh(), openDetail(detail.job.id, false)]);
      setJobTab('evidence');
      detailMessage.inform('เลือกแถว Excel ให้แล้ว');
    } catch (problem) {
      detailMessage.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function saveReview(event, goNext = false) {
    event?.preventDefault();
    if (!detail || busy || (!changedReview.length && detail.job.state === 'reviewed')) return;
    const nextJobId = goNext && currentQueueIndex >= 0 ? jobIdsInQueue[currentQueueIndex + 1] : undefined;
    setBusy('review');
    detailMessage.clear();
    try {
      const changes = Object.fromEntries(changedReview);
      const baseline = Object.fromEntries(Object.keys(changes).map((field) => [field, previousReview[field] ?? null]));
      await api.post(`/fibre/admin/review/${encodeURIComponent(detail.job.id)}`, { changes, baseline, approve: true });
      if (nextJobId) {
        await Promise.all([refresh(), openDetail(nextJobId, true, true, true)]);
        detailMessage.inform('บันทึกแล้ว · เปิดงานถัดไปให้แล้ว');
      } else {
        await Promise.all([refresh(), openDetail(detail.job.id, false)]);
        detailMessage.inform('บันทึกผลตรวจแล้ว');
      }
    } catch (problem) {
      detailMessage.fail(problem);
    } finally {
      setBusy('');
    }
  }

  async function retryGemini(mode = 'full') {
    if (!detail || detail.geminiPending) return;
    const id = detail.job.id;
    try {
      await api.post(`/fibre/admin/gemini/${encodeURIComponent(id)}`, { mode });
      setDetail((current) => (current?.job?.id === id ? { ...current, geminiPending: true } : current));
    } catch (problem) {
      detailMessage.fail(problem);
    }
  }

  function openRejectModal() {
    if (!detail || busy || detail.job.state === 'draft') return;
    setRejectReason('');
    setRejectOpen(true);
  }

  async function confirmReject(event) {
    event.preventDefault();
    if (!detail || busy || detail.job.state === 'draft') return;
    const reason = rejectReason.trim();
    if (!reason) return;
    setBusy('reject');
    detailMessage.clear();
    try {
      const { data: updated } = await api.post(`/fibre/admin/reject/${encodeURIComponent(detail.job.id)}`, { reason });
      setRejectOpen(false);
      setRejectReason('');
      setDetail((current) => (current?.job?.id === updated.id
        ? { ...current, job: updated, row: undefined, geminiPending: false }
        : current));
      await refresh();
      detailMessage.inform('ตีกลับงานให้ช่างแก้ไขแล้ว');
    } catch (problem) {
      detailMessage.fail(problem);
    } finally {
      setBusy('');
    }
  }

  const years = Array.from(new Set((dashboard.batches || []).map((batch) => periodYear(batch.period)))).sort((a, b) => b - a);
  const yearBatches = (dashboard.batches || []).filter((batch) => periodYear(batch.period) === scope?.year);
  const months = Array.from(new Set(yearBatches.map((batch) => batch.period))).sort();
  const monthBatches = yearBatches.filter((batch) => !scope?.period || batch.period === scope.period);
  const batchIds = new Set(monthBatches.map((batch) => batch.id));

  const scopedJobs = (dashboard.jobs || []).filter((item) => {
    if (!scope) return true;
    if (item.batchId) return batchIds.has(item.batchId);
    if (!item.submittedAt) return false;
    const submitted = bangkokPeriod(new Date(item.submittedAt));
    return scope.period ? submitted === scope.period : periodYear(submitted) === scope.year;
  });

  const deferredSearch = useDeferredValue(search);
  const query = deferredSearch.trim().toLowerCase();
  const nonQuery = normalizeNonCode(query);
  const targetYmd = dateFilter;
  const matchesDate = (appointment) => !targetYmd || bangkokYmd(appointment) === targetYmd;
  const jobScope = (query || targetYmd) ? (dashboard.jobs || []) : scopedJobs;

  const matchesJobQuery = (item) => (!query || [
    item.orderNo, item.ttNo ?? '', item.accessNumber, item.customer,
    item.techTeam ?? '', item.ownerName ?? '', item.remark ?? '', item.returnedEquipment ?? '',
  ].some((value) => String(value).toLowerCase().includes(query))
    || Boolean(nonQuery && item.nonCodes?.some((code) => code.includes(nonQuery))))
    && matchesDate(item.appointment);

  const matchesExcelQuery = (item) => ((query || targetYmd) ? true : (!scope || batchIds.has(item.batchId)))
    && (!query || [
      item.orderNo, item.accessNumber, item.customer, item.techTeam, item.remark, item.returnedEquipment,
    ].some((value) => String(value || '').toLowerCase().includes(query)))
    && matchesDate(item.appointment);

  const matchedJobs = jobScope.filter(matchesJobQuery);
  const scopedUnclosed = (dashboard.unclosed ?? []).filter(matchesExcelQuery);
  const scopedExcelClosed = (dashboard.excelClosed ?? []).filter(matchesExcelQuery);
  const unclosedCounts = new Map();
  for (const item of scopedUnclosed) unclosedCounts.set(item.techTeam, (unclosedCounts.get(item.techTeam) ?? 0) + 1);
  const unclosedByTech = [...unclosedCounts.entries()].sort((a, b) => b[1] - a[1]);
  const allTechTeams = Array.from(new Set([
    ...matchedJobs.map((item) => item.techTeam || '').filter(Boolean),
    ...scopedUnclosed.map((item) => item.techTeam).filter(Boolean),
    ...scopedExcelClosed.map((item) => item.techTeam).filter(Boolean),
  ])).sort((a, b) => a.localeCompare(b, 'th'));

  const jobStatusLabel = (item) => {
    const dupSuffix = item.duplicateOrderNo ? ' · Order ซ้ำ!' : '';
    if (item.state === 'pending_match') return 'ไม่พบงานในระบบ' + dupSuffix;
    if (item.state === 'reviewed') return (item.late ? 'ตรวจแล้ว (ล่าช้า)' : 'ตรวจแล้ว') + dupSuffix;
    if (item.needsReview) return (item.late ? 'รอตรวจ · AI เตือน (ล่าช้า)' : 'รอตรวจ · AI เตือน') + dupSuffix;
    return (item.late ? 'รอตรวจ (ล่าช้า)' : 'รอตรวจ') + dupSuffix;
  };

  const waitingReviewJobs = matchedJobs.filter((item) => item.state === 'submitted');
  const needsReviewJobs = waitingReviewJobs.filter((item) => item.needsReview);
  const reviewedOnTime = matchedJobs.filter((item) => item.state === 'reviewed' && !item.late);
  const webClosedLate = matchedJobs.filter((item) => item.state === 'reviewed' && Boolean(item.late));
  const excelClosedOnTime = scopedExcelClosed.filter((item) => !item.late);
  const excelClosedLate = scopedExcelClosed.filter((item) => Boolean(item.late));
  const pendingMatchJobs = matchedJobs.filter((item) => item.state === 'pending_match');

  const toUnifiedJob = (item) => ({
    key: `job-${item.id}`,
    jobId: item.id,
    nonLabel: item.nonCodes?.join(', ') || item.accessNumber || 'เปิดงาน',
    nonCodes: item.nonCodes || [],
    orderNo: item.orderNo,
    customer: item.customer,
    techTeam: item.techTeam || '',
    ownerName: item.ownerName || '',
    statusClass: item.state === 'pending_match'
      ? 'pending_match'
      : item.state === 'reviewed'
        ? (item.late ? 'late' : 'closed')
        : item.needsReview ? 'needs_review' : 'waiting',
    statusLabel: jobStatusLabel(item),
    appointment: item.appointment,
    remark: item.remark || '',
    returnedEquipment: item.returnedEquipment || '',
    evidenceCount: item.evidenceCount,
    priority: item.state === 'pending_match' ? 0 : item.state === 'submitted' ? (item.needsReview ? 1 : item.late ? 3 : 2) : 4,
  });

  const toUnifiedExcel = (item, closed) => ({
    key: `${closed ? 'closed' : 'unclosed'}-${item.id}`,
    rowId: item.id,
    nonLabel: item.accessNumber || '—',
    nonCodes: item.accessNumber ? [normalizeNonCode(item.accessNumber)].filter(Boolean) : [],
    orderNo: item.orderNo,
    customer: item.customer,
    techTeam: item.techTeam,
    ownerName: '',
    statusClass: closed ? (item.late ? 'late' : 'closed') : 'unclosed',
    statusLabel: closed ? (item.late ? 'ปิดงาน(ล่าช้า)' : 'ปิดงานแล้ว') : 'ยังไม่ปิดงาน',
    appointment: item.appointment,
    remark: item.remark,
    returnedEquipment: item.returnedEquipment,
    evidenceCount: null,
    priority: closed ? 6 : 5,
  });

  let unifiedRows;
  if (status === 'unclosed') unifiedRows = scopedUnclosed.map((item) => toUnifiedExcel(item, false));
  else if (status === 'waiting_review') unifiedRows = waitingReviewJobs.map(toUnifiedJob);
  else if (status === 'needs_review') unifiedRows = needsReviewJobs.map(toUnifiedJob);
  else if (status === 'closed') unifiedRows = [...reviewedOnTime.map(toUnifiedJob), ...excelClosedOnTime.map((item) => toUnifiedExcel(item, true))];
  else if (status === 'late') unifiedRows = [...webClosedLate.map(toUnifiedJob), ...excelClosedLate.map((item) => toUnifiedExcel(item, true))];
  else if (status === 'pending_match') unifiedRows = pendingMatchJobs.map(toUnifiedJob);
  else unifiedRows = [
    ...matchedJobs.map(toUnifiedJob),
    ...scopedUnclosed.map((item) => toUnifiedExcel(item, false)),
    ...scopedExcelClosed.map((item) => toUnifiedExcel(item, true)),
  ];
  if (selectedTechTeam) unifiedRows = unifiedRows.filter((row) => row.techTeam === selectedTechTeam);
  unifiedRows.sort((a, b) => {
    if (nonQuery) {
      const diff = Number(b.nonCodes.includes(nonQuery)) - Number(a.nonCodes.includes(nonQuery));
      if (diff) return diff;
    }
    return a.priority - b.priority;
  });

  const jobIdsInQueue = unifiedRows.flatMap((item) => (item.jobId ? [item.jobId] : []));
  const currentQueueIndex = detail ? jobIdsInQueue.indexOf(detail.job.id) : -1;
  const selected = monthBatches.find((batch) => batch.id === selectedBatch);
  const receivingPeriod = dashboard.batches?.find((batch) => batch.active)?.period;
  const pictures = detail?.job?.evidence?.filter((item) => item.state === 'ready') ?? [];
  const rawPictureIndex = pictures.findIndex((item) => item.id === image);
  const currentPictureIndex = rawPictureIndex >= 0 ? rawPictureIndex : 0;
  const currentPicture = pictures[currentPictureIndex];
  const pictureLabels = (photo) =>
    detail?.gemini?.classifications?.[photo.id]?.map((category) => GEMINI_LABELS[category]) ?? [evidenceLabel(photo.category)];

  const lightboxImages = detail && mediaReady
    ? pictures.map((photo, idx) => ({
        url: fibreMediaUrl(detail.job.id, photo.id, imageRetry && photo.id === currentPicture?.id ? imageRetry : 0),
        title: `${idx + 1}. ${pictureLabels(photo).join(' · ') || photo.filename}`,
      }))
    : [];

  const picturePanel = detail ? (
    <section className="panel detail-panel" ref={pictureAnchor}>
      <div className="section-heading">
        <span className="section-icon orange"><ImageIcon size={19} aria-hidden="true" /></span>
        <div><h2>รูปที่ช่างส่ง</h2><p>{pictures.length} รูป</p></div>
      </div>
      {pictures.length ? (
        <>
          {currentPicture && (
            <div className="media-view">
              {imageFailed ? (
                <div className="empty">
                  <ImageIcon aria-hidden="true" />
                  <strong>เปิดรูปนี้ไม่ได้</strong>
                  <p>ลองโหลดรูปใหม่อีกครั้ง หรือแจ้งผู้ดูแลระบบ</p>
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => { setImageFailed(false); setImageRetry((n) => n + 1); }}
                  >
                    <RefreshCw size={15} aria-hidden="true" />โหลดรูปใหม่
                  </button>
                </div>
              ) : mediaReady ? (
                <button type="button" className="media-preview-btn" title="เปิดดูรูปใหญ่" onClick={() => setLightboxOpen(true)}>
                  <img
                    src={fibreMediaUrl(detail.job.id, currentPicture.id, imageRetry)}
                    alt={pictureLabels(currentPicture).join(' · ')}
                    width={640}
                    height={420}
                    fetchPriority="high"
                    onError={() => setImageFailed(true)}
                  />
                </button>
              ) : (
                <p className="muted" role="status">กำลังเตรียมสิทธิ์เปิดรูป…</p>
              )}
            </div>
          )}
          <div className="picture-gallery" role="group" aria-label="รูปทั้งหมดของงาน">
            {pictures.map((photo, index) => (
              <button
                type="button"
                key={photo.id}
                className="picture-choice"
                aria-pressed={currentPicture?.id === photo.id}
                aria-label={`ดูรูปที่ ${index + 1} · ${pictureLabels(photo).join(' · ')}`}
                onClick={() => { setImageFailed(false); setImageRetry(0); setImage(photo.id); }}
              >
                {mediaReady && (
                  <img src={fibreMediaUrl(detail.job.id, photo.id)} alt="" width={160} height={120} loading="lazy" decoding="async" />
                )}
                <span>{index + 1}. {pictureLabels(photo)[0]}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="empty"><ImageIcon size={26} aria-hidden="true" /><strong>ช่างยังไม่ได้ส่งรูป</strong></div>
      )}
    </section>
  ) : null;

  const monthPicker = scope && years.length > 0 && (
    <div className="period-picker">
      <label className="field">
        <span>ปี พ.ศ.</span>
        <select value={scope.year} disabled={Boolean(busy)} onChange={(event) => selectScope({ year: Number(event.target.value), period: null })}>
          {years.map((year) => <option key={year} value={year}>{buddhistYear(year)}</option>)}
        </select>
      </label>
      <nav className="month-tabs" aria-label="เดือนของชุดข้อมูล">
        <button
          type="button"
          className="month-tab"
          aria-pressed={!scope.period}
          disabled={Boolean(busy)}
          onClick={() => selectScope({ year: scope.year, period: null })}
        >
          ทุกเดือน
        </button>
        {months.map((period) => (
          <button
            key={period}
            type="button"
            className="month-tab"
            title={fullMonthLabel(period)}
            aria-pressed={scope.period === period}
            disabled={Boolean(busy)}
            onClick={() => selectScope({ year: scope.year, period })}
          >
            {monthLabel(period)}
            {period === receivingPeriod && <span title="เดือนที่รับงานใหม่" className="month-active-mark" />}
          </button>
        ))}
      </nav>
    </div>
  );

  const filePicker = (
    <label className="field">
      <span>เลือกไฟล์ Excel</span>
      <select value={selectedBatch} disabled={Boolean(busy)} onChange={(event) => setSelectedBatch(event.target.value)}>
        {monthBatches.map((batch) => (
          <option key={batch.id} value={batch.id}>{batch.name} · {batch.rowCount} แถว</option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="flex h-dvh font-sans overflow-hidden bg-[#f2f6ed] dark:bg-slate-900">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} activeKey="fibre_closeout" />

      <div className="flex-1 flex flex-col min-w-0 md:ml-[var(--sidebar-width)] transition-[margin] duration-300 ease-out overflow-hidden">
        {/* Top Header Bar */}
        <header
          className="sticky top-0 z-30 flex items-center gap-3 px-4 h-14 bg-white dark:bg-slate-800 border-b border-[#E5E7EB] dark:border-slate-700 shrink-0"
          style={{ boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}
        >
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="md:hidden flex flex-col items-center justify-center gap-[5px] w-10 h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#F3F4F6] transition-colors active:scale-95"
            aria-label="เปิดเมนู"
          >
            <span className="block w-[16px] h-[2px] rounded-full bg-[#374151]" />
            <span className="block w-[16px] h-[2px] rounded-full bg-[#374151]" />
            <span className="block w-[16px] h-[2px] rounded-full bg-[#374151]" />
          </button>
          <div className="flex-1 min-w-0">
            <span className="text-[#1F2937] dark:text-slate-100 font-bold text-base truncate block">
              ปิดงานติดตั้ง (Fibre Closeout)
            </span>
          </div>
          <ThemeToggle />
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="fibre-scope fibre-admin-theme">
            <main className="admin-layout workspace">
              <aside className="workspace-rail">
                <span className="workspace-menu-title">จัดการงานติดตั้ง</span>
                <nav className="workspace-nav" aria-label="เมนูหน้าตรวจงาน">
                  {menu.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-current={view === id ? 'page' : undefined}
                      disabled={Boolean(busy)}
                      onClick={() => navigate(id)}
                    >
                      <Icon size={18} aria-hidden="true" />
                      <span>{label}</span>
                    </button>
                  ))}
                </nav>
              </aside>

              <div className="workspace-page">
                <Messages {...message} />

                {view === 'settings' && (
                  <>
                    <div className="page-heading">
                      <div>
                        <h1>ตั้งค่าระบบ</h1>
                        <p>จัดการกลุ่ม LINE ที่เก็บข้อมูล และการตรวจรูปของทีม</p>
                      </div>
                    </div>
                    <SystemSettingsPanel />
                  </>
                )}

                {view === 'files' && (
                  <>
                    <div className="page-heading">
                      <div>
                        <h1>เพิ่มไฟล์ Excel</h1>
                        <p>เว็บจะจัดไฟล์ไว้ตามเดือนและปีให้</p>
                      </div>
                    </div>
                    <section className="panel batch-panel">
                      <form className="batch-controls" onSubmit={importExcel}>
                        <label className="button secondary file-button">
                          <FolderOpen size={18} aria-hidden="true" />เลือกไฟล์ .xlsx
                          <input
                            ref={fileInput}
                            type="file"
                            accept=".xlsx"
                            disabled={Boolean(busy) || loadingSheets}
                            onChange={(event) => void pickExcelFile(event.target.files?.[0] ?? null)}
                          />
                        </label>
                        {file && <span className="file-name" title={file.name}>{file.name}</span>}
                        {loadingSheets && <span className="muted">กำลังอ่านรายชื่อแท็บ…</span>}
                        {availableSheets.length > 0 ? (
                          <label className="field">
                            <span>เลือกแท็บ Excel</span>
                            <select
                              required
                              value={sheet}
                              disabled={Boolean(busy)}
                              onChange={(event) => {
                                setSheet(event.target.value);
                                setMergePreview(null);
                                setSelectedConflicts([]);
                                setColumnMapPreview(null);
                              }}
                            >
                              <option value="">-- เลือกแท็บ --</option>
                              {availableSheets.map((item) => (
                                <option key={item.name} value={item.name}>
                                  {item.name}{item.valid ? '' : ' (ใช้ AI จับคู่คอลัมน์)'}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : showSheet && (
                          <input
                            className="sheet-name"
                            placeholder="ชื่อแท็บ…"
                            aria-label="ชื่อแท็บ Excel"
                            value={sheet}
                            onChange={(event) => setSheet(event.target.value)}
                          />
                        )}
                        <label className="field">
                          <span>บันทึกเข้าเดือน {showManualPeriod ? '(จำเป็น)' : '(เว้นว่าง = อ่านจากไฟล์)'}</span>
                          <input
                            type="month"
                            required={showManualPeriod}
                            aria-label="เดือนของไฟล์"
                            value={manualPeriod}
                            onChange={(event) => {
                              setManualPeriod(event.target.value);
                              setMergePreview(null);
                              setSelectedConflicts([]);
                            }}
                          />
                        </label>
                        <button
                          type="submit"
                          className="button primary"
                          disabled={!file || Boolean(busy) || loadingSheets || (availableSheets.length > 0 && !sheet)}
                        >
                          <UploadCloud size={18} aria-hidden="true" />
                          {busy === 'import' ? 'กำลังเพิ่มไฟล์…' : busy === 'map-columns' ? 'AI กำลังตรวจคอลัมน์…' : 'เพิ่มไฟล์นี้'}
                        </button>
                        {file && sheet && (
                          <button
                            type="button"
                            className="button secondary"
                            disabled={Boolean(busy) || loadingSheets}
                            onClick={() => void analyzeColumnsWithAi()}
                          >
                            <Bot size={17} aria-hidden="true" />
                            {busy === 'map-columns' ? 'กำลังให้ AI ตรวจ…' : 'ให้ AI ช่วยตรวจคอลัมน์'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="button secondary small"
                          disabled={Boolean(busy)}
                          onClick={() => void exportFile({ testWorkbook: true })}
                        >
                          ดาวน์โหลดไฟล์ทดสอบ
                        </button>
                      </form>
                    </section>

                    {columnMapPreview && (
                      <section className="panel batch-panel workspace-stack merge-preview" aria-label="พรีวิวการจับคู่คอลัมน์">
                        <div className="section-heading">
                          <span className="section-icon"><Bot size={20} aria-hidden="true" /></span>
                          <div>
                            <h2>ตรวจการจับคู่คอลัมน์ · แท็บ {columnMapPreview.sheet}</h2>
                            <p>
                              {columnMapPreview.usedAi
                                ? 'Gemini AI วิเคราะห์จากหัวคอลัมน์และตัวอย่างข้อมูลให้แล้ว สามารถปรับแก้ก่อนนำเข้าได้'
                                : 'ระบบจับคู่หัวคอลัมน์เบื้องต้นให้แล้ว สามารถปรับแก้ก่อนนำเข้าได้'}
                            </p>
                          </div>
                        </div>
                        {columnMapPreview.notes?.length > 0 && (
                          <div className="merge-conflicts">
                            {columnMapPreview.notes.map((note, idx) => <p key={idx} className="muted">• {note}</p>)}
                          </div>
                        )}
                        <div className="table-scroll">
                          <table className="jobs-table" role="table">
                            <thead>
                              <tr>
                                <th>ช่องข้อมูลในระบบ</th>
                                <th>คอลัมน์ในไฟล์</th>
                                <th>ตัวอย่างข้อมูล</th>
                              </tr>
                            </thead>
                            <tbody>
                              {KEY_MAP_COLUMNS.map((targetCol) => {
                                const targetIdx = HEADERS.findIndex((_, i) => columnName(i + 1) === targetCol);
                                const mappedCol = columnMapPreview.mapping[targetCol] ?? '';
                                const src = columnMapPreview.sourceColumns.find((c) => c.col === mappedCol);
                                return (
                                  <tr key={targetCol}>
                                    <td><b>{columnLabel(targetCol, HEADERS[targetIdx] ?? targetCol)}</b></td>
                                    <td>
                                      <select
                                        aria-label={`เลือกคอลัมน์สำหรับ ${columnLabel(targetCol, HEADERS[targetIdx] ?? targetCol)}`}
                                        value={mappedCol}
                                        onChange={(event) => {
                                          const nextCol = event.target.value;
                                          setColumnMapPreview((current) => {
                                            if (!current) return null;
                                            const nextMap = { ...current.mapping };
                                            if (nextCol) nextMap[targetCol] = nextCol;
                                            else delete nextMap[targetCol];
                                            return { ...current, mapping: nextMap };
                                          });
                                        }}
                                      >
                                        <option value="">-- ไม่มีในไฟล์ --</option>
                                        {columnMapPreview.sourceColumns.map((c) => (
                                          <option key={c.col} value={c.col}>{c.col}: {c.header || '(ไม่มีหัวคอลัมน์)'}</option>
                                        ))}
                                      </select>
                                    </td>
                                    <td className="muted">{src?.samples?.slice(0, 2).join(' · ') || '—'}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <div className="batch-controls">
                          <button type="button" className="button primary" disabled={Boolean(busy)} onClick={() => void importExcel()}>
                            <UploadCloud size={18} aria-hidden="true" />
                            {busy === 'import' ? 'กำลังนำเข้า…' : 'ยืนยันการจับคู่นี้และนำเข้า'}
                          </button>
                          <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => setColumnMapPreview(null)}>
                            ยกเลิก
                          </button>
                        </div>
                      </section>
                    )}

                    {mergePreview && (
                      <section className="panel batch-panel workspace-stack merge-preview" aria-label="พรีวิวการอัปเดตข้อมูล">
                        <div className="section-heading">
                          <span className="section-icon"><FileSpreadsheet size={20} aria-hidden="true" /></span>
                          <div>
                            <h2>พรีวิวอัปเดตเดือน {fullMonthLabel(mergePreview.period)} {buddhistYear(periodYear(mergePreview.period))}</h2>
                            <p>แถวเดิมจะอัปเดตเฉพาะหมายเหตุและอุปกรณ์ส่งคืนที่เปลี่ยน ไม่เขียนทับรูป ผล AI หรือผลตรวจเดิม</p>
                          </div>
                        </div>
                        <div className="merge-summary">
                          <span className="status reviewed">เพิ่มใหม่ {mergePreview.add.length} แถว</span>
                          <span className="status submitted">อัปเดตหมายเหตุ/อุปกรณ์ส่งคืน {mergePreview.update.length} แถว</span>
                          <span className="status">ข้ามแถวเดิม {mergePreview.skipped.length} แถว</span>
                          <span className="status pending_match">เลขซ้ำ/ขัดกัน {mergePreview.conflict.length} แถว</span>
                        </div>
                        {mergePreview.update.length > 0 && (
                          <div className="merge-conflicts">
                            <p className="muted">รายการที่จะอัปเดตหมายเหตุ / อุปกรณ์ส่งคืน ({mergePreview.update.length} แถว):</p>
                            {mergePreview.update.slice(0, 20).map((item) => (
                              <div key={item.existingRowId} className="merge-conflict-row">
                                <span>
                                  <b>{item.accessNumber}</b> · {item.orderNo || '—'}
                                  {item.oldRemark !== item.newRemark ? ` · หมายเหตุ: "${item.oldRemark || 'ว่าง'}" → "${item.newRemark || 'ว่าง'}"` : ''}
                                  {item.oldReturned !== item.newReturned ? ` · อุปกรณ์ส่งคืน: "${item.oldReturned || 'ว่าง'}" → "${item.newReturned || 'ว่าง'}"` : ''}
                                </span>
                              </div>
                            ))}
                            {mergePreview.update.length > 20 && <p className="muted">และอีก {mergePreview.update.length - 20} แถว</p>}
                          </div>
                        )}
                        {mergePreview.conflict.length > 0 && (
                          <div className="merge-conflicts">
                            <p className="muted">ติ๊กเลือกเฉพาะแถวที่ต้องการเพิ่มเป็นงานใหม่:</p>
                            {mergePreview.conflict.map((row) => (
                              <label key={row.row} className="checkbox merge-conflict-row">
                                <input
                                  type="checkbox"
                                  checked={selectedConflicts.includes(row.row)}
                                  onChange={(event) =>
                                    setSelectedConflicts((list) =>
                                      event.target.checked ? [...list, row.row] : list.filter((item) => item !== row.row)
                                    )
                                  }
                                />
                                <span>แถว {row.row}: <b>{row.accessNumber}</b> · Order {row.orderNo || '—'} · {row.orderType || '—'} ({row.reason})</span>
                              </label>
                            ))}
                          </div>
                        )}
                        <div className="batch-controls">
                          <button
                            type="button"
                            className="button primary"
                            disabled={Boolean(busy) || (mergePreview.add.length + selectedConflicts.length + mergePreview.update.length === 0)}
                            onClick={() => void confirmMergeImport()}
                          >
                            <UploadCloud size={18} aria-hidden="true" />
                            {busy === 'import' ? 'กำลังอัปเดตข้อมูล…' : (() => {
                              const added = mergePreview.add.length + selectedConflicts.length;
                              const updated = mergePreview.update.length;
                              if (added && updated) return `ยืนยันเพิ่ม ${added} แถว และอัปเดต ${updated} แถว`;
                              if (updated) return `ยืนยันอัปเดต ${updated} แถว`;
                              return `ยืนยันเพิ่ม ${added} แถวใหม่`;
                            })()}
                          </button>
                          <button
                            type="button"
                            className="button secondary"
                            disabled={Boolean(busy)}
                            onClick={() => { setMergePreview(null); setSelectedConflicts([]); }}
                          >
                            ยกเลิก
                          </button>
                        </div>
                      </section>
                    )}

                    {scope && (
                      <section className="panel batch-panel workspace-stack">
                        <div className="section-heading">
                          <span className="section-icon"><FileSpreadsheet size={20} aria-hidden="true" /></span>
                          <div>
                            <h2>ไฟล์ที่เพิ่มแล้ว</h2>
                            {receivingPeriod && <p>รับงานใหม่เข้า {fullMonthLabel(receivingPeriod)} {buddhistYear(periodYear(receivingPeriod))}</p>}
                          </div>
                        </div>
                        {monthPicker}
                        <div className="batch-list">
                          {monthBatches.map((batch) => (
                            <div key={batch.id} className="batch-list-row">
                              <div className="batch-list-info">
                                <strong>{batch.name}</strong>
                                <span className="muted">
                                  แท็บ {batch.sheet} · {batch.rowCount} แถว{batch.period === receivingPeriod ? ' · เดือนรับงานปัจจุบัน' : ''}
                                </span>
                              </div>
                              <div className="batch-list-actions">
                                <button
                                  type="button"
                                  className="button secondary small"
                                  disabled={Boolean(busy)}
                                  onClick={() => void exportFile({ batchId: batch.id, period: batch.period })}
                                >
                                  <ArrowDownToLine size={15} aria-hidden="true" />ดาวน์โหลด
                                </button>
                                <button
                                  type="button"
                                  className="button danger-soft small"
                                  disabled={Boolean(busy)}
                                  onClick={() => void removeBatch(batch)}
                                >
                                  <Trash2 size={15} aria-hidden="true" />
                                  {busy === 'delete-batch' ? 'กำลังลบ…' : 'ลบไฟล์'}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                        {selected?.period !== receivingPeriod && (
                          <div className="batch-current">
                            {filePicker}
                            <button type="button" className="button secondary" disabled={Boolean(busy) || !selected} onClick={() => void activate()}>
                              รับงานเข้าเดือนนี้
                            </button>
                          </div>
                        )}
                      </section>
                    )}
                  </>
                )}

                {view === 'exports' && (
                  <>
                    <div className="page-heading">
                      <div>
                        <h1>ดาวน์โหลดรายงาน</h1>
                        <p>เลือกเดือนที่ต้องการดาวน์โหลด (ออกเฉพาะแท็บของเดือนนั้น) หรือดาวน์โหลดรวมทั้งปี</p>
                      </div>
                    </div>
                    <section className="panel batch-panel">
                      {scope ? (
                        <>
                          {monthPicker}
                          <div className="batch-current">
                            <button
                              type="button"
                              className="button primary"
                              disabled={Boolean(busy) || !(scope.period ?? months[months.length - 1])}
                              onClick={() => void exportFile({ month: scope.period ?? months[months.length - 1] })}
                            >
                              <ArrowDownToLine size={18} aria-hidden="true" />
                              ดาวน์โหลด {(scope.period ?? months[months.length - 1]) ? `${monthlyTitle(scope.period ?? months[months.length - 1])}.xlsx` : 'เดือนที่เลือก'}
                            </button>
                            <span className="muted">เฉพาะแท็บของเดือนที่เลือก</span>
                          </div>
                          {months.length > 1 && (
                            <div className="report-year-action">
                              <button
                                type="button"
                                className="button secondary"
                                disabled={Boolean(busy)}
                                onClick={() => void exportFile({ year: scope.year })}
                              >
                                <ArrowDownToLine size={18} aria-hidden="true" />ดาวน์โหลดทั้งปี
                              </button>
                              <span className="muted">ปี {buddhistYear(scope.year)} รวม {months.length} เดือนในไฟล์เดียว</span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="empty">
                          <FileSpreadsheet size={26} aria-hidden="true" />
                          <strong>ยังไม่มีไฟล์ให้ดาวน์โหลด</strong>
                          <button type="button" className="button secondary" onClick={() => navigate('files')}>
                            ไปหน้าเพิ่มไฟล์ Excel
                          </button>
                        </div>
                      )}
                    </section>
                  </>
                )}

                {view === 'jobs' && !anyDetailOpen && (
                  <>
                    <section className="panel jobs-overview" aria-labelledby="job-list-title">
                      <div className="page-heading">
                        <div>
                          <h1 id="job-list-title">รายการงาน</h1>
                          <p>แสดงงานที่ช่างส่งแบบเรียลไทม์ ค้นหาเลข NON และเปิดดูรูปได้ทันที</p>
                        </div>
                        <div className="admin-live-controls">
                          <button
                            type="button"
                            className={`live-pill${autoRefresh ? ' active' : ''}`}
                            aria-pressed={autoRefresh}
                            onClick={() => setAutoRefresh((value) => !value)}
                          >
                            <span className="live-dot" aria-hidden="true" />
                            {autoRefresh ? 'เรียลไทม์' : 'หยุดอัตโนมัติ'}
                            {lastUpdated && <small> · {lastUpdated}</small>}
                          </button>
                          <button type="button" className="button secondary" onClick={() => navigate('files')}>
                            <FileSpreadsheet size={16} aria-hidden="true" />เพิ่มไฟล์ Excel
                          </button>
                          <button
                            type="button"
                            className="button secondary"
                            disabled={refreshing}
                            onClick={() => { message.clear(); void refresh().catch(message.fail); }}
                          >
                            <RefreshCw size={16} aria-hidden="true" />
                            {refreshing ? 'กำลังโหลด…' : 'อัปเดตรายการ'}
                          </button>
                        </div>
                      </div>
                      <div className="jobs-search">
                        <label className="search">
                          <Search size={20} aria-hidden="true" />
                          <input
                            type="search"
                            name="q"
                            autoComplete="off"
                            spellCheck={false}
                            aria-label="ค้นหาเลข NON เลขงาน ชื่อลูกค้า หรือชื่อช่าง"
                            placeholder="ค้นหาเลข NON (880/888), Order No., ชื่อลูกค้า หรือชื่อช่าง…"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                          />
                        </label>
                        {(query || targetYmd) && <span className="search-scope">ค้นหาทุกเดือน</span>}
                      </div>
                      <div className="admin-date-filters" role="group" aria-label="กรองตามเวลานัด">
                        {[['', 'ทุกวัน'], [bangkokToday(0), 'วันนี้'], [bangkokToday(-1), 'เมื่อวาน']].map(([value, label]) => (
                          <button
                            key={label}
                            type="button"
                            className={`date-pill${dateFilter === value ? ' active' : ''}`}
                            aria-pressed={dateFilter === value}
                            onClick={() => setDateFilter(value)}
                          >
                            {label}
                          </button>
                        ))}
                        <input
                          type="date"
                          aria-label="กรองตามเวลานัดจาก Excel"
                          title="กรองตามเวลานัดจาก Excel"
                          className="date-pill"
                          value={dateFilter}
                          onChange={(event) => setDateFilter(event.target.value)}
                        />
                        {needsReviewJobs.length > 0 && (
                          <button
                            type="button"
                            className={`date-pill${status === 'needs_review' ? ' active' : ''}`}
                            aria-pressed={status === 'needs_review'}
                            onClick={() => setStatus((value) => (value === 'needs_review' ? 'all' : 'needs_review'))}
                          >
                            <AlertTriangle size={14} aria-hidden="true" /> AI เตือนตรวจสอบ ({needsReviewJobs.length})
                          </button>
                        )}
                      </div>
                      {monthPicker && <div className="period-bar">{monthPicker}</div>}
                    </section>

                    <div className="metrics" role="group" aria-label="กรองตามสถานะ">
                      <button
                        type="button"
                        className="metric"
                        onClick={() => setStatus((value) => (value === 'waiting_review' ? 'all' : 'waiting_review'))}
                        aria-pressed={status === 'waiting_review'}
                      >
                        <span className="metric-icon"><ClipboardCheck size={19} aria-hidden="true" /></span>
                        <span className="metric-label">รอตรวจ</span>
                        <strong>{loaded ? waitingReviewJobs.length : '—'}</strong>
                      </button>
                      <button
                        type="button"
                        className="metric green"
                        onClick={() => setStatus((value) => (value === 'closed' ? 'all' : 'closed'))}
                        aria-pressed={status === 'closed'}
                      >
                        <span className="metric-icon"><CircleCheck size={19} aria-hidden="true" /></span>
                        <span className="metric-label">ตรวจแล้ว / ปิดงานแล้ว</span>
                        <strong>{loaded ? reviewedOnTime.length + excelClosedOnTime.length : '—'}</strong>
                      </button>
                      <button
                        type="button"
                        className="metric rose"
                        onClick={() => setStatus((value) => (value === 'late' ? 'all' : 'late'))}
                        aria-pressed={status === 'late'}
                      >
                        <span className="metric-icon"><Clock size={19} aria-hidden="true" /></span>
                        <span className="metric-label">ปิดงาน(ล่าช้า)</span>
                        <strong>{loaded ? webClosedLate.length + excelClosedLate.length : '—'}</strong>
                      </button>
                      <button
                        type="button"
                        className="metric amber"
                        onClick={() => setStatus((value) => (value === 'unclosed' ? 'all' : 'unclosed'))}
                        aria-pressed={status === 'unclosed'}
                      >
                        <span className="metric-icon"><Clock size={19} aria-hidden="true" /></span>
                        <span className="metric-label">ยังไม่ปิดงาน</span>
                        <strong>{loaded ? scopedUnclosed.length : '—'}</strong>
                      </button>
                      <button
                        type="button"
                        className="metric orange"
                        onClick={() => setStatus((value) => (value === 'pending_match' ? 'all' : 'pending_match'))}
                        aria-pressed={status === 'pending_match'}
                      >
                        <span className="metric-icon"><Link2 size={19} aria-hidden="true" /></span>
                        <span className="metric-label">ไม่พบงานในระบบ</span>
                        <strong>{loaded ? pendingMatchJobs.length : '—'}</strong>
                      </button>
                    </div>

                    {loaded && unclosedByTech.length > 0 && (
                      <section className="panel unclosed-summary" aria-label="สรุปช่างที่ยังไม่ปิดงาน">
                        <div className="unclosed-summary-head">
                          <strong>ช่างที่ยังไม่ปิดงาน ({scopedUnclosed.length} งาน)</strong>
                          <span className="muted">กดชื่อช่างเพื่อดูรายการที่ค้าง</span>
                        </div>
                        <div className="unclosed-tech-list">
                          {unclosedByTech.map(([team, count]) => (
                            <button
                              key={team}
                              type="button"
                              className={`tech-unclosed-chip${status === 'unclosed' && selectedTechTeam === team ? ' active' : ''}`}
                              onClick={() => {
                                if (status === 'unclosed' && selectedTechTeam === team) {
                                  setSelectedTechTeam('');
                                } else {
                                  setStatus('unclosed');
                                  setSelectedTechTeam(team);
                                }
                              }}
                            >
                              <span>{team}</span>
                              <b>{count}</b>
                            </button>
                          ))}
                        </div>
                      </section>
                    )}

                    <section className="panel queue-panel">
                      <div className="queue-heading">
                        <h2 aria-live="polite">
                          {status === 'waiting_review' ? 'รอตรวจ'
                            : status === 'needs_review' ? 'รอตรวจ · AI เตือน'
                            : status === 'unclosed' ? 'ยังไม่ปิดงาน'
                            : status === 'closed' ? 'ตรวจแล้ว / ปิดงานแล้ว'
                            : status === 'late' ? 'ปิดงาน(ล่าช้า)'
                            : status === 'pending_match' ? 'ไม่พบงานในระบบ'
                            : 'รายการงานทั้งหมด'}
                          {selectedTechTeam ? ` · ${selectedTechTeam}` : ''}{' '}
                          {loaded && <span>{unifiedRows.length} งาน</span>}
                        </h2>
                        <div className="queue-controls">
                          {(query || status !== 'all' || dateFilter || selectedTechTeam) && (
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() => { setSearch(''); setStatus('all'); setDateFilter(''); setSelectedTechTeam(''); }}
                            >
                              ล้างตัวกรอง
                            </button>
                          )}
                          {allTechTeams.length > 0 && (
                            <label className="select-icon">
                              <ListFilter size={16} aria-hidden="true" />
                              <select aria-label="ทีมช่าง" value={selectedTechTeam} onChange={(event) => setSelectedTechTeam(event.target.value)}>
                                <option value="">ทุกทีมช่าง</option>
                                {allTechTeams.map((team) => <option key={team} value={team}>{team}</option>)}
                              </select>
                            </label>
                          )}
                          <label className="select-icon">
                            <ListFilter size={16} aria-hidden="true" />
                            <select aria-label="สถานะงาน" value={status} onChange={(event) => setStatus(event.target.value)}>
                              <option value="all">ทุกสถานะ</option>
                              <option value="waiting_review">รอตรวจ</option>
                              <option value="needs_review">รอตรวจ · AI เตือน</option>
                              <option value="closed">ตรวจแล้ว / ปิดงานแล้ว</option>
                              <option value="late">ปิดงาน(ล่าช้า)</option>
                              <option value="unclosed">ยังไม่ปิดงาน</option>
                              <option value="pending_match">ไม่พบงานในระบบ</option>
                            </select>
                          </label>
                        </div>
                      </div>
                      {unifiedRows.length ? (
                        <div className="table-scroll">
                          <table className="jobs-table" role="table">
                            <thead role="rowgroup">
                              <tr role="row">
                                {['เลข NON', 'Order.No', 'ลูกค้า', 'ทีมช่าง', 'ผู้ปิดงาน', 'สถานะ', 'เวลานัด', 'หมายเหตุ', 'อุปกรณ์ส่งคืน', 'รูป'].map((label) => (
                                  <th key={label} scope="col" role="columnheader">{label}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody role="rowgroup">
                              {unifiedRows.map((item) => (
                                <tr
                                  key={item.key}
                                  role="row"
                                  className={(item.jobId && detail?.job?.id === item.jobId) || (item.rowId && rowDetail?.row?.id === item.rowId) ? 'selected' : ''}
                                >
                                  <td role="cell" data-label="เลข NON" className="non-code-cell">
                                    <button
                                      type="button"
                                      className="identifier"
                                      aria-label={`เปิดงาน ${item.nonCodes[0] || item.nonLabel || item.orderNo}`}
                                      onClick={() => void (item.jobId ? openDetail(item.jobId) : item.rowId ? openRowDetail(item.rowId) : undefined)}
                                    >
                                      {item.nonLabel}
                                      <ChevronRight size={15} aria-hidden="true" />
                                    </button>
                                  </td>
                                  <td role="cell" data-label="Order.No">{item.orderNo || '—'}</td>
                                  <td role="cell" data-label="ลูกค้า">{item.customer || '—'}</td>
                                  <td role="cell" data-label="ทีมช่าง">{item.techTeam || '—'}</td>
                                  <td role="cell" data-label="ผู้ปิดงาน">{item.ownerName || '—'}</td>
                                  <td role="cell" data-label="สถานะ"><span className={`status ${item.statusClass}`}>{item.statusLabel}</span></td>
                                  <td role="cell" data-label="เวลานัด">{formatAppointment(item.appointment)}</td>
                                  <td role="cell" data-label="หมายเหตุ">{item.remark || '—'}</td>
                                  <td role="cell" data-label="อุปกรณ์ส่งคืน" className="multiline-cell">{item.returnedEquipment || '—'}</td>
                                  <td role="cell" data-label="รูป">{item.evidenceCount ?? '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="empty">
                          {status === 'unclosed' ? (
                            <>
                              <CircleCheck size={26} aria-hidden="true" />
                              <strong>ปิดงานครบแล้ว</strong>
                              <p>ไม่พบงานค้างในเงื่อนไขที่เลือก</p>
                            </>
                          ) : (
                            <>
                              <ClipboardCheck size={26} aria-hidden="true" />
                              <strong>
                                {!loaded
                                  ? message.error ? 'โหลดรายการงานไม่สำเร็จ' : 'กำลังโหลดรายการงาน…'
                                  : query || status !== 'all' || dateFilter || selectedTechTeam
                                    ? 'ไม่เจองานที่ค้นหา'
                                    : 'ยังไม่มีงานในรายการนี้'}
                              </strong>
                              {!loaded && message.error && (
                                <button
                                  type="button"
                                  className="button secondary small"
                                  onClick={() => { message.clear(); void refresh().catch(message.fail); }}
                                >
                                  ลองโหลดใหม่
                                </button>
                              )}
                              {loaded && !query && status === 'all' && !dateFilter && !selectedTechTeam && (
                                <p>นำเข้าไฟล์ Excel หรือเมื่อช่างส่งงาน รายการจะขึ้นที่นี่</p>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </section>
                  </>
                )}

                {rowOpen && rowDetail && (
                  <section className="detail-anchor" ref={detailAnchor} tabIndex={-1} aria-label="รายละเอียดงาน">
                    <div className="batch-controls" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                      <button type="button" className="back-link inline-back" style={{ marginBottom: 0 }} onClick={closeDetail} disabled={Boolean(busy)}>
                        <ArrowLeft size={16} aria-hidden="true" />กลับไปรายการงาน
                      </button>
                      <button type="button" className="button danger-soft small" disabled={Boolean(busy)} onClick={() => void removeCurrentRow()}>
                        <Trash2 size={15} aria-hidden="true" />{busy === 'delete-row' ? 'กำลังลบ…' : 'ลบงานนี้'}
                      </button>
                    </div>
                    <div className="page-heading compact">
                      <div>
                        <h1>{rowDetail.row.accessNumber || rowDetail.row.orderNo || 'รายละเอียดงาน'}</h1>
                        <p>
                          {rowDetail.row.orderNo ? `Order.No ${rowDetail.row.orderNo}` : ''}
                          {rowDetail.row.cells[4] ? ` · ${String(rowDetail.row.cells[4]).trim()}` : ''}
                        </p>
                        {rowDetail.row.cells[1] !== null && rowDetail.row.cells[1] !== '' && (
                          <p>เวลานัด <b>{formatAppointment(rowDetail.row.cells[1])}</b></p>
                        )}
                        {rowDetail.row.cells[23] && <p>ทีมช่าง <b>{String(rowDetail.row.cells[23]).trim()}</b></p>}
                        {rowDetail.row.cells[43] && <p>หมายเหตุ <b>{String(rowDetail.row.cells[43]).trim()}</b></p>}
                        {rowDetail.row.cells[44] && <p>อุปกรณ์ส่งคืน <b>{String(rowDetail.row.cells[44]).trim()}</b></p>}
                      </div>
                      <span className={`status ${rowDetail.closedInExcel ? (rowDetail.late ? 'late' : 'closed') : 'unclosed'}`}>
                        {rowDetail.closedInExcel ? (rowDetail.late ? 'ปิดงาน(ล่าช้า)' : 'ปิดงานแล้ว') : 'ยังไม่ปิดงาน'}
                      </span>
                    </div>
                    <div className="detail-grid">
                      <section className="panel detail-panel">
                        <div className="section-heading">
                          <span className="section-icon"><ClipboardCheck size={19} aria-hidden="true" /></span>
                          <h2>เลข S/N อุปกรณ์</h2>
                        </div>
                        <dl className="source-values">
                          {EQUIPMENT_FIELDS.map((field) => {
                            const raw = rowDetail.row.cells[field.index];
                            const text = raw === null || raw === undefined || String(raw).trim() === '' ? '—' : String(raw).trim();
                            return <div key={field.col}><dt>{field.label}</dt><dd className="multiline-cell">{text}</dd></div>;
                          })}
                        </dl>
                      </section>
                      <section className="panel detail-panel">
                        <div className="section-heading">
                          <span className="section-icon"><FileSpreadsheet size={19} aria-hidden="true" /></span>
                          <h2>รายละเอียดงาน</h2>
                        </div>
                        <dl className="source-values">
                          {resolveDisplayEntries(rowDetail.row.cells, rowDetail.headers).map(({ index, label, value }) => (
                            <div key={index}>
                              <dt>{label}</dt>
                              <dd className={index === 44 ? 'multiline-cell' : undefined}>
                                {index === 1 ? formatAppointment(value) : formatDate(value)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </section>
                    </div>
                  </section>
                )}

                {jobOpen && detail && (
                  <section className="detail-anchor" ref={detailAnchor} tabIndex={-1} aria-label="รายละเอียดงาน">
                    <div className="batch-controls" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                      <button type="button" className="back-link inline-back" style={{ marginBottom: 0 }} onClick={closeDetail} disabled={Boolean(busy)}>
                        <ArrowLeft size={16} aria-hidden="true" />กลับไปรายการงาน
                      </button>
                      <div className="admin-queue-nav">
                        {currentQueueIndex >= 0 && (
                          <>
                            <button
                              type="button"
                              className="button secondary small"
                              disabled={Boolean(busy) || currentQueueIndex <= 0}
                              onClick={() => void openDetail(jobIdsInQueue[currentQueueIndex - 1], true, true)}
                            >
                              <ChevronLeft size={15} aria-hidden="true" />งานก่อนหน้า
                            </button>
                            <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                              {currentQueueIndex + 1} / {jobIdsInQueue.length}
                            </span>
                            <button
                              type="button"
                              className="button secondary small"
                              disabled={Boolean(busy) || currentQueueIndex >= jobIdsInQueue.length - 1}
                              onClick={() => void openDetail(jobIdsInQueue[currentQueueIndex + 1], true, true)}
                            >
                              งานถัดไป<ChevronRight size={15} aria-hidden="true" />
                            </button>
                          </>
                        )}
                        <button type="button" className="button danger-soft small" disabled={Boolean(busy)} onClick={() => void removeCurrentJob()}>
                          <Trash2 size={15} aria-hidden="true" />{busy === 'delete-job' ? 'กำลังลบ…' : 'ลบงานนี้'}
                        </button>
                      </div>
                    </div>
                    <div className="page-heading compact">
                      <div>
                        <h1>{detail.job.fields?.orderNo || detail.row?.orderNo || detail.job.fields?.accessNumber || 'ข้อมูลปิดงาน'}</h1>
                        {(detail.job.fields?.accessNumber || detail.nonCodes?.length > 0 || detail.job.fields?.ttNo) && (
                          <p className="job-non-codes">
                            {(detail.job.fields?.accessNumber || detail.nonCodes?.length > 0)
                              ? `เลข NON ${detail.job.fields?.accessNumber || detail.nonCodes[0]}`
                              : ''}
                            {detail.job.fields?.ttNo
                              ? `${(detail.job.fields?.accessNumber || detail.nonCodes?.length > 0) ? ' · ' : ''}TT No. ${detail.job.fields.ttNo}`
                              : ''}
                          </p>
                        )}
                        {detail.row?.cells[23] && <p>ทีมช่าง <b>{String(detail.row.cells[23]).trim()}</b></p>}
                        {detail.row?.cells[43] && <p>หมายเหตุ <b>{String(detail.row.cells[43]).trim()}</b></p>}
                        {detail.row?.cells[44] && <p>อุปกรณ์ส่งคืน <b>{String(detail.row.cells[44]).trim()}</b></p>}
                        {detail.job.ownerName && <p>ผู้ปิดงาน <b>{detail.job.ownerName}</b></p>}
                      </div>
                      <div className="admin-detail-head-actions">
                        {(() => {
                          const unified = deriveJobStatus(detail.job, detail.gemini);
                          return (
                            <span className={`status ${detail.job.state === 'pending_match' ? 'pending_match' : detail.late ? 'late' : 'closed'} status-${unified.toLowerCase()}`}>
                              {JOB_STATUS_LABELS[unified]}{detail.late ? ' · ล่าช้า' : ''}
                            </span>
                          );
                        })()}
                        {detail.job.state !== 'draft' && (
                          <button type="button" className="button danger-soft small" disabled={Boolean(busy)} onClick={openRejectModal}>
                            ตีกลับให้ช่างแก้ไข
                          </button>
                        )}
                      </div>
                    </div>

                    {detail.duplicateOrderJobs?.length > 0 && (
                      <div className="banner error" role="alert">
                        <strong>พบงานซ้ำ! เลข Order No. {detail.job.fields?.orderNo} มีซ้ำในระบบ {detail.duplicateOrderJobs.length} รายการอื่น</strong>
                        {' '}— เลข NON ซ้ำได้ แต่เลข Order No. ห้ามซ้ำ กรุณาตรวจสอบและลบรายการที่ซ้ำ (
                        {detail.duplicateOrderJobs.map((dup) => `${dup.ownerName || 'ไม่ระบุชื่อ'}${dup.submittedAt ? ` ${formatDate(dup.submittedAt)}` : ''}`).join(', ')}
                        )
                      </div>
                    )}
                    {!detail.duplicateOrderJobs?.length && detail.sameNonCount > 0 && (
                      <div className="banner notice" role="status">
                        เลข NON {detail.job.fields?.accessNumber} มีประวัติปิดงานอื่นอีก {detail.sameNonCount} รายการ (Order No. คนละเลข)
                      </div>
                    )}
                    {detail.job.state === 'pending_match' && (
                      <section className="panel match-panel" aria-label="จับคู่แถว Excel">
                        <div className="section-heading">
                          <span className="section-icon orange"><Link2 size={19} aria-hidden="true" /></span>
                          <div>
                            <h2>จับคู่งานเข้าแถว Excel</h2>
                            <p>
                              {detail.candidates?.length
                                ? `พบแถวที่เลขงานตรงกัน ${detail.candidates.length} รายการ`
                                : 'ยังไม่พบแถวที่เลขงานตรงกันในไฟล์ Excel (ระบบจะจับคู่ให้อัตโนมัติทันทีเมื่อนำเข้าไฟล์ใหม่)'}
                            </p>
                          </div>
                        </div>
                        {detail.candidates?.length > 0 && (
                          <div className="batch-controls">
                            <label className="field" style={{ flex: '1 1 240px' }}>
                              <span>เลือกแถว Excel ที่ต้องการจับคู่</span>
                              <select value={candidateId} disabled={Boolean(busy)} onChange={(event) => setCandidateId(event.target.value)}>
                                <option value="">-- เลือกแถว --</option>
                                {detail.candidates.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.batch} · แถว {c.row}{c.appointment ? ` · นัด ${formatAppointment(c.appointment)}` : ''}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <button type="button" className="button primary" disabled={Boolean(busy) || !candidateId} onClick={() => void match()}>
                              <Link2 size={16} aria-hidden="true" />ยืนยันจับคู่แถวนี้
                            </button>
                          </div>
                        )}
                      </section>
                    )}

                    <nav className="section-tabs" aria-label="เมนูของงาน">
                      {jobTabs
                        .filter((tab) => tab.id !== 'review' || Boolean(detail.row))
                        .map(({ id, label, Icon }) => (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={jobTab === id}
                            disabled={Boolean(busy)}
                            onClick={() => { setJobTab(id); detailMessage.clear(); }}
                          >
                            <Icon size={17} aria-hidden="true" />{label}
                          </button>
                        ))}
                    </nav>
                    <Messages {...detailMessage} />

                    {jobTab === 'ai' && (
                      <EvidenceReport
                        review={detail.gemini}
                        logs={detail.job.logs}
                        enabled={detail.geminiEnabled}
                        pending={detail.geminiPending}
                        retry={(mode) => void retryGemini(mode)}
                        matched={Boolean(detail.row)}
                        openReview={() => {
                          setJobTab('review');
                          requestAnimationFrame(() => reviewAnchor.current?.scrollIntoView({ block: 'start' }));
                        }}
                        openPicture={(id) => {
                          setImageFailed(false);
                          setImageRetry(0);
                          setImage(id);
                          setJobTab('evidence');
                          requestAnimationFrame(() => pictureAnchor.current?.scrollIntoView({ block: 'nearest' }));
                        }}
                      />
                    )}

                    {jobTab === 'evidence' && (
                      <div className="detail-grid">
                        <section className="panel detail-panel">
                          <div className="section-heading">
                            <span className="section-icon"><FileSpreadsheet size={19} aria-hidden="true" /></span>
                            <h2>ข้อมูลปิดงาน</h2>
                          </div>
                          <details open>
                            <summary>เลข S/N อุปกรณ์</summary>
                            <dl className="source-values">
                              {EQUIPMENT_FIELDS.map((field) => {
                                const raw = detail.review?.values?.[field.col]
                                  ?? detail.automaticReview?.[field.col]
                                  ?? detail.row?.cells[field.index]
                                  ?? detail.gemini?.suggestions?.[field.col];
                                const text = raw === null || raw === undefined || String(raw).trim() === '' ? '—' : String(raw).trim();
                                return <div key={field.col}><dt>{field.label}</dt><dd className="multiline-cell">{text}</dd></div>;
                              })}
                            </dl>
                          </details>
                          {!detail.job.photoOnly && <pre className="note-view">{detail.job.rawNote}</pre>}
                          <details open={detail.job.photoOnly || undefined}>
                            <summary>ข้อมูลการปิดงาน</summary>
                            <dl className="source-values">
                              {Object.entries(detail.job.fields || {})
                                .filter(([key, value]) => value && !(key === 'non' && detail.job.fields?.accessNumber))
                                .map(([key, value]) => (
                                  <div key={key}><dt>{noteLabel[key] ?? key}</dt><dd>{value}</dd></div>
                                ))}
                            </dl>
                          </details>
                          {detail.row && (
                            <details>
                              <summary>รายละเอียดงานทั้งหมด</summary>
                              <dl className="source-values">
                                {resolveDisplayEntries(detail.row.cells, detail.headers).map(({ index, label, value }) => (
                                  <div key={index}>
                                    <dt>{label}</dt>
                                    <dd className={index === 44 ? 'multiline-cell' : undefined}>
                                      {index === 1 ? formatAppointment(value) : formatDate(value)}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            </details>
                          )}
                        </section>
                        {picturePanel}
                      </div>
                    )}

                    {jobTab === 'review' && detail.row && (
                      <div className="review-split">
                        <form className="panel review-panel" ref={reviewAnchor} onSubmit={saveReview}>
                          <div className="section-heading">
                            <span className="section-icon orange"><ClipboardCheck size={20} aria-hidden="true" /></span>
                            <div><h2>ลงผลตรวจ</h2><p>ช่องที่ยังไม่ได้ตรวจปล่อยว่างไว้ได้</p></div>
                          </div>
                          <div className="review-grid">
                            {REVIEW_FIELDS.map((field) => {
                              const sourceValue = detail.row?.cells[HEADERS.findIndex((_, index) => columnName(index + 1) === field.column)];
                              const labelId = `review-label-${field.column}`;
                              const fromAi = !Object.hasOwn(review, field.column) && Object.hasOwn(detail.automaticReview ?? {}, field.column);
                              const value = (fromAi ? detail.automaticReview[field.column] : review[field.column]) ?? '';
                              return (
                                <label className="field" key={field.column}>
                                  <span id={labelId}>{columnLabel(field.column, field.label)}</span>
                                  {field.type === 'binary' ? (
                                    <select
                                      aria-labelledby={labelId}
                                      value={value}
                                      onChange={(event) => setReview((current) => ({ ...current, [field.column]: event.target.value }))}
                                    >
                                      <option value="">ยังไม่ได้ตรวจ</option>
                                      <option value="1">{field.column === 'W' ? '1 · ส่งช้า' : '1 · มี / ตรง'}</option>
                                      <option value="0">{field.column === 'W' ? '0 · ส่งทัน' : '0 · ไม่มี / ไม่ตรง'}</option>
                                    </select>
                                  ) : (
                                    <input
                                      name={field.column}
                                      autoComplete="off"
                                      spellCheck={false}
                                      aria-labelledby={labelId}
                                      inputMode={field.type === 'number' ? 'decimal' : 'text'}
                                      maxLength={500}
                                      value={value}
                                      onChange={(event) => setReview((current) => ({ ...current, [field.column]: event.target.value }))}
                                    />
                                  )}
                                  {fromAi && <small>จาก AI · ลง Excel อัตโนมัติ</small>}
                                  {sourceValue !== null && sourceValue !== undefined && sourceValue !== '' && (
                                    <small>ค่าเดิมใน Excel {formatDate(sourceValue)}</small>
                                  )}
                                </label>
                              );
                            })}
                          </div>
                          <div className="batch-controls">
                            {currentQueueIndex >= 0 && currentQueueIndex < jobIdsInQueue.length - 1 ? (
                              <>
                                <button
                                  type="submit"
                                  className="button secondary"
                                  disabled={Boolean(busy) || (!changedReview.length && detail.job.state === 'reviewed')}
                                >
                                  <ClipboardCheck size={18} aria-hidden="true" />บันทึกผลตรวจ
                                </button>
                                <button
                                  type="button"
                                  className="button primary"
                                  disabled={Boolean(busy) || (!changedReview.length && detail.job.state === 'reviewed')}
                                  onClick={() => void saveReview(undefined, true)}
                                >
                                  บันทึกและไปงานถัดไป<ChevronRight size={18} aria-hidden="true" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="submit"
                                className="button primary"
                                disabled={Boolean(busy) || (!changedReview.length && detail.job.state === 'reviewed')}
                              >
                                <ClipboardCheck size={18} aria-hidden="true" />บันทึกผลตรวจ
                              </button>
                            )}
                          </div>
                        </form>
                        {picturePanel}
                      </div>
                    )}
                  </section>
                )}
              </div>

              {rejectOpen && detail && (
                <div
                  className="modal-backdrop"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="reject-modal-title"
                  onClick={() => { if (!busy) setRejectOpen(false); }}
                >
                  <form className="modal-card reject-modal-card" onClick={(event) => event.stopPropagation()} onSubmit={(event) => void confirmReject(event)}>
                    <div className="lightbox-head" style={{ background: 'transparent', color: 'inherit', padding: '0 0 8px' }}>
                      <h2 id="reject-modal-title">ตีกลับงานให้ช่างแก้ไข</h2>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="ปิดหน้าต่าง"
                        disabled={Boolean(busy)}
                        onClick={() => setRejectOpen(false)}
                      >
                        <X size={18} aria-hidden="true" />
                      </button>
                    </div>
                    <p className="muted">เลือกสาเหตุที่พบบ่อยหรือพิมพ์เพิ่มเติม เพื่อให้ช่างเห็นชัดเจนในหน้า LINE</p>
                    <div className="reject-tags" role="group" aria-label="สาเหตุที่พบบ่อย">
                      {REJECT_REASONS.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className={`reject-tag${rejectReason.includes(tag) ? ' active' : ''}`}
                          disabled={Boolean(busy)}
                          onClick={() => setRejectReason((current) => {
                            const items = current.split(/\n| · /u).map((s) => s.trim()).filter(Boolean);
                            const next = items.includes(tag) ? items.filter((s) => s !== tag) : [...items, tag];
                            return next.join(' · ');
                          })}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                    <label className="field" style={{ textAlign: 'left', marginTop: 10 }}>
                      <span>เหตุผลที่ตีกลับ</span>
                      <textarea
                        name="rejectReason"
                        rows={3}
                        maxLength={300}
                        required
                        placeholder="ระบุสิ่งที่ช่างต้องแก้ไขหรือถ่ายเพิ่ม…"
                        value={rejectReason}
                        disabled={Boolean(busy)}
                        onChange={(event) => setRejectReason(event.target.value)}
                      />
                    </label>
                    <div className="reject-modal-actions">
                      <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => setRejectOpen(false)}>
                        ยกเลิก
                      </button>
                      <button type="submit" className="button danger-soft" disabled={Boolean(busy) || !rejectReason.trim()}>
                        {busy === 'reject' ? 'กำลังตีกลับ…' : 'ยืนยันตีกลับงาน'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              <ImageLightbox
                image={null}
                images={lightboxOpen ? lightboxImages : undefined}
                index={currentPictureIndex}
                onNavigate={(next) => {
                  setImageFailed(false);
                  setImageRetry(0);
                  if (pictures[next]) setImage(pictures[next].id);
                }}
                onClose={() => setLightboxOpen(false)}
              />
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}
