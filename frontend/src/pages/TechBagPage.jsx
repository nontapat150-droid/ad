import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import axios from '../api/axios';
import Swal from 'sweetalert2';
import { useAuth } from '../context/AuthContext';
import ThemeToggle from '../components/ThemeToggle';
import ManualModal from '../components/ManualModal';
import UseEquipmentModal from '../components/UseEquipmentModal';
import { AppDateField } from '../components/DispatchFilterFields';

export default function TechBagPage() {
  const { user } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showManualModal, setShowManualModal] = useState(false);
  const [showUseEquipmentModal, setShowUseEquipmentModal] = useState(false);
  const [preSelectedItem, setPreSelectedItem] = useState(null);
  
  // Roles
  const userRoles = user?.roles || [user?.role || ''];
  const isAdmin = userRoles.some(r => ['super_admin', 'admin'].includes(r));

  // State
  const [bagItems, setBagItems] = useState([]);
  const [historyItems, setHistoryItems] = useState([]);
  const [users, setUsers] = useState([]); 
  const [activeTab, setActiveTab] = useState('bag');
  const [searchParams] = useSearchParams();
  const urlUserIdParam = searchParams.get('user_id');
  const urlUserId = isAdmin && urlUserIdParam ? parseInt(urlUserIdParam, 10) : NaN;
  const [pickedState, setPickedState] = useState({ urlParam: urlUserIdParam, id: null });

  const firstTech = users.find((u) => {
    const roles = Array.isArray(u.roles) && u.roles.length ? u.roles : [u.role];
    return !roles.some((r) => ['super_admin', 'admin'].includes(r));
  });
  const activePickedUserId = pickedState.urlParam === urlUserIdParam ? pickedState.id : null;
  const selectedUserId = activePickedUserId
    ?? (!isNaN(urlUserId) ? urlUserId : (isAdmin ? (firstTech?.id ?? users[0]?.id ?? null) : user?.id));

  const setSelectedUserId = useCallback((id) => {
    setPickedState({ urlParam: urlUserIdParam, id });
  }, [urlUserIdParam]);

  // ── Text search (bag + history) ──
  const [bagSearch, setBagSearch] = useState('');
  const [historySearch, setHistorySearch] = useState('');

  // ── แท็บเบิกของ: เลือกสินค้า → ประวัติเบิก + กรองวันที่ ──
  const [dispatchProduct, setDispatchProduct] = useState(null);
  const [dispatchLogs, setDispatchLogs] = useState([]);
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [dispatchDateFrom, setDispatchDateFrom] = useState('');
  const [dispatchDateTo, setDispatchDateTo] = useState('');
  const [dispatchSearch, setDispatchSearch] = useState('');

  const fetchBag = useCallback(async (uid) => {
    if (!uid) return;
    setLoading(true);
    try {
      const res = await axios.get(`/inventory/my-bag?user_id=${uid}`);
      setBagItems(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to load bag', err);
      setBagItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchHistory = useCallback(async (uid) => {
    if (!uid) return;
    try {
      const res = await axios.get(`/inventory/my-history?user_id=${uid}`);
      setHistoryItems(res.data);
    } catch (err) {
      console.error('Failed to load history', err);
    }
  }, []);

  const openDispatchTab = useCallback((item) => {
    setDispatchProduct(item);
    setDispatchDateFrom('');
    setDispatchDateTo('');
    setDispatchSearch('');
    setActiveTab('dispatch');
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await axios.get('/users');
        if (!active) return;
        setUsers(res.data.filter((u) => u.status === 'approved'));
      } catch (err) {
        if (!active) return;
        console.error('Failed to load users', err);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedUserId) return;
    let active = true;
    (async () => {
      setLoading(true);
      setDispatchProduct(null);
      setDispatchLogs([]);
      try {
        const [bagRes, histRes] = await Promise.all([
          axios.get(`/inventory/my-bag?user_id=${selectedUserId}`),
          axios.get(`/inventory/my-history?user_id=${selectedUserId}`),
        ]);
        if (!active) return;
        setBagItems(Array.isArray(bagRes.data) ? bagRes.data : []);
        setHistoryItems(histRes.data);
      } catch (err) {
        if (!active) return;
        console.error('Failed to load bag/history', err);
        setBagItems([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [selectedUserId]);

  useEffect(() => {
    if (activeTab !== 'dispatch' || !selectedUserId || !dispatchProduct) return;
    let active = true;
    (async () => {
      setDispatchLoading(true);
      try {
        const params = new URLSearchParams({ user_id: String(selectedUserId) });
        if (dispatchProduct.model_id) params.set('model_id', String(dispatchProduct.model_id));
        if (Number(dispatchProduct.has_sn) === 1 && dispatchProduct.id) {
          params.set('item_id', String(dispatchProduct.id));
        }
        const res = await axios.get(`/inventory/dispatch-history?${params.toString()}`);
        if (!active) return;
        setDispatchLogs(Array.isArray(res.data) ? res.data : []);
      } catch (err) {
        if (!active) return;
        console.error('Failed to load dispatch history', err);
        setDispatchLogs([]);
        Swal.fire({
          icon: 'error',
          title: 'โหลดประวัติเบิกไม่สำเร็จ',
          text: err.response?.data?.error || 'ลองใหม่อีกครั้ง',
        });
      } finally {
        if (active) setDispatchLoading(false);
      }
    })();
    return () => { active = false; };
  }, [activeTab, selectedUserId, dispatchProduct]);

  const resolveHolderItem = async (item, actionLabel = 'ดำเนินการ') => {
    const holders = Array.isArray(item.holders) ? item.holders.filter((h) => Number(h.quantity) > 0) : [];
    if (!item.is_team_pooled || holders.length <= 1) {
      return {
        id: holders[0]?.item_id || item.id,
        quantity: holders[0]?.quantity ?? item.quantity,
        owner_name: holders[0]?.owner_name || item.owner_name,
      };
    }
    const inputOptions = Object.fromEntries(
      holders.map((h) => [
        String(h.item_id),
        `${h.owner_name}: ${Number(h.quantity).toLocaleString()} ${item.unit || ''}`.trim(),
      ])
    );
    const { value: holderId } = await Swal.fire({
      title: `เลือกผู้ถือของก่อน${actionLabel}`,
      text: `รวมทีม ${Number(item.quantity).toLocaleString()} ${item.unit || ''}`.trim(),
      input: 'select',
      inputOptions,
      inputPlaceholder: '-- เลือกผู้ถือ --',
      showCancelButton: true,
      confirmButtonText: 'ถัดไป',
      cancelButtonText: 'ยกเลิก',
      inputValidator: (value) => (!value ? 'กรุณาเลือกผู้ถือ' : undefined),
    });
    if (!holderId) return null;
    const h = holders.find((x) => String(x.item_id) === String(holderId));
    return {
      id: h.item_id,
      quantity: h.quantity,
      owner_name: h.owner_name,
    };
  };

  const handleTransfer = async (item) => {
    const holder = await resolveHolderItem(item, 'โอน');
    if (!holder) return;

    const userOptions = {};
    users.forEach(u => {
      userOptions[u.id] = `${u.full_name} ${u.team_name ? '('+u.team_name+')' : ''}`;
    });

    const { value: targetUserId } = await Swal.fire({
      title: 'เลือกช่างที่ต้องการโอนให้',
      input: 'select',
      inputOptions: userOptions,
      inputPlaceholder: '-- เลือกชื่อช่าง --',
      showCancelButton: true,
      confirmButtonText: 'ถัดไป',
      cancelButtonText: 'ยกเลิก',
      inputValidator: (value) => {
        return new Promise((resolve) => {
          if (value) resolve();
          else resolve('กรุณาเลือกช่าง');
        });
      }
    });

    if (!targetUserId) return;

    const { value: quantityStr } = await Swal.fire({
      title: 'ระบุจำนวนที่ต้องการโอน',
      text: `ของ${holder.owner_name || ''}: คงเหลือ ${holder.quantity}`.trim(),
      input: 'number',
      inputValue: holder.quantity,
      inputAttributes: { min: 0.1, max: holder.quantity, step: 0.1 },
      showCancelButton: true,
      confirmButtonText: 'ยืนยันการโอน',
      cancelButtonText: 'ยกเลิก',
      inputValidator: (value) => {
        return new Promise((resolve) => {
          const num = parseFloat(value);
          if (!num || num <= 0) resolve('จำนวนต้องมากกว่า 0');
          else if (num > parseFloat(holder.quantity)) resolve('จำนวนเกินกว่าที่มีอยู่');
          else resolve();
        });
      }
    });

    if (!quantityStr) return;

    try {
      setLoading(true);
      await axios.post('/inventory/transfer', {
        item_id: holder.id,
        target_user_id: parseInt(targetUserId),
        transfer_quantity: parseFloat(quantityStr),
        user_id: selectedUserId, // bag owner (admin may act on another's bag)
      });
      Swal.fire({ icon: 'success', title: 'โอนของสำเร็จ!', toast: true, position: 'top-end', timer: 2000, showConfirmButton: false });
      fetchBag(selectedUserId);
      fetchHistory(selectedUserId);
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'ล้มเหลว', text: err.response?.data?.error || 'เกิดข้อผิดพลาดในการโอน' });
    } finally {
      setLoading(false);
    }
  };

  const handleReturn = async (item) => {
    const holder = await resolveHolderItem(item, 'คืนคลัง');
    if (!holder) return;

    const { value: quantityStr } = await Swal.fire({
      title: 'ระบุจำนวนที่ต้องการคืนเข้าคลัง',
      html: `
        <div class="mb-2">ของ${holder.owner_name || ''} คงเหลือ: <span class="font-bold text-lg">${holder.quantity}</span></div>
        <div class="text-sm text-red-500 font-bold bg-red-50 p-2 rounded-lg border border-red-100">
          ⚠️ สินค้าจำนวนนี้จะนำกลับสู่สต๊อกทันที
        </div>
      `,
      input: 'number',
      inputValue: Math.floor(holder.quantity),
      inputAttributes: { min: 1, max: Math.floor(holder.quantity), step: 1 },
      showCancelButton: true,
      confirmButtonText: 'ยืนยันการคืน',
      cancelButtonText: 'ยกเลิก',
      inputValidator: (value) => {
        return new Promise((resolve) => {
          const num = parseInt(value, 10);
          if (!num || num <= 0) resolve('จำนวนต้องมากกว่า 0 และเป็นจำนวนเต็ม');
          else if (num > parseFloat(holder.quantity)) resolve('จำนวนเกินกว่าที่มีอยู่');
          else resolve();
        });
      }
    });

    if (!quantityStr) return;

    try {
      setLoading(true);
      await axios.post('/inventory/return', {
        item_id: holder.id,
        return_quantity: parseInt(quantityStr, 10),
        user_id: selectedUserId, // bag owner being returned from
      });
      Swal.fire({ icon: 'success', title: 'คืนสินค้าสำเร็จ!', toast: true, position: 'top-end', timer: 2000, showConfirmButton: false });
      fetchBag(selectedUserId);
      fetchHistory(selectedUserId);
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'ล้มเหลว', text: err.response?.data?.error || 'เกิดข้อผิดพลาดในการคืนสินค้า' });
    } finally {
      setLoading(false);
    }
  };

  // --- Admin Functions ---
  const handleEditQuantity = async (item) => {
    const holder = await resolveHolderItem(item, 'แก้ไข');
    if (!holder) return;

    const { value: quantityStr } = await Swal.fire({
      title: 'แก้ไขจำนวนสินค้า',
      text: `ของ${holder.owner_name || ''}: จำนวนปัจจุบัน ${holder.quantity}`.trim(),
      input: 'number',
      inputValue: holder.quantity,
      inputAttributes: { min: 0.1, step: 0.1 },
      showCancelButton: true,
      confirmButtonText: 'บันทึก',
      cancelButtonText: 'ยกเลิก',
      inputValidator: (value) => {
        return new Promise((resolve) => {
          if (!parseFloat(value) || parseFloat(value) <= 0) resolve('จำนวนต้องมากกว่า 0');
          else resolve();
        });
      }
    });

    if (!quantityStr) return;

    try {
      setLoading(true);
      await axios.put(`/inventory/items/tech/${holder.id}`, { quantity: parseFloat(quantityStr) });
      Swal.fire({ icon: 'success', title: 'อัปเดตจำนวนสำเร็จ!', toast: true, position: 'top-end', timer: 2000, showConfirmButton: false });
      fetchBag(selectedUserId);
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'ล้มเหลว', text: err.response?.data?.error || 'เกิดข้อผิดพลาดในการแก้ไข' });
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteItem = async (item) => {
    const holder = await resolveHolderItem(item, 'ลบ');
    if (!holder) return;

    const result = await Swal.fire({
      title: 'ลบสินค้านี้ออกจากกระเป๋าช่าง?',
      text: `จะลบของ${holder.owner_name || ''} (${holder.quantity}) — สถานะจะเป็น 'ถูกใช้/สูญหาย'`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      cancelButtonColor: '#3085d6',
      confirmButtonText: 'ใช่, ลบเลย!',
      cancelButtonText: 'ยกเลิก'
    });

    if (result.isConfirmed) {
      try {
        setLoading(true);
        await axios.delete(`/inventory/items/tech/${holder.id}`);
        Swal.fire({ icon: 'success', title: 'ลบสำเร็จ!', toast: true, position: 'top-end', timer: 2000, showConfirmButton: false });
        fetchBag(selectedUserId);
      } catch (err) {
        Swal.fire({ icon: 'error', title: 'ล้มเหลว', text: err.response?.data?.error || 'เกิดข้อผิดพลาดในการลบ' });
      } finally {
        setLoading(false);
      }
    }
  };

  const handleDeleteLog = async (logId) => {
    const result = await Swal.fire({
      title: 'ลบประวัติรายการนี้?',
      text: "ประวัติการโอนย้ายนี้จะหายไปจากระบบแบบถาวร",
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      cancelButtonColor: '#3085d6',
      confirmButtonText: 'ใช่, ลบเลย!',
      cancelButtonText: 'ยกเลิก'
    });

    if (result.isConfirmed) {
      try {
        await axios.delete(`/inventory/logs/${logId}`);
        Swal.fire({ icon: 'success', title: 'ลบสำเร็จ!', toast: true, position: 'top-end', timer: 2000, showConfirmButton: false });
        fetchHistory(selectedUserId);
      } catch (err) {
        Swal.fire({ icon: 'error', title: 'ล้มเหลว', text: err.response?.data?.error || 'เกิดข้อผิดพลาดในการลบ' });
      }
    }
  };

  return (
    <div className="flex h-dvh font-sans overflow-hidden bg-[#F3F4F6]">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} activeKey="bag" />

      <div className="flex-1 flex flex-col min-w-0 md:ml-[var(--sidebar-width)] transition-[margin] duration-300 ease-out">
        {/* ── Header ─────────────────────────────────────── */}
        <header className="flex items-center justify-between px-4 py-3 bg-white border-b border-[#E5E7EB] shrink-0 z-10"
          style={{ boxShadow: '0 1px 4px rgba(0,0,0,0.04)' }}>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setSidebarOpen(true)} aria-label="เปิดเมนู" className="md:hidden p-2 rounded-xl text-[#6B7280] border border-[#E5E7EB] hover:bg-[#F3F4F6] transition-colors">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center"
                style={{ background: 'linear-gradient(135deg, #A3E635, #65a30d)' }}>
                <svg className="w-4 h-4 text-[#1F2937]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
                </svg>
              </div>
              <h1 className="font-bold text-[#1F2937] text-lg tracking-tight">
                {user?.team_id ? 'กระเป๋าทีม (ใช้ร่วมกัน)' : 'กระเป๋าช่าง'}
              </h1>
            </div>
          </div>
          
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              onClick={() => { setPreSelectedItem(null); setShowUseEquipmentModal(true); }}
              className="flex items-center gap-1.5 text-xs text-white font-semibold bg-emerald-600 hover:bg-emerald-700 px-3 py-2 rounded-xl border border-emerald-700 transition-all shadow-sm ml-auto"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
              </svg>
              <span className="hidden sm:inline font-bold">ใช้งานอุปกรณ์</span>
            </button>
            <button
              onClick={() => setShowManualModal(true)}
              className="flex items-center gap-1.5 text-xs text-brand-600 hover:text-slate-800 font-semibold bg-brand-50 hover:bg-brand-100 px-3 py-2 rounded-xl border border-brand-200 transition-all ml-auto"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="hidden sm:inline font-bold">คู่มือ</span>
            </button>
            <ThemeToggle />
            {/* Admin User Selector (Desktop) */}
            {isAdmin && (
              <div className="hidden sm:block">
                <CustomUserSelect 
                  value={selectedUserId} 
                  onChange={setSelectedUserId} 
                  users={users} 
                />
              </div>
            )}
          </div>
        </header>

        {/* Mobile Admin User Selector */}
        {isAdmin && (
          <div className="sm:hidden px-4 py-3 bg-white border-b border-[#E5E7EB] relative z-[9]">
            <label className="block text-[10px] font-bold text-[#9CA3AF] uppercase tracking-wider mb-1.5">เลือกช่างเพื่อดูข้อมูล</label>
            <CustomUserSelect 
              value={selectedUserId} 
              onChange={setSelectedUserId} 
              users={users} 
            />
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8 pb-24 md:pb-8">
          <div className="max-w-5xl mx-auto space-y-5">
            
            {/* ── Tabs ─────────────────────────────────────── */}
            <div className="flex gap-1 bg-white p-1.5 rounded-xl border border-[#E5E7EB] overflow-x-auto"
              style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
              <button 
                type="button"
                onClick={() => setActiveTab('bag')}
                className={`flex-1 min-w-[120px] py-2.5 px-3 rounded-lg font-bold text-sm transition-all duration-200 flex items-center justify-center gap-2 ${
                  activeTab === 'bag'
                    ? 'text-[#1F2937] shadow-sm'
                    : 'text-[#9CA3AF] hover:text-[#374151] hover:bg-[#F9FAFB]'
                }`}
                style={activeTab === 'bag' ? {
                  background: 'linear-gradient(135deg, rgba(163,230,53,0.18), rgba(101,163,13,0.10))',
                  border: '1px solid rgba(163,230,53,0.35)',
                } : { border: '1px solid transparent' }}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
                </svg>
                สินค้าในกระเป๋า
                <span className={`py-0.5 px-2 rounded-md text-xs font-bold ${
                  activeTab === 'bag' ? 'bg-[#A3E635]/20 text-[#374151]' : 'bg-[#F3F4F6] text-[#9CA3AF]'
                }`}>{bagItems.length}</span>
              </button>
              <button 
                type="button"
                onClick={() => setActiveTab('dispatch')}
                className={`flex-1 min-w-[110px] py-2.5 px-3 rounded-lg font-bold text-sm transition-all duration-200 flex items-center justify-center gap-2 ${
                  activeTab === 'dispatch'
                    ? 'text-[#1F2937] shadow-sm'
                    : 'text-[#9CA3AF] hover:text-[#374151] hover:bg-[#F9FAFB]'
                }`}
                style={activeTab === 'dispatch' ? {
                  background: 'linear-gradient(135deg, rgba(163,230,53,0.18), rgba(101,163,13,0.10))',
                  border: '1px solid rgba(163,230,53,0.35)',
                } : { border: '1px solid transparent' }}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
                เบิกของ
              </button>
              <button 
                type="button"
                onClick={() => setActiveTab('history')}
                className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-lg font-bold text-sm transition-all duration-200 flex items-center justify-center gap-2 ${
                  activeTab === 'history'
                    ? 'text-[#1F2937] shadow-sm'
                    : 'text-[#9CA3AF] hover:text-[#374151] hover:bg-[#F9FAFB]'
                }`}
                style={activeTab === 'history' ? {
                  background: 'linear-gradient(135deg, rgba(163,230,53,0.18), rgba(101,163,13,0.10))',
                  border: '1px solid rgba(163,230,53,0.35)',
                } : { border: '1px solid transparent' }}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                ประวัติรับ/โอน
              </button>
            </div>

            {loading ? (
              <div className="flex justify-center items-center py-20 flex-col gap-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center animate-pulse"
                  style={{ background: 'linear-gradient(135deg, #A3E635, #65a30d)' }}>
                  <svg className="w-5 h-5 text-[#1F2937] animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                </div>
                <span className="text-sm text-[#9CA3AF] font-medium">กำลังโหลดข้อมูล...</span>
              </div>
            ) : (
              <div key={activeTab} className="animate-fade-in">
                {activeTab === 'bag' ? (
                  // ── BAG TAB ──
                  (() => {
                    const q = bagSearch.trim().toLowerCase();
                    const filteredBag = q
                      ? bagItems.filter((item) => {
                          const hay = `${item.product_name || ''} ${item.model_name || ''} ${item.sn || ''} ${item.owner_name || ''}`.toLowerCase();
                          return hay.includes(q);
                        })
                      : bagItems;

                    return (
                      <>
                        {/* ── Search only (no date filter — totals always full) ── */}
                        <div className="bg-white rounded-xl border border-[#E5E7EB] p-4 flex flex-wrap items-center gap-3 mb-1"
                          style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                          <div className="relative w-full sm:w-72">
                            <svg className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                            </svg>
                            <input
                              type="text"
                              value={bagSearch}
                              onChange={(e) => setBagSearch(e.target.value)}
                              placeholder="ค้นหา สินค้า / รุ่น / SN..."
                              className="w-full pl-9 pr-8 py-2 rounded-xl border border-[#E5E7EB] text-sm text-[#1F2937] outline-none focus:border-[#A3E635] focus:ring-2 focus:ring-[#A3E635]/20 bg-[#F9FAFB]"
                            />
                            {bagSearch && (
                              <button onClick={() => setBagSearch('')}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-red-500 transition-colors">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                </svg>
                              </button>
                            )}
                          </div>
                          <p className="text-xs text-[#9CA3AF] font-medium">
                            แสดงยอดคงเหลือรวมทั้งหมด · ดูวันเวลาเบิกได้ที่แท็บเบิกของ
                          </p>
                          <div className="flex items-center gap-2 ml-auto">
                            <span className="text-xs font-bold text-[#9CA3AF]">แสดง</span>
                            <span className="text-sm font-black text-[#1F2937]">{filteredBag.length}</span>
                            <span className="text-xs text-[#9CA3AF]">/ {bagItems.length} รายการ</span>
                          </div>
                        </div>

                        {/* ── Bag Grid ── */}
                        {filteredBag.length === 0 ? (
                        <div className="bg-white p-12 rounded-xl border border-[#E5E7EB] text-center flex flex-col items-center justify-center"
                            style={{ boxShadow: '0 1px 6px rgba(0,0,0,0.04)' }}>
                            <div className="w-16 h-16 bg-[#F3F4F6] rounded-2xl flex items-center justify-center mb-4">
                              <svg className="w-8 h-8 text-[#D1D5DB]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
                              </svg>
                            </div>
                            <p className="text-lg font-bold text-[#1F2937]">
                              {bagSearch ? 'ไม่พบสินค้าตามคำค้นหา' : 'ไม่มีสินค้าในกระเป๋า'}
                            </p>
                            <p className="text-[#9CA3AF] text-sm mt-1">
                              {bagSearch ? 'ลองเปลี่ยนคำค้นหา' : 'เมื่อคุณได้รับการเบิกจ่าย สินค้าจะมาปรากฏที่นี่'}
                            </p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {filteredBag.map((item, index) => (
                        <div key={item.id}
                          className="bg-white p-5 rounded-xl border border-[#E5E7EB] hover:border-[#A3E635]/30 hover:shadow-md transition-all duration-200 flex flex-col group"
                          style={{
                            boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
                            animation: `fadeInUp 0.3s ease-out ${index * 60}ms both`,
                          }}>
                          <div className="flex justify-between items-start mb-4 gap-2">
                            <div className="min-w-0 flex-1">
                              <span className="inline-block px-2 py-0.5 bg-[#A3E635]/10 text-[#65a30d] text-[10px] font-bold rounded-md uppercase tracking-wider mb-2 border border-[#A3E635]/20">
                                {item.product_name}
                              </span>
                              {item.is_team_pooled && Array.isArray(item.holders) && item.holders.length > 1 ? (
                                <span className="ml-1.5 inline-block px-2 py-0.5 bg-sky-50 text-sky-700 text-[10px] font-bold rounded-md border border-sky-100 mb-2">
                                  กระเป๋าร่วมทีม
                                </span>
                              ) : item.owner_name ? (
                                <span className="ml-1.5 inline-block px-2 py-0.5 bg-teal-50 text-teal-700 text-[10px] font-bold rounded-md border border-teal-100 mb-2">
                                  ถือโดย {item.owner_name}
                                </span>
                              ) : null}
                              <h3 className="font-bold text-[#1F2937] text-base leading-tight break-all">
                                {!item.has_sn ? (item.model_name || item.sn) : item.sn}
                              </h3>
                              <p className="text-xs text-[#9CA3AF] mt-1 flex flex-wrap items-center gap-1">
                                <span className="w-1 h-1 rounded-full bg-[#D1D5DB] inline-block" />
                                โมเดล: <span className="text-[#6B7280] font-medium">{item.model_name}</span>
                                {item.unit && !item.has_sn && (
                                  <>
                                    <span className="w-1 h-1 rounded-full bg-[#D1D5DB] inline-block ml-1" />
                                    หน่วย: <span className="text-[#6B7280] font-medium">{item.unit}</span>
                                  </>
                                )}
                                {item.phone_number && (
                                  <>
                                    <span className="w-1 h-1 rounded-full bg-[#D1D5DB] inline-block ml-1" />
                                    เบอร์โทร: <span className="text-[#042C53] font-bold">📞 {item.phone_number}</span>
                                  </>
                                )}
                              </p>
                              {item.is_team_pooled && Array.isArray(item.holders) && item.holders.length > 0 && (
                                <div className="mt-2.5 rounded-lg border border-sky-100 bg-sky-50/70 px-2.5 py-2 space-y-1">
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-sky-600">
                                    ผู้ถือในทีม
                                  </p>
                                  {item.holders.map((h) => (
                                    <div key={`${h.item_id}-${h.owner_id}`} className="flex items-center justify-between gap-2 text-xs">
                                      <span className="font-semibold text-[#374151] truncate">{h.owner_name}</span>
                                      <span className="font-bold text-[#042C53] shrink-0">
                                        {Number(h.quantity).toLocaleString()} {item.unit || ''}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                            <div className="bg-[#1F2937] text-white font-bold px-3 py-1.5 rounded-lg text-sm shrink-0 text-right"
                              style={{ boxShadow: '0 2px 6px rgba(31,41,55,0.15)' }}>
                              <div className="leading-tight">
                                {Number(item.quantity).toLocaleString()}
                                {item.unit && !item.has_sn ? (
                                  <span className="block text-[10px] font-semibold text-white/70 mt-0.5">{item.unit}</span>
                                ) : (
                                  <span className="ml-1">x</span>
                                )}
                              </div>
                              {item.is_team_pooled && item.holders?.length > 1 && (
                                <div className="text-[9px] font-semibold text-[#A3E635] mt-1">รวมทีม</div>
                              )}
                            </div>
                          </div>
                          
                          <div className="mt-auto pt-3.5 border-t border-[#F3F4F6] flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => openDispatchTab(item)}
                              className="text-[11px] font-bold text-[#042C53] hover:underline underline-offset-2"
                            >
                              ดูประวัติเบิก →
                            </button>
                            
                            <div className="flex items-center gap-1.5">
                              {/* Admin Action Buttons */}
                              {isAdmin && (
                                <>
                                  <button onClick={() => handleEditQuantity(item)}
                                    className="p-2 text-amber-500 hover:bg-amber-50 rounded-lg transition-all duration-150 active:scale-90 border border-transparent hover:border-amber-200" title="แก้ไขจำนวน">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                                  </button>
                                  <button onClick={() => handleDeleteItem(item)}
                                    className="p-2 text-red-400 hover:bg-red-50 rounded-lg transition-all duration-150 active:scale-90 border border-transparent hover:border-red-200" title="นำออก/ลบ">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                  </button>
                                </>
                              )}
                              {/* Use Button */}
                              <button 
                                onClick={() => { setPreSelectedItem(item); setShowUseEquipmentModal(true); }}
                                className="font-bold px-3 py-1.5 rounded-lg transition-all duration-150 active:scale-95 text-sm flex items-center gap-1.5 text-[#042C53] border border-[#042C53]/30 hover:border-[#042C53]"
                                style={{ background: 'rgba(4,44,83,0.1)' }}
                                onMouseEnter={e => { e.currentTarget.style.background = 'rgba(4,44,83,0.15)'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = 'rgba(4,44,83,0.1)'; }}
                              >
                                <svg className="w-4 h-4 text-[#042C53]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                                ใช้งาน
                              </button>
                              {/* Transfer Button */}
                              <button 
                                onClick={() => handleTransfer(item)}
                                className="font-bold px-3 py-1.5 rounded-lg transition-all duration-150 active:scale-95 text-sm flex items-center gap-1.5 text-[#374151] border border-[#A3E635]/30 hover:border-[#A3E635]"
                                style={{ background: 'rgba(163,230,53,0.12)' }}
                                onMouseEnter={e => { e.currentTarget.style.background = 'rgba(163,230,53,0.22)'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = 'rgba(163,230,53,0.12)'; }}
                              >
                                <svg className="w-4 h-4 text-[#65a30d]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
                                ให้ยืม
                              </button>
                              {/* Return Button */}
                              {isAdmin && (
                                <button 
                                  onClick={() => handleReturn(item)}
                                  className="font-bold px-3 py-1.5 rounded-lg transition-all duration-150 active:scale-95 text-sm flex items-center gap-1.5 text-[#374151] border border-amber-300/30 hover:border-amber-400"
                                  style={{ background: 'rgba(251,191,36,0.12)' }}
                                  onMouseEnter={e => { e.currentTarget.style.background = 'rgba(251,191,36,0.22)'; }}
                                  onMouseLeave={e => { e.currentTarget.style.background = 'rgba(251,191,36,0.12)'; }}
                                >
                                  <svg className="w-4 h-4 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" /></svg>
                                  คืนคลัง
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                            ))}
                          </div>
                        )}
                      </>
                    );
                  })()
                ) : activeTab === 'dispatch' ? (
                  // ── DISPATCH HISTORY TAB ──
                  (() => {
                    const filteredLogs = dispatchLogs.filter((log) => {
                      const d = new Date(log.created_at);
                      if (dispatchDateFrom) {
                        const from = new Date(dispatchDateFrom);
                        from.setHours(0, 0, 0, 0);
                        if (d < from) return false;
                      }
                      if (dispatchDateTo) {
                        const toEnd = new Date(dispatchDateTo);
                        toEnd.setHours(23, 59, 59, 999);
                        if (d > toEnd) return false;
                      }
                      const q = dispatchSearch.trim().toLowerCase();
                      if (q) {
                        const hay = `${log.product_name || ''} ${log.model_name || ''} ${log.sn || ''} ${log.to_user_name || ''} ${log.from_user_name || ''} ${log.note || ''}`.toLowerCase();
                        if (!hay.includes(q)) return false;
                      }
                      return true;
                    });
                    const hasDispatchFilter = dispatchDateFrom || dispatchDateTo || dispatchSearch;
                    const totalDispatched = filteredLogs.reduce((s, l) => s + (Number(l.quantity) || 0), 0);

                    return (
                      <div className="space-y-4">
                        {/* Product picker */}
                        <div className="bg-white rounded-xl border border-[#E5E7EB] p-4 space-y-3"
                          style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                          <div className="flex flex-wrap items-stretch gap-3">
                            <div className="flex-1 min-w-[260px]">
                              <label className="block text-[10px] font-bold text-[#9CA3AF] uppercase tracking-wider mb-1.5">
                                เลือกสินค้าเพื่อดูประวัติเบิก
                              </label>
                              <BagProductSelect
                                items={bagItems}
                                value={dispatchProduct}
                                onChange={(item) => {
                                  if (!item) {
                                    setDispatchProduct(null);
                                    setDispatchLogs([]);
                                    return;
                                  }
                                  setDispatchProduct(item);
                                }}
                              />
                            </div>
                            {dispatchProduct && (
                              <div className="flex items-center gap-3 self-end px-4 py-2.5 rounded-xl border border-[#1F2937]/10 min-w-[160px]"
                                style={{ background: 'linear-gradient(135deg, #1F2937, #374151)' }}>
                                <div className="w-9 h-9 rounded-lg bg-[#A3E635]/20 flex items-center justify-center shrink-0">
                                  <svg className="w-4 h-4 text-[#A3E635]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                                  </svg>
                                </div>
                                <div className="text-white leading-tight">
                                  <p className="text-[10px] font-bold text-white/60 uppercase tracking-wider">คงเหลือตอนนี้</p>
                                  <p className="text-sm font-black">
                                    {Number(dispatchProduct.quantity).toLocaleString()}{' '}
                                    <span className="font-bold text-[#A3E635]">
                                      {dispatchProduct.unit || (Number(dispatchProduct.has_sn) ? 'ชิ้น' : '')}
                                    </span>
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>

                          {dispatchProduct && (
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F3F4F6]">
                              <div className="relative w-full sm:w-56">
                                <input
                                  type="text"
                                  value={dispatchSearch}
                                  onChange={(e) => setDispatchSearch(e.target.value)}
                                  placeholder="ค้นหาในประวัติ..."
                                  className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-sm outline-none focus:border-[#A3E635] bg-[#F9FAFB]"
                                />
                              </div>
                              <div className="flex items-center gap-1.5 min-w-[160px]">
                                <label className="text-[10px] font-bold text-[#9CA3AF] uppercase whitespace-nowrap">ตั้งแต่</label>
                                <AppDateField
                                  label=""
                                  value={dispatchDateFrom}
                                  onChange={setDispatchDateFrom}
                                  placeholder="ตั้งแต่"
                                  showToday={false}
                                />
                              </div>
                              <span className="text-[#9CA3AF] text-sm font-bold">–</span>
                              <div className="flex items-center gap-1.5 min-w-[160px]">
                                <label className="text-[10px] font-bold text-[#9CA3AF] uppercase whitespace-nowrap">ถึง</label>
                                <AppDateField
                                  label=""
                                  value={dispatchDateTo}
                                  onChange={setDispatchDateTo}
                                  placeholder="ถึง"
                                  showToday={false}
                                />
                              </div>
                              {hasDispatchFilter && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDispatchDateFrom('');
                                    setDispatchDateTo('');
                                    setDispatchSearch('');
                                  }}
                                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-500 text-xs font-bold border border-red-100"
                                >
                                  ล้างการกรอง
                                </button>
                              )}
                              <div className="ml-auto text-xs text-[#9CA3AF] font-medium">
                                {filteredLogs.length} รายการ · รวมเบิกที่กรอง{' '}
                                <span className="font-black text-[#1F2937]">{totalDispatched.toLocaleString()}</span>
                              </div>
                            </div>
                          )}
                        </div>

                        {!dispatchProduct ? (
                          <div className="bg-white p-12 rounded-xl border border-[#E5E7EB] text-center"
                            style={{ boxShadow: '0 1px 6px rgba(0,0,0,0.04)' }}>
                            <p className="text-lg font-bold text-[#1F2937]">เลือกสินค้าเพื่อดูประวัติเบิก</p>
                            <p className="text-[#9CA3AF] text-sm mt-1">
                              หรือกดปุ่มดูประวัติเบิกจากบัตรสินค้าในกระเป๋า
                            </p>
                          </div>
                        ) : dispatchLoading ? (
                          <div className="flex justify-center py-16 text-sm text-[#9CA3AF] font-medium">กำลังโหลดประวัติเบิก...</div>
                        ) : filteredLogs.length === 0 ? (
                          <div className="bg-white p-10 rounded-xl border border-[#E5E7EB] text-center text-[#9CA3AF] font-medium">
                            {hasDispatchFilter ? 'ไม่พบรายการตามเงื่อนไขที่กรอง' : 'ยังไม่มีประวัติเบิกรายการนี้'}
                          </div>
                        ) : (
                          <>
                            <div className="hidden md:block bg-white rounded-xl border border-[#E5E7EB] overflow-hidden"
                              style={{ boxShadow: '0 1px 6px rgba(0,0,0,0.04)' }}>
                              <table className="w-full text-left text-sm">
                                <thead className="bg-[#F9FAFB] text-[11px] text-[#9CA3AF] font-bold uppercase tracking-wider border-b border-[#E5E7EB]">
                                  <tr>
                                    <th className="px-5 py-3.5">วันเวลาเบิก</th>
                                    <th className="px-5 py-3.5">สินค้า</th>
                                    <th className="px-5 py-3.5 text-center">จำนวน</th>
                                    <th className="px-5 py-3.5">ผู้เบิกให้</th>
                                    <th className="px-5 py-3.5">ผู้รับ</th>
                                    <th className="px-5 py-3.5">หมายเหตุ</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#F3F4F6]">
                                  {filteredLogs.map((log) => (
                                    <tr key={log.id} className="hover:bg-[#F9FAFB]">
                                      <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-[#374151]">
                                        {new Date(log.created_at).toLocaleString('th-TH', {
                                          dateStyle: 'medium',
                                          timeStyle: 'short',
                                        })}
                                      </td>
                                      <td className="px-5 py-3.5">
                                        <div className="font-bold text-[#1F2937]">{log.product_name}</div>
                                        <div className="text-[11px] text-[#9CA3AF]">
                                          {log.model_name}
                                          {log.sn ? ` · ${log.sn}` : ''}
                                        </div>
                                      </td>
                                      <td className="px-5 py-3.5 font-bold text-[#1F2937] text-center">
                                        {Number(log.quantity).toLocaleString()} {log.unit || ''}
                                      </td>
                                      <td className="px-5 py-3.5 text-xs text-[#6B7280]">{log.from_user_name || '-'}</td>
                                      <td className="px-5 py-3.5 text-xs text-[#6B7280]">{log.to_user_name || '-'}</td>
                                      <td className="px-5 py-3.5 text-xs text-[#9CA3AF]">{log.note || '-'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>

                            <div className="md:hidden space-y-3">
                              {filteredLogs.map((log, idx) => (
                                <div
                                  key={log.id}
                                  className="bg-white p-4 rounded-xl border border-[#E5E7EB]"
                                  style={{
                                    boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
                                    animation: `fadeInUp 0.3s ease-out ${idx * 40}ms both`,
                                  }}
                                >
                                  <div className="flex justify-between gap-2 mb-2">
                                    <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded text-[10px] font-bold border border-emerald-100">
                                      เบิกเข้า
                                    </span>
                                    <span className="text-[11px] font-semibold text-[#374151]">
                                      {new Date(log.created_at).toLocaleString('th-TH', {
                                        dateStyle: 'medium',
                                        timeStyle: 'short',
                                      })}
                                    </span>
                                  </div>
                                  <p className="font-bold text-[#1F2937]">{log.product_name}</p>
                                  <p className="text-xs text-[#9CA3AF]">{log.model_name}</p>
                                  <div className="mt-2 flex justify-between items-center bg-[#F9FAFB] rounded-lg p-2.5 border border-[#E5E7EB]">
                                    <div className="text-xs text-[#6B7280]">
                                      <p>จาก: {log.from_user_name || '-'}</p>
                                      <p>ถึง: {log.to_user_name || '-'}</p>
                                    </div>
                                    <span className="font-black text-[#1F2937]">
                                      +{Number(log.quantity).toLocaleString()} {log.unit || ''}
                                    </span>
                                  </div>
                                  {log.note && (
                                    <p className="text-[11px] text-[#65a30d] mt-2 font-semibold">{log.note}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  // ── HISTORY TAB ──
                  (() => {
                    const hq = historySearch.trim().toLowerCase();
                    const filteredHistory = hq
                      ? historyItems.filter(log =>
                          `${log.product_name || ''} ${log.model_name || ''} ${log.sn || ''}`.toLowerCase().includes(hq))
                      : historyItems;

                    return (
                  <div className="space-y-4">
                    {/* ── History Search Bar ── */}
                    <div className="bg-white rounded-xl border border-[#E5E7EB] p-4 flex flex-wrap items-center gap-3"
                      style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                      <div className="relative w-full sm:w-64">
                        <svg className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                        <input
                          type="text"
                          value={historySearch}
                          onChange={(e) => setHistorySearch(e.target.value)}
                          placeholder="ค้นหา สินค้า / รุ่น / SN..."
                          className="w-full pl-9 pr-8 py-2 rounded-xl border border-[#E5E7EB] text-sm text-[#1F2937] outline-none focus:border-[#A3E635] focus:ring-2 focus:ring-[#A3E635]/20 bg-[#F9FAFB]"
                        />
                        {historySearch && (
                          <button onClick={() => setHistorySearch('')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-red-500 transition-colors">
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 ml-auto">
                        <span className="text-xs font-bold text-[#9CA3AF]">แสดง</span>
                        <span className="text-sm font-black text-[#1F2937]">{filteredHistory.length}</span>
                        <span className="text-xs text-[#9CA3AF]">/ {historyItems.length} รายการ</span>
                      </div>
                    </div>

                    {filteredHistory.length === 0 ? (
                      <div className="bg-white p-10 rounded-xl border border-[#E5E7EB] text-center text-[#9CA3AF] font-medium"
                        style={{ boxShadow: '0 1px 6px rgba(0,0,0,0.04)' }}>
                        {historySearch ? 'ไม่พบประวัติที่ตรงกับคำค้นหา' : 'ไม่พบประวัติการทำรายการ'}
                      </div>
                    ) : (
                      <>
                        {/* Desktop View */}
                        <div className="hidden md:block bg-white rounded-xl border border-[#E5E7EB] overflow-hidden"
                          style={{ boxShadow: '0 1px 6px rgba(0,0,0,0.04)' }}>
                          <table className="w-full text-left text-sm">
                            <thead className="bg-[#F9FAFB] text-[11px] text-[#9CA3AF] font-bold uppercase tracking-wider border-b border-[#E5E7EB]">
                              <tr>
                                <th className="px-5 py-3.5">ประเภท</th>
                                <th className="px-5 py-3.5">สินค้า</th>
                                <th className="px-5 py-3.5 text-center">จำนวน</th>
                                <th className="px-5 py-3.5">ผู้โอน</th>
                                <th className="px-5 py-3.5">ผู้รับ</th>
                                <th className="px-5 py-3.5">วันเวลา</th>
                                {isAdmin && <th className="px-5 py-3.5 text-right">จัดการ</th>}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F3F4F6]">
                              {filteredHistory.map((log) => (
                                <tr key={log.id} className="hover:bg-[#F9FAFB] transition-colors duration-150">
                                  <td className="px-5 py-3.5 whitespace-nowrap">
                                    {log.action === 'dispatch' && <span className="text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md font-bold text-xs border border-emerald-200">รับจากคลัง (เบิกเข้า)</span>}
                                    {log.action === 'transfer' && <span className="text-violet-700 bg-violet-50 px-2.5 py-1 rounded-md font-bold text-xs border border-violet-200">ยืม/โอน</span>}
                                    {log.action === 'used' && <span className="text-red-600 bg-red-50 px-2.5 py-1 rounded-md font-bold text-xs border border-red-200">นำออก</span>}
                                    {log.action === 'returned' && <span className="text-amber-700 bg-amber-50 px-2.5 py-1 rounded-md font-bold text-xs border border-amber-200">คืนคลัง</span>}
                                  </td>
                                  <td className="px-5 py-3.5">
                                    <div className="font-bold text-[#1F2937]">{log.product_name}</div>
                                    <div className="text-[11px] text-[#9CA3AF]">SN: {log.sn}</div>
                                    {log.note && <div className="text-xs text-brand-600 mt-1 font-semibold">{log.note}</div>}
                                  </td>
                                  <td className="px-5 py-3.5 font-bold text-[#1F2937] text-center">{log.quantity}</td>
                                  <td className="px-5 py-3.5 text-xs text-[#6B7280]">{log.from_user_name || '-'}</td>
                                  <td className="px-5 py-3.5 text-xs text-[#6B7280]">{log.to_user_name || '-'}</td>
                                  <td className="px-5 py-3.5 whitespace-nowrap text-xs text-[#9CA3AF]">
                                    {new Date(log.created_at).toLocaleString('th-TH')}
                                  </td>
                                  {isAdmin && (
                                    <td className="px-5 py-3.5 text-right">
                                      <button onClick={() => handleDeleteLog(log.id)}
                                        className="text-red-400 hover:bg-red-50 p-2 rounded-lg transition-all duration-150 active:scale-90 border border-transparent hover:border-red-200" title="ลบประวัติ">
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Mobile View */}
                        <div className="md:hidden space-y-3">
                          {filteredHistory.map((log, idx) => (
                            <div key={log.id}
                              className="bg-white p-4 rounded-xl border border-[#E5E7EB] relative hover:border-[#A3E635]/20 transition-all duration-200"
                              style={{
                                boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
                                animation: `fadeInUp 0.3s ease-out ${idx * 50}ms both`,
                              }}>
                              <div className="flex justify-between items-start mb-2.5">
                                <div className="flex items-center gap-2">
                                  {log.action === 'dispatch' && <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-emerald-100">รับจากคลัง (เบิกเข้า)</span>}
                                  {log.action === 'transfer' && <span className="text-violet-700 bg-violet-50 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-violet-100">ยืม/โอน</span>}
                                  {log.action === 'used' && <span className="text-red-600 bg-red-50 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-red-100">นำออก</span>}
                                  {log.action === 'returned' && <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-amber-100">คืนคลัง</span>}
                                  <span className="text-[10px] text-[#9CA3AF]">{new Date(log.created_at).toLocaleString('th-TH')}</span>
                                </div>
                                {isAdmin && (
                                  <button onClick={() => handleDeleteLog(log.id)}
                                    className="text-red-400 hover:text-red-600 p-1.5 rounded-lg bg-[#F9FAFB] hover:bg-red-50 transition-all duration-150 active:scale-90 border border-[#E5E7EB]" title="ลบประวัติ">
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                  </button>
                                )}
                              </div>
                              
                              <div className="mb-3">
                                <p className="font-bold text-[#1F2937] leading-tight">{log.product_name}</p>
                                <p className="text-xs text-[#9CA3AF] mt-0.5 break-all">SN: {log.sn}</p>
                                {log.note && <p className="text-xs text-brand-600 mt-1 font-semibold break-words">{log.note}</p>}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F9FAFB] rounded-lg p-3 border border-[#E5E7EB]">
                                <div className="text-xs">
                                  <p className="text-[#9CA3AF] mb-0.5">ผู้โอน <span className="text-[#374151] font-medium ml-1">{log.from_user_name || '-'}</span></p>
                                  <p className="text-[#9CA3AF]">ผู้รับ <span className="text-[#374151] font-medium ml-1">{log.to_user_name || '-'}</span></p>
                                </div>
                                <div className="text-right">
                                  <span className="text-[10px] text-[#9CA3AF] block mb-0.5">จำนวน</span>
                                  <span className="font-bold text-[#1F2937] bg-white px-2 py-0.5 rounded border border-[#E5E7EB] text-sm">{log.quantity}</span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                    );
                  })()
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Smooth entry animations */}
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      <ManualModal 
        isOpen={showManualModal} 
        onClose={() => setShowManualModal(false)} 
        userRoles={userRoles} 
        pageName="techbag" 
      />
      <UseEquipmentModal
        isOpen={showUseEquipmentModal}
        onClose={() => setShowUseEquipmentModal(false)}
        bagItems={bagItems}
        onUsageComplete={() => {
          fetchBag(selectedUserId);
          fetchHistory(selectedUserId);
        }}
        initialSelectedItem={preSelectedItem}
        selectedUserId={selectedUserId}
      />
    </div>
  );
}
// ── Helper Components ──────────────────────────────────────
const ROLE_CONFIG = {
  super_admin: { label: 'Super Admin', color: 'bg-[#1F2937] text-[#A3E635] border-[#1F2937] shadow-sm' },
  admin: { label: 'Admin', color: 'bg-rose-500 text-white border-rose-600 shadow-sm' },
  technician: { label: 'ช่าง Office', color: 'bg-[#A3E635] text-[#1F2937] border-[#84cc16] shadow-sm' },
  office_technician: { label: 'ช่าง Office', color: 'bg-[#A3E635] text-[#1F2937] border-[#84cc16] shadow-sm' },
  ma_technician: { label: 'ช่าง MA', color: 'bg-amber-500 text-white border-amber-600 shadow-sm' },
  contractor_office: { label: 'รับเหมาติดตั้ง', color: 'bg-[#A3E635] text-[#1F2937] border-[#84cc16] shadow-sm' },
  contractor_ma: { label: 'รับเหมา MA', color: 'bg-amber-500 text-white border-amber-600 shadow-sm' },
  sales: { label: 'เซล', color: 'bg-blue-500 text-white border-blue-600 shadow-sm' },
  default: { label: 'พนักงาน', color: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]' }
};

function getRoleBadge(roleKey) {
  const cfg = ROLE_CONFIG[roleKey] || { ...ROLE_CONFIG.default, label: roleKey || 'พนักงาน' };
  return (
    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border shrink-0 ${cfg.color}`}>
      {cfg.label}
    </span>
  );
}

function productSelectKey(item) {
  if (!item) return '';
  return Number(item.has_sn) === 1 ? `item:${item.id}` : `model:${item.model_id}`;
}

function BagProductSelect({ items, value, onChange }) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const dropdownRef = useRef(null);
  const searchRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen && searchRef.current) {
      searchRef.current.focus();
    }
  }, [isOpen]);

  const selectedKey = productSelectKey(value);
  const q = search.trim().toLowerCase();
  const filtered = q
    ? items.filter((it) =>
        `${it.product_name || ''} ${it.model_name || ''} ${it.sn || ''} ${it.unit || ''}`.toLowerCase().includes(q)
      )
    : items;

  return (
    <div className="relative w-full" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen((o) => !o)}
        className={`w-full flex items-center justify-between bg-white border text-left text-sm rounded-xl px-3.5 py-2.5 transition-all outline-none group ${
          isOpen
            ? 'border-[#A3E635] ring-4 ring-[#A3E635]/20'
            : 'border-[#E5E7EB] hover:border-[#A3E635]/50 hover:shadow-md'
        }`}
        style={{ boxShadow: isOpen ? '0 4px 12px rgba(163,230,53,0.15)' : '0 1px 3px rgba(0,0,0,0.04)' }}
      >
        <div className="flex items-center gap-3 min-w-0 pr-3 w-full">
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
            value ? 'bg-[#A3E635]/15 text-[#65a30d]' : 'bg-[#F3F4F6] text-[#9CA3AF]'
          }`}>
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
            </svg>
          </div>
          {value ? (
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="truncate font-bold text-[#1F2937] leading-tight group-hover:text-[#65a30d] transition-colors">
                  {value.product_name}
                </span>
                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border bg-[#A3E635]/10 text-[#65a30d] border-[#A3E635]/25 shrink-0">
                  {Number(value.has_sn) === 1 ? 'มี SN' : (value.unit || 'นับจำนวน')}
                </span>
              </div>
              <p className="text-[11px] text-[#9CA3AF] font-medium mt-0.5 truncate">
                {value.model_name}
                {Number(value.has_sn) === 1 && value.sn ? ` · SN ${value.sn}` : ''}
                {' · '}
                คงเหลือ {Number(value.quantity).toLocaleString()} {value.unit || ''}
              </p>
            </div>
          ) : (
            <div className="min-w-0">
              <span className="font-bold text-[#9CA3AF]">เลือกสินค้าในกระเป๋า</span>
              <p className="text-[10px] text-[#D1D5DB] font-medium mt-0.5">{items.length} รายการที่เลือกได้</p>
            </div>
          )}
        </div>
        <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${
          isOpen ? 'bg-[#A3E635]/20 text-[#65a30d]' : 'bg-[#F3F4F6] text-[#9CA3AF] group-hover:bg-[#A3E635]/10 group-hover:text-[#65a30d]'
        }`}>
          <svg className={`w-4 h-4 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      <div
        className={`absolute top-[calc(100%+8px)] left-0 right-0 bg-white rounded-xl border border-[#E5E7EB] overflow-hidden transition-all duration-300 origin-top z-[60] ${
          isOpen ? 'opacity-100 scale-100 visible translate-y-0' : 'opacity-0 scale-95 invisible -translate-y-2'
        }`}
        style={{ boxShadow: '0 12px 30px -5px rgba(0,0,0,0.1), 0 8px 10px -6px rgba(0,0,0,0.05)' }}
      >
        <div className="p-2 border-b border-[#F3F4F6] bg-[#FAFAFA]">
          <div className="relative">
            <svg className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาสินค้า / รุ่น / SN..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E5E7EB] text-sm font-medium text-[#1F2937] outline-none focus:border-[#A3E635] focus:ring-2 focus:ring-[#A3E635]/20 bg-white"
            />
          </div>
        </div>

        <div className="max-h-[50vh] sm:max-h-72 overflow-y-auto p-1.5 space-y-0.5" style={{ scrollbarWidth: 'thin' }}>
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setIsOpen(false);
                setSearch('');
              }}
              className="w-full text-left px-3 py-2 rounded-lg text-xs font-bold text-[#9CA3AF] hover:bg-[#F9FAFB] hover:text-red-500 transition-colors"
            >
              ล้างการเลือก
            </button>
          )}

          {filtered.length === 0 ? (
            <p className="text-center text-sm text-[#9CA3AF] font-bold py-8">
              {items.length === 0 ? 'ไม่มีสินค้าในกระเป๋า' : 'ไม่พบสินค้าที่ค้นหา'}
            </p>
          ) : (
            filtered.map((it) => {
              const key = productSelectKey(it);
              const selected = selectedKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    onChange(it);
                    setIsOpen(false);
                    setSearch('');
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg text-sm transition-all flex items-center gap-3 group ${
                    selected
                      ? 'bg-[#A3E635]/15 border border-[#A3E635]/30 shadow-sm'
                      : 'hover:bg-[#F9FAFB] border border-transparent'
                  }`}
                >
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    selected ? 'bg-[#A3E635]/25 text-[#65a30d]' : 'bg-[#F3F4F6] text-[#9CA3AF] group-hover:bg-[#A3E635]/10 group-hover:text-[#65a30d]'
                  }`}>
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                    </svg>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`truncate font-bold leading-tight ${selected ? 'text-[#1F2937]' : 'text-[#374151] group-hover:text-[#1F2937]'}`}>
                        {it.product_name}
                      </span>
                      {it.is_team_pooled && it.holders?.length > 1 && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-sky-50 text-sky-700 border border-sky-100">ทีม</span>
                      )}
                    </div>
                    <p className={`text-[11px] mt-0.5 truncate ${selected ? 'text-[#65a30d] font-semibold' : 'text-[#9CA3AF]'}`}>
                      {it.model_name}
                      {Number(it.has_sn) === 1 && it.sn ? ` · SN ${it.sn}` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={`text-sm font-black tabular-nums ${selected ? 'text-[#1F2937]' : 'text-[#374151]'}`}>
                      {Number(it.quantity).toLocaleString()}
                    </p>
                    <p className="text-[10px] font-bold text-[#9CA3AF]">{it.unit || (Number(it.has_sn) ? 'ชิ้น' : '')}</p>
                  </div>
                  {selected && (
                    <div className="w-5 h-5 rounded-full bg-[#A3E635] flex items-center justify-center shrink-0 shadow-sm shadow-lime-500/30">
                      <svg className="w-3.5 h-3.5 text-[#1F2937]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function CustomUserSelect({ value, onChange, users }) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const selectedUser = users.find(u => u.id == value) || users[0];

  return (
    <div className="relative w-full sm:w-64" ref={dropdownRef}>
      <button 
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full flex items-center justify-between bg-white border text-left text-sm rounded-xl px-4 py-2.5 transition-all outline-none group ${
          isOpen ? 'border-[#A3E635] ring-4 ring-[#A3E635]/20' : 'border-[#E5E7EB] hover:border-[#A3E635]/50 hover:shadow-md'
        }`}
        style={{ boxShadow: isOpen ? '0 4px 12px rgba(163,230,53,0.15)' : '0 1px 3px rgba(0,0,0,0.04)' }}
      >
        <div className="flex flex-col items-start min-w-0 pr-3 w-full">
          {selectedUser ? (
            <>
              <div className="flex items-center gap-2 w-full">
                <span className="truncate font-bold text-[#1F2937] leading-tight group-hover:text-[#65a30d] transition-colors">{selectedUser.full_name}</span>
                {getRoleBadge(selectedUser.role)}
              </div>
              {selectedUser.team_name && <span className="text-[10px] text-[#9CA3AF] font-bold tracking-wider uppercase mt-0.5">{selectedUser.team_name}</span>}
            </>
          ) : (
            <span className="text-[#9CA3AF] font-bold">กำลังโหลด...</span>
          )}
        </div>
        <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${isOpen ? 'bg-[#A3E635]/20 text-[#65a30d]' : 'bg-[#F3F4F6] text-[#9CA3AF] group-hover:bg-[#A3E635]/10 group-hover:text-[#65a30d]'}`}>
          <svg className={`w-4 h-4 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>
      
      <div 
        className={`absolute top-[calc(100%+8px)] left-0 right-0 sm:right-auto sm:w-72 bg-white rounded-xl border border-[#E5E7EB] overflow-hidden transition-all duration-300 origin-top z-[60] ${
          isOpen ? 'opacity-100 scale-100 visible translate-y-0' : 'opacity-0 scale-95 invisible -translate-y-2'
        }`}
        style={{ boxShadow: '0 12px 30px -5px rgba(0,0,0,0.1), 0 8px 10px -6px rgba(0,0,0,0.05)' }}
      >
        <div className="max-h-[50vh] sm:max-h-64 overflow-y-auto p-1.5 space-y-0.5" style={{ scrollbarWidth: 'thin' }}>
          {users.map((u) => (
            <button
              key={u.id}
              onClick={() => { onChange(u.id); setIsOpen(false); }}
              className={`w-full text-left px-3 py-2.5 rounded-lg text-sm transition-all flex items-center justify-between group ${
                value == u.id 
                  ? 'bg-[#A3E635]/15 border border-[#A3E635]/30 shadow-sm' 
                  : 'hover:bg-[#F9FAFB] border border-transparent'
              }`}
            >
              <div className="flex flex-col min-w-0 pr-3 w-full">
                <div className="flex items-center gap-2 w-full">
                  <span className={`truncate leading-tight font-bold ${value == u.id ? 'text-[#1F2937]' : 'text-[#374151] group-hover:text-[#1F2937]'}`}>{u.full_name}</span>
                  {getRoleBadge(u.role)}
                </div>
                {u.team_name && <span className={`text-[10px] uppercase font-bold tracking-wider mt-0.5 ${value == u.id ? 'text-[#65a30d]' : 'text-[#9CA3AF] group-hover:text-[#6B7280]'}`}>{u.team_name}</span>}
              </div>
              {value == u.id && (
                <div className="w-5 h-5 rounded-full bg-[#A3E635] flex items-center justify-center shrink-0 shadow-sm shadow-lime-500/30">
                  <svg className="w-3.5 h-3.5 text-[#1F2937]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
