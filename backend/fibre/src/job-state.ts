import { PilotError, type Job } from './domain';
import type { GeminiReview } from './ai-review';

export type JobStatus =
  | 'DRAFT'
  | 'UPLOADING'
  | 'AI_QUEUED'
  | 'AI_PROCESSING'
  | 'AI_VERIFIED'
  | 'NEEDS_REVIEW'
  | 'AI_FAILED'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'REJECTED';

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  DRAFT: 'ร่างงาน',
  UPLOADING: 'กำลังอัปโหลดรูป',
  AI_QUEUED: 'รอคิว AI อ่านรูป',
  AI_PROCESSING: 'AI กำลังอ่านรูป',
  AI_VERIFIED: 'AI อ่านครบพร้อมส่ง',
  NEEDS_REVIEW: 'รอแอดมินตรวจสอบ',
  AI_FAILED: 'AI อ่านรูปไม่สำเร็จ',
  SUBMITTED: 'ส่งงานแล้ว · รอตรวจ',
  APPROVED: 'ตรวจผ่านแล้ว',
  REJECTED: 'ถูกตีกลับให้แก้ไข',
};

const ALLOWED_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  DRAFT: ['UPLOADING', 'AI_QUEUED', 'AI_PROCESSING', 'SUBMITTED'],
  UPLOADING: ['DRAFT', 'AI_QUEUED', 'AI_PROCESSING', 'SUBMITTED'],
  AI_QUEUED: ['AI_PROCESSING', 'AI_FAILED', 'UPLOADING', 'DRAFT'],
  AI_PROCESSING: ['AI_VERIFIED', 'NEEDS_REVIEW', 'AI_FAILED', 'UPLOADING', 'DRAFT'],
  AI_VERIFIED: ['SUBMITTED', 'UPLOADING', 'AI_QUEUED', 'AI_PROCESSING', 'DRAFT'],
  NEEDS_REVIEW: ['SUBMITTED', 'UPLOADING', 'AI_QUEUED', 'AI_PROCESSING', 'DRAFT'],
  AI_FAILED: ['AI_QUEUED', 'AI_PROCESSING', 'UPLOADING', 'SUBMITTED', 'DRAFT'],
  SUBMITTED: ['APPROVED', 'REJECTED', 'DRAFT'],
  APPROVED: ['SUBMITTED', 'REJECTED'],
  REJECTED: ['DRAFT', 'UPLOADING', 'AI_QUEUED', 'AI_PROCESSING'],
};

export function deriveJobStatus(
  job: Pick<Job, 'state' | 'status' | 'evidence'>,
  gemini?: Pick<GeminiReview, 'state' | 'needsReview'> | null,
): JobStatus {
  if (job.status) return job.status;
  if (job.state === 'reviewed') return 'APPROVED';
  if (job.state === 'submitted' || job.state === 'pending_match') return 'SUBMITTED';
  if (gemini?.state === 'running') return 'AI_PROCESSING';
  if (gemini?.state === 'error') return 'AI_FAILED';
  if (gemini?.state === 'complete') return gemini.needsReview ? 'NEEDS_REVIEW' : 'AI_VERIFIED';
  if (job.evidence.some(item => item.state === 'reserved')) return 'UPLOADING';
  return 'DRAFT';
}

export function transitionJobStatus(current: JobStatus, next: JobStatus): JobStatus {
  if (current === next) return current;
  if (!ALLOWED_TRANSITIONS[current].includes(next)) {
    throw new PilotError(`ไม่สามารถเปลี่ยนสถานะงานจาก ${current} เป็น ${next} ได้`, 409);
  }
  return next;
}
