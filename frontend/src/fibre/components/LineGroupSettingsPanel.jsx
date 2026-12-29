import { MessageSquare, RefreshCw, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import api from '../../api/axios';
import { useFibreMessage } from '../lib/fibreTechApi';
import { Messages } from './Messages';

const endpoint = '/fibre/admin/settings/line-group';

export function LineGroupSettingsPanel() {
  const [settings, setSettings] = useState(null);
  const [selected, setSelected] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState('load');
  const message = useFibreMessage();

  async function refresh() {
    setBusy('load');
    message.clear();
    try {
      const { data: state } = await api.get(endpoint);
      setSettings(state);
      setSelected(state.groups?.some((group) => group.id === state.activeId) ? state.activeId : '');
      setConfirmed(false);
    } catch (error) {
      message.fail(error);
    } finally {
      setBusy('');
    }
  }

  useEffect(() => {
    let active = true;
    api.get(endpoint)
      .then(({ data: state }) => {
        if (!active) return;
        setSettings(state);
        setSelected(state.groups?.some((group) => group.id === state.activeId) ? state.activeId : '');
        setConfirmed(false);
      })
      .catch((error) => {
        if (active) message.fail(error);
      })
      .finally(() => {
        if (active) setBusy('');
      });
    return () => { active = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function activate(event) {
    event.preventDefault();
    if (!selected || !confirmed || busy || selected === settings?.activeId) return;
    setBusy('save');
    message.clear();
    try {
      const { data: next } = await api.post(endpoint, { groupId: selected, confirmed });
      setSettings(next);
      setConfirmed(false);
      message.inform('เปลี่ยนกลุ่ม LINE ที่ใช้งานแล้ว');
    } catch (error) {
      message.fail(error);
    } finally {
      setBusy('');
    }
  }

  const groups = settings?.groups || [];
  const current = groups.find((group) => group.id === settings?.activeId);
  const destination = groups.find((group) => group.id === selected);
  const label = (group) =>
    groups.filter((item) => item.name === group.name).length > 1
      ? `${group.name} (…${group.id.slice(-6)})`
      : group.name;
  const canSwitch = Boolean(selected) && selected !== settings?.activeId;

  return (
    <form className="panel settings-panel" onSubmit={activate}>
      <div className="section-heading">
        <span className="section-icon"><MessageSquare size={20} aria-hidden="true" /></span>
        <div>
          <h2>กลุ่ม LINE ที่ใช้งาน</h2>
          {settings && (
            <p>
              กลุ่มปัจจุบัน{' '}
              {current ? label(current) : settings.activeId ? 'กลุ่มที่ตั้งไว้เดิม' : 'ยังไม่ได้เลือก'}
            </p>
          )}
        </div>
      </div>
      {settings?.available === false ? (
        <p className="muted">ยังไม่ได้เปิดใช้การเลือกกลุ่ม LINE บนฐานข้อมูล MySQL ของระบบนี้</p>
      ) : (
        <p className="muted">เชิญบอท @ตัวช่วยปิดงาน เข้ากลุ่ม LINE หรือส่งข้อความ/แท็กบอทในกลุ่ม 1 ครั้ง แล้วกด &quot;โหลดรายชื่อกลุ่ม&quot;</p>
      )}
      <Messages {...message} />
      {settings?.available !== false && (
        <div className="settings-actions">
          <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => void refresh()}>
            <RefreshCw size={16} aria-hidden="true" /> {busy === 'load' ? 'กำลังโหลดกลุ่ม' : 'โหลดรายชื่อกลุ่ม'}
          </button>
        </div>
      )}
      {settings?.available && (
        groups.length === 0 ? (
          <p className="muted">ยังไม่พบกลุ่มจากการแท็กบอท</p>
        ) : (
          <label className="field">
            <span>เลือกกลุ่ม LINE</span>
            <select
              value={selected}
              disabled={Boolean(busy)}
              onChange={(event) => {
                setSelected(event.target.value);
                setConfirmed(false);
                message.clear();
              }}
            >
              <option value="">เลือกกลุ่มที่บอทพบ</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {label(group)}{group.id === settings.activeId ? ' (ใช้งานอยู่)' : ''}
                </option>
              ))}
            </select>
          </label>
        )
      )}
      {canSwitch && destination && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={Boolean(busy)}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          ยืนยันใช้กลุ่ม {label(destination)}
        </label>
      )}
      {settings?.available && (
        <button type="submit" className="button primary" disabled={!canSwitch || !confirmed || Boolean(busy)}>
          <Save size={17} aria-hidden="true" />{busy === 'save' ? 'กำลังเปลี่ยนกลุ่ม' : 'ใช้กลุ่มนี้'}
        </button>
      )}
    </form>
  );
}
