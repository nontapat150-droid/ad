import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Download, FileSpreadsheet, X } from 'lucide-react';
import Swal from 'sweetalert2';
import axios from '../api/axios';
import { downloadCableDispatchWorkbook } from '../utils/cableDispatchExport';

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

function formatThaiMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${THAI_MONTHS[m - 1]} ${y + 543}`;
}

export default function CableDispatchExportModal({
  open,
  onClose,
  initialMonth,
  initialRows = [],
  initialGroupBy = 'person',
  initialRecipient = 'all',
  initialCategory = 'all',
}) {
  const [month, setMonth] = useState(initialMonth);
  const [yearCursor, setYearCursor] = useState(Number(initialMonth.slice(0, 4)));
  const [showMonthGrid, setShowMonthGrid] = useState(false);

  const [scope, setScope] = useState('all'); // 'all' | 'team' | 'person'
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedCategories, setSelectedCategories] = useState([]);

  const [monthRows, setMonthRows] = useState(initialRows);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [optionsError, setOptionsError] = useState('');
  const [exporting, setExporting] = useState(false);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Reset modal state each time it opens
  useEffect(() => {
    if (!open) return;
    setMonth(initialMonth);
    setYearCursor(Number(initialMonth.slice(0, 4)));
    setShowMonthGrid(false);
    setMonthRows(initialRows);
    setOptionsError('');

    if (initialRecipient !== 'all') {
      if (initialGroupBy === 'team') {
        setScope('team');
        setSelectedTeamId(initialRecipient);
        setSelectedUserId('');
      } else {
        setScope('person');
        setSelectedUserId(initialRecipient);
        setSelectedTeamId('');
      }
    } else {
      setScope('all');
      setSelectedTeamId('');
      setSelectedUserId('');
    }

    const cats = [...new Set(initialRows.map((r) => r.category))].sort((a, b) =>
      a.localeCompare(b, 'th')
    );
    if (initialCategory !== 'all' && cats.includes(initialCategory)) {
      setSelectedCategories([initialCategory]);
    } else {
      setSelectedCategories(cats);
    }
  }, [open, initialMonth, initialRows, initialGroupBy, initialRecipient, initialCategory]);

  // Refetch options when user changes month inside the modal
  useEffect(() => {
    if (!open || month === initialMonth) return;
    let active = true;
    setLoadingOptions(true);
    setOptionsError('');
    axios
      .get('/inventory/monthly-summary', { params: { month } })
      .then((res) => {
        if (!active) return;
        const data = res.data || [];
        setMonthRows(data);
        const cats = [...new Set(data.map((r) => r.category))].sort((a, b) =>
          a.localeCompare(b, 'th')
        );
        setSelectedCategories(cats);
        setSelectedTeamId('');
        setSelectedUserId('');
      })
      .catch((err) => {
        if (!active) return;
        setMonthRows([]);
        setOptionsError(err.response?.data?.error || 'โหลดข้อมูลเดือนที่เลือกไม่สำเร็จ กรุณาลองใหม่');
      })
      .finally(() => {
        if (active) setLoadingOptions(false);
      });
    return () => {
      active = false;
    };
  }, [open, month, initialMonth]);

  if (!open) return null;

  const teams = [
    ...new Map(
      monthRows.map((r) => [String(r.team_id ?? 'unknown'), r.team_name || 'ไม่ระบุทีม'])
    ).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1], 'th'));

  const users = [
    ...new Map(
      monthRows.map((r) => [
        String(r.user_id ?? 'unknown'),
        r.user_name || `ผู้รับ #${r.user_id ?? 'ไม่ระบุ'}`,
      ])
    ).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1], 'th'));

  const categories = [...new Set(monthRows.map((r) => r.category))].sort((a, b) =>
    a.localeCompare(b, 'th')
  );

  const toggleCategory = (cat) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const handleExport = async () => {
    if (scope === 'team' && !selectedTeamId) {
      Swal.fire({ icon: 'warning', title: 'กรุณาเลือกทีมที่ต้องการ Export' });
      return;
    }
    if (scope === 'person' && !selectedUserId) {
      Swal.fire({ icon: 'warning', title: 'กรุณาเลือกชื่อช่างที่ต้องการ Export' });
      return;
    }
    if (categories.length > 0 && selectedCategories.length === 0) {
      Swal.fire({ icon: 'warning', title: 'กรุณาเลือกประเภทอุปกรณ์อย่างน้อย 1 ประเภท' });
      return;
    }

    setExporting(true);
    try {
      const params = { month };
      let targetLabel = 'ทั้งหมด';

      if (scope === 'team') {
        params.team_id = selectedTeamId;
        targetLabel = teams.find(([id]) => id === selectedTeamId)?.[1] || 'ทีม';
      } else if (scope === 'person') {
        params.user_id = selectedUserId;
        targetLabel = users.find(([id]) => id === selectedUserId)?.[1] || 'ช่าง';
      }

      if (selectedCategories.length > 0 && selectedCategories.length < categories.length) {
        params.categories = selectedCategories.join(',');
      }

      const categoryLabel =
        selectedCategories.length === categories.length || selectedCategories.length === 0
          ? 'ทั้งหมด'
          : selectedCategories.join(', ');

      const res = await axios.get('/inventory/monthly-summary/daily-export', { params });
      const rows = res.data || [];

      const { filename, matchedCount, unmatchedCount } = await downloadCableDispatchWorkbook({
        month,
        targetLabel,
        categoryLabel,
        rows,
      });

      Swal.fire({
        icon: 'success',
        title: 'Export สำเร็จ',
        html: `
          <div class="text-left text-sm space-y-1">
            <p><strong>ไฟล์:</strong> ${filename}</p>
            <p><strong>ตรงหัวคอลัมน์ (A4:X4):</strong> ${matchedCount} รายการ</p>
            ${unmatchedCount > 0
              ? `<p class="text-amber-700"><strong>ไม่ตรงหัวคอลัมน์:</strong> ${unmatchedCount} รายการ (แยกไว้ในแท็บ "ไม่ตรงหัวคอลัมน์")</p>`
              : ''}
          </div>
        `,
        confirmButtonColor: '#1F2937',
        customClass: { popup: 'rounded-3xl' },
      });
      onClose();
    } catch (err) {
      Swal.fire({
        icon: 'error',
        title: 'Export ไม่สำเร็จ',
        text: err.response?.data?.error || err.message || 'เกิดข้อผิดพลาด',
        customClass: { popup: 'rounded-3xl' },
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Export รายการเบิกสาย Excel"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-3xl border border-[#E5E7EB] bg-white shadow-2xl overflow-hidden dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-[#F9FAFB] px-6 py-4 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
              <FileSpreadsheet size={20} />
            </div>
            <div>
              <h3 className="text-base font-black text-[#1F2937] dark:text-slate-100">
                Export รายการเบิกสาย (Excel)
              </h3>
              <p className="text-xs text-[#6B7280] dark:text-slate-400">
                หัวคอลัมน์ A4:X4 ตรงตามไฟล์ รายการเบิกสาย 2569.xlsx
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="rounded-xl p-2 text-[#6B7280] hover:bg-gray-200 dark:hover:bg-slate-700"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[70vh] space-y-5 overflow-y-auto p-6">
          {/* Month selector */}
          <div>
            <label htmlFor="cable-export-month-trigger" className="mb-2 block text-xs font-bold text-[#6B7280] dark:text-slate-400">
              เดือนที่ Export
            </label>
            <button
              id="cable-export-month-trigger"
              type="button"
              onClick={() => setShowMonthGrid((v) => !v)}
              className="flex min-h-11 w-full items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-2.5 text-sm font-bold text-[#1F2937] hover:border-emerald-400 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
            >
              <span className="flex items-center gap-2">
                <CalendarDays size={18} className="text-emerald-600" />
                {formatThaiMonth(month)}
              </span>
              <span className="text-xs text-[#6B7280]">เปลี่ยนเดือน</span>
            </button>
            {showMonthGrid && (
              <div className="mt-2 rounded-2xl border border-[#E5E7EB] bg-white p-3 shadow-sm dark:border-slate-600 dark:bg-slate-800">
                <div className="mb-2 flex items-center justify-between">
                  <button
                    type="button"
                    aria-label="ปีก่อนหน้า"
                    onClick={() => setYearCursor((y) => y - 1)}
                    className="rounded-lg p-1.5 hover:bg-gray-100 dark:hover:bg-slate-700"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <strong className="text-sm">พ.ศ. {yearCursor + 543}</strong>
                  <button
                    type="button"
                    aria-label="ปีถัดไป"
                    onClick={() => setYearCursor((y) => y + 1)}
                    className="rounded-lg p-1.5 hover:bg-gray-100 dark:hover:bg-slate-700"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {THAI_MONTHS.map((name, idx) => {
                    const ym = `${yearCursor}-${String(idx + 1).padStart(2, '0')}`;
                    return (
                      <button
                        key={ym}
                        type="button"
                        onClick={() => {
                          setMonth(ym);
                          setShowMonthGrid(false);
                        }}
                        className={`rounded-lg px-2 py-2 text-xs font-bold ${
                          ym === month
                            ? 'bg-emerald-500 text-white'
                            : 'hover:bg-emerald-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {optionsError && (
              <div role="alert" className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {optionsError}
              </div>
            )}
          </div>

          {/* Scope selector (All / Team / Technician) */}
          <div>
            <span className="mb-2 block text-xs font-bold text-[#6B7280] dark:text-slate-400">
              เลือกทีม หรือ ชื่อช่าง
            </span>
            <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#F3F4F6] p-1 dark:bg-slate-800">
              {[
                ['all', 'ทั้งหมด'],
                ['team', 'เลือกทีม'],
                ['person', 'เลือกชื่อช่าง'],
              ].map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setScope(val)}
                  className={`rounded-lg py-2 text-xs font-black transition-all ${
                    scope === val
                      ? 'bg-white text-[#1F2937] shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-[#6B7280] hover:text-[#1F2937]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {scope === 'team' && (
              <>
                <label htmlFor="cable-export-team" className="sr-only">เลือกทีม</label>
                <select
                  id="cable-export-team"
                  value={selectedTeamId}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                  disabled={loadingOptions}
                  className="mt-3 min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-bold text-[#1F2937] focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">-- เลือกทีม --</option>
                  {teams.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </>
            )}

            {scope === 'person' && (
              <>
                <label htmlFor="cable-export-person" className="sr-only">เลือกชื่อช่าง</label>
                <select
                  id="cable-export-person"
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  disabled={loadingOptions}
                  className="mt-3 min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-bold text-[#1F2937] focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">-- เลือกชื่อช่าง --</option>
                  {users.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          {/* Categories multi-select */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-[#6B7280] dark:text-slate-400">
                ประเภทอุปกรณ์ที่จะ Export
              </span>
              {categories.length > 0 && (
                <div className="flex gap-2 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setSelectedCategories(categories)}
                    className="text-emerald-700 hover:underline"
                  >
                    เลือกทั้งหมด
                  </button>
                  <span className="text-gray-300">|</span>
                  <button
                    type="button"
                    onClick={() => setSelectedCategories([])}
                    className="text-[#6B7280] hover:underline"
                  >
                    ล้าง
                  </button>
                </div>
              )}
            </div>

            {loadingOptions ? (
              <p className="py-3 text-center text-xs text-[#6B7280]">กำลังโหลดรายการ...</p>
            ) : categories.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#E5E7EB] p-3 text-center text-xs text-[#6B7280]">
                ไม่พบรายการเบิกในเดือนที่เลือก (สามารถกด Export เพื่อสร้างไฟล์เปล่าตามหัวคอลัมน์ได้)
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {categories.map((cat) => {
                  const checked = selectedCategories.includes(cat);
                  return (
                    <label
                      key={cat}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition-all ${
                        checked
                          ? 'border-emerald-400 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
                          : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#4B5563] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCategory(cat)}
                        className="h-4 w-4 rounded accent-emerald-600"
                      />
                      <span className="truncate">{cat}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 border-t border-[#E5E7EB] bg-[#F9FAFB] px-6 py-4 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-bold text-[#4B5563] hover:bg-gray-50 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={exporting || loadingOptions}
            onClick={handleExport}
            className="flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-black text-white shadow-sm transition-all hover:bg-emerald-700 disabled:opacity-50"
          >
            <Download size={16} />
            {exporting ? 'กำลังสร้างไฟล์...' : 'ดาวน์โหลด Excel'}
          </button>
        </div>
      </div>
    </div>
  );
}
