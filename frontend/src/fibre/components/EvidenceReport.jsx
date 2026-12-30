import { AlertTriangle, Bot, ChevronDown, LoaderCircle, RotateCcw } from 'lucide-react';
import { CHECK_STATUS_LABELS, GEMINI_LABELS } from '../lib/ai-review';

const logTimeFormat = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function formatLogTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : logTimeFormat.format(date);
}

export function EvidenceReport({
  review,
  logs,
  pictures = [],
  enabled,
  pending,
  retry,
  matched,
  openReview,
  openPicture,
}) {
  const recentLogs = logs?.length ? [...logs].reverse() : [];
  const photoNumberById = new Map(pictures.map((photo, index) => [photo.id, index + 1]));
  return (
    <section className="panel ai-report" aria-labelledby="ai-report-heading">
      <div className="section-heading ai-report-heading">
        <span className="section-icon"><Bot size={21} aria-hidden="true" /></span>
        <div>
          <h2 id="ai-report-heading">ผลตรวจจาก AI</h2>
          {review?.state === 'complete' && (
            <p className="tabular-nums">
              ตรวจแล้ว {review.imageCount ?? 0} รูป{review.model ? ` · โมเดล ${review.model}` : ''}
            </p>
          )}
        </div>
        {enabled && !pending && (
          <div className="ai-report-actions">
            <button type="button" className="button secondary small" onClick={() => retry('failed_only')}>
              <RotateCcw size={15} aria-hidden="true" />ตรวจซ่อมรูปไม่ชัด
            </button>
            <button type="button" className="button secondary small" onClick={() => retry('full')}>
              <RotateCcw size={15} aria-hidden="true" />ให้ AI ดูใหม่ทั้งหมด
            </button>
          </div>
        )}
      </div>
      {!enabled && <p className="muted">ยังไม่ได้เปิดตัวช่วยตรวจรูป</p>}
      {enabled && pending && (
        <p role="status" className="inline muted">
          <LoaderCircle size={16} className="spin" aria-hidden="true" />AI กำลังดูรูป…
        </p>
      )}
      {enabled && !pending && review?.state === 'error' && (
        <div className="banner error" role="alert">{review.error}</div>
      )}
      {review?.state === 'complete' && (
        <>
          <p className="muted">
            {matched
              ? 'ผลที่อ่านได้จะลงในช่องว่างของ Excel อัตโนมัติ ตรวจหรือแก้ค่าได้ที่แท็บลงผลตรวจ'
              : 'ผลจะเข้า Excel เมื่อเลือกแถวของงานนี้แล้ว'}
          </p>
          {review.needsReview && review.reviewFlags?.length ? (
            <div className="ai-review-flags" role="status">
              <strong>
                <AlertTriangle size={16} aria-hidden="true" /> รอแอดมินตรวจสอบ ({review.reviewFlags.length} จุด)
              </strong>
              <ul>
                {review.reviewFlags.map((flag, index) => <li key={index}>{flag}</li>)}
              </ul>
            </div>
          ) : null}
          {review.photoData?.fibreMatch === 'different' && (
            <p className="photo-result-warning">Order No. ไม่ตรงกับงาน ช่องระยะสายรอตรวจ</p>
          )}
          {review.photoData?.fibreMatch === 'uncertain' && (
            <p className="photo-result-warning">พบเลขต่างกันหลายค่า กรุณาเช็ก Order No. ของงาน</p>
          )}
          <ul className="ai-checks">
            {review.checks?.map((check) => (
              <li key={check.category}>
                <strong>{GEMINI_LABELS[check.category] || check.category}</strong>
                <span className={`ai-check-status ${check.status}`}>
                  {CHECK_STATUS_LABELS[check.status] || check.status}
                </span>
                <span>{check.summary}</span>
                {check.evidenceIds?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`รูปที่ตรงกับ ${GEMINI_LABELS[check.category] || check.category}`}>
                    {check.evidenceIds.slice(0, 3).map((evidenceId) => {
                      const slotNo = photoNumberById.get(evidenceId);
                      return (
                        <button
                          key={evidenceId}
                          type="button"
                          className="button secondary small tabular-nums"
                          onClick={() => openPicture(evidenceId)}
                        >
                          {slotNo ? `รูปที่ ${slotNo}` : 'ดูรูป'}
                        </button>
                      );
                    })}
                    {check.evidenceIds.length > 3 && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        +{check.evidenceIds.length - 3} รูป
                      </span>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {matched && (
            <button type="button" className="button secondary" onClick={openReview}>
              ดูค่าที่จะลง Excel
            </button>
          )}
        </>
      )}
      {recentLogs.length > 0 && (
        <details className="tech-more">
          <summary>บันทึกการทำงาน ({recentLogs.length}) <ChevronDown size={16} aria-hidden="true" /></summary>
          <ul className="job-log-list">
            {recentLogs.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="job-log-item">
                <span className={`job-log-badge ${entry.level}`}>{entry.stage}</span>
                <span className="job-log-time">{formatLogTime(entry.at)}</span>
                <span className="job-log-msg">
                  {entry.message}{entry.meta?.durationMs ? ` (${(entry.meta.durationMs / 1000).toFixed(1)}s)` : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
