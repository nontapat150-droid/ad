import { useState, useEffect, useRef } from 'react';
import axios from '../api/axios';
import Swal from 'sweetalert2';
import ExportModal from '../components/ExportModal';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, History, PackageCheck } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const getBangkokCurrentMonth = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());

const getDefaultBackdateMonth = () => {
  const curr = getBangkokCurrentMonth();
  const [y, m] = curr.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
};

const formatThaiMonth = (ym) => {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '';
  const [y, m] = ym.split('-').map(Number);
  return `${THAI_MONTHS[m - 1]} ${y + 543}`;
};

function BackdateMonthPicker({ value, onChange, maxMonth }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(value.slice(0, 4)));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setYear(Number(value.slice(0, 4)));
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="เลือกเดือนที่เบิกย้อนหลัง"
          className="flex min-h-11 items-center justify-between gap-3 rounded-xl border-2 border-amber-300 bg-white px-4 py-2 text-sm font-black text-[#1F2937] shadow-sm transition-all hover:border-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <CalendarDays size={18} className="text-amber-600 shrink-0" />
          <span className="whitespace-nowrap">{formatThaiMonth(value)}</span>
          <ChevronDown size={16} className="text-[#6B7280] shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 border-[#E5E7EB] bg-white p-3 shadow-xl rounded-2xl">
        <div className="mb-3 flex items-center justify-between">
          <button
            type="button"
            aria-label="ปีก่อนหน้า"
            disabled={year <= 2020}
            onClick={() => setYear(year - 1)}
            className="rounded-lg p-2 hover:bg-amber-50 disabled:opacity-30"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="font-black text-sm text-[#1F2937]">พ.ศ. {year + 543}</span>
          <button
            type="button"
            aria-label="ปีถัดไป"
            disabled={year >= Number(maxMonth.slice(0, 4))}
            onClick={() => setYear(year + 1)}
            className="rounded-lg p-2 hover:bg-amber-50 disabled:opacity-30"
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {THAI_MONTHS.map((name, idx) => {
            const ym = `${year}-${String(idx + 1).padStart(2, '0')}`;
            const isSelected = ym === value;
            const isFuture = ym > maxMonth;
            return (
              <button
                key={ym}
                type="button"
                disabled={isFuture}
                onClick={() => {
                  onChange(ym);
                  setOpen(false);
                }}
                className={`rounded-xl px-2 py-2 text-xs font-bold transition-all ${
                  isSelected
                    ? 'bg-amber-500 text-white shadow-sm'
                    : isFuture
                      ? 'text-gray-300 cursor-not-allowed'
                      : 'text-[#374151] hover:bg-amber-50 hover:text-amber-800'
                }`}
              >
                {name}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ── Team colour palette ──────────────────────────────────────────────────────
const TEAM_COLORS = [
  { bg: 'bg-blue-100',    text: 'text-blue-700',    border: 'border-blue-200',    dot: 'bg-blue-500'    },
  { bg: 'bg-violet-100',  text: 'text-violet-700',  border: 'border-violet-200',  dot: 'bg-violet-500'  },
  { bg: 'bg-emerald-100', text: 'text-emerald-700', border: 'border-emerald-200', dot: 'bg-emerald-500' },
  { bg: 'bg-amber-100',   text: 'text-amber-700',   border: 'border-amber-200',   dot: 'bg-amber-500'   },
  { bg: 'bg-rose-100',    text: 'text-rose-700',    border: 'border-rose-200',    dot: 'bg-rose-500'    },
  { bg: 'bg-cyan-100',    text: 'text-cyan-700',    border: 'border-cyan-200',    dot: 'bg-cyan-500'    },
  { bg: 'bg-orange-100',  text: 'text-orange-700',  border: 'border-orange-200',  dot: 'bg-orange-500'  },
  { bg: 'bg-pink-100',    text: 'text-pink-700',    border: 'border-pink-200',    dot: 'bg-pink-500'    },
];

const ROLE_STYLES = {
  super_admin: { bg: 'bg-[#1F2937]', text: 'text-white',          label: 'Super Admin' },
  admin:       { bg: 'bg-[#A3E635]', text: 'text-[#1F2937]',      label: 'Admin'       },
  technician:  { bg: 'bg-sky-100',   text: 'text-sky-700',        label: 'ช่าง'        },
  contractor_office: { bg: 'bg-sky-100', text: 'text-sky-700',    label: 'รับเหมาติดตั้ง' },
  contractor_ma: { bg: 'bg-violet-100', text: 'text-violet-700',  label: 'รับเหมา MA' },
  default:     { bg: 'bg-gray-100',  text: 'text-gray-600',       label: 'พนักงาน'     },
};

// ── Custom Premium User Dropdown ─────────────────────────────────────────────
function UserDropdown({ users, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapRef  = useRef(null);
  const searchRef = useRef(null);

  const selectedUser = users.find(u => String(u.id) === String(value));

  // Close on outside click
  useEffect(() => {
    const handler = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => searchRef.current?.focus(), 60);
    else setSearch('');
  }, [open]);

  // Deterministic team → colour map
  const teamColorMap = {};
  let colorIdx = 0;
  users.forEach(u => {
    const key = u.team_name || '__none__';
    if (!teamColorMap[key]) {
      teamColorMap[key] = TEAM_COLORS[colorIdx % TEAM_COLORS.length];
      colorIdx++;
    }
  });

  // Group users by team
  const groups = {};
  users.forEach(u => {
    const key = u.team_name || 'ไม่มีทีม';
    if (!groups[key]) groups[key] = [];
    groups[key].push(u);
  });

  const filteredUsers = search.trim()
    ? users.filter(u =>
        u.full_name?.toLowerCase().includes(search.toLowerCase()) ||
        u.team_name?.toLowerCase().includes(search.toLowerCase())
      )
    : null;

  const getRoleStyle = (role) => ROLE_STYLES[role] || ROLE_STYLES.default;

  const UserRow = ({ u, inList = false }) => {
    const tc = teamColorMap[u.team_name || '__none__'];
    const rc = getRoleStyle(u.role);
    const isSelected = String(u.id) === String(value);
    return (
      <button
        type="button"
        onClick={() => { onChange(String(u.id)); setOpen(false); }}
        className={`w-full flex items-center gap-3 px-4 py-3 text-left rounded-xl transition-all
          ${inList ? 'hover:bg-[#F9FAFB] active:scale-[0.99]' : ''}
          ${isSelected ? 'bg-[#F0FDF4] ring-1 ring-[#A3E635]/60' : ''}`}
      >
        {/* Avatar circle */}
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-sm shrink-0 shadow-sm ${tc.bg} ${tc.text}`}>
          {u.full_name?.charAt(0)?.toUpperCase() || '?'}
        </div>
        {/* Name + badges */}
        <div className="flex-1 min-w-0">
          <p className="font-black text-[#1F2937] text-sm truncate">{u.full_name}</p>
          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
            {u.team_name && (
              <span className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-md ${tc.bg} ${tc.text}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${tc.dot}`} />
                {u.team_name}
              </span>
            )}
            <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${rc.bg} ${rc.text}`}>
              {rc.label}
            </span>
          </div>
        </div>
        {/* Checkmark */}
        {isSelected && (
          <svg className="w-4 h-4 text-[#84CC16] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        )}
      </button>
    );
  };

  const triggerTc = selectedUser ? teamColorMap[selectedUser.team_name || '__none__'] : null;
  const triggerRc = selectedUser ? getRoleStyle(selectedUser.role) : null;

  return (
    <div ref={wrapRef} className="relative">

      {/* ── Trigger Button ── */}
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`w-full flex items-center gap-3 px-5 py-4 bg-[#F9FAFB] border-2 rounded-2xl transition-all text-left
          ${open
            ? 'border-[#A3E635] ring-4 ring-[#A3E635]/20 shadow-[0_8px_30px_rgba(163,230,53,0.2)]'
            : 'border-[#E5E7EB] hover:border-[#A3E635]/60 hover:shadow-md'}`}
      >
        {selectedUser ? (
          <>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-sm shrink-0 shadow-sm ${triggerTc.bg} ${triggerTc.text}`}>
              {selectedUser.full_name?.charAt(0)?.toUpperCase() || '?'}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-black text-[#1F2937] text-sm truncate">{selectedUser.full_name}</p>
              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                {selectedUser.team_name && (
                  <span className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-md ${triggerTc.bg} ${triggerTc.text}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${triggerTc.dot}`} />
                    {selectedUser.team_name}
                  </span>
                )}
                <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${triggerRc.bg} ${triggerRc.text}`}>
                  {triggerRc.label}
                </span>
              </div>
            </div>
          </>
        ) : (
          <span className="flex-1 text-[#9CA3AF] font-bold text-sm">-- เลือกชื่อช่าง --</span>
        )}
        <svg
          className={`w-5 h-5 text-[#6B7280] shrink-0 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
          fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* ── Dropdown Panel ── */}
      {open && (
        <div
          className="absolute z-50 left-0 right-0 mt-2 bg-white rounded-2xl border border-[#E5E7EB] overflow-hidden"
          style={{
            boxShadow: '0 20px 60px rgba(0,0,0,0.12), 0 4px 16px rgba(0,0,0,0.06)',
            animation: 'dropdownIn 0.22s cubic-bezier(0.16,1,0.3,1)'
          }}
        >
          {/* Search bar */}
          <div className="p-3 border-b border-[#F3F4F6] bg-[#FAFAFA]">
            <div className="relative">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9CA3AF]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="ค้นหาชื่อหรือทีม..."
                className="w-full pl-9 pr-4 py-2.5 bg-white border border-[#E5E7EB] rounded-xl text-sm text-[#1F2937] font-bold focus:outline-none focus:border-[#A3E635] focus:ring-2 focus:ring-[#A3E635]/20 transition-all"
              />
            </div>
          </div>

          {/* User list */}
          <div className="max-h-72 overflow-y-auto p-2">
            {filteredUsers ? (
              filteredUsers.length === 0 ? (
                <p className="text-center text-sm text-[#9CA3AF] font-bold py-6">ไม่พบผู้ใช้ที่ค้นหา</p>
              ) : (
                <div className="space-y-0.5">
                  {filteredUsers.map(u => <UserRow key={u.id} u={u} inList />)}
                </div>
              )
            ) : (
              Object.entries(groups).map(([teamName, members]) => {
                const tc = teamColorMap[teamName === 'ไม่มีทีม' ? '__none__' : teamName];
                return (
                  <div key={teamName} className="mb-3 last:mb-0">
                    {/* Team header */}
                    <div className={`flex items-center gap-2 px-3 py-1.5 mb-1 rounded-lg mx-1 ${tc?.bg || 'bg-gray-100'}`}>
                      <span className={`w-2 h-2 rounded-full ${tc?.dot || 'bg-gray-400'}`} />
                      <span className={`text-xs font-black uppercase tracking-wider ${tc?.text || 'text-gray-600'}`}>{teamName}</span>
                      <span className={`ml-auto text-xs font-bold ${tc?.text || 'text-gray-600'}`}>{members.length} คน</span>
                    </div>
                    <div className="space-y-0.5">
                      {members.map(u => <UserRow key={u.id} u={u} inList />)}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      <style>{`
        @keyframes dropdownIn {
          from { opacity: 0; transform: translateY(-6px) scale(0.97); }
          to   { opacity: 1; transform: translateY(0)   scale(1);    }
        }
      `}</style>
    </div>
  );
}

// ── Stock Selection Modal ────────────────────────────────────────────────────
function StockSelectionModal({ isOpen, onClose, onSelect }) {
  const [stock, setStock] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedModel, setSelectedModel] = useState(null);
  const [modelItems, setModelItems] = useState([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCats, setExpandedCats] = useState({});
  const searchRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setLoading(true);
      setSelectedModel(null);
      setSearchQuery('');
      setExpandedCats({});
      axios.get('/inventory/stock').then(res => {
        setStock(res.data);
        // Auto-expand first category
        const cats = [...new Set(res.data.map(m => m.category || 'อื่นๆ'))];
        if (cats.length > 0) setExpandedCats({ [cats[0]]: true });
      }).finally(() => setLoading(false));
    }
  }, [isOpen]);

  const handleSelectModel = (model) => {
    setSelectedModel(model);
    setItemsLoading(true);
    axios.get(`/inventory/stock/${model.model_id}`).then(res => setModelItems(res.data)).finally(() => setItemsLoading(false));
  };

  const handleAddItem = (item, model) => {
    onSelect({
      id: item.id,
      sn: item.sn,
      quantity: item.quantity,
      db_quantity: item.quantity,
      product_name: model.product_name,
      model_name: model.model_name,
      has_sn: model.has_sn,
      unit: model.unit,
      pieces_per_crate: model.pieces_per_crate,
      crate_unit: model.crate_unit
    });
  };

  if (!isOpen) return null;

  // Group stock by category
  const filteredStock = searchQuery.trim()
    ? stock.filter(m =>
        m.product_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        m.model_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        m.category?.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : stock;

  const grouped = filteredStock.reduce((acc, m) => {
    const cat = m.category || 'อื่นๆ (ไม่มีหมวดหมู่)';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(m);
    return acc;
  }, {});

  const apiBase = import.meta.env.VITE_API_URL ? import.meta.env.VITE_API_URL.replace(/\/api\/?$/, '') : '';

  const toggleCat = (cat) => setExpandedCats(prev => ({ ...prev, [cat]: !prev[cat] }));

  // Category color palette
  const CAT_COLORS = [
    { accent: '#185FA5', light: '#EFF6FF', border: '#BFDBFE', text: '#1D4ED8' },
    { accent: '#7C3AED', light: '#F5F3FF', border: '#DDD6FE', text: '#6D28D9' },
    { accent: '#059669', light: '#ECFDF5', border: '#A7F3D0', text: '#047857' },
    { accent: '#D97706', light: '#FFFBEB', border: '#FDE68A', text: '#B45309' },
    { accent: '#DC2626', light: '#FEF2F2', border: '#FECACA', text: '#B91C1C' },
    { accent: '#0891B2', light: '#ECFEFF', border: '#A5F3FC', text: '#0E7490' },
  ];
  const catColorMap = {};
  Object.keys(grouped).forEach((cat, i) => {
    catColorMap[cat] = CAT_COLORS[i % CAT_COLORS.length];
  });

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1F2937]/50 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="เลือกสินค้าจากคลัง"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden" style={{ animation: 'dropdownIn 0.25s ease-out' }}>

        {/* ── Header ── */}
        <div className="shrink-0 bg-gradient-to-r from-[#042C53] to-[#185FA5] px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {selectedModel ? (
              <button
                type="button"
                aria-label="กลับไปยังรายการหมวดหมู่"
                onClick={() => setSelectedModel(null)}
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
            ) : (
              <div className="w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center">
                <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
              </div>
            )}
            <div>
              {selectedModel ? (
                <>
                  <p className="text-xs text-white/60 font-semibold">เลือกรายการเบิก</p>
                  <p className="text-white font-black text-sm leading-tight">{selectedModel.product_name} · {selectedModel.model_name}</p>
                </>
              ) : (
                <>
                  <p className="text-xs text-white/60 font-semibold">ระบบนำออกสินค้า</p>
                  <p className="text-white font-black">เลือกสินค้าจากคลัง</p>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            aria-label="ปิดหน้าต่างเลือกสินค้า"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* ── Search bar (only on stock list) ── */}
        {!selectedModel && (
          <div className="shrink-0 px-4 py-3 border-b border-[#F3F4F6] bg-[#FAFAFA]">
            <div className="relative">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9CA3AF]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="ค้นหาสินค้า, โมเดล, หรือหมวดหมู่..."
                className="w-full pl-9 pr-4 py-2.5 bg-white border border-[#E5E7EB] rounded-xl text-sm text-[#1F2937] font-bold focus:outline-none focus:border-[#185FA5] focus:ring-2 focus:ring-[#185FA5]/15 transition-all"
              />
              {searchQuery && (
                <button type="button" aria-label="ล้างคำค้นหา" onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#1F2937]">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              )}
            </div>
          </div>
        )}

        {/* ── Content ── */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <svg className="animate-spin h-8 w-8 text-[#185FA5]" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <span className="text-sm font-bold text-[#9CA3AF]">กำลังโหลดข้อมูลคลัง...</span>
            </div>
          ) : selectedModel ? (
            /* ── Item List ── */
            <div className="p-4">
              {itemsLoading ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <svg className="animate-spin h-8 w-8 text-[#185FA5]" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  <span className="text-sm font-bold text-[#9CA3AF]">กำลังโหลดรายการ...</span>
                </div>
              ) : modelItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-[#9CA3AF]">
                  <svg className="w-12 h-12 mb-3 text-[#E5E7EB]" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                  <p className="font-bold">ไม่มีสินค้านี้ในคลัง</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-3">
                    {modelItems.length} รายการที่พร้อมเบิก
                  </p>
                  {modelItems.map(item => (
                    <button
                      key={item.id}
                      onClick={() => handleAddItem(item, selectedModel)}
                      className="w-full text-left p-4 bg-[#F9FAFB] border-2 border-[#E5E7EB] rounded-2xl hover:border-[#A3E635] hover:bg-[#F0FDF4] transition-all flex justify-between items-center group shadow-sm hover:shadow-md active:scale-[0.99]"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-white border border-[#E5E7EB] flex items-center justify-center shrink-0 group-hover:border-[#A3E635] transition-colors">
                          <svg className="w-5 h-5 text-[#9CA3AF] group-hover:text-[#16A34A]" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z" /></svg>
                        </div>
                        <div>
                          <p className="font-mono font-black text-[#1F2937] text-base">{selectedModel.has_sn ? item.sn : `ล็อต: ${item.sn}`}</p>
                          <p className="text-xs font-bold text-[#6B7280] mt-0.5">
                            คงเหลือ: <span className="text-[#185FA5]">{parseFloat(item.quantity).toLocaleString()} {selectedModel.unit || 'ชิ้น'}</span>
                            {item.created_at && <span className="ml-2 text-[#9CA3AF]">· {new Date(item.created_at).toLocaleDateString('th-TH')}</span>}
                          </p>
                        </div>
                      </div>
                      <span className="bg-[#E5E7EB] group-hover:bg-[#A3E635] text-[#4B5563] group-hover:text-[#1F2937] px-4 py-2 text-xs font-black rounded-xl transition-all shrink-0 ml-2">
                        เลือกเบิก
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* ── Category + Product List ── */
            <div className="p-4 space-y-3">
              {Object.keys(grouped).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-[#9CA3AF]">
                  <svg className="w-12 h-12 mb-3 text-[#E5E7EB]" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                  <p className="font-bold">{searchQuery ? 'ไม่พบสินค้าที่ค้นหา' : 'ไม่มีสินค้าในคลัง'}</p>
                </div>
              ) : (
                Object.entries(grouped).sort(([a],[b]) => a.localeCompare(b, 'th')).map(([cat, items]) => {
                  const cc = catColorMap[cat];
                  const isOpen = searchQuery.trim() || expandedCats[cat];
                  const totalItems = items.reduce((s, m) => s + (m.item_count || 0), 0);
                  return (
                    <div key={cat} className="rounded-2xl border overflow-hidden" style={{ borderColor: cc.border }}>
                      {/* Category header */}
                      <button
                        type="button"
                        onClick={() => toggleCat(cat)}
                        className="w-full flex items-center gap-3 px-4 py-3 text-left transition-colors"
                        style={{ background: cc.light }}
                      >
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: cc.accent }}>
                          <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-black text-sm truncate" style={{ color: cc.text }}>{cat}</p>
                          <p className="text-xs font-semibold" style={{ color: cc.text, opacity: 0.7 }}>
                            {items.length} โมเดล · {totalItems} รายการในคลัง
                          </p>
                        </div>
                        <svg
                          className="w-4 h-4 shrink-0 transition-transform duration-300"
                          style={{ color: cc.text, transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                          fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>

                      {/* Products in category */}
                      {isOpen && (
                        <div className="bg-white divide-y divide-[#F3F4F6]">
                          {items.map(m => (
                            <button
                              key={m.model_id}
                              onClick={() => handleSelectModel(m)}
                              className="w-full text-left px-4 py-3.5 hover:bg-[#F9FAFB] transition-colors flex items-center gap-3 group"
                            >
                              {/* Product image or icon */}
                              <div className="w-11 h-11 rounded-xl bg-[#F3F4F6] border border-[#E5E7EB] flex items-center justify-center shrink-0 overflow-hidden group-hover:border-[#A3E635] transition-colors">
                                {m.model_image_url ? (
                                  <img src={`${apiBase}${m.model_image_url}`} alt={m.model_name} className="w-full h-full object-cover" />
                                ) : m.image_url ? (
                                  <img src={`${apiBase}${m.image_url}`} alt={m.product_name} className="w-full h-full object-cover" />
                                ) : (
                                  <span className="text-lg">📦</span>
                                )}
                              </div>
                              {/* Name */}
                              <div className="flex-1 min-w-0">
                                <p className="font-black text-[#1F2937] text-sm truncate group-hover:text-[#185FA5] transition-colors">{m.product_name}</p>
                                <p className="text-xs font-semibold text-[#9CA3AF] truncate mt-0.5">{m.model_name}</p>
                              </div>
                              {/* Stock badge + arrow */}
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="bg-[#F0FDF4] text-[#16A34A] border border-[#BBF7D0] px-2.5 py-1 text-xs font-black rounded-lg">
                                  {m.item_count} รายการ
                                </span>
                                <svg className="w-4 h-4 text-[#D1D5DB] group-hover:text-[#185FA5] transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                                </svg>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* ── Footer ── */}
        {!selectedModel && !loading && stock.length > 0 && (
          <div className="shrink-0 px-5 py-3 border-t border-[#F3F4F6] bg-[#FAFAFA] flex items-center justify-between">
            <p className="text-xs font-bold text-[#9CA3AF]">
              {filteredStock.length} โมเดล · {Object.keys(grouped).length} หมวดหมู่
            </p>
            <p className="text-xs font-semibold text-[#9CA3AF]">คลิกที่โมเดลเพื่อดูรายการ</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Main Page ────────────────────────────────────────────────────────────────
export default function InventoryDispatchPage() {
  const [loading, setLoading] = useState(false);
  const [stagedItems, setStagedItems] = useState([]);
  const [snInput, setSnInput] = useState('');
  const [users, setUsers] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [dispatchMode, setDispatchMode] = useState('normal');
  const [backdateMonth, setBackdateMonth] = useState(getDefaultBackdateMonth);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showStockModal, setShowStockModal] = useState(false);
  const snInputRef = useRef(null);
  const scanTimeoutRef = useRef(null);

  useEffect(() => {
    fetchUsers();
    setTimeout(() => snInputRef.current?.focus(), 100);
  }, []);

  const fetchUsers = async () => {
    try {
      const res = await axios.get('/users');
      setUsers(res.data.filter(u => u.status === 'approved'));
    } catch (err) {
      console.error('Failed to load users', err);
    }
  };

  const handleSearchSn = async (e, overrideValue = null) => {
    if (e) e.preventDefault();
    const currentSn = (overrideValue !== null ? overrideValue : snInput).trim();
    if (!currentSn) return;
    if (stagedItems.some(item => item.sn === currentSn)) {
      Swal.fire({ icon: 'warning', title: 'สินค้านี้รอเบิกอยู่แล้ว', toast: true, position: 'top-end', timer: 1500, showConfirmButton: false });
      setSnInput('');
      return;
    }
    setLoading(true);
    try {
      const res = await axios.get(`/inventory/search-sn/${encodeURIComponent(currentSn)}`);
      const fetchedItem = res.data;
      fetchedItem.db_quantity = fetchedItem.quantity; // Save original max quantity
      fetchedItem.dispatchMode = 'unit';
      fetchedItem.inputCrates = fetchedItem.pieces_per_crate ? (1 / fetchedItem.pieces_per_crate).toFixed(2) : 0;
      setStagedItems(prev => [...prev, fetchedItem]);
      setSnInput('');
    } catch (err) {
      const msg = err.response?.data?.error || 'ไม่พบสินค้า หรือสินค้านี้เบิกไปแล้ว';
      Swal.fire({ icon: 'error', title: 'ไม่สามารถนำมาพักได้', text: msg, toast: true, position: 'top-end', timer: 2000, showConfirmButton: false });
    } finally {
      setLoading(false);
      setTimeout(() => snInputRef.current?.focus(), 100);
    }
  };

  const handleSelectFromStock = (item) => {
    if (stagedItems.some(si => si.sn === item.sn)) {
      Swal.fire({ icon: 'warning', title: 'สินค้านี้รอเบิกอยู่แล้ว', toast: true, position: 'top-end', timer: 1500, showConfirmButton: false });
      return;
    }
    const clonedItem = { 
      ...item, 
      db_quantity: item.quantity,
      dispatchMode: 'unit',
      inputCrates: item.pieces_per_crate ? (1 / item.pieces_per_crate).toFixed(2) : 0
    };
    setStagedItems(prev => [...prev, clonedItem]);
    Swal.fire({ icon: 'success', title: 'เพิ่มลงตะกร้าแล้ว', toast: true, position: 'top-end', timer: 1000, showConfirmButton: false });
  };

  const handleRemoveFromStaging = (index) => {
    setStagedItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleDispatch = async () => {
    if (stagedItems.length === 0) {
      Swal.fire({ icon: 'warning', title: 'ไม่มีสินค้าสำหรับเบิก' });
      return;
    }
    if (!selectedUserId) {
      Swal.fire({ icon: 'warning', title: 'กรุณาเลือกช่าง/ผู้รับของ' });
      return;
    }
    const selectedUser = users.find(u => u.id === parseInt(selectedUserId));
    const isBackdated = dispatchMode === 'backdated';
    const thaiBackdateMonth = isBackdated ? formatThaiMonth(backdateMonth) : '';
    const result = await Swal.fire({
      title: isBackdated ? 'ยืนยันการเบิกสินค้าย้อนหลัง?' : 'ยืนยันการเบิกสินค้า?',
      html: `
        <div class="text-left font-sans space-y-2 mb-4 p-5 rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm">
          <p><strong class="text-[#1F2937] text-base">ผู้เบิกรับ:</strong> <span class="font-bold">${selectedUser.full_name}</span>
          <br/><span class="text-xs font-bold text-[#6B7280] bg-white px-2 py-1 rounded-md border border-[#E5E7EB] inline-block mt-1">ทีม: ${selectedUser.team_name || 'ไม่มีทีม'}</span></p>
          ${isBackdated ? `
          <div class="h-px bg-[#E5E7EB] my-2"></div>
          <p><strong class="text-[#1F2937] text-base">เดือนที่บันทึกยอด:</strong>
          <span class="font-black text-amber-700 bg-amber-100 px-3 py-1 rounded-xl border border-amber-300 inline-block">${thaiBackdateMonth}</span></p>
          ` : ''}
          <div class="h-px bg-[#E5E7EB] my-2"></div>
          <p><strong class="text-[#1F2937] text-base">จำนวนรวม:</strong>
          <span class="font-black text-[#365314] text-lg bg-[#ECFCCB] px-3 py-1 rounded-xl shadow-sm border border-[#BEF264]">${stagedItems.length} รายการ</span></p>
        </div>
      `,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#1F2937',
      cancelButtonColor: '#9CA3AF',
      confirmButtonText: isBackdated ? 'ยืนยันเบิกย้อนหลัง' : 'ยืนยันการเบิก',
      cancelButtonText: 'ยกเลิก',
      customClass: { popup: 'rounded-3xl' }
    });
    if (!result.isConfirmed) return;
    setLoading(true);
    try {
      const payload = {
        target_user_id: selectedUser.id,
        items: stagedItems.map(item => ({ id: item.id, quantity_to_dispatch: item.quantity })),
        ...(isBackdated ? { dispatch_month: backdateMonth } : {}),
      };
      const res = await axios.post('/inventory/dispatch', payload);
      Swal.fire({ icon: 'success', title: 'เบิกสินค้าเรียบร้อย!', text: res.data.message, confirmButtonColor: '#1F2937', customClass: { popup: 'rounded-3xl' } });
      setStagedItems([]);
      setSelectedUserId('');
      setTimeout(() => snInputRef.current?.focus(), 100);
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'ล้มเหลว', text: err.response?.data?.error || 'เกิดข้อผิดพลาดในการเบิกสินค้า', customClass: { popup: 'rounded-3xl' } });
    } finally {
      setLoading(false);
    }
  };

  const maxMonth = getBangkokCurrentMonth();

  return (
    <div className="space-y-6">
      {/* ── Dispatch Mode Bar (Normal vs Backdated Month) ── */}
      <div className={`rounded-3xl border p-4 sm:p-5 shadow-sm transition-colors ${
        dispatchMode === 'backdated'
          ? 'bg-amber-50/80 border-amber-200'
          : 'bg-white border-[#E5E7EB]'
      }`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-2 bg-[#F3F4F6] p-1.5 rounded-2xl w-full md:w-auto">
            <button
              type="button"
              onClick={() => setDispatchMode('normal')}
              className={`flex-1 md:flex-none flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-black transition-all ${
                dispatchMode === 'normal'
                  ? 'bg-white text-[#1F2937] shadow-sm'
                  : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              <PackageCheck size={18} className={dispatchMode === 'normal' ? 'text-[#84CC16]' : ''} />
              เบิกปกติ (วันนี้)
            </button>
            <button
              type="button"
              onClick={() => setDispatchMode('backdated')}
              className={`flex-1 md:flex-none flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-black transition-all ${
                dispatchMode === 'backdated'
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              <History size={18} />
              เบิกของย้อนหลัง (เลือกเดือน)
            </button>
          </div>

          {dispatchMode === 'backdated' ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-bold text-amber-800 bg-amber-100 border border-amber-200 px-3 py-1.5 rounded-xl">
                บันทึกยอดเบิกเข้าเดือน:
              </span>
              <BackdateMonthPicker
                value={backdateMonth}
                onChange={setBackdateMonth}
                maxMonth={maxMonth}
              />
            </div>
          ) : (
            <p className="text-xs font-bold text-[#6B7280]">
              บันทึกการเบิกสินค้าตามวันและเวลาปัจจุบัน
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* ── Left: Scanner + Picker ── */}
        <div className="lg:col-span-1 space-y-6">

          {/* Scanner */}
          <div className="bg-white rounded-3xl border border-[#E5E7EB] shadow-sm p-6 sm:p-8">
            <h2 className="text-xl font-black text-[#1F2937] mb-6 border-b border-[#E5E7EB] pb-4">1. ค้นหาสินค้า หรือ สแกนบาร์โค้ด</h2>
            <form onSubmit={handleSearchSn} className="flex flex-col gap-4">
              <div className="relative">
                <input
                  ref={snInputRef}
                  type="text"
                  value={snInput}
                  onChange={(e) => {
                    const value = e.target.value;
                    setSnInput(value);
                    if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
                    if (value) {
                      scanTimeoutRef.current = setTimeout(() => {
                        handleSearchSn(null, value);
                      }, 750);
                    }
                  }}
                  placeholder="สแกนบาร์โค้ด หรือ พิมพ์รหัส..."
                  className="w-full px-5 py-4 bg-[#F9FAFB] border-2 border-[#E5E7EB] rounded-2xl focus:border-[#A3E635] focus:ring-4 focus:ring-[#A3E635]/20 outline-none text-[#1F2937] font-black tracking-wide transition-all"
                  autoFocus
                />
                <div className="absolute right-5 top-1/2 -translate-y-1/2 text-[#9CA3AF]">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm14 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                  </svg>
                </div>
              </div>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowStockModal(true)}
                  className="flex-1 bg-white hover:bg-[#F9FAFB] text-[#1F2937] font-black border-2 border-[#E5E7EB] hover:border-[#A3E635] px-4 py-4 rounded-2xl transition-all shadow-sm hover:shadow-md flex items-center justify-center gap-2 active:scale-95"
                >
                  <svg className="w-5 h-5 text-lime-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
                  </svg>
                  เลือกจากคลัง
                </button>
                <button
                  type="submit"
                  disabled={loading || !snInput}
                  className="flex-1 bg-[#1F2937] hover:bg-[#374151] text-white font-black px-4 py-4 rounded-2xl transition-all disabled:opacity-50 shadow-[0_4px_15px_rgba(31,41,55,0.2)] hover:scale-[1.02] active:scale-95"
                >
                  ➕ เพิ่มลงตะกร้า
                </button>
              </div>
            </form>
          </div>

          {/* User Picker */}
          <div className="bg-white rounded-3xl border border-[#E5E7EB] shadow-sm p-6 sm:p-8">
            <h2 className="text-xl font-black text-[#1F2937] mb-6 border-b border-[#E5E7EB] pb-4">2. เลือกผู้รับของ (ช่าง)</h2>
            <UserDropdown users={users} value={selectedUserId} onChange={setSelectedUserId} />
            {selectedUserId && (
              <div className="mt-3 p-3 bg-[#F0FDF4] border border-[#A3E635]/40 rounded-2xl flex items-center gap-2">
                <svg className="w-4 h-4 text-[#84CC16] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
                <p className="text-xs font-bold text-[#4B5563]">เลือกแล้ว — กดยืนยันเบิกสินค้าด้านขวาได้เลย</p>
              </div>
            )}
          </div>
        </div>

        {/* ── Right: Staging ── */}
        <div className="lg:col-span-2 bg-white rounded-3xl shadow-sm border border-[#E5E7EB] flex flex-col lg:h-[calc(100dvh-160px)]">
          <div className="p-6 sm:p-8 border-b border-[#E5E7EB] rounded-t-3xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 shrink-0 bg-[#F9FAFB]">
            <div>
              <h2 className="text-xl font-black text-[#1F2937]">3. ตะกร้าสินค้าเตรียมเบิก</h2>
              <div className="flex items-center gap-3 mt-1">
                <p className="text-sm font-bold text-[#6B7280]">จำนวนทั้งหมด {stagedItems.length} รายการ</p>
                <button 
                  onClick={() => setShowExportModal(true)}
                  className="px-3 py-1 bg-[#10B981] hover:bg-[#059669] text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-1"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Export
                </button>
              </div>
            </div>
            <button
              onClick={handleDispatch}
              disabled={loading || stagedItems.length === 0 || !selectedUserId}
              className={`${
                dispatchMode === 'backdated'
                  ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-[0_4px_15px_rgba(245,158,11,0.3)]'
                  : 'bg-[#A3E635] hover:bg-[#84CC16] text-[#1F2937] shadow-[0_4px_15px_rgba(163,230,53,0.3)]'
              } font-black px-6 py-3.5 rounded-2xl disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed disabled:shadow-none transition-all flex items-center gap-2 active:scale-95`}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              {dispatchMode === 'backdated' ? `ยืนยันเบิกย้อนหลัง (${formatThaiMonth(backdateMonth)})` : 'ยืนยันเบิกสินค้า'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F9FAFB]">
            {stagedItems.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-[#9CA3AF]">
                <div className="w-20 h-20 bg-white border border-[#E5E7EB] rounded-full flex items-center justify-center mb-4 shadow-sm">
                  <svg className="w-10 h-10 text-[#D1D5DB]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                  </svg>
                </div>
                <p className="font-black text-lg text-[#6B7280]">ยังไม่มีสินค้าในตะกร้ารอเบิก</p>
                <p className="text-sm font-medium mt-1">กรุณาสแกนหรือพิมพ์รหัส SN ด้านซ้ายมือ</p>
              </div>
            ) : (
              <div className="space-y-3">
                {stagedItems.map((item, index) => {
                  const ppc = item.pieces_per_crate;
                  const itemUnit = item.unit || 'ชิ้น';
                  
                  return (
                  <div
                    key={`stage-${index}`}
                    className="flex flex-col p-5 bg-white border border-[#E5E7EB] rounded-2xl hover:border-[#A3E635] hover:shadow-[0_4px_12px_rgba(163,230,53,0.15)] transition-all"
                    style={{ animation: `dropdownIn 0.25s ease-out ${index * 30}ms both` }}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-black text-[#1F2937] text-lg font-mono">{item.sn}</p>
                        <p className="text-sm font-bold text-[#6B7280] mt-1">{item.product_name} - {item.model_name}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        {item.has_sn ? (
                          <span className="bg-[#F3F4F6] border border-[#E5E7EB] text-[#1F2937] px-4 py-2 rounded-xl text-sm font-black shadow-sm">
                            {parseFloat(item.quantity).toLocaleString('th-TH', { maximumFractionDigits: 0 })} {itemUnit}
                          </span>
                        ) : (
                          <div className="flex flex-col items-end">
                            {ppc && (
                              <div className="flex bg-[#F3F4F6] p-1 rounded-lg border border-[#E5E7EB] mb-2">
                                <button type="button" 
                                  onClick={() => {
                                    setStagedItems(prev => prev.map((si, i) => i === index ? { ...si, dispatchMode: 'unit', quantity: si.inputCrates ? parseFloat(si.inputCrates) * ppc : 1 } : si));
                                  }}
                                  className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${item.dispatchMode !== 'crate' ? 'bg-white shadow-sm text-[#1F2937]' : 'text-slate-500'}`}>
                                  ระบุเป็น({itemUnit})
                                </button>
                                <button type="button" 
                                  onClick={() => {
                                    setStagedItems(prev => prev.map((si, i) => i === index ? { ...si, dispatchMode: 'crate', inputCrates: si.quantity ? parseFloat(si.quantity) / ppc : 1 } : si));
                                  }}
                                  className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${item.dispatchMode === 'crate' ? 'bg-white shadow-sm text-amber-600' : 'text-slate-500'}`}>
                                  ระบุเป็น({item.crate_unit || 'ลัง'})
                                </button>
                              </div>
                            )}

                            <div className="flex items-center gap-2 bg-[#F3F4F6] border border-[#E5E7EB] pl-1 pr-3 py-1 rounded-xl shadow-sm">
                              {item.dispatchMode === 'crate' && ppc ? (
                                <>
                                  <input 
                                    type="number" 
                                    min="1" 
                                    step="1"
                                    max={Math.floor((item.db_quantity || item.quantity) / ppc)}
                                    value={item.inputCrates || ''}
                                    onChange={(e) => {
                                      let val = e.target.value;
                                      if (val !== '') {
                                        let numVal = Math.round(parseFloat(val));
                                        if (numVal < 1) numVal = 1;
                                        const maxCrates = Math.floor((item.db_quantity ? parseFloat(item.db_quantity) : parseFloat(item.quantity)) / ppc);
                                        if (numVal > maxCrates) numVal = maxCrates;
                                        val = numVal;
                                      }
                                      setStagedItems(prev => prev.map((si, i) => i === index ? { ...si, inputCrates: val, quantity: val !== '' ? val * ppc : 0 } : si));
                                    }}
                                    onBlur={(e) => {
                                      if (e.target.value === '' || parseFloat(e.target.value) <= 0) {
                                        setStagedItems(prev => prev.map((si, i) => i === index ? { ...si, inputCrates: 1, quantity: ppc } : si));
                                      }
                                    }}
                                    className="w-24 px-3 py-1.5 border border-slate-300 rounded-lg text-sm font-black text-right focus:ring-2 focus:ring-[#A3E635] outline-none"
                                  />
                                  <span className="text-sm font-black text-[#1F2937]">{item.crate_unit || 'ลัง'}</span>
                                </>
                              ) : (
                                <>
                                  <input 
                                    type="number" 
                                    min="1" 
                                    step="1" 
                                    max={Math.floor(item.db_quantity || item.quantity)}
                                    value={item.quantity}
                                    onChange={(e) => {
                                      let val = e.target.value;
                                      if (val !== '') {
                                        let numVal = Math.round(parseFloat(val));
                                        if (numVal < 1) numVal = 1;
                                        const maxVal = Math.floor(item.db_quantity ? parseFloat(item.db_quantity) : parseFloat(item.quantity));
                                        if (numVal > maxVal) numVal = maxVal;
                                        val = numVal;
                                      }
                                      setStagedItems(prev => prev.map((si, i) => i === index ? { ...si, quantity: val, inputCrates: val !== '' ? val / ppc : 0 } : si));
                                    }}
                                    onBlur={(e) => {
                                      if (e.target.value === '' || parseFloat(e.target.value) <= 0) {
                                        setStagedItems(prev => prev.map((si, i) => i === index ? { ...si, quantity: 1, inputCrates: 1 / ppc } : si));
                                      }
                                    }}
                                    className="w-24 px-3 py-1.5 border border-slate-300 rounded-lg text-sm font-black text-right focus:ring-2 focus:ring-[#A3E635] outline-none"
                                  />
                                  <span className="text-sm font-black text-[#1F2937]">{itemUnit}</span>
                                </>
                              )}
                            </div>

                            {item.dispatchMode === 'crate' && ppc && (
                              <span className="text-xs font-black text-amber-600 bg-amber-50 px-2 py-1 rounded-lg border border-amber-200 mt-2">
                                = {Math.round(parseFloat(item.quantity || 0)).toLocaleString()} {itemUnit}
                              </span>
                            )}

                            <span className="text-xs font-bold text-slate-400 mt-1 mr-1">
                              (มีในคลังสูงสุด {Math.floor(parseFloat(item.db_quantity || item.quantity)).toLocaleString()} {itemUnit})
                            </span>
                          </div>
                        )}
                        <button
                          type="button"
                          aria-label={`เอาออก ${item.sn || item.product_name}`}
                          onClick={() => handleRemoveFromStaging(index)}
                          className="w-10 h-10 flex items-center justify-center rounded-xl bg-red-50 text-red-500 hover:bg-red-500 hover:text-white transition-all shadow-sm border border-red-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                          title="เอาออก"
                        >
                          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

      </div>
      
      {/* Export Modal */}
      <ExportModal 
        isOpen={showExportModal}
        onClose={() => setShowExportModal(false)}
        data={stagedItems}
        title="ส่งออกรายการนำออก (Dispatch)"
        fileNamePrefix="Dispatch_Staging"
      />
      
      {/* Stock Selection Modal */}
      <StockSelectionModal 
        isOpen={showStockModal}
        onClose={() => setShowStockModal(false)}
        onSelect={handleSelectFromStock}
      />
    </div>
  );
}
