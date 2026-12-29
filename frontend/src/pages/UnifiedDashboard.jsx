import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import { useAuth } from '../context/AuthContext';
import ThemeToggle from '../components/ThemeToggle';
import { useBranding } from '../context/BrandingContext';
import { getImageUrl } from '../utils/imageUtils';
import ManualModal from '../components/ManualModal';
import ManualHelpButton from '../components/ManualHelpButton';

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'สวัสดีตอนเช้า';
  if (h < 17) return 'สวัสดีตอนบ่าย';
  return 'สวัสดีตอนเย็น';
}

const NAV_CARDS = [
  {
    key: 'inventory',
    path: '/inventory',
    title: 'ระบบคลังสินค้า',
    desc: 'สต๊อก, นำเข้า, เบิกจ่าย (รวมเบิกย้อนหลัง), คืนของ, สรุปรายเดือน & Export Excel',
    badge: 'หลัก',
    accent: 'from-[#A3E635] to-[#65a30d]',
    iconBg: 'bg-[#A3E635]/20 text-[#4D7C0F]',
    icon: (
      <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
      </svg>
    ),
  },
  {
    key: 'fibre_closeout',
    path: '/fibre-closeout',
    title: 'ปิดงานติดตั้ง (Fibre Closeout)',
    desc: 'ตรวจรูปหลักฐานปิดงานจาก LINE, ผลอ่าน AI, นำเข้า Excel และดาวน์โหลดรายงาน',
    badge: 'งานติดตั้ง',
    accent: 'from-lime-500 to-green-600',
    iconBg: 'bg-lime-100 text-lime-700',
    icon: (
      <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
      </svg>
    ),
  },
  {
    key: 'bag',
    path: '/bag',
    title: 'กระเป๋าช่าง',
    desc: 'ตรวจสอบว่าแอดมินเบิกอุปกรณ์อะไรให้ช่างแต่ละคน พร้อมประวัติการเบิก/โอน/คืน',
    badge: 'ติดตามอุปกรณ์',
    accent: 'from-amber-500 to-orange-500',
    iconBg: 'bg-amber-100 text-amber-700',
    icon: (
      <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
      </svg>
    ),
  },
  {
    key: 'users',
    path: '/users',
    title: 'รายชื่อช่าง / จัดการผู้ใช้',
    desc: 'รายชื่อช่างและทีม (ไม่ต้องเข้าระบบ) พร้อมจัดการบัญชีผู้ดูแลระบบ',
    badge: 'ทีม & ผู้ใช้',
    accent: 'from-sky-500 to-blue-600',
    iconBg: 'bg-sky-100 text-sky-700',
    icon: (
      <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
      </svg>
    ),
  },
  {
    key: 'customers',
    path: '/customers',
    title: 'ข้อมูลลูกค้า',
    desc: 'ตรวจสอบและค้นหารายชื่อลูกค้าในระบบ',
    badge: 'ลูกค้า',
    accent: 'from-emerald-500 to-teal-600',
    iconBg: 'bg-emerald-100 text-emerald-700',
    icon: (
      <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
      </svg>
    ),
  },
];

export default function UnifiedDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showManualModal, setShowManualModal] = useState(false);
  const { branding } = useBranding();

  const userRoles = user?.roles || (user?.role ? [user.role] : []);
  const isSuperAdmin = userRoles.includes('super_admin');
  const firstName = user?.full_name?.split(' ')[0] || 'ผู้ดูแลระบบ';
  const greeting = getGreeting();
  const todayDate = new Date().toLocaleDateString('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const roleLabel = isSuperAdmin ? 'Super Admin' : 'Admin';

  return (
    <div className="flex h-dvh font-sans overflow-hidden bg-[#F3F4F6] dark:bg-slate-900">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} activeKey="home" />

      <div className="flex-1 flex flex-col min-w-0 md:ml-[var(--sidebar-width)] transition-[margin] duration-300 ease-out overflow-hidden">
        {/* ── Header ── */}
        <header
          className="sticky top-0 z-30 flex items-center gap-3 px-4 h-14 bg-white dark:bg-slate-800 border-b border-[#E5E7EB] dark:border-slate-700 shrink-0"
          style={{ boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}
        >
          <button
            onClick={() => setSidebarOpen(true)}
            className="md:hidden flex flex-col items-center justify-center gap-[5px] w-9 h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#F3F4F6] transition-colors active:scale-95"
            aria-label="เปิดเมนู"
          >
            <span className="block w-[16px] h-[2px] rounded-full bg-[#374151]" />
            <span className="block w-[16px] h-[2px] rounded-full bg-[#374151]" />
            <span className="block w-[16px] h-[2px] rounded-full bg-[#374151]" />
          </button>

          <div className="flex-1 flex items-center gap-2 min-w-0">
            {branding?.website_logo ? (
              <img src={getImageUrl(branding.website_logo, 'branding')} alt="Logo" className="w-7 h-7 object-contain rounded-lg shrink-0" />
            ) : (
              <div
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{ background: 'linear-gradient(135deg, #A3E635, #65a30d)' }}
              >
                <svg className="w-4 h-4 text-[#1F2937]" viewBox="0 0 24 24" fill="none">
                  <path d="M12 18a1 1 0 100-2 1 1 0 000 2z" fill="currentColor" />
                  <path d="M8.5 14.5a5 5 0 017 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  <path d="M5.5 11.5a9 9 0 0113 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </div>
            )}
            <span className="text-[#1F2937] dark:text-slate-100 font-bold text-base truncate">
              แดชบอร์ดจัดการคลังสินค้า
            </span>
          </div>

          <ManualHelpButton onClick={() => setShowManualModal(true)} />
          <ThemeToggle />
        </header>

        <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8 pb-24 md:pb-8">
          <div className="max-w-6xl mx-auto w-full space-y-6">
            {/* ── Hero Greeting Banner ── */}
            <div
              className="relative overflow-hidden rounded-2xl p-6 md:p-8"
              style={{ background: 'linear-gradient(135deg, #1F2937 0%, #374151 50%, #1a2535 100%)' }}
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-[#A3E635] to-transparent opacity-90" />
              <div className="absolute -right-8 -top-8 w-40 h-40 rounded-full border border-[#A3E635]/15" />
              <div className="absolute right-20 bottom-0 translate-y-1/2 w-24 h-24 rounded-full border border-[#A3E635]/10" />

              <div className="relative z-10">
                <div className="flex items-center flex-wrap gap-2 mb-2">
                  <span className="text-[10px] font-bold text-[#A3E635] bg-[#A3E635]/10 border border-[#A3E635]/25 px-2.5 py-1 rounded-full tracking-widest uppercase">
                    {roleLabel}
                  </span>
                  <span className="text-[#9CA3AF] text-xs">{todayDate}</span>
                </div>
                <h1 className="text-white text-2xl md:text-3xl font-black leading-snug">
                  {greeting}, <span className="text-[#A3E635]">{firstName}</span>
                </h1>
                <p className="text-[#9CA3AF] text-sm mt-2">
                  เลือกเมนูเพื่อจัดการคลังสินค้า รายชื่อช่าง และข้อมูลลูกค้า
                </p>
              </div>
            </div>

            {/* ── Navigation Cards ── */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {NAV_CARDS.map((card) => (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => navigate(card.path)}
                  className="group relative text-left bg-white dark:bg-slate-800 rounded-2xl border border-[#E5E7EB] dark:border-slate-700 p-6 shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-all flex flex-col justify-between overflow-hidden"
                >
                  <div className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${card.accent}`} />

                  <div>
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${card.iconBg}`}>
                        {card.icon}
                      </div>
                      <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#F3F4F6] dark:bg-slate-700 text-[#4B5563] dark:text-slate-200 border border-[#E5E7EB] dark:border-slate-600">
                        {card.badge}
                      </span>
                    </div>
                    <h2 className="text-lg font-black text-[#1F2937] dark:text-slate-100 group-hover:text-[#4D7C0F] transition-colors">
                      {card.title}
                    </h2>
                    <p className="text-sm text-[#6B7280] dark:text-slate-400 mt-1.5 leading-relaxed">
                      {card.desc}
                    </p>
                  </div>

                  <div className="mt-5 pt-4 border-t border-[#F3F4F6] dark:border-slate-700 flex items-center justify-between text-sm font-bold text-[#1F2937] dark:text-slate-100">
                    <span>เข้าใช้งาน</span>
                    <svg
                      className="w-4 h-4 text-[#65a30d] transition-transform group-hover:translate-x-1"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2.5}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                    </svg>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </main>
      </div>

      <ManualModal
        isOpen={showManualModal}
        onClose={() => setShowManualModal(false)}
        userRoles={userRoles}
        pageName="dashboard"
      />
    </div>
  );
}
