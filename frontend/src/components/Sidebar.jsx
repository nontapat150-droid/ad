import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import ProfileModal from './ProfileModal';
import { useBranding } from '../context/BrandingContext';
import { getImageUrl } from '../utils/imageUtils';

// ── Menu Definition (Admin Inventory System) ────────────────────────────────
const ADMIN_MENU_GROUPS = [
  {
    label: 'เมนูหลัก',
    items: [
      { key: 'home',           label: 'หน้าแรก',                  icon: HomeIcon      },
      { key: 'inventory',      label: 'ระบบคลัง',                 icon: InventoryIcon },
      { key: 'fibre_closeout', label: 'ปิดงานติดตั้ง',            icon: CloseoutIcon  },
      { key: 'bag',            label: 'กระเป๋าช่าง',               icon: BagIcon       },
      { key: 'customers', label: 'ข้อมูลลูกค้า',              icon: CustomersIcon },
      { key: 'users',     label: 'จัดการรายชื่อช่าง / ผู้ใช้', icon: UsersIcon     },
    ],
  },
];

const NAV_PATHS = {
  home: '/dashboard',
  dashboard: '/dashboard',
  inventory: '/inventory',
  fibre_closeout: '/fibre-closeout',
  bag: '/bag',
  customers: '/customers',
  users: '/users',
};

export default function Sidebar({ open, onClose, activeKey, onNavigate }) {
  const { user, logout } = useAuth();
  const { branding } = useBranding();
  const sidebarRef = useRef(null);
  const [isCollapsed, setIsCollapsed] = useState(() => localStorage.getItem('sidebar_collapsed') === 'true');
  const [profileOpen, setProfileOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-width', isCollapsed ? '80px' : '272px');
    localStorage.setItem('sidebar_collapsed', isCollapsed);
  }, [isCollapsed]);

  // Close on outside click (mobile)
  useEffect(() => {
    const handler = (e) => {
      if (open && window.innerWidth < 768 && sidebarRef.current && !sidebarRef.current.contains(e.target)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, onClose]);

  // Lock body scroll when sidebar open on mobile
  useEffect(() => {
    if (open && window.innerWidth < 768) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  const userRoles = user?.roles || [user?.role || ''];
  const initials = user?.full_name ? user.full_name.substring(0, 2).toUpperCase() : 'A';
  const normalizedActiveKey = activeKey === 'dashboard' ? 'home' : activeKey;

  const handleNav = (key) => {
    onNavigate?.(key);
    if (!onNavigate) {
      const target = NAV_PATHS[key] || '/dashboard';
      navigate(target);
    }
    if (window.innerWidth < 768) onClose();
  };

  return (
    <>
      {/* ── Overlay (mobile) ─────────────────────────────── */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-[#1F2937]/60 backdrop-blur-sm transition-opacity duration-300 md:hidden ${
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden="true"
      />

      {/* ── Sidebar Panel ────────────────────────────────── */}
      <aside
        ref={sidebarRef}
        className={`fixed top-0 left-0 bottom-0 z-50 w-[var(--sidebar-width)] flex flex-col transition-[width,transform] duration-300 ease-out md:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{
          background: '#1F2937',
          borderRight: '1px solid rgba(163,230,53,0.12)',
          boxShadow: '4px 0 24px rgba(0,0,0,0.25)',
        }}
      >
        {/* ── Header: Logo + Brand ─────────────────────── */}
        <div className={`${isCollapsed ? 'px-3 pt-4 pb-3' : 'px-5 pt-6 pb-4'} transition-all`} style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
          <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'} ${isCollapsed ? 'mb-3' : 'mb-5'}`}>
            <div className="flex items-center gap-3">
              {branding?.website_logo ? (
                <img src={getImageUrl(branding.website_logo, 'branding')} alt="Logo" className="w-9 h-9 object-contain rounded-xl shrink-0" />
              ) : (
                <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-md"
                  style={{ background: 'linear-gradient(135deg, #A3E635, #65a30d)', boxShadow: '0 4px 12px rgba(163,230,53,0.3)' }}>
                  <svg className="w-5 h-5 text-[#1F2937]" viewBox="0 0 24 24" fill="none">
                    <path d="M12 18a1 1 0 100-2 1 1 0 000 2z" fill="currentColor"/>
                    <path d="M8.5 14.5a5 5 0 017 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                    <path d="M5.5 11.5a9 9 0 0113 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                    <path d="M2.5 8.5a13 13 0 0119 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                  </svg>
                </div>
              )}
              {!isCollapsed && (
                <div>
                  <p className="text-white font-black text-base leading-tight">{branding?.website_name || 'Bonus'}</p>
                  <p className="text-[#A3E635] text-[10px] font-bold tracking-widest uppercase">Inventory Admin</p>
                </div>
              )}
            </div>

            {/* Collapse btn (desktop only) */}
            {!isCollapsed && (
              <button
                type="button"
                onClick={() => setIsCollapsed(true)}
                className="hidden md:flex w-7 h-7 rounded-lg items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/10 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635]"
                title="ย่อ Sidebar"
                aria-label="ย่อเมนูด้านข้าง"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
                </svg>
              </button>
            )}
            {/* Close btn (mobile only) */}
            {!isCollapsed && (
              <button
                type="button"
                onClick={onClose}
                className="md:hidden w-8 h-8 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/10 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635]"
                aria-label="ปิดเมนู"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>

          {/* User card */}
          {isCollapsed ? (
            <div className="flex flex-col items-center gap-2">
              <div
                onClick={() => setProfileOpen(true)}
                className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-[#1F2937] text-sm shadow-md cursor-pointer overflow-hidden hover:ring-2 hover:ring-[#A3E635]/50 transition-all"
                style={{ background: 'linear-gradient(135deg, #A3E635, #65a30d)' }}
                title={user?.full_name || 'Profile'}
              >
                {user?.profile_image ? (
                  <img src={getImageUrl(user.profile_image, 'profiles')} alt="Profile" className="w-full h-full object-cover" />
                ) : initials}
              </div>
              <button
                type="button"
                onClick={() => setIsCollapsed(false)}
                className="hidden md:flex w-7 h-7 rounded-lg items-center justify-center text-[#6B7280] hover:text-white hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635]"
                title="ขยาย Sidebar"
                aria-label="ขยายเมนูด้านข้าง"
              >
                <svg className="w-4 h-4 rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
                </svg>
              </button>
            </div>
          ) : (
            <div
              onClick={() => setProfileOpen(true)}
              className="flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-all hover:bg-white/5 group"
              style={{ border: '1px solid rgba(163,230,53,0.15)', background: 'rgba(163,230,53,0.05)' }}
            >
              <div className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-[#1F2937] text-sm shadow-md shrink-0 overflow-hidden"
                style={{ background: 'linear-gradient(135deg, #A3E635, #65a30d)' }}>
                {user?.profile_image ? (
                  <img src={getImageUrl(user.profile_image, 'profiles')} alt="Profile" className="w-full h-full object-cover" />
                ) : initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-white font-bold text-sm truncate leading-tight">{user?.full_name || 'ผู้ดูแลระบบ'}</p>
                <div className="flex items-center flex-wrap gap-1 mt-1">
                  {userRoles.map((r, i) => {
                    const label = r === 'super_admin' ? 'Super Admin'
                      : r === 'admin' ? 'แอดมิน'
                      : r;
                    return (
                      <span key={i} className="text-[9px] font-bold text-[#1F2937] bg-[#A3E635] rounded px-1.5 py-0.5 leading-none">{label}</span>
                    );
                  })}
                </div>
              </div>
              <div className="w-2.5 h-2.5 rounded-full shrink-0 bg-[#A3E635]" style={{ boxShadow: '0 0 8px rgba(163,230,53,0.6)' }} />
            </div>
          )}
        </div>

        {/* ── Navigation ───────────────────────────────── */}
        <nav className={`flex-1 overflow-y-auto py-3 space-y-4 min-h-0 custom-scrollbar ${isCollapsed ? 'px-2' : 'px-3'}`}>
          {ADMIN_MENU_GROUPS.map((group) => (
            <div key={group.label}>
              <p className={`text-[10px] font-bold tracking-[0.18em] uppercase px-3 mb-2 transition-opacity ${isCollapsed ? 'opacity-0 h-0 overflow-hidden' : 'opacity-100'}`}
                style={{ color: 'rgba(163,230,53,0.55)' }}>
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const isActive = normalizedActiveKey === item.key;

                  return (
                    <button
                      type="button"
                      key={item.key}
                      onClick={(e) => {
                        e.preventDefault();
                        handleNav(item.key);
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      aria-label={isCollapsed ? item.label : undefined}
                      title={isCollapsed ? item.label : undefined}
                      className={`w-full flex items-center gap-3 rounded-xl transition-all duration-200 relative group overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] ${
                        isCollapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5'
                      }`}
                      style={
                        isActive
                          ? {
                              background: 'linear-gradient(135deg, rgba(163,230,53,0.18), rgba(101,163,13,0.12))',
                              border: '1px solid rgba(163,230,53,0.35)',
                            }
                          : {
                              background: 'transparent',
                              border: '1px solid transparent',
                            }
                      }
                      onMouseEnter={(e) => {
                        if (!isActive) {
                          e.currentTarget.style.background = 'rgba(255,255,255,0.05)';
                          e.currentTarget.style.border = '1px solid rgba(255,255,255,0.08)';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!isActive) {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.border = '1px solid transparent';
                        }
                      }}
                    >
                      {isActive && (
                        <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-3/5 rounded-r-full bg-[#A3E635]"
                          style={{ boxShadow: '0 0 6px rgba(163,230,53,0.5)' }} />
                      )}

                      <div
                        className={`flex items-center justify-center shrink-0 rounded-lg transition-all duration-200 ${
                          isCollapsed ? 'w-9 h-9' : 'w-8 h-8'
                        } ${
                          isActive ? 'text-[#A3E635]' : 'text-[#6B7280] group-hover:text-[#D1D5DB]'
                        }`}
                        style={isActive ? { background: 'rgba(163,230,53,0.15)' } : { background: 'transparent' }}
                      >
                        <item.icon active={isActive} />
                      </div>

                      {!isCollapsed && (
                        <span className={`text-sm flex-1 text-left transition-colors duration-200 whitespace-nowrap overflow-hidden text-ellipsis ${
                          isActive ? 'font-bold text-white' : 'font-medium text-[#9CA3AF] group-hover:text-[#E5E7EB]'
                        }`}>
                          {item.label}
                        </span>
                      )}

                      {!isCollapsed && isActive && (
                        <svg className="w-3 h-3 text-[#A3E635] shrink-0" fill="currentColor" viewBox="0 0 8 8">
                          <circle cx="4" cy="4" r="3" />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* ── Footer: Logout ───────────────────────────── */}
        <div className={`py-3 ${isCollapsed ? 'px-2' : 'px-3'}`} style={{ borderTop: '1px solid rgba(255,255,255,0.07)' }}>
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); logout(); }}
            className={`w-full flex items-center gap-3 py-2.5 rounded-xl transition-all text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 ${
              isCollapsed ? 'justify-center px-0' : 'px-3'
            }`}
            style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.18)' }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(239,68,68,0.15)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(239,68,68,0.08)'; }}
            title={isCollapsed ? 'ออกจากระบบ' : undefined}
            aria-label={isCollapsed ? 'ออกจากระบบ' : undefined}
          >
            <div className="w-8 h-8 rounded-lg bg-red-500/15 flex items-center justify-center group-hover:bg-red-500/25 transition-colors shrink-0">
              <LogoutIcon />
            </div>
            {!isCollapsed && (
              <span className="text-sm font-semibold text-red-400 group-hover:text-red-300 transition-colors">ออกจากระบบ</span>
            )}
          </button>

          {!isCollapsed && (
            <p className="text-center text-[10px] mt-3" style={{ color: 'rgba(163,230,53,0.35)' }}>
              Bonus Inventory Admin
            </p>
          )}
        </div>
      </aside>

      {/* Profile Modal */}
      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />

      {/* ── Mobile Bottom Navigation Bar ──────────────────── */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 flex items-center bg-[#1F2937] border-t border-white/10 safe-area-pb"
        style={{ boxShadow: '0 -4px 24px rgba(0,0,0,0.25)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <button
          type="button"
          onClick={() => handleNav('home')}
          aria-current={normalizedActiveKey === 'home' ? 'page' : undefined}
          className={`flex-1 flex flex-col items-center justify-center py-2.5 gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A3E635] ${normalizedActiveKey === 'home' ? 'text-[#A3E635]' : 'text-[#9CA3AF]'}`}
        >
          <HomeIcon active={normalizedActiveKey === 'home'} />
          <span className="text-[9px] font-bold">หน้าแรก</span>
        </button>
        <button
          type="button"
          onClick={() => handleNav('inventory')}
          aria-current={normalizedActiveKey === 'inventory' ? 'page' : undefined}
          className={`flex-1 flex flex-col items-center justify-center py-2.5 gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A3E635] ${normalizedActiveKey === 'inventory' ? 'text-[#A3E635]' : 'text-[#9CA3AF]'}`}
        >
          <InventoryIcon active={normalizedActiveKey === 'inventory'} />
          <span className="text-[9px] font-bold">คลังสินค้า</span>
        </button>
        <button
          type="button"
          onClick={() => handleNav('bag')}
          aria-current={normalizedActiveKey === 'bag' ? 'page' : undefined}
          className={`flex-1 flex flex-col items-center justify-center py-2.5 gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A3E635] ${normalizedActiveKey === 'bag' ? 'text-[#A3E635]' : 'text-[#9CA3AF]'}`}
        >
          <BagIcon active={normalizedActiveKey === 'bag'} />
          <span className="text-[9px] font-bold">กระเป๋าช่าง</span>
        </button>
        <button
          type="button"
          onClick={() => handleNav('customers')}
          aria-current={normalizedActiveKey === 'customers' ? 'page' : undefined}
          className={`flex-1 flex flex-col items-center justify-center py-2.5 gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A3E635] ${normalizedActiveKey === 'customers' ? 'text-[#A3E635]' : 'text-[#9CA3AF]'}`}
        >
          <CustomersIcon active={normalizedActiveKey === 'customers'} />
          <span className="text-[9px] font-bold">ลูกค้า</span>
        </button>
        <button
          type="button"
          onClick={() => handleNav('users')}
          aria-current={normalizedActiveKey === 'users' ? 'page' : undefined}
          className={`flex-1 flex flex-col items-center justify-center py-2.5 gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A3E635] ${normalizedActiveKey === 'users' ? 'text-[#A3E635]' : 'text-[#9CA3AF]'}`}
        >
          <UsersIcon active={normalizedActiveKey === 'users'} />
          <span className="text-[9px] font-bold">รายชื่อช่าง</span>
        </button>
      </nav>
    </>
  );
}

// ── Icons ────────────────────────────────────────────────────────────────────
function HomeIcon({ active }) {
  return <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2.2 : 1.75}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
  </svg>;
}
function InventoryIcon({ active }) {
  return <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2.2 : 1.75}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
  </svg>;
}
function CloseoutIcon({ active }) {
  return <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2.2 : 1.75}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
  </svg>;
}
function BagIcon({ active }) {
  return <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2.2 : 1.75}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
  </svg>;
}
function CustomersIcon({ active }) {
  return <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2.2 : 1.75}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
  </svg>;
}
function UsersIcon({ active }) {
  return <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2.2 : 1.75}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
  </svg>;
}
function LogoutIcon() {
  return <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} className="text-red-400">
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
  </svg>;
}
