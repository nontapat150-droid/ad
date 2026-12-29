import { ArrowLeft, Clipboard, Search, Trash2, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NOTE_FIELDS } from '../lib/domain';
import { fibreMediaUrl, formatDate, techApi, techPost, useFibreMessage } from '../lib/fibreTechApi';
import { deriveJobStatus, JOB_STATUS_LABELS } from '../lib/job-state';
import { bangkokToday } from '../lib/period';
import { ImageLightbox } from './ImageLightbox';
import { Messages } from './Messages';

const STATUS_FILTERS = [
  ['all', 'ทั้งหมด'],
  ['rejected', 'ถูกตีกลับ'],
  ['draft', 'ทำค้างไว้'],
  ['pending_match', 'รอจับคู่งาน'],
  ['submitted', 'ส่งแล้ว'],
  ['reviewed', 'ตรวจแล้ว'],
];

function jobHeading(job) {
  return job.fields?.accessNumber || job.fields?.non || job.fields?.orderNo || 'รออ่านเลข NON';
}

export function TechnicianHistory({ onContinue }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState({ query: '', date: '' });
  const [statusFilter, setStatusFilter] = useState('all');
  const [jobs, setJobs] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const [failed, setFailed] = useState(false);
  const message = useFibreMessage();

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      q: search.query,
      ...(search.date ? { date: search.date } : {}),
    });
    techApi(`/tech/jobs?${params}`, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setJobs(Array.isArray(result) ? result : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [search]);

  function find(query, date = search.date) {
    setSelected(null);
    setFailed(false);
    setLoading(true);
    message.clear();
    setSearch({ query: query.trim(), date });
  }

  async function copy(note) {
    try {
      await navigator.clipboard.writeText(note);
      message.inform('คัดลอกโน้ตแล้ว');
    } catch {
      message.fail(new Error('คัดลอกอัตโนมัติไม่ได้ ลองแตะค้างบนข้อความเพื่อคัดลอก'));
    }
  }

  async function open(id) {
    setOpening(true);
    message.clear();
    try {
      setSelected(await techApi(`/tech/jobs/${encodeURIComponent(id)}`));
    } catch (problem) {
      message.fail(problem);
    } finally {
      setOpening(false);
    }
  }

  async function removeDraft(id) {
    if (deleting || !window.confirm('ต้องการลบงานที่ทำค้างนี้หรือไม่?')) return;
    setDeleting(true);
    message.clear();
    try {
      await techPost(`/tech/delete-draft/${encodeURIComponent(id)}`);
      setJobs((list) => list.filter((item) => item.id !== id));
      if (selected?.id === id) setSelected(null);
      message.inform('ลบงานที่ค้างแล้ว');
    } catch (problem) {
      message.fail(problem);
    } finally {
      setDeleting(false);
    }
  }

  if (selected) {
    const photos = (selected.evidence || []).filter((photo) => photo.state === 'ready');
    const isOwner = selected.isOwner !== false;
    const derived = deriveJobStatus(selected);

    return (
      <section className="panel form-panel">
        <div className="tech-topbar">
          <button
            type="button"
            className="button secondary small"
            onClick={() => { setSelected(null); message.clear(); }}
          >
            <ArrowLeft size={16} aria-hidden="true" /> กลับไปรายการงาน
          </button>
          {isOwner && selected.state === 'draft' && (
            <button
              type="button"
              className="button danger-soft small"
              disabled={deleting}
              onClick={() => void removeDraft(selected.id)}
            >
              <Trash2 size={15} aria-hidden="true" /> ลบงานที่ค้าง
            </button>
          )}
        </div>
        <div>
          <h1>{jobHeading(selected)}</h1>
          <p className="muted">
            {formatDate(selected.fields?.installDate || selected.createdAt)} · {JOB_STATUS_LABELS[derived]}
            {selected.fields?.orderNo ? ` · Order ${selected.fields.orderNo}` : ''}
          </p>
          {selected.ownerName && (
            <p className="tech-owner-line">
              <span className="tech-owner-badge">
                <UserRound size={13} aria-hidden="true" />
                {selected.ownerName}
                {isOwner ? ' (ของคุณ)' : ''}
              </span>
            </p>
          )}
          {selected.status === 'REJECTED' && selected.statusReason && (
            <div className="banner error" role="alert">แอดมินตีกลับให้แก้ไข: {selected.statusReason}</div>
          )}
        </div>
        <Messages {...message} />
        {selected.photoOnly ? (
          <details open>
            <summary>ข้อมูลที่อ่านจากรูป</summary>
            <dl className="photo-result-grid">
              {NOTE_FIELDS.filter(([key]) => selected.fields?.[key]).map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{selected.fields[key]}</dd>
                </div>
              ))}
            </dl>
          </details>
        ) : (
          <>
            <div className="tech-note-heading">
              <h2>โน้ตต้นฉบับ</h2>
              <button type="button" className="button secondary small" onClick={() => void copy(selected.rawNote)}>
                <Clipboard size={16} aria-hidden="true" /> คัดลอกโน้ต
              </button>
            </div>
            <pre className="tech-note">{selected.rawNote}</pre>
          </>
        )}
        <h2>รูปที่แนบ ({photos.length})</h2>
        {photos.length ? (
          <div className="tech-photo-list">
            {photos.map((photo, index) => {
              const url = fibreMediaUrl(selected.id, photo.id);
              return (
                <button
                  key={photo.id}
                  type="button"
                  className="tech-photo-btn"
                  aria-label={`เปิดรูปหลักฐาน ${index + 1}`}
                  onClick={() => setPreviewImage({ url, title: `รูปหลักฐาน ${index + 1}` })}
                >
                  <img src={url} alt={`รูปหลักฐาน ${index + 1}`} width={120} height={120} loading="lazy" decoding="async" />
                </button>
              );
            })}
          </div>
        ) : (
          <p className="muted">งานนี้ยังไม่มีรูปแนบ</p>
        )}
        <ImageLightbox image={previewImage} onClose={() => setPreviewImage(null)} />
        {isOwner && selected.state === 'draft' && (
          <button className="button primary" type="button" onClick={() => onContinue(selected)}>
            ทำต่อ
          </button>
        )}
        {isOwner && selected.state === 'pending_match' && (
          <button className="button secondary" type="button" onClick={() => onContinue(selected)}>
            {selected.photoOnly ? 'เปิดผลตรวจ' : 'แก้เลขงาน'}
          </button>
        )}
      </section>
    );
  }

  const filteredJobs = statusFilter === 'all'
    ? jobs
    : statusFilter === 'rejected'
      ? jobs.filter((item) => deriveJobStatus(item) === 'REJECTED')
      : jobs.filter((item) => item.state === statusFilter);

  return (
    <section className="panel form-panel">
      <div className="section-heading compact-heading">
        <div>
          <h1>งานทั้งหมด</h1>
          <p>ค้นหาและดูงานของช่างทุกคนในระบบ (แก้ไข/ลบได้เฉพาะงานของคุณ)</p>
        </div>
      </div>
      <form className="tech-search-row" onSubmit={(event) => { event.preventDefault(); if (!opening) find(input); }}>
        <input
          type="search"
          name="q"
          autoComplete="off"
          spellCheck={false}
          aria-label="ค้นหาเลข NON, Order No., ชื่อลูกค้า หรือชื่อช่าง"
          placeholder="เลข NON, Order No., ชื่อลูกค้า หรือชื่อช่าง…"
          maxLength={200}
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />
        <button type="submit" className="button primary small" disabled={opening}>
          <Search size={16} aria-hidden="true" /> ค้นหา
        </button>
        {(search.query || search.date) && (
          <button
            type="button"
            className="button secondary small"
            disabled={opening}
            onClick={() => { setInput(''); find('', ''); }}
          >
            ล้างตัวกรอง
          </button>
        )}
      </form>
      <div className="tech-date-filters" role="group" aria-label="กรองตามวันที่">
        {[['', 'ทั้งหมด'], [bangkokToday(0), 'วันนี้'], [bangkokToday(-1), 'เมื่อวาน']].map(([value, label]) => (
          <button
            key={label}
            type="button"
            className={`date-pill${search.date === value ? ' active' : ''}`}
            aria-pressed={search.date === value}
            disabled={opening}
            onClick={() => find(input, value)}
          >
            {label}
          </button>
        ))}
        <input
          type="date"
          aria-label="เลือกวันที่"
          value={search.date}
          disabled={opening}
          onChange={(event) => find(input, event.target.value)}
        />
      </div>
      <div className="tech-date-filters" role="group" aria-label="กรองตามสถานะ">
        {STATUS_FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`date-pill${statusFilter === value ? ' active' : ''}`}
            aria-pressed={statusFilter === value}
            disabled={opening}
            onClick={() => setStatusFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <Messages {...message} />
      {opening && <p className="muted" role="status">กำลังเปิดงาน…</p>}
      {loading ? (
        <p className="muted" role="status">กำลังโหลดงาน…</p>
      ) : failed ? (
        <div>
          <p role="alert">เปิดรายการงานไม่สำเร็จ</p>
          <button type="button" className="button secondary small" onClick={() => find(search.query)}>ลองใหม่</button>
        </div>
      ) : filteredJobs.length === 0 ? (
        <p className="muted">
          {search.query || search.date || statusFilter !== 'all' ? 'ไม่พบงานที่ตรงกับเงื่อนไข' : 'ยังไม่มีงานที่บันทึกไว้'}
        </p>
      ) : (
        <ul className="tech-history-list">
          {filteredJobs.map((job) => {
            const derived = deriveJobStatus(job);
            const isOwner = job.isOwner !== false;
            return (
              <li key={job.id} className="tech-history-item">
                <button
                  type="button"
                  className="tech-history-open"
                  disabled={opening || deleting}
                  onClick={() => void open(job.id)}
                >
                  <strong>{jobHeading(job)}</strong>
                  <span>
                    {formatDate(job.fields?.installDate || job.createdAt)}
                    {job.fields?.orderNo ? ` · Order ${job.fields.orderNo}` : ''}
                    {job.fields?.customerName ? ` · ${job.fields.customerName}` : ''}
                  </span>
                  <span className="tech-history-meta">
                    <span className={`status ${job.state} status-${derived.toLowerCase()}`}>
                      {JOB_STATUS_LABELS[derived]}
                    </span>
                    {job.ownerName && (
                      <span className="tech-owner-badge">
                        <UserRound size={12} aria-hidden="true" />
                        {job.ownerName}
                        {isOwner ? ' (ของคุณ)' : ''}
                      </span>
                    )}
                  </span>
                  {derived === 'REJECTED' && job.statusReason && (
                    <span className="photo-result-warning">เหตุผล: {job.statusReason}</span>
                  )}
                </button>
                {isOwner && job.state === 'draft' && (
                  <button
                    type="button"
                    className="icon-button danger-icon"
                    aria-label="ลบงานที่ค้าง"
                    disabled={opening || deleting}
                    onClick={() => void removeDraft(job.id)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
