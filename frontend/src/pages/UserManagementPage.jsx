import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../api/axios';
import Sidebar from '../components/Sidebar';
import { useAuth } from '../context/AuthContext';
import Swal from 'sweetalert2';
import TeamManagementModal from '../components/TeamManagementModal';
import ThemeToggle from '../components/ThemeToggle';
import ManualModal from '../components/ManualModal';
import ManualHelpButton from '../components/ManualHelpButton';
import { AppSelectField } from '../components/DispatchFilterFields';

const ADMIN_ROLES = ['admin', 'super_admin'];

const TECH_ROLE_OPTIONS = [
  { value: 'technician', label: 'ช่าง Office', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  { value: 'ma_technician', label: 'ช่าง MA', badge: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
  { value: 'contractor_office', label: 'รับเหมาติดตั้ง (Office)', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { value: 'contractor_ma', label: 'รับเหมา MA', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
];

function getTechRoleBadge(role) {
  const match = TECH_ROLE_OPTIONS.find((r) => r.value === role) || {
    label: role || 'ช่าง Office',
    badge: 'bg-slate-100 text-slate-600 border-slate-200',
  };
  return <span className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border ${match.badge}`}>{match.label}</span>;
}

const STATUS_OPTIONS = [
  { value: 'approved', label: 'ใช้งานปกติ' },
  { value: 'pending', label: 'รออนุมัติ' },
  { value: 'rejected', label: 'ถูกระงับ' },
];

function userHasRole(u, roleName) {
  const roles = u?.roles && u.roles.length ? u.roles : [u?.role];
  return roles.includes(roleName);
}

function isAdminAccount(u) {
  return ADMIN_ROLES.some((r) => userHasRole(u, r));
}

export default function UserManagementPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showManualModal, setShowManualModal] = useState(false);
  const { user } = useAuth();

  const currentUserRoles = user?.roles || (user?.role ? [user.role] : []);
  const isCurrentSuperAdmin = currentUserRoles.includes('super_admin');

  const [activeTab, setActiveTab] = useState('technicians'); // 'technicians' | 'admins'
  const [users, setUsers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingTech, setEditingTech] = useState(null);
  const [editingAdmin, setEditingAdmin] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [isTeamModalOpen, setTeamModalOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [filterTeam, setFilterTeam] = useState('');
  const [filterTechRole, setFilterTechRole] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, tRes] = await Promise.all([
        api.get('/users'),
        api.get('/users/teams'),
      ]);
      setUsers(uRes.data);
      setTeams(tRes.data);
    } catch (err) {
      console.error(err);
      Swal.fire({ icon: 'error', title: 'เกิดข้อผิดพลาดในการโหลดข้อมูล' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [uRes, tRes] = await Promise.all([
          api.get('/users'),
          api.get('/users/teams'),
        ]);
        if (!active) return;
        setUsers(uRes.data);
        setTeams(tRes.data);
      } catch (err) {
        if (!active) return;
        console.error(err);
        Swal.fire({ icon: 'error', title: 'เกิดข้อผิดพลาดในการโหลดข้อมูล' });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const technicians = useMemo(
    () => users.filter((u) => !isAdminAccount(u)),
    [users]
  );

  const admins = useMemo(
    () => users.filter((u) => isAdminAccount(u)),
    [users]
  );

  const filteredTechs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return technicians.filter((u) => {
      if (q && !(u.full_name || '').toLowerCase().includes(q)) return false;
      if (filterTechRole && !userHasRole(u, filterTechRole)) return false;
      if (filterTeam) {
        if (filterTeam === 'none') {
          if (u.team_id) return false;
        } else if (String(u.team_id || '') !== filterTeam) return false;
      }
      return true;
    });
  }, [technicians, search, filterTeam, filterTechRole]);

  const filteredAdmins = useMemo(() => {
    const q = search.trim().toLowerCase();
    return admins.filter((u) => {
      if (!q) return true;
      return `${u.full_name || ''} ${u.username || ''}`.toLowerCase().includes(q);
    });
  }, [admins, search]);

  const hasActiveFilter = Boolean(search.trim() || (activeTab === 'technicians' && (filterTeam || filterTechRole)));

  const clearFilters = () => {
    setSearch('');
    setFilterTeam('');
    setFilterTechRole('');
  };

  const handleDelete = async (target) => {
    if (!isCurrentSuperAdmin && userHasRole(target, 'super_admin')) {
      Swal.fire({ icon: 'warning', title: 'ไม่มีสิทธิ์', text: 'เฉพาะ Super Admin เท่านั้นที่ลบผู้ดูแลระบบสูงสุดได้' });
      return;
    }

    const result = await Swal.fire({
      title: 'ยืนยันการลบ?',
      text: `คุณต้องการลบ "${target.full_name}" ออกจากระบบใช่หรือไม่?`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#9CA3AF',
      cancelButtonText: 'ยกเลิก',
      confirmButtonText: 'ใช่, ลบเลย',
    });

    if (!result.isConfirmed) return;

    setDeletingId(target.id);
    try {
      await api.delete(`/users/${target.id}`);
      Swal.fire({ icon: 'success', title: 'ลบข้อมูลเรียบร้อยแล้ว', showConfirmButton: false, timer: 1500 });
      fetchData();
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'เกิดข้อผิดพลาด', text: err.response?.data?.error || 'เกิดข้อผิดพลาดในการลบข้อมูล' });
    } finally {
      setDeletingId(null);
    }
  };

  const getRoleBadge = (role) => {
    const isSuper = role === 'super_admin';
    return (
      <span className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
        isSuper ? 'bg-purple-50 text-purple-600 border-purple-200' : 'bg-indigo-50 text-indigo-600 border-indigo-200'
      }`}>
        {isSuper ? 'ผู้ดูแลระบบสูงสุด' : 'แอดมิน'}
      </span>
    );
  };

  const getStatusBadge = (status) => {
    const statuses = {
      approved: { label: 'ใช้งานปกติ', color: 'text-emerald-600 bg-emerald-50 border-emerald-200' },
      pending: { label: 'รออนุมัติ', color: 'text-amber-600 bg-amber-50 border-amber-200' },
      rejected: { label: 'ถูกระงับ', color: 'text-red-600 bg-red-50 border-red-200' },
    };
    const s = statuses[status] || statuses.approved;
    return <span className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${s.color}`}>{s.label}</span>;
  };

  return (
    <div className="flex h-dvh bg-[#F9FAFB] text-[#1F2937] font-sans overflow-hidden selection:bg-[#A3E635] selection:text-[#1F2937]">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} activeKey="users" />

      <div className="flex-1 flex flex-col h-dvh overflow-hidden min-w-0 md:ml-[var(--sidebar-width)] transition-[margin] duration-300 ease-out">
        {/* Header */}
        <header className="bg-white shadow-sm border-b border-[#E5E7EB] flex-shrink-0 z-10">
          <div className="max-w-7xl mx-auto px-4 lg:px-8 h-20 flex items-center justify-between">
            <div className="flex items-center gap-4 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="เปิดเมนู"
                className="md:hidden w-11 h-11 flex items-center justify-center rounded-2xl bg-[#F9FAFB] border border-[#E5E7EB] text-[#1F2937] hover:bg-[#F3F4F6] transition-colors active:scale-95 shrink-0"
              >
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-black text-[#1F2937] tracking-tight truncate">
                  {activeTab === 'technicians' ? 'รายชื่อช่างและทีม' : 'บัญชีผู้ดูแลระบบ (Admin)'}
                </h1>
                <p className="text-sm font-medium text-[#9CA3AF] hidden sm:block">
                  {activeTab === 'technicians'
                    ? 'จัดการเฉพาะชื่อช่างและทีม (ช่างไม่ต้องเข้าสู่ระบบ)'
                    : 'จัดการบัญชีแอดมินสำหรับเข้าสู่ระบบคลังสินค้า'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <ManualHelpButton onClick={() => setShowManualModal(true)} />
              <ThemeToggle />
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 pb-24 md:pb-8">
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Tabs + Action Bar */}
            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 bg-white p-3 rounded-2xl border border-[#E5E7EB] shadow-sm">
              <div role="tablist" aria-label="หมวดหมู่ผู้ใช้งาน" className="flex bg-[#F3F4F6] p-1 rounded-xl w-full md:w-auto">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'technicians'}
                  onClick={() => { setActiveTab('technicians'); clearFilters(); }}
                  className={`flex-1 md:flex-none px-5 py-2 rounded-lg text-sm font-black transition-all ${
                    activeTab === 'technicians' ? 'bg-white text-[#1F2937] shadow-sm' : 'text-[#6B7280] hover:text-[#1F2937]'
                  }`}
                >
                  รายชื่อช่าง ({technicians.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'admins'}
                  onClick={() => { setActiveTab('admins'); clearFilters(); }}
                  className={`flex-1 md:flex-none px-5 py-2 rounded-lg text-sm font-black transition-all ${
                    activeTab === 'admins' ? 'bg-white text-[#1F2937] shadow-sm' : 'text-[#6B7280] hover:text-[#1F2937]'
                  }`}
                >
                  ผู้ดูแลระบบ ({admins.length})
                </button>
              </div>

              <div className="flex gap-3 w-full md:w-auto">
                {activeTab === 'technicians' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setTeamModalOpen(true)}
                      className="flex-1 md:flex-none px-5 py-2.5 rounded-xl font-bold transition-all border-2 border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F9FAFB] active:scale-95 shadow-sm flex items-center justify-center gap-2"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                      </svg>
                      จัดการทีม
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTech({ full_name: '', team_id: '', role: 'technician' })}
                      className="flex-1 md:flex-none px-5 py-2.5 rounded-xl font-black transition-all flex items-center justify-center gap-2 shadow-[0_4px_15px_rgba(163,230,53,0.3)] active:scale-95 bg-[#A3E635] text-[#1F2937] hover:bg-[#84CC16]"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                      </svg>
                      เพิ่มช่าง
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingAdmin({ username: '', full_name: '', password: '', role: 'admin', status: 'approved' })}
                    className="flex-1 md:flex-none px-5 py-2.5 rounded-xl font-black transition-all flex items-center justify-center gap-2 shadow-[0_4px_15px_rgba(163,230,53,0.3)] active:scale-95 bg-[#A3E635] text-[#1F2937] hover:bg-[#84CC16]"
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                    </svg>
                    เพิ่มแอดมิน
                  </button>
                )}
              </div>
            </div>

            {/* Filter Bar */}
            <div className="bg-white rounded-2xl border border-[#E5E7EB] shadow-sm p-4 sm:p-5">
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-black text-[#1F2937]">
                  {activeTab === 'technicians' ? 'ค้นหาช่าง' : 'ค้นหาผู้ดูแลระบบ'}
                </span>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-xs font-bold text-[#9CA3AF] hover:text-red-500 transition-colors"
                  >
                    ล้างตัวกรอง
                  </button>
                )}
              </div>
              <div className={`grid grid-cols-1 ${activeTab === 'technicians' ? 'sm:grid-cols-3' : ''} gap-3`}>
                <div className="relative">
                  <svg className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                  </svg>
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={activeTab === 'technicians' ? 'ค้นหาชื่อช่าง...' : 'ค้นหาชื่อหรือ username...'}
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-medium text-[#1F2937] outline-none focus:border-[#A3E635] focus:ring-2 focus:ring-[#A3E635]/20 focus:bg-white transition-all"
                  />
                </div>
                {activeTab === 'technicians' && (
                  <>
                    <AppSelectField
                      label=""
                      value={filterTechRole}
                      onChange={setFilterTechRole}
                      options={TECH_ROLE_OPTIONS.map((r) => ({ value: r.value, label: r.label }))}
                      placeholder="ทุกบทบาท (Office / MA)"
                    />
                    <AppSelectField
                      label=""
                      value={filterTeam}
                      onChange={setFilterTeam}
                      options={[
                        { value: 'none', label: '— ไม่มีทีม —' },
                        ...teams.map((t) => ({ value: String(t.id), label: t.team_name })),
                      ]}
                      placeholder="ทุกทีม"
                      searchable
                    />
                  </>
                )}
              </div>
            </div>

            {/* Table Area */}
            <div className="bg-white rounded-3xl border border-[#E5E7EB] shadow-sm overflow-hidden">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-20 space-y-4">
                  <div className="w-10 h-10 rounded-full border-4 border-[#A3E635]/30 border-t-[#A3E635] animate-spin" />
                  <span className="text-sm font-bold text-[#9CA3AF]">กำลังโหลดข้อมูล...</span>
                </div>
              ) : activeTab === 'technicians' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB]">
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider">ชื่อช่าง</th>
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider">บทบาท</th>
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider">ทีม</th>
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider text-right">จัดการ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {filteredTechs.map((u) => (
                        <tr key={u.id} className="hover:bg-[#F9FAFB] transition-colors">
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-xl bg-[#A3E635]/20 text-[#4D7C0F] flex items-center justify-center font-black text-sm shrink-0">
                                {u.full_name?.charAt(0)?.toUpperCase() || '?'}
                              </div>
                              <p className="font-bold text-[#1F2937]">{u.full_name}</p>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            {getTechRoleBadge(u.role)}
                          </td>
                          <td className="py-4 px-6">
                            {u.team_name ? (
                              <span className="inline-flex items-center px-3 py-1 rounded-lg bg-[#F3F4F6] text-[#1F2937] text-xs font-bold border border-[#E5E7EB]">
                                {u.team_name}
                              </span>
                            ) : (
                              <span className="text-xs font-medium text-[#9CA3AF]">— ไม่มีทีม —</span>
                            )}
                          </td>
                          <td className="py-4 px-6 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingTech(u)}
                                className="px-3 py-1.5 rounded-xl bg-[#F3F4F6] hover:bg-[#A3E635]/30 text-[#1F2937] text-xs font-bold transition-colors"
                              >
                                แก้ไข
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === u.id}
                                onClick={() => handleDelete(u)}
                                className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold transition-colors disabled:opacity-50"
                              >
                                ลบ
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {filteredTechs.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-12 text-center text-sm font-bold text-[#9CA3AF]">
                            ไม่พบรายชื่อช่าง
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB]">
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider">ชื่อ / Username</th>
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider">บทบาท</th>
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider">สถานะ</th>
                        <th className="py-4 px-6 text-xs font-black text-[#6B7280] uppercase tracking-wider text-right">จัดการ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {filteredAdmins.map((u) => {
                        const targetIsSuper = userHasRole(u, 'super_admin');
                        const canManage = isCurrentSuperAdmin || !targetIsSuper;
                        return (
                          <tr key={u.id} className="hover:bg-[#F9FAFB] transition-colors">
                            <td className="py-4 px-6">
                              <p className="font-bold text-[#1F2937]">{u.full_name}</p>
                              <p className="text-xs font-medium text-[#6B7280]">@{u.username}</p>
                            </td>
                            <td className="py-4 px-6">
                              <div className="flex flex-wrap gap-1">
                                {(u.roles && u.roles.length ? u.roles : [u.role])
                                  .filter((r) => ADMIN_ROLES.includes(r))
                                  .map((r) => (
                                    <span key={r}>{getRoleBadge(r)}</span>
                                  ))}
                              </div>
                            </td>
                            <td className="py-4 px-6">{getStatusBadge(u.status)}</td>
                            <td className="py-4 px-6 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={!canManage}
                                  onClick={() => setEditingAdmin(u)}
                                  className="px-3 py-1.5 rounded-xl bg-[#F3F4F6] hover:bg-[#A3E635]/30 text-[#1F2937] text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  แก้ไข
                                </button>
                                <button
                                  type="button"
                                  disabled={!canManage || deletingId === u.id || u.id === user?.id}
                                  onClick={() => handleDelete(u)}
                                  className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  ลบ
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredAdmins.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-12 text-center text-sm font-bold text-[#9CA3AF]">
                            ไม่พบบัญชีผู้ดูแลระบบ
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Team Management Modal */}
      {isTeamModalOpen && (
        <TeamManagementModal
          refreshParent={fetchData}
          onClose={() => {
            setTeamModalOpen(false);
            fetchData();
          }}
        />
      )}

      {/* Technician Modal (Name + Team ONLY) */}
      {editingTech && (
        <TechFormModal
          tech={editingTech}
          teams={teams}
          onClose={() => setEditingTech(null)}
          onSaved={() => {
            setEditingTech(null);
            fetchData();
          }}
        />
      )}

      {/* Admin Modal (Login Account) */}
      {editingAdmin && (
        <AdminFormModal
          adminUser={editingAdmin}
          isCurrentSuperAdmin={isCurrentSuperAdmin}
          onClose={() => setEditingAdmin(null)}
          onSaved={() => {
            setEditingAdmin(null);
            fetchData();
          }}
        />
      )}

      <ManualModal
        isOpen={showManualModal}
        onClose={() => setShowManualModal(false)}
        userRoles={currentUserRoles}
        pageName="users"
      />
    </div>
  );
}

function TechFormModal({ tech, teams, onClose, onSaved }) {
  const isNew = !tech.id;
  const [fullName, setFullName] = useState(tech.full_name || '');
  const [role, setRole] = useState(
    TECH_ROLE_OPTIONS.some((r) => r.value === tech.role) ? tech.role : 'technician'
  );
  const [teamId, setTeamId] = useState(tech.team_id ? String(tech.team_id) : '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !Swal.isVisible()) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!fullName.trim()) {
      Swal.fire({ icon: 'warning', title: 'กรุณากรอกชื่อช่าง' });
      return;
    }
    setSaving(true);
    try {
      if (isNew) {
        await api.post('/users', {
          full_name: fullName.trim(),
          team_id: teamId || null,
          role,
          status: 'approved',
        });
        Swal.fire({ icon: 'success', title: 'เพิ่มรายชื่อช่างสำเร็จ', showConfirmButton: false, timer: 1400 });
      } else {
        await api.put(`/users/${tech.id}`, {
          full_name: fullName.trim(),
          team_id: teamId || null,
          role,
          status: tech.status || 'approved',
        });
        Swal.fire({ icon: 'success', title: 'บันทึกข้อมูลช่างสำเร็จ', showConfirmButton: false, timer: 1400 });
      }
      onSaved();
    } catch (err) {
      Swal.fire({
        icon: 'error',
        title: 'เกิดข้อผิดพลาด',
        text: err.response?.data?.error || 'ไม่สามารถบันทึกข้อมูลได้',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="tech-form-modal-title"
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-3xl border border-[#E5E7EB] bg-white p-6 shadow-2xl space-y-5"
      >
        <div>
          <h3 id="tech-form-modal-title" className="text-xl font-black text-[#1F2937]">
            {isNew ? 'เพิ่มรายชื่อช่าง' : 'แก้ไขข้อมูลช่าง'}
          </h3>
          <p className="text-xs font-medium text-[#6B7280] mt-1">
            เก็บเฉพาะชื่อช่าง บทบาท (Office / MA) และทีม (ไม่ต้องเข้าสู่ระบบ)
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label htmlFor="tech-full-name" className="block text-xs font-black text-[#374151] mb-1.5">ชื่อช่าง *</label>
            <input
              id="tech-full-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="เช่น ช่างเอ"
              className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-bold text-[#1F2937] outline-none focus:border-[#A3E635] focus:ring-2 focus:ring-[#A3E635]/20"
              autoFocus
            />
          </div>

          <div>
            <span id="tech-role-label" className="block text-xs font-black text-[#374151] mb-1.5">บทบาทช่าง *</span>
            <div role="group" aria-labelledby="tech-role-label" className="grid grid-cols-2 gap-2">
              {TECH_ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={role === opt.value}
                  onClick={() => setRole(opt.value)}
                  className={`px-3 py-2.5 rounded-xl border text-xs font-black transition-all ${
                    role === opt.value
                      ? 'border-[#84CC16] bg-[#A3E635]/25 text-[#1F2937] shadow-sm'
                      : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] hover:bg-[#F3F4F6]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="tech-team-id" className="block text-xs font-black text-[#374151] mb-1.5">ทีม</label>
            <select
              id="tech-team-id"
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-bold text-[#1F2937] outline-none focus:border-[#A3E635] focus:ring-2 focus:ring-[#A3E635]/20"
            >
              <option value="">— ไม่มีทีม —</option>
              {teams.map((t) => (
                <option key={t.id} value={String(t.id)}>
                  {t.team_name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl border border-[#E5E7EB] text-sm font-bold text-[#6B7280] hover:bg-[#F9FAFB]"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-[#A3E635] hover:bg-[#84CC16] text-[#1F2937] text-sm font-black shadow-sm disabled:opacity-50"
          >
            {saving ? 'กำลังบันทึก...' : 'บันทึก'}
          </button>
        </div>
      </form>
    </div>
  );
}

function AdminFormModal({ adminUser, isCurrentSuperAdmin, onClose, onSaved }) {
  const isNew = !adminUser.id;
  const [fullName, setFullName] = useState(adminUser.full_name || '');
  const [username, setUsername] = useState(adminUser.username || '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState(
    adminUser.role === 'super_admin' && isCurrentSuperAdmin ? 'super_admin' : 'admin'
  );
  const [status, setStatus] = useState(adminUser.status || 'approved');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !Swal.isVisible()) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!fullName.trim() || !username.trim() || (isNew && !password)) {
      Swal.fire({ icon: 'warning', title: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        full_name: fullName.trim(),
        username: username.trim(),
        role,
        status,
        ...(password ? { password } : {}),
      };
      if (isNew) {
        await api.post('/users', payload);
        Swal.fire({ icon: 'success', title: 'เพิ่มบัญชีแอดมินสำเร็จ', showConfirmButton: false, timer: 1400 });
      } else {
        await api.put(`/users/${adminUser.id}`, payload);
        Swal.fire({ icon: 'success', title: 'อัปเดตบัญชีแอดมินสำเร็จ', showConfirmButton: false, timer: 1400 });
      }
      onSaved();
    } catch (err) {
      Swal.fire({
        icon: 'error',
        title: 'เกิดข้อผิดพลาด',
        text: err.response?.data?.error || 'ไม่สามารถบันทึกข้อมูลได้',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-form-modal-title"
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-3xl border border-[#E5E7EB] bg-white p-6 shadow-2xl space-y-4"
      >
        <h3 id="admin-form-modal-title" className="text-xl font-black text-[#1F2937]">
          {isNew ? 'เพิ่มบัญชีแอดมิน' : 'แก้ไขบัญชีแอดมิน'}
        </h3>

        <div>
          <label htmlFor="admin-full-name" className="block text-xs font-black text-[#374151] mb-1">ชื่อ-นามสกุล *</label>
          <input
            id="admin-full-name"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-bold text-[#1F2937] outline-none focus:border-[#A3E635]"
          />
        </div>

        <div>
          <label htmlFor="admin-username" className="block text-xs font-black text-[#374151] mb-1">Username *</label>
          <input
            id="admin-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-bold text-[#1F2937] outline-none focus:border-[#A3E635]"
          />
        </div>

        <div>
          <label htmlFor="admin-password" className="block text-xs font-black text-[#374151] mb-1">
            รหัสผ่าน {isNew ? '*' : '(เว้นว่างหากไม่เปลี่ยน)'}
          </label>
          <input
            id="admin-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full px-4 py-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-bold text-[#1F2937] outline-none focus:border-[#A3E635]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="admin-role" className="block text-xs font-black text-[#374151] mb-1">บทบาท</label>
            <select
              id="admin-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-bold text-[#1F2937] outline-none focus:border-[#A3E635]"
            >
              <option value="admin">แอดมิน</option>
              {isCurrentSuperAdmin && <option value="super_admin">ผู้ดูแลระบบสูงสุด</option>}
            </select>
          </div>
          <div>
            <label htmlFor="admin-status" className="block text-xs font-black text-[#374151] mb-1">สถานะ</label>
            <select
              id="admin-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-sm font-bold text-[#1F2937] outline-none focus:border-[#A3E635]"
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl border border-[#E5E7EB] text-sm font-bold text-[#6B7280] hover:bg-[#F9FAFB]"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-[#A3E635] hover:bg-[#84CC16] text-[#1F2937] text-sm font-black shadow-sm disabled:opacity-50"
          >
            {saving ? 'กำลังบันทึก...' : 'บันทึก'}
          </button>
        </div>
      </form>
    </div>
  );
}
