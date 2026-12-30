import { createHash, randomUUID } from 'node:crypto';
import {
  EVIDENCE_TYPES, HEADERS, IMAGE_BYTES, NOTE_FIELDS, PilotError, REVIEW_FIELDS, columnName, normalizeNonCode, parseNote, repairMojibakeFilename, resolveMatch, validateReview,
  type Batch, type BatchRow, type DisplayCell, type EvidenceType, type Job, type JobEventLog, type MatchReason, type NoteValues, type ReviewValues,
} from './domain';
import { eligibleGeminiEvidence, summarizeGemini, type GeminiFinding, type GeminiReview } from './ai-review';
import { GeminiError, type GeminiImage, type GeminiInspector } from './gemini';
import { deriveJobStatus, transitionJobStatus, type JobStatus } from './job-state';
import { closeoutTiming, type PendingCloseout } from './line-closeout';
import type { RegistryData, Services, StoredJob } from './storage';
import { bangkokPeriod, isPeriod, periodFromAppointments, periodFromLabel, periodYear } from './period';
import { listImportSheets, readImport, writeAnnualExport, writeExport, writeRowsExport, XLSX_MIME, type ColumnMapping, type ExportReview } from './xlsx';

export type Actor = { id: string; role: 'admin' | 'tech'; displayName?: string; isOwner?: true };
export type AnalyzeStepResult =
  | { status: 'done' }
  | { status: 'continue'; attemptId: string }
  | { status: 'busy'; retryAt: number }
  | { status: 'retryable_error'; attemptId: string; error: string }
  | { status: 'error'; error: string };
const timestamp = () => new Date().toISOString();
const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
function appendJobLog(job: StoredJob, entry: Omit<JobEventLog, 'at'>) {
  job.logs = [...(job.logs ?? []), { at: timestamp(), ...entry }].slice(-50);
}
function setJobStatus(job: StoredJob, next: JobStatus, reason?: string | null) {
  const current = deriveJobStatus(job, job.gemini);
  job.status = transitionJobStatus(current, next);
  if (reason !== undefined) job.statusReason = reason;
}
const activeBatch = (data: RegistryData) => data.batches.find(batch => batch.ready && batch.active);

const GEMINI_JOB_LEASE_MS = 180_000;
const PHOTO_READ_CONCURRENCY = 3;
const GEMINI_BATCH_SIZE = 3;
const GEMINI_BATCH_CONCURRENCY = 4;

function positiveInt(value: string | undefined, fallback: number, max: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : fallback;
}
const photoInput = (job: Job) => eligibleGeminiEvidence(job.evidence).map(item => [item.id, item.category, item.checksum]).sort();
const aiInputKey = (job: Job) => sha256(JSON.stringify([
  'photo-classification-v1',
  job.photoUploadIncomplete ?? false,
  job.fields.onu, job.fields.l3, job.fields.cable,
  eligibleGeminiEvidence(job.evidence).map(item => [item.id, item.category, item.checksum]),
]));

const reviewInputKey = (job: Job) => job.photoOnly
  ? sha256(JSON.stringify(['photo-closeout-v1', photoInput(job)])) : aiInputKey(job);

function currentAiReview(job: StoredJob) {
  if (!job.gemini || job.gemini.inputKey !== reviewInputKey(job)) return undefined;
  const { inputKey: _input, attemptId: _attempt, findingsModel: _model, findingsByChecksum: _cache, ...review } = job.gemini;
  return review;
}

function jobNonCodes(job: StoredJob, review = currentAiReview(job)) {
  if (job.photoOnly) {
    const primary = normalizeNonCode(job.fields.non || job.fields.accessNumber);
    if (primary) return [primary];
    const fromReview = [...new Set((review?.nonCodes ?? []).map(normalizeNonCode).filter(Boolean))];
    if (fromReview.length <= 1) return fromReview;
    const aisMatches = fromReview.filter(code => /^(?:880|888)\d{7}$/u.test(code));
    return aisMatches.length === 1 ? aisMatches : fromReview;
  }
  const note = job.fields.non ?? parseNote(job.rawNote).non;
  // Reports produced before NON was stored as a field can still contain a readable code.
  const legacy = review?.checks?.find(check => check.category === 'non')?.summary.match(/^พบ NON ([A-Z0-9]{4,60})(?: |$)/u)?.[1];
  return [...new Set([note, ...(review?.nonCodes ?? [legacy])].map(normalizeNonCode).filter(Boolean))];
}

export function shouldAnalyzeGemini(review: GeminiReview | undefined, _model: string, retry = false) {
  if (review?.state === 'running') return Date.now() - Date.parse(review.startedAt) >= GEMINI_JOB_LEASE_MS;
  return retry || !review || review.state === 'error';
}

function isRetryableAnalysisError(error: unknown): boolean {
  if (error instanceof PilotError) return error.status === 503 || error.status === 429;
  if (error instanceof Error && error.name === 'TimeoutError') return true;
  if (error instanceof GeminiError) {
    return !/ปฏิเสธสิทธิ์|ชื่อรุ่น|ขนาดรวมเกินกำหนด|เปิดใช้รุ่น/u.test(error.message);
  }
  return false;
}

export function publicJob({ gemini, closeoutGroup: _closeoutGroup, ...job }: StoredJob): Job {
  return { ...job, status: deriveJobStatus(job, gemini) };
}

function batchPeriod(batch: Batch, data: RegistryData) {
  return batch.period ??
    periodFromAppointments(data.rows.filter(row => row.batchId === batch.id).map(row => row.cells[1])) ??
    periodFromLabel(batch.sheet) ?? periodFromLabel(repairMojibakeFilename(batch.name)) ??
    bangkokPeriod(new Date(batch.createdAt));
}

function receivingBatches(data: RegistryData, originalId?: string | null) {
  const periods = new Set(data.batches.filter(batch => batch.ready && (batch.active || batch.id === originalId))
    .map(batch => batchPeriod(batch, data)));
  return new Set(data.batches.filter(batch => batch.ready && periods.has(batchPeriod(batch, data))).map(batch => batch.id));
}

const reviewColumnIndex = new Map(HEADERS.map((_, index) => [columnName(index + 1), index]));
const binaryColumnIndices = REVIEW_FIELDS.filter(field => field.type === 'binary')
  .map(field => reviewColumnIndex.get(field.column)!);

function isExcelOne(value: DisplayCell | undefined) {
  if (value === 1 || value === true) return true;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '1' || trimmed === '1.0';
  }
  return false;
}

function isRowClosedInExcel(row: BatchRow) {
  return binaryColumnIndices.some(index => isExcelOne(row.cells[index]));
}

function isRowLateInExcel(row?: BatchRow) {
  if (!row) return false;
  return isExcelOne(row.cells[22]);
}

function isJobLate(job: StoredJob, row: BatchRow | undefined, reviewValues?: ReviewValues) {
  if (job.state === 'pending_match' || job.state === 'draft') return false;
  if (reviewValues && Object.hasOwn(reviewValues, 'W') && reviewValues.W !== null) {
    return reviewValues.W === 1;
  }
  if (isRowLateInExcel(row)) return true;
  return Boolean(job.submittedAt && closeoutTiming(effectiveInstallDate(job, row), job.submittedAt) === 'ล่าช้า');
}

function matchPhotoRows<T extends { accessNumber: string; orderNo: string; cells: DisplayCell[] }>(
  rows: T[], accessNumber: string, orderNo: string, orderType: string,
): { row: T | null; reason: Exclude<MatchReason, 'occupied'> | null } {
  const non = accessNumber.trim();
  if (!non) return { row: null, reason: 'missing' };
  const byNon = rows.filter(row => row.accessNumber === non);
  if (!byNon.length) return { row: null, reason: 'missing' };
  const trimmedOrder = orderNo.trim();
  let candidates = byNon;
  if (trimmedOrder) {
    candidates = byNon.filter(row => row.orderNo === trimmedOrder);
    if (!candidates.length) return { row: null, reason: 'mismatch' };
  }
  if (candidates.length > 1 && orderType.trim()) {
    const expectedType = orderType.trim().toLowerCase();
    const byType = candidates.filter(row => String(row.cells[27] ?? '').trim().toLowerCase() === expectedType);
    if (byType.length) candidates = byType;
  }
  return candidates.length === 1 ? { row: candidates[0], reason: null } : { row: null, reason: 'duplicate' };
}

function automaticReview(job: StoredJob, row?: BatchRow): ReviewValues {
  if (!row || !job.submittedAt) return {};
  const result = currentAiReview(job);
  const values: ReviewValues = { ...result?.suggestions, ...job.manualValues };
  const orderType = row.cells[27];
  if (typeof orderType === 'string' && orderType.trim()) values.R = Number(orderType.trim() === 'Change Home Device');
  if (closeoutTiming(effectiveInstallDate(job, row), job.submittedAt) === 'ล่าช้า') values.W = 1;
  return Object.fromEntries(Object.entries(values).filter(([column, value]) => {
    const index = reviewColumnIndex.get(column);
    const source = index === undefined ? undefined : row.cells[index];
    if (value === 0 && job.photoOnly && job.photoUploadIncomplete && column !== 'R') return false;
    return index !== undefined && !row.formulaColumns?.includes(column) && (source === null || source === undefined || source === '');
  }));
}

function reviewByRow(data: RegistryData) {
  const rows = new Map<string, Omit<ExportReview, 'row'>>();
  const sourceRows = new Map(data.rows.map(row => [row.id, row]));
  const manual = new Map(data.reviews.map(review => [review.jobId, review.values]));
  for (const row of data.rows) {
    if (row.updatedColumns && Object.keys(row.updatedColumns).length) {
      rows.set(row.id, { values: { ...row.updatedColumns } });
    }
  }
  for (const job of data.jobs) {
    if (!job.rowId) continue;
    const automatic = automaticReview(job, sourceRows.get(job.rowId));
    const values = { ...(rows.get(job.rowId)?.values ?? {}), ...(manual.get(job.id) ?? {}) };
    if (Object.keys(automatic).length || Object.keys(values).length) rows.set(job.rowId, { automatic, values });
  }
  return rows;
}

function getJob(data: RegistryData, id: string, owner?: string) {
  const job = data.jobs.find(item => item.id === id && (owner === undefined || item.owner === owner));
  if (!job) throw new PilotError('ไม่พบงาน', 404);
  return job;
}

function assignJob(job: Job, row: BatchRow) {
  if (job.photoOnly) job.fields.orderNo = row.orderNo;
  job.rowId = row.id;
  job.batchId = row.batchId;
  job.reason = null;
  job.state = 'submitted';
}

function isImage(mime: string, bytes: Buffer) {
  if (mime === 'image/jpeg') return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/png') return bytes.length >= 8 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (mime === 'image/webp') return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

function bangkokYmd(value?: string | null) {
  const raw = value?.trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/u.test(raw)) return raw;
  const thai = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u);
  if (thai) {
    const year = Number(thai[3]) > 2400 ? Number(thai[3]) - 543 : Number(thai[3]);
    return `${year}-${thai[2].padStart(2, '0')}-${thai[1].padStart(2, '0')}`;
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed);
}

function bangkokCellYmd(value: DisplayCell): string {
  if (typeof value === 'string') return bangkokYmd(value);
  if (typeof value === 'number' && Number.isFinite(value) && value > 20_000 && value < 2_958_466) {
    const wall = new Date(Math.round((value - 25569) * 86_400_000));
    const shifted = new Date(Date.UTC(
      wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(),
      wall.getUTCHours() - 7, wall.getUTCMinutes(), wall.getUTCSeconds(),
    ));
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(shifted);
  }
  return '';
}

function effectiveInstallDate(job: StoredJob, row?: BatchRow): string {
  const fromField = job.fields.installDate?.trim();
  if (fromField) return fromField;
  return row ? bangkokCellYmd(row.cells[1]) : '';
}

export type MergePreviewRow = {
  row: number;
  orderNo: string;
  accessNumber: string;
  customerName: string;
  orderType: string;
  reason?: string;
};
export type MergeUpdateRow = {
  row: number;
  existingRowId: string;
  orderNo: string;
  accessNumber: string;
  customerName: string;
  oldRemark: string;
  newRemark: string;
  oldReturned: string;
  newReturned: string;
};
export type ImportMergePreview = {
  hasExisting: boolean;
  period: string;
  sheet: string;
  totalRows: number;
  add: MergePreviewRow[];
  update: MergeUpdateRow[];
  skipped: MergePreviewRow[];
  conflict: MergePreviewRow[];
};

export type UnclosedRow = {
  id: string;
  batchId: string;
  row: number;
  orderNo: string;
  accessNumber: string;
  customer: string;
  techTeam: string;
  remark: string;
  returnedEquipment: string;
  appointment: DisplayCell;
  late?: boolean;
};

export class Pilot {
  constructor(private readonly services: Services) {}

  listWorkbookSheets(bytes: Buffer) {
    return listImportSheets(bytes);
  }

  async previewImportMerge(name: string, bytes: Buffer, sheetName?: string, manualPeriod?: string, columnMap?: ColumnMapping): Promise<ImportMergePreview> {
    if (manualPeriod && !isPeriod(manualPeriod)) throw new PilotError('รูปแบบเดือนนำเข้าไม่ถูกต้อง');
    const namedPeriod = periodFromLabel(name);
    const parsed = await readImport(bytes, sheetName, manualPeriod || namedPeriod, columnMap);
    const period = manualPeriod || periodFromAppointments(parsed.rows.map(row => row.cells[1])) ||
      periodFromLabel(parsed.sheet) || namedPeriod;
    if (!period) throw new PilotError('กรุณาระบุเดือนของไฟล์ Excel ก่อนนำเข้า');
    return this.services.registry.read(data => {
      const periodBatchIds = new Set(
        data.batches.filter(batch => batch.ready && batchPeriod(batch, data) === period).map(batch => batch.id),
      );
      const existingRows = data.rows.filter(row => periodBatchIds.has(row.batchId));
      const byPair = new Map<string, BatchRow>();
      for (const row of existingRows) byPair.set(`${row.orderNo}\0${row.accessNumber}`, row);
      const byAccess = new Map<string, BatchRow[]>();
      for (const row of existingRows) {
        if (!row.accessNumber) continue;
        const list = byAccess.get(row.accessNumber) ?? [];
        list.push(row);
        byAccess.set(row.accessNumber, list);
      }
      const add: MergePreviewRow[] = [];
      const update: MergeUpdateRow[] = [];
      const skipped: MergePreviewRow[] = [];
      const conflict: MergePreviewRow[] = [];
      for (const row of parsed.rows) {
        const entry: MergePreviewRow = {
          row: row.row,
          orderNo: row.orderNo,
          accessNumber: row.accessNumber,
          customerName: String(row.cells[4] ?? ''),
          orderType: String(row.cells[27] ?? ''),
        };
        const existing = byPair.get(`${row.orderNo}\0${row.accessNumber}`);
        if (existing) {
          const oldRemark = String(existing.cells[43] ?? '').trim();
          const newRemark = String(row.cells[43] ?? '').trim();
          const oldReturned = String(existing.cells[44] ?? '').trim();
          const newReturned = String(row.cells[44] ?? '').trim();
          let hasCellDiff = oldRemark !== newRemark || oldReturned !== newReturned;
          if (!hasCellDiff) {
            for (let colIdx = 1; colIdx < Math.max(existing.cells.length, row.cells.length); colIdx++) {
              if (colIdx === 43 || colIdx === 44) continue;
              const prevVal = String(existing.cells[colIdx] ?? '').trim();
              const nextVal = String(row.cells[colIdx] ?? '').trim();
              if (nextVal !== '' && nextVal !== prevVal) {
                hasCellDiff = true;
                break;
              }
            }
          }
          if (hasCellDiff) {
            update.push({
              row: row.row,
              existingRowId: existing.id,
              orderNo: row.orderNo,
              accessNumber: row.accessNumber,
              customerName: entry.customerName || String(existing.cells[4] ?? ''),
              oldRemark, newRemark, oldReturned, newReturned,
            });
          } else {
            skipped.push(entry);
          }
          continue;
        }
        const sameAccess = row.accessNumber ? (byAccess.get(row.accessNumber) ?? []) : [];
        if (sameAccess.length > 0) {
          const sameType = sameAccess.some(existingRow =>
            String(existingRow.cells[27] ?? '').trim().toLowerCase() === entry.orderType.trim().toLowerCase());
          conflict.push({
            ...entry,
            reason: sameType ? 'เลข NON ซ้ำในเดือนนี้ (Order No. ต่างกัน)' : 'เลข NON ซ้ำ แต่ประเภทงาน (Order Type) ต่างกัน',
          });
          continue;
        }
        add.push(entry);
      }
      return { hasExisting: existingRows.length > 0, period, sheet: parsed.sheet, totalRows: parsed.rows.length, add, update, skipped, conflict };
    });
  }

  async importWorkbook(name: string, bytes: Buffer, sheetName?: string, manualPeriod?: string, includeRows?: number[], updateExisting = false, columnMap?: ColumnMapping) {
    const { registry, files } = this.services;
    if (manualPeriod && !isPeriod(manualPeriod)) throw new PilotError('รูปแบบเดือนนำเข้าไม่ถูกต้อง');
    const namedPeriod = periodFromLabel(name);
    const parsed = await readImport(bytes, sheetName, manualPeriod || namedPeriod, columnMap);
    const includeSet = includeRows ? new Set(includeRows) : null;
    const selectedRows = includeSet ? parsed.rows.filter(row => includeSet.has(row.row)) : parsed.rows;
    const inferredPeriod = manualPeriod || periodFromAppointments(parsed.rows.map(row => row.cells[1])) ||
      periodFromLabel(parsed.sheet) || namedPeriod;
    if (!inferredPeriod) throw new PilotError('กรุณาระบุเดือนของไฟล์ Excel ก่อนนำเข้า');

    let updatedCount = 0;
    let existingBatchId = '';
    if (updateExisting) {
      await registry.change(data => {
        const periodBatches = data.batches.filter(batch => batch.ready && batchPeriod(batch, data) === inferredPeriod);
        existingBatchId = periodBatches.find(batch => batch.active)?.id ?? periodBatches[0]?.id ?? '';
        const periodBatchIds = new Set(periodBatches.map(batch => batch.id));
        const byPair = new Map<string, BatchRow>();
        for (const row of data.rows) {
          if (periodBatchIds.has(row.batchId)) byPair.set(`${row.orderNo}\0${row.accessNumber}`, row);
        }
        for (const incoming of parsed.rows) {
          const existing = byPair.get(`${incoming.orderNo}\0${incoming.accessNumber}`);
          if (!existing) continue;
          const colUpdates: Record<string, string | number | boolean | null> = {};
          let rowChanged = false;
          const maxLen = Math.max(existing.cells.length, incoming.cells.length, 45);
          for (let colIdx = 1; colIdx < maxLen; colIdx++) {
            const oldVal = existing.cells[colIdx] ?? null;
            const newVal = incoming.cells[colIdx] ?? null;
            const oldText = String(oldVal ?? '').trim();
            const newText = String(newVal ?? '').trim();
            // For AR (43: หมายเหตุ) and AS (44: อุปกรณ์ส่งคืน), allow clearing when blank;
            // for all other columns (B..AQ), update whenever incoming has a non-empty changed value.
            const shouldUpdate = (colIdx === 43 || colIdx === 44)
              ? oldText !== newText
              : (newText !== '' && oldText !== newText);
            if (!shouldUpdate) continue;
            existing.cells[colIdx] = newText === '' ? null : newVal;
            const colLetter = columnName(colIdx + 1);
            colUpdates[colLetter] = newText === '' ? null : newVal;
            rowChanged = true;
          }
          if (!rowChanged) continue;
          existing.updatedColumns = {
            ...existing.updatedColumns,
            ...colUpdates,
          };
          updatedCount++;
        }
      });
    }

    if (!selectedRows.length) {
      if (updatedCount > 0) {
        return {
          id: existingBatchId,
          name,
          sheet: parsed.sheet,
          sourceId: '',
          createdAt: timestamp(),
          rowCount: 0,
          updatedCount,
          matchedCount: 0,
          ready: true,
          active: true,
          period: inferredPeriod,
        };
      }
      throw new PilotError('ไม่มีแถวใหม่หรือข้อมูลหมายเหตุ/อุปกรณ์ส่งคืนที่เปลี่ยนแปลง');
    }
    const id = sha256(sha256(bytes) + ':' + parsed.sheet + (includeSet ? ':' + [...includeSet].sort((a, b) => a - b).join(',') : '')).slice(0, 32);
    let batch = await registry.read(data => data.batches.find(item => item.id === id));
    if (batch?.ready) return { ...batch, updatedCount, matchedCount: 0, period: await registry.read(data => batchPeriod(batch!, data)) };
    const period = batch?.period ?? inferredPeriod;
    if (!batch) {
      const sourceId = await files.reserve();
      batch = await registry.change(data => {
        const previous = data.batches.find(item => item.id === id);
        if (previous) return previous;
        const created = { id, name, sheet: parsed.sheet, sourceId, createdAt: timestamp(), rowCount: selectedRows.length, ready: false, active: false, period, headers: parsed.headers };
        data.batches.push(created);
        return created;
      });
    }
    await files.put(batch.sourceId, 'Excel-' + id + '.xlsx', null, XLSX_MIME, bytes);
    return registry.change(data => {
      const record = data.batches.find(item => item.id === id)!;
      if (record.ready) return { ...record, updatedCount, matchedCount: 0, period: batchPeriod(record, data) };
      const current = activeBatch(data);
      const insertedRows = selectedRows.map(row => ({ ...row, batchId: id, id: id + ':' + row.row }));
      data.rows.push(...insertedRows);
      record.period ??= period;
      record.ready = true;
      if (!current || record.period > batchPeriod(current, data)) {
        if (current) current.active = false;
        record.active = true;
      }
      // Auto-match any previously submitted pending_match jobs that uniquely match the newly added rows.
      const eligible = receivingBatches(data, id);
      const allEligibleRows = data.rows.filter(row => eligible.has(row.batchId));
      let matchedCount = 0;
      for (const job of data.jobs) {
        if (job.state !== 'pending_match' || !job.fields.accessNumber) continue;
        const matched = job.photoOnly
          ? matchPhotoRows(allEligibleRows, job.fields.accessNumber, job.fields.orderNo, job.fields.orderType).row
          : (() => {
            const matches = allEligibleRows.filter(row => row.orderNo === job.fields.orderNo && row.accessNumber === job.fields.accessNumber);
            return matches.length === 1 ? matches[0] : null;
          })();
        if (matched && !data.jobs.some(other => other.id !== job.id && other.rowId === matched.id)) {
          assignJob(job, matched);
          setJobStatus(job, 'SUBMITTED', null);
          appendJobLog(job, {
            stage: 'SUBMIT',
            level: 'info',
            code: 'AUTO_MATCHED',
            message: 'จับคู่อัตโนมัติเข้าแถว Excel ที่เพิ่งนำเข้าสำเร็จ',
          });
          job.updatedAt = timestamp();
          matchedCount++;
        }
      }
      return { ...record, updatedCount, matchedCount };
    });
  }

  activateBatch(id: string) {
    return this.services.registry.change(data => {
      if (!data.batches.some(batch => batch.id === id && batch.ready)) throw new PilotError('ไม่พบชุด Excel', 404);
      for (const batch of data.batches) batch.active = batch.id === id;
    });
  }

  deleteBatch(id: string) {
    return this.services.registry.change(data => {
      const target = data.batches.find(batch => batch.id === id);
      if (!target) throw new PilotError('ไม่พบชุด Excel', 404);
      const removedRowIds = new Set(data.rows.filter(row => row.batchId === id).map(row => row.id));
      data.batches = data.batches.filter(batch => batch.id !== id);
      data.rows = data.rows.filter(row => row.batchId !== id);
      for (const job of data.jobs) {
        if (job.batchId === id || (job.rowId && removedRowIds.has(job.rowId))) {
          job.batchId = null;
          job.rowId = null;
          if (job.state === 'submitted' || job.state === 'reviewed') {
            job.state = 'pending_match';
            job.reason = 'missing';
          }
        }
      }
      if (target.active) {
        const remaining = data.batches.filter(batch => batch.ready)
          .sort((a, b) => batchPeriod(b, data).localeCompare(batchPeriod(a, data)));
        if (remaining[0]) remaining[0].active = true;
      }
    });
  }

  dashboard() {
    return this.services.registry.read(data => {
      const readyBatches = data.batches.filter(batch => batch.ready);
      const readyBatchIds = new Set(readyBatches.map(batch => batch.id));
      const submittedJobs = data.jobs.filter(job => job.state !== 'draft');
      const closedRowIds = new Set(submittedJobs.filter(job => job.rowId).map(job => job.rowId!));
      const orderNoCounts = new Map<string, number>();
      for (const job of submittedJobs) {
        const key = String(job.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase();
        if (key) orderNoCounts.set(key, (orderNoCounts.get(key) ?? 0) + 1);
      }
      const toExcelListing = (row: BatchRow): UnclosedRow => ({
        id: row.id,
        batchId: row.batchId,
        row: row.row,
        orderNo: row.orderNo,
        accessNumber: row.accessNumber,
        customer: String(row.cells[4] ?? ''),
        techTeam: String(row.cells[23] ?? '').trim() || 'ไม่ระบุทีมช่าง',
        remark: String(row.cells[43] ?? '').trim(),
        returnedEquipment: String(row.cells[44] ?? '').trim(),
        appointment: row.cells[1] ?? null,
        late: isRowLateInExcel(row),
      });
      const reviewsByJob = new Map(data.reviews.map(item => [item.jobId, item.values]));
      const readyUnmatchedRows = data.rows.filter(row => readyBatchIds.has(row.batchId) && !closedRowIds.has(row.id));
      return {
        batches: readyBatches.map(batch => {
          const { sourceId: _sourceId, ...display } = batch;
          return { ...display, name: repairMojibakeFilename(display.name), period: batchPeriod(batch, data) };
        }),
        jobs: submittedJobs.map(job => {
          const matchedRow = data.rows.find(row => row.id === job.rowId);
          const orderNoKey = String(job.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase();
          return {
            id: job.id, batchId: job.batchId, state: job.state, reason: job.reason,
            status: deriveJobStatus(job, job.gemini), statusReason: job.statusReason ?? null,
            needsReview: currentAiReview(job)?.needsReview ?? false,
            duplicateOrderNo: orderNoKey ? (orderNoCounts.get(orderNoKey) ?? 0) > 1 : false,
            ownerName: job.ownerName,
            late: isJobLate(job, matchedRow, reviewsByJob.get(job.id)),
            techTeam: String(matchedRow?.cells[23] ?? '').trim(),
            remark: String(matchedRow?.cells[43] ?? '').trim(),
            returnedEquipment: String(matchedRow?.cells[44] ?? '').trim(),
            orderNo: job.fields.orderNo || matchedRow?.orderNo || '', ttNo: job.fields.ttNo, accessNumber: job.fields.accessNumber, customer: job.fields.customerName,
            nonCodes: jobNonCodes(job),
            evidenceCount: job.evidence.filter(item => item.state === 'ready').length,
            submittedAt: job.submittedAt, appointment: matchedRow?.cells[1] ?? null,
          };
        }).sort((a, b) => (b.submittedAt ?? '').localeCompare(a.submittedAt ?? '')),
        unclosed: readyUnmatchedRows.filter(row => !isRowClosedInExcel(row)).map(toExcelListing),
        excelClosed: readyUnmatchedRows.filter(row => isRowClosedInExcel(row)).map(toExcelListing),
      };
    });
  }

  detail(id: string) {
    return this.services.registry.read(data => {
      const job = getJob(data, id);
      const row = data.rows.find(item => item.id === job.rowId);
      const eligible = receivingBatches(data, job.batchId);
      const candidates = job.state === 'pending_match' && job.fields.accessNumber && (job.photoOnly || job.fields.orderNo) ? data.rows.filter(item =>
        eligible.has(item.batchId) &&
        (job.photoOnly || item.orderNo === job.fields.orderNo) && item.accessNumber === job.fields.accessNumber &&
        !data.jobs.some(other => other.id !== id && other.rowId === item.id)
      ).map(item => ({ id: item.id, row: item.row, appointment: item.cells[1], batch: data.batches.find(batch => batch.id === item.batchId)?.name ?? '' })) : [];
      const gemini = currentAiReview(job);
      const review = data.reviews.find(item => item.jobId === id);
      const batch = row ? data.batches.find(item => item.id === row.batchId) : undefined;
      const orderNoKey = String(job.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase();
      const nonKey = normalizeNonCode(job.fields.accessNumber) || String(job.fields.accessNumber ?? '').trim().replace(/\s+/gu, '');
      const duplicateOrderJobs = orderNoKey
        ? data.jobs
            .filter(other => other.id !== id && other.state !== 'draft' &&
              String(other.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase() === orderNoKey)
            .map(other => ({
              id: other.id,
              orderNo: other.fields.orderNo,
              accessNumber: other.fields.accessNumber,
              ownerName: other.ownerName,
              submittedAt: other.submittedAt,
              state: other.state,
            }))
        : [];
      const sameNonCount = nonKey
        ? data.jobs.filter(other => {
            if (other.id === id || other.state === 'draft') return false;
            const otherNon = normalizeNonCode(other.fields.accessNumber) || String(other.fields.accessNumber ?? '').trim().replace(/\s+/gu, '');
            if (otherNon !== nonKey) return false;
            const otherOrder = String(other.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase();
            return !orderNoKey || otherOrder !== orderNoKey;
          }).length
        : 0;
      return { job: publicJob(job), row, headers: batch?.headers, candidates, review, late: isJobLate(job, row, review?.values),
        automaticReview: automaticReview(job, row), gemini, nonCodes: jobNonCodes(job, gemini), duplicateOrderJobs, sameNonCount };
    });
  }

  checkDuplicate(input: { excludeId?: string; orderNo?: string; accessNumber?: string }) {
    const orderNoKey = String(input.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase();
    const nonKey = normalizeNonCode(input.accessNumber) || String(input.accessNumber ?? '').trim().replace(/\s+/gu, '');
    if (!orderNoKey && !nonKey) {
      return { duplicateOrder: null, sameNonCount: 0, sameNonOrders: [] as string[] };
    }
    return this.services.registry.read(data => {
      const others = data.jobs.filter(other => other.id !== input.excludeId && other.state !== 'draft');
      const dupMatch = orderNoKey
        ? others.find(other => String(other.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase() === orderNoKey)
        : undefined;
      const sameNonMatches = nonKey
        ? others.filter(other => {
            const otherNon = normalizeNonCode(other.fields.accessNumber) || String(other.fields.accessNumber ?? '').trim().replace(/\s+/gu, '');
            if (otherNon !== nonKey) return false;
            const otherOrder = String(other.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase();
            return !orderNoKey || otherOrder !== orderNoKey;
          })
        : [];
      const sameNonOrders = [...new Set(sameNonMatches.map(item => String(item.fields.orderNo ?? '').trim()).filter(Boolean))].slice(0, 5);
      return {
        duplicateOrder: dupMatch
          ? {
              id: dupMatch.id,
              orderNo: dupMatch.fields.orderNo,
              accessNumber: dupMatch.fields.accessNumber,
              ownerName: dupMatch.ownerName,
              submittedAt: dupMatch.submittedAt,
              state: dupMatch.state,
            }
          : null,
        sameNonCount: sameNonMatches.length,
        sameNonOrders,
      };
    });
  }

  rowDetail(id: string) {
    return this.services.registry.read(data => {
      const row = data.rows.find(item => item.id === id);
      if (!row) throw new PilotError('ไม่พบข้อมูลงานในไฟล์ Excel', 404);
      const batch = data.batches.find(item => item.id === row.batchId);
      return {
        row,
        headers: batch?.headers,
        batchName: batch?.name ?? '',
        closedInExcel: isRowClosedInExcel(row),
        late: isRowLateInExcel(row),
      };
    });
  }

  async job(id: string, owner?: string, options?: { allowAllNonDraft?: boolean }) {
    const job = await this.services.registry.readJob(id);
    if (!job) throw new PilotError('ไม่พบงาน', 404);
    if (owner !== undefined && job.owner !== owner && !(options?.allowAllNonDraft && job.state !== 'draft')) {
      throw new PilotError('ไม่พบงาน', 404);
    }
    const result = publicJob(job);
    if (owner !== undefined) result.isOwner = job.owner === owner;
    return result;
  }

  async photoReview(owner: string, id: string, allowAllNonDraft = false) {
    const job = await this.services.registry.readJob(id);
    if (!job || (job.owner !== owner && !(allowAllNonDraft && job.state !== 'draft'))) {
      throw new PilotError('ไม่พบงาน', 404);
    }
    return currentAiReview(job);
  }

  closeoutNotice(id: string): Promise<PendingCloseout | null> {
    return this.services.registry.read(data => {
      const job = getJob(data, id);
      const analysis = currentAiReview(job);
      if (analysis?.state !== 'complete' || !analysis.imageCount || !job.submittedAt || !job.ownerName || !job.closeoutGroup) return null;
      const codes = jobNonCodes(job, analysis);
      const non = normalizeNonCode(job.fields.non) || (!job.photoOnly && codes.length === 1 ? codes[0] : '') || normalizeNonCode(job.fields.accessNumber);
      const row = job.rowId ? data.rows.find(item => item.id === job.rowId) : undefined;
      return { id, group: job.closeoutGroup, ownerName: job.ownerName, non,
        installDate: effectiveInstallDate(job, row), submittedAt: job.submittedAt };
    });
  }

  myJobs(owner: string, query = '', date = '') {
    const text = query.trim().normalize('NFKC').toLowerCase();
    const code = normalizeNonCode(text);
    const targetDate = /^\d{4}-\d{2}-\d{2}$/u.test(date.trim()) ? date.trim() : '';
    return this.services.registry.read(data => data.jobs.filter(job => {
      // Return caller's own drafts PLUS all non-draft jobs from every technician
      if (job.owner !== owner && job.state === 'draft') return false;
      if (targetDate && bangkokYmd(job.fields.installDate) !== targetDate &&
          bangkokYmd(job.submittedAt || job.createdAt) !== targetDate) return false;
      if (!text) return true;
      return [job.rawNote, job.fields.orderNo, job.fields.ttNo, job.fields.accessNumber, job.fields.non, job.fields.customerName, job.ownerName]
        .some(value => value?.normalize('NFKC').toLowerCase().includes(text)) ||
        (!!code && jobNonCodes(job).some(non => non.includes(code)));
    })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(job => {
        const result = publicJob(job);
        result.isOwner = job.owner === owner;
        if (!result.fields.accessNumber) {
          const codes = jobNonCodes(job);
          const preferred = codes.find(item => /^(?:880|888)/u.test(item)) ?? codes[0];
          if (preferred) result.fields = { ...result.fields, accessNumber: preferred };
        }
        return result;
      }));
  }

  savePhotoDraft(owner: string, id: string, ownerName?: string) {
    return this.services.registry.change(data => {
      const existing = data.jobs.find(job => job.id === id);
      if (existing) {
        if (existing.owner !== owner || !existing.photoOnly) throw new PilotError('ไม่พบงาน', 404);
        return existing;
      }
      const now = timestamp();
      const job: StoredJob = {
        id, owner, ownerName, photoOnly: true, batchId: null, rowId: null, folderId: null,
        rawNote: '', fields: parseNote(''), evidence: [], createdAt: now, updatedAt: now,
        submittedAt: null, state: 'draft', status: 'DRAFT', reason: null,
      };
      data.jobs.push(job);
      return job;
    });
  }

  reopenPhotoDraft(owner: string, id: string) {
    return this.services.registry.change(data => {
      const job = getJob(data, id, owner);
      if (!job.photoOnly || (job.state !== 'pending_match' && job.state !== 'draft')) {
        throw new PilotError('แก้รูปได้เฉพาะงานที่ยังรอจับคู่', 409);
      }
      setJobStatus(job, 'DRAFT', null);
      job.state = 'draft';
      job.reason = null;
      job.photoUploadIncomplete = undefined;
      job.submittedAt = null;
      job.updatedAt = timestamp();
      return job;
    });
  }

  saveDraft(owner: string, id: string, rawNote: string, fields: NoteValues, ownerName?: string) {
    if (!rawNote.trim() || rawNote.length > 12_000) throw new PilotError('วางโน้ตช่างก่อนบันทึก และใช้ข้อความไม่เกิน 12,000 ตัวอักษร');
    const cleanFields = Object.fromEntries(NOTE_FIELDS.map(([key]) => [key, typeof fields[key] === 'string' ? fields[key].trim() : ''])) as NoteValues;
    if (Object.values(cleanFields).join('').length > 13_000) throw new PilotError('ข้อมูลในฟอร์มยาวเกินกำหนด');
    for (const value of [cleanFields.orderNo, cleanFields.accessNumber]) {
      if (!/^[A-Za-z0-9._-]{1,80}$/u.test(value)) throw new PilotError('กรุณาตรวจเลข Order No และเลขปิดเคสงาน');
    }
    return this.services.registry.change(data => {
      const live = data.jobs.find(item => item.id === id);
      if (live && live.owner !== owner) throw new PilotError('ไม่พบงาน', 404);
      if (live?.photoOnly) throw new PilotError('งานนี้ใช้ข้อมูลจากรูปเท่านั้น', 409);
      if (live && live.rawNote === rawNote && JSON.stringify(live.fields) === JSON.stringify(cleanFields)) return live;
      if (live && live.state !== 'draft' && live.state !== 'pending_match') {
        throw new PilotError('งานนี้ส่งให้แอดมินแล้ว', 409);
      }
      const time = timestamp();
      const job: StoredJob = live ?? {
        id, owner, ownerName, batchId: null, rowId: null, folderId: null, rawNote, fields: cleanFields, evidence: [],
        createdAt: time, updatedAt: time, state: 'draft', status: 'DRAFT', reason: null, submittedAt: null,
      };
      job.rawNote = rawNote;
      job.fields = cleanFields;
      job.updatedAt = time;
      if (live) setJobStatus(live, 'DRAFT', null);
      job.state = 'draft';
      job.reason = null;
      job.submittedAt = null;
      job.batchId = null;
      if (live) delete live.gemini;
      if (!live) data.jobs.push(job);
      return job;
    });
  }

  async upload(owner: string, jobId: string, id: string, category: EvidenceType, name: string, mime: string, bytes: Buffer) {
    if (!EVIDENCE_TYPES.some(([item]) => item === category)) throw new PilotError('เลือกหมวดรูปหลักฐานให้ถูกต้อง');
    if (bytes.byteLength > IMAGE_BYTES) throw new PilotError('รูปหลังบีบอัดต้องไม่เกิน 350 KB', 413);
    if (!isImage(mime, bytes)) throw new PilotError('รองรับรูป JPEG, PNG และ WebP');
    const checksum = sha256(bytes);
    const { registry, files } = this.services;
    const current = await this.job(jobId, owner);
    const existing = current.evidence.find(item => item.id === id);
    if (existing && (existing.checksum !== checksum || existing.category !== category)) throw new PilotError('รูปที่ส่งซ้ำไม่ตรงกับรูปเดิม', 409);
    if (existing?.state === 'ready') return existing;
    if (current.state !== 'draft') throw new PilotError('เปิดฉบับร่างก่อนแนบรูป', 409);
    const folderId = current.folderId ?? await files.reserve();
    const fileId = existing?.fileId ?? await files.reserve('photo');
    const reservation = await registry.changeJob(jobId, job => {
      if (job.owner !== owner) throw new PilotError('ไม่พบงาน', 404);
      const stored = job.evidence.find(item => item.id === id);
      if (stored && (stored.checksum !== checksum || stored.category !== category)) throw new PilotError('รูปที่ส่งซ้ำไม่ตรงกับรูปเดิม', 409);
      if (stored?.state === 'ready') return { item: stored, folder: job.folderId! };
      if (job.state !== 'draft' || stored?.state === 'skipped') throw new PilotError('รูปนี้ไม่ได้อยู่ในฉบับร่างแล้ว', 409);
      job.folderId ??= folderId;
      const item = stored ?? { id, category, filename: name.replace(/[\x00-\x1F/\\]/gu, '_').slice(0, 150), mime, checksum, fileId, state: 'reserved' as const };
      if (!stored) job.evidence.push(item);
      setJobStatus(job, 'UPLOADING');
      job.updatedAt = timestamp();
      return { item, folder: job.folderId };
    });
    if (reservation.item.state === 'ready') return reservation.item;
    await files.folder(reservation.folder, 'JOB-' + jobId);
    await files.put(reservation.item.fileId, reservation.item.filename, reservation.folder, mime, bytes);
    return registry.changeJob(jobId, job => {
      if (job.owner !== owner) throw new PilotError('ไม่พบงาน', 404);
      const item = job.evidence.find(evidence => evidence.id === id)!;
      if (item.state !== 'skipped') item.state = 'ready';
      if (job.state === 'draft' && !job.evidence.some(e => e.state === 'reserved')) {
        setJobStatus(job, 'DRAFT');
      }
      job.updatedAt = timestamp();
      return item;
    });
  }

  removeEvidence(owner: string, jobId: string, id: string) {
    return this.services.registry.changeJob(jobId, job => {
      if (job.owner !== owner) throw new PilotError('ไม่พบงาน', 404);
      if (job.state !== 'draft') throw new PilotError('เปิดฉบับร่างก่อนแก้หลักฐาน', 409);
      const file = job.evidence.find(item => item.id === id);
      if (file) file.state = 'skipped';
      if (job.status && ['UPLOADING', 'AI_VERIFIED', 'NEEDS_REVIEW', 'AI_FAILED'].includes(job.status)) {
        setJobStatus(job, 'DRAFT', null);
      }
      job.updatedAt = timestamp();
      return job;
    });
  }

  deleteDraft(owner: string, id: string) {
    return this.services.registry.change(data => {
      const job = getJob(data, id, owner);
      if (job.state !== 'draft') throw new PilotError('ลบได้เฉพาะงานที่ยังทำค้างไว้เท่านั้น', 409);
      data.jobs = data.jobs.filter(item => item.id !== id);
      data.reviews = data.reviews.filter(item => item.jobId !== id);
    });
  }

  deleteJob(id: string) {
    return this.services.registry.change(data => {
      getJob(data, id);
      data.jobs = data.jobs.filter(item => item.id !== id);
      data.reviews = data.reviews.filter(item => item.jobId !== id);
    });
  }

  deleteRow(rowId: string) {
    return this.services.registry.change(data => {
      const row = data.rows.find(item => item.id === rowId);
      if (!row) throw new PilotError('ไม่พบข้อมูลงานในระบบ', 404);
      data.rows = data.rows.filter(item => item.id !== rowId);
      const batch = data.batches.find(item => item.id === row.batchId);
      if (batch) batch.rowCount = Math.max(0, batch.rowCount - 1);
      for (const job of data.jobs) {
        if (job.rowId === rowId) {
          setJobStatus(job, 'SUBMITTED', 'รอแอดมินจับคู่แถว Excel');
          job.rowId = null;
          job.state = 'pending_match';
          job.reason = 'missing';
          job.updatedAt = timestamp();
        }
      }
    });
  }

  submit(owner: string, id: string, confirmMissing: boolean, uploadFailed = false,
    closer?: { name?: string; required: boolean; notifyGroup?: string },
    manual?: { orderNo?: string; accessNumber?: string; U?: number; AC?: number; AD?: string; T?: number; Q?: number }) {
    return this.services.registry.change(data => {
      const job = getJob(data, id, owner);
      if (job.state !== 'draft') return job;
      if (closer?.required && !closer.name) {
        throw new PilotError('ยังดึงชื่อผู้ปิดงานจาก LINE ไม่ได้ กรุณาเปิดฟอร์มจาก LINE อีกครั้ง', 409);
      }
      const ownerName = closer?.name ?? job.ownerName;
      if (job.photoOnly) {
        const report = currentAiReview(job);
        if (report?.state !== 'complete' || !report.imageCount || !report.photoData) {
          throw new PilotError('กรุณารอให้ AI อ่านรูปชุดนี้ก่อนส่งงาน', 409);
        }
        job.fields = { ...parseNote(''), ...report.photoData.fields };
        if (manual) {
          const orderNo = manual.orderNo?.trim().replace(/\s+/gu, '');
          if (orderNo) job.fields.orderNo = orderNo.slice(0, 80);
          const access = normalizeNonCode(manual.accessNumber) || manual.accessNumber?.trim().replace(/\s+/gu, '');
          if (access) {
            job.fields.accessNumber = access.slice(0, 80);
            job.fields.non = access.slice(0, 80);
          }
          const entered: ReviewValues = {};
          if (typeof manual.U === 'number' && Number.isFinite(manual.U)) {
            const val = manual.U > 0 ? -Math.abs(manual.U) : manual.U;
            if (val < -100 || val >= 0) throw new PilotError('ค่า L2 (dBm) ต้องอยู่ระหว่าง -100 ถึง 0', 400);
            entered.U = val;
          }
          if (typeof manual.AC === 'number' && Number.isFinite(manual.AC)) {
            const val = manual.AC > 0 ? -Math.abs(manual.AC) : manual.AC;
            if (val < -100 || val >= 0) throw new PilotError('ค่า L3 (dBm) ต้องอยู่ระหว่าง -100 ถึง 0', 400);
            entered.AC = val;
          }
          if (manual.AD?.trim()) {
            const l3Name = manual.AD.trim().slice(0, 80);
            job.fields.l3 = l3Name;
            entered.AD = l3Name;
          }
          if (typeof manual.T === 'number' && Number.isFinite(manual.T)) {
            if (manual.T < 0 || manual.T > 100_000) throw new PilotError('ระยะสายต้องอยู่ระหว่าง 0 ถึง 100,000 เมตร', 400);
            entered.T = manual.T;
          }
          if (typeof manual.Q === 'number' && Number.isFinite(manual.Q)) {
            if (manual.Q < 0 || manual.Q > 100_000) throw new PilotError('ค่าแรกเข้าต้องอยู่ระหว่าง 0 ถึง 100,000 บาท', 400);
            entered.Q = manual.Q;
          }
          job.manualValues = Object.keys(entered).length ? entered : undefined;
        } else {
          job.manualValues = undefined;
        }
      }
      // Business rule: เลข NON (accessNumber) CAN legitimately repeat across different orders,
      // but Order No. (orderNo) must NEVER be duplicated across submitted jobs.
      const orderNoKey = String(job.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase();
      if (orderNoKey) {
        const sameOrder = data.jobs.find(other =>
          other.id !== id && other.state !== 'draft' &&
          String(other.fields.orderNo ?? '').trim().replace(/\s+/gu, '').toUpperCase() === orderNoKey);
        if (sameOrder) {
          const who = sameOrder.ownerName ? ` โดย ${sameOrder.ownerName}` : '';
          const when = sameOrder.submittedAt
            ? ` เมื่อ ${new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'Asia/Bangkok' }).format(new Date(sameOrder.submittedAt))}`
            : '';
          throw new PilotError(
            `พบงานซ้ำ! เลข Order No. "${job.fields.orderNo}" ถูกปิดงานไปแล้ว${who}${when} (เลข NON ซ้ำได้ แต่เลข Order No. ห้ามซ้ำ กรุณาตรวจสอบหรือลบงานที่ค้างนี้)`,
            409,
          );
        }
      }
      const incomplete = uploadFailed || job.evidence.some(item => item.state === 'reserved');
      if (!confirmMissing && (!job.evidence.some(item => item.state === 'ready') || incomplete)) {
        throw new PilotError('ยังไม่มีรูปหลักฐานที่พร้อมส่งหรือมีรูปส่งไม่สำเร็จ กรุณายืนยันก่อนส่งงาน', 409);
      }
      for (const item of job.evidence) if (item.state === 'reserved') item.state = 'skipped';
      if (incomplete) job.photoUploadIncomplete = true;
      const batch = activeBatch(data);
      const eligible = receivingBatches(data);
      const rows = data.rows.filter(row => eligible.has(row.batchId));
      const rowsWithIndex = rows.map((row, index) => ({ ...row, row: index }));
      const photoMatch = job.photoOnly
        ? matchPhotoRows(rowsWithIndex, job.fields.accessNumber, job.fields.orderNo, job.fields.orderType)
        : null;
      const match = photoMatch
        ? { row: photoMatch.row ? photoMatch.row.row : null, reason: photoMatch.reason }
        : resolveMatch(rowsWithIndex, job.fields.orderNo, job.fields.accessNumber);
      const matchedRow = match.row === null ? undefined : rows[match.row];
      job.batchId = batch?.id ?? null;
      if (ownerName) job.ownerName = ownerName;
      if (closer?.notifyGroup) job.closeoutGroup ??= closer.notifyGroup;
      job.submittedAt = timestamp();
      job.updatedAt = job.submittedAt;
      const matched = !!(matchedRow && !data.jobs.some(other => other.id !== id && other.rowId === matchedRow.id));
      setJobStatus(job, 'SUBMITTED', matched ? null : 'รอแอดมินจับคู่แถว Excel');
      if (matched) {
        assignJob(job, matchedRow);
      } else {
        job.state = 'pending_match';
        job.reason = match.reason ?? 'occupied';
      }
      appendJobLog(job, {
        stage: 'SUBMIT',
        level: 'info',
        message: matched ? 'ส่งงานและจับคู่แถว Excel สำเร็จ' : 'ส่งงานแล้ว รอแอดมินจับคู่แถว Excel',
      });
      return job;
    });
  }

  confirmMatch(id: string, rowId: string) {
    return this.services.registry.change(data => {
      const job = getJob(data, id);
      if (job.rowId === rowId) return job;
      const eligible = receivingBatches(data, job.batchId);
      const row = data.rows.find(item => item.id === rowId && eligible.has(item.batchId));
      if (job.state !== 'pending_match' || !job.fields.accessNumber || !row ||
          (!job.photoOnly && row.orderNo !== job.fields.orderNo) || row.accessNumber !== job.fields.accessNumber) {
        throw new PilotError('เลือกแถวที่เลขงานทั้งสองช่องตรงกัน', 409);
      }
      if (data.jobs.some(other => other.id !== id && other.rowId === row.id)) throw new PilotError('แถวนี้มีงานที่ส่งแล้ว', 409);
      assignJob(job, row);
      setJobStatus(job, 'SUBMITTED', null);
      job.updatedAt = timestamp();
      return job;
    });
  }

  saveReview(reviewer: string, id: string, input: Record<string, unknown>, baseline?: Record<string, unknown>, approve = false) {
    const values = validateReview(input);
    const expected = baseline && validateReview(baseline);
    return this.services.registry.change(data => {
      const job = getJob(data, id);
      if (!job.rowId || (job.state !== 'submitted' && job.state !== 'reviewed')) throw new PilotError('ยืนยันแถว Excel ก่อนบันทึกผล', 409);
      let review = data.reviews.find(item => item.jobId === id);
      if (expected && Object.entries(values).some(([field, value]) => {
        const current = review?.values[field] ?? null;
        return current !== value && current !== (expected[field] ?? null);
      })) throw new PilotError('ผลตรวจช่องนี้ถูกแก้ไขแล้ว เปิดงานอีกครั้งก่อนบันทึก', 409);
      if (!review) {
        review = { id, jobId: id, reviewer, updatedAt: timestamp(), values: {} };
        data.reviews.push(review);
      }
      Object.assign(review.values, values);
      review.reviewer = reviewer;
      review.updatedAt = timestamp();
      job.updatedAt = review.updatedAt;
      const allBinaryFilled = REVIEW_FIELDS.filter(field => field.type === 'binary')
        .every(field => review.values[field.column] === 1 || review.values[field.column] === 0);
      // Preserve reviewed/APPROVED status on partial saves when approve=false
      job.state = (approve || allBinaryFilled || job.state === 'reviewed') ? 'reviewed' : 'submitted';
      setJobStatus(job, job.state === 'reviewed' ? 'APPROVED' : 'SUBMITTED', null);
      return review;
    });
  }

  markAnalysisQueued(owner: string, id: string) {
    return this.services.registry.changeJob(id, job => {
      if (job.owner !== owner) throw new PilotError('ไม่พบงาน', 404);
      if (job.state === 'draft') {
        setJobStatus(job, 'AI_QUEUED', null);
        job.updatedAt = timestamp();
      }
      return publicJob(job);
    });
  }

  rejectJob(_adminId: string, id: string, reason: string) {
    const cleanReason = reason.trim();
    if (!cleanReason) throw new PilotError('กรุณาระบุเหตุผลที่ตีกลับให้ช่างแก้ไข', 400);
    return this.services.registry.change(data => {
      const job = getJob(data, id);
      if (job.state === 'draft') throw new PilotError('ตีกลับได้เฉพาะงานที่ช่างส่งแล้วเท่านั้น', 409);
      setJobStatus(job, 'REJECTED', cleanReason);
      job.state = 'draft';
      job.rowId = null;
      job.submittedAt = null;
      job.reason = null;
      job.updatedAt = timestamp();
      data.reviews = data.reviews.filter(item => item.jobId !== id);
      appendJobLog(job, {
        stage: 'ADMIN_REJECT',
        level: 'warn',
        code: 'REJECTED',
        message: 'แอดมินตีกลับให้ช่างแก้ไข: ' + cleanReason,
      });
      return publicJob(job);
    });
  }

  async picture(actor: Actor, jobId: string, id: string) {
    const job = await this.job(
      jobId,
      actor.role === 'admin' ? undefined : actor.id,
      actor.role === 'tech' ? { allowAllNonDraft: true } : undefined,
    );
    const evidence = job.evidence.find(item => item.id === id && item.state === 'ready');
    if (!evidence) throw new PilotError('ไม่พบรูปหลักฐาน', 404);
    const response = await this.services.files.get(evidence.fileId);
    return { bytes: response.bytes, mime: evidence.mime };
  }

  async analyzeEvidence(
    id: string, model: string, inspect: GeminiInspector, retry = false,
    options?: { batchSize?: number; concurrency?: number },
  ) {
    const step = await this.analyzeEvidenceStep(id, model, inspect, { retry, ...options });
    return step.status === 'busy' ? step.retryAt : undefined;
  }

  async analyzeEvidenceStep(
    id: string, model: string, inspect: GeminiInspector,
    options?: {
      retry?: boolean; batchSize?: number; concurrency?: number;
      maxChunks?: number; resumeAttemptId?: string; allowRetry?: boolean;
    },
  ): Promise<AnalyzeStepResult> {
    const retry = options?.retry ?? false;
    const { registry, files } = this.services;
    const reserved = await registry.change(data => {
      const job = getJob(data, id);
      const inputKey = reviewInputKey(job);
      const previous = currentAiReview(job);
      if (job.state === 'draft' && (!job.photoOnly || !eligibleGeminiEvidence(job.evidence).length)) return null;
      const isResume = !!options?.resumeAttemptId &&
        job.gemini?.inputKey === inputKey &&
        job.gemini?.state === 'running' &&
        job.gemini?.attemptId === options.resumeAttemptId &&
        job.gemini?.model === model;
      if (!isResume && !shouldAnalyzeGemini(previous, model, retry)) {
        return previous?.state === 'running' ? { kind: 'busy' as const, retryAt: Date.parse(previous.startedAt) + GEMINI_JOB_LEASE_MS } : null;
      }
      const freshRead = !isResume && previous?.state === 'complete' && retry;
      const findingsByChecksum: Record<string, GeminiFinding> = !freshRead && job.gemini?.findingsModel === model
        ? { ...job.gemini.findingsByChecksum }
        : {};
      const attemptId = isResume ? job.gemini!.attemptId! : randomUUID();
      const evidence = eligibleGeminiEvidence(job.evidence);
      const initialProcessed = evidence.filter(item => Object.hasOwn(findingsByChecksum, item.checksum)).length;
      job.gemini = {
        ...previous, state: 'running', startedAt: timestamp(), model, attemptId, inputKey,
        findingsModel: model, findingsByChecksum, processedCount: initialProcessed, totalCount: evidence.length, error: undefined,
      };
      if (job.state === 'draft') setJobStatus(job, 'AI_PROCESSING', null);
      return {
        kind: 'run' as const,
        attemptId, inputKey, fields: job.fields, photoOnly: job.photoOnly, photoUploadIncomplete: job.photoUploadIncomplete,
        evidence,
        findingsByChecksum,
      };
    });
    if (!reserved) return { status: 'done' };
    if (reserved.kind === 'busy') return { status: 'busy', retryAt: reserved.retryAt };
    const findingsByChecksum = reserved.findingsByChecksum;
    const findingsById = new Map<string, GeminiFinding>();
    const chunkLogs: Omit<JobEventLog, 'at'>[] = [];
    const countProcessed = () => reserved.evidence.filter(item =>
      findingsById.has(item.id) || Object.hasOwn(findingsByChecksum, item.checksum)).length;
    const settle = (outcome: Omit<GeminiReview, 'startedAt' | 'model'>) => {
      const pendingLogs = chunkLogs.splice(0);
      return registry.change(data => {
        const job = getJob(data, id);
        for (const entry of pendingLogs) appendJobLog(job, entry);
        const saved = job.gemini;
        if (saved?.attemptId === reserved.attemptId && reviewInputKey(job) === reserved.inputKey) {
          if (job.photoOnly && outcome.state === 'complete' && outcome.photoData) {
            if (job.state === 'draft') {
              job.fields = { ...parseNote(''), ...outcome.photoData.fields };
            } else {
              const incoming = outcome.photoData.fields;
              for (const [key, rawVal] of Object.entries(incoming)) {
                if (typeof rawVal === 'string' && rawVal.trim()) {
                  job.fields[key as keyof NoteValues] = rawVal.trim();
                }
              }
              if (incoming.accessNumber?.trim()) {
                job.fields.accessNumber = incoming.accessNumber.trim();
                job.fields.non = incoming.accessNumber.trim();
              } else if (incoming.non?.trim()) {
                job.fields.non = incoming.non.trim();
                job.fields.accessNumber = incoming.non.trim();
              }
              job.updatedAt = timestamp();
              if (job.state === 'pending_match' && job.fields.accessNumber) {
                const eligible = receivingBatches(data, job.batchId);
                const allEligibleRows = data.rows.filter(row => eligible.has(row.batchId));
                const matched = matchPhotoRows(allEligibleRows, job.fields.accessNumber, job.fields.orderNo, job.fields.orderType).row;
                if (matched && !data.jobs.some(other => other.id !== job.id && other.rowId === matched.id)) {
                  assignJob(job, matched);
                  setJobStatus(job, 'SUBMITTED', null);
                  appendJobLog(job, {
                    stage: 'AI_SUMMARY',
                    level: 'info',
                    message: 'AI ตรวจใหม่และจับคู่แถว Excel สำเร็จ',
                  });
                }
              }
            }
          }
          job.gemini = {
            ...saved, ...outcome, findingsModel: model, findingsByChecksum: { ...findingsByChecksum },
            processedCount: outcome.state === 'complete' ? reserved.evidence.length : countProcessed(),
            totalCount: reserved.evidence.length, completedAt: timestamp(),
          };
          if (job.state === 'draft') {
            if (outcome.state === 'complete') {
              setJobStatus(job, outcome.needsReview ? 'NEEDS_REVIEW' : 'AI_VERIFIED',
                outcome.needsReview ? (outcome.reviewFlags?.[0] ?? 'มีข้อมูลขัดกันหรือไม่ครบ') : null);
            } else if (outcome.state === 'error') {
              setJobStatus(job, 'AI_FAILED', outcome.error ?? null);
            }
          }
        }
      }).catch(error => {
        chunkLogs.unshift(...pendingLogs);
        throw error;
      });
    };
    const saveCache = () => {
      const pendingLogs = chunkLogs.splice(0);
      return registry.change(data => {
        const job = getJob(data, id);
        for (const entry of pendingLogs) appendJobLog(job, entry);
        const saved = job.gemini;
        if (saved?.attemptId === reserved.attemptId && saved.findingsModel === model) {
          saved.startedAt = timestamp();
          saved.findingsByChecksum = { ...saved.findingsByChecksum, ...findingsByChecksum };
          saved.processedCount = countProcessed();
          saved.totalCount = reserved.evidence.length;
        }
      }).catch(error => {
        chunkLogs.unshift(...pendingLogs);
        throw error;
      });
    };
    const batchSize = options?.batchSize ?? positiveInt(process.env.GEMINI_BATCH_SIZE, GEMINI_BATCH_SIZE, 30);
    const concurrency = options?.concurrency ?? positiveInt(process.env.GEMINI_BATCH_CONCURRENCY, GEMINI_BATCH_CONCURRENCY, 6);
    const slotById = new Map(reserved.evidence.map((item, index) => [item.id, index + 1]));
    const pending = reserved.evidence.filter(item => !Object.hasOwn(findingsByChecksum, item.checksum));
    const allChunks: (typeof pending)[] = [];
    for (let offset = 0; offset < pending.length; offset += batchSize) {
      allChunks.push(pending.slice(offset, offset + batchSize));
    }
    const stepLimit = options?.maxChunks && options.maxChunks > 0 ? options.maxChunks : allChunks.length;
    const chunks = allChunks.slice(0, stepLimit);
    const hasMoreChunks = allChunks.length > chunks.length;
    let activeReads = 0;
    const readWaiters: (() => void)[] = [];
    const readWithLimit = async <T>(fn: () => Promise<T>): Promise<T> => {
      while (activeReads >= PHOTO_READ_CONCURRENCY) {
        await new Promise<void>(resolve => readWaiters.push(resolve));
      }
      activeReads++;
      try {
        return await fn();
      } finally {
        activeReads--;
        readWaiters.shift()?.();
      }
    };
    let nextChunk = 0;
    const runChunk = async () => {
      for (;;) {
        const index = nextChunk++;
        if (index >= chunks.length) return;
        const chunk = chunks[index];
        const chunkStart = Date.now();
        const images: GeminiImage[] = await Promise.all(chunk.map((item, inner) => readWithLimit(async () => {
          const localSlot = inner + 1;
          const globalSlot = slotById.get(item.id) ?? localSlot;
          try {
            const { bytes } = await files.get(item.fileId);
            if (/^[a-f0-9]{64}$/iu.test(item.checksum) && sha256(bytes) !== item.checksum.toLowerCase()) {
              throw new PilotError('ไฟล์รูปจากที่เก็บรูปไม่สมบูรณ์ (checksum ไม่ตรง) กรุณาลองใหม่', 503);
            }
            return { slot: localSlot, mime: item.mime, bytes };
          } catch (error) {
            const message = error instanceof PilotError ? error.message : 'อ่านไฟล์จากที่เก็บรูปไม่สำเร็จ';
            chunkLogs.push({
              stage: 'ZCOM_GET',
              level: 'error',
              code: message.includes('checksum') ? 'CHECKSUM_MISMATCH' : 'ZCOM_GET_ERROR',
              message: 'รูปที่ ' + globalSlot + ' · ' + message,
              meta: { slot: globalSlot },
            });
            throw new PilotError('รูปที่ ' + globalSlot + ' · ' + message, 503);
          }
        })));
        const findings = await inspect(images);
        const bySlot = new Map(findings.map(finding => [finding.slot, finding]));
        for (let inner = 0; inner < chunk.length; inner++) {
          const finding = bySlot.get(inner + 1);
          if (finding) {
            findingsById.set(chunk[inner].id, finding);
            findingsByChecksum[chunk[inner].checksum] = finding;
          }
        }
        chunkLogs.push({
          stage: 'AI_CHUNK',
          level: 'info',
          message: `AI อ่านรูปชุดที่ ${index + 1} สำเร็จ (${chunk.length} รูป)`,
          meta: { model, durationMs: Date.now() - chunkStart, count: chunk.length },
        });
        if (allChunks.length > 1) await saveCache();
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, runChunk));
    } catch (error) {
      const message = error instanceof PilotError ? error.message :
        error instanceof GeminiError ? error.message :
        error instanceof Error && error.name === 'TimeoutError' ? 'หมดเวลารอ Gemini ลองตรวจรูปอีกครั้ง' :
        'เปิดรูปได้แล้ว แต่ประมวลผลกับ Gemini ไม่สำเร็จ กดให้ AI อ่านรูปเพื่อลองอีกครั้ง';
      const retryable = !!options?.allowRetry && isRetryableAnalysisError(error);
      chunkLogs.push({
        stage: 'AI_CHUNK',
        level: retryable ? 'warn' : 'error',
        code: retryable ? 'AI_RETRYABLE' : 'AI_ERROR',
        message,
        meta: { model },
      });
      if (retryable) {
        await saveCache().catch(() => {});
        return { status: 'retryable_error', attemptId: reserved.attemptId, error: message };
      }
      await settle({ state: 'error', error: message });
      return { status: 'error', error: message };
    }
    if (hasMoreChunks) {
      await saveCache();
      return { status: 'continue', attemptId: reserved.attemptId };
    }
    const allFindings = reserved.evidence.flatMap((item, index) => {
      const finding = findingsById.get(item.id) ?? findingsByChecksum[item.checksum];
      return finding ? [{ ...finding, slot: index + 1 }] : [];
    });
    const result = summarizeGemini(reserved, reserved.evidence, allFindings);
    chunkLogs.push({
      stage: 'AI_SUMMARY',
      level: result.needsReview ? 'warn' : 'info',
      code: result.needsReview ? 'NEEDS_REVIEW' : 'AI_VERIFIED',
      message: result.needsReview
        ? `AI อ่านครบ ${reserved.evidence.length} รูป (รอแอดมินตรวจสอบ ${result.reviewFlags?.length ?? 0} จุด)`
        : `AI อ่านครบ ${reserved.evidence.length} รูปเรียบร้อย`,
      meta: { model, count: reserved.evidence.length },
    });
    await settle({ state: 'complete', imageCount: reserved.evidence.length, ...result });
    return { status: 'done' };
  }

  requestAdminRerun(_adminId: string, id: string, mode: 'failed_only' | 'full') {
    return this.services.registry.change(data => {
      const job = getJob(data, id);
      if (job.state === 'draft') throw new PilotError('รอให้ช่างส่งงานก่อนตรวจรูป', 409);
      if (job.gemini) {
        if (mode === 'full') {
          job.gemini.findingsByChecksum = {};
        } else if (job.gemini.findingsByChecksum) {
          for (const [checksum, finding] of Object.entries(job.gemini.findingsByChecksum)) {
            const hasIssue = (finding.quality && finding.quality !== 'clear')
              || (typeof finding.confidence === 'number' && finding.confidence < 0.8)
              || finding.categories.includes('unknown');
            if (hasIssue) delete job.gemini.findingsByChecksum[checksum];
          }
        }
        const ready = eligibleGeminiEvidence(job.evidence);
        job.gemini.processedCount = ready.filter(item => Object.hasOwn(job.gemini?.findingsByChecksum ?? {}, item.checksum)).length;
        job.gemini.totalCount = ready.length;
        job.gemini.state = 'error';
        job.gemini.error = undefined;
      }
      appendJobLog(job, {
        stage: 'ADMIN_RERUN',
        level: 'info',
        code: mode === 'full' ? 'RERUN_FULL' : 'RERUN_FAILED_ONLY',
        message: mode === 'full' ? 'แอดมินสั่งตรวจรูปใหม่ทั้งหมด' : 'แอดมินสั่งตรวจซ่อมเฉพาะรูปที่ไม่ชัดหรือค้าง',
      });
      job.updatedAt = timestamp();
      return publicJob(job);
    });
  }

  async exportWorkbook(batchId: string) {
    const { registry, files } = this.services;
    const { batch, results } = await registry.read(data => {
      const batch = data.batches.find(item => item.id === batchId && item.ready);
      if (!batch) throw new PilotError('ไม่พบชุด Excel', 404);
      const values = reviewByRow(data);
      const results = data.rows.filter(row => row.batchId === batchId).flatMap(row => {
        const review = values.get(row.id);
        return review ? [{ row: row.row, ...review }] : [];
      });
      return { batch, results };
    });
    return writeExport((await files.get(batch.sourceId)).bytes, batch.sheet, results);
  }

  async exportBatchSingleSheet(batchId: string) {
    const { registry } = this.services;
    const { batch, period, rows } = await registry.read(data => {
      const batch = data.batches.find(item => item.id === batchId && item.ready);
      if (!batch) throw new PilotError('ไม่พบชุด Excel', 404);
      const reviews = reviewByRow(data);
      const rows = data.rows.filter(row => row.batchId === batchId).map(row => ({
        cells: row.cells,
        formulaColumns: row.formulaColumns,
        ...reviews.get(row.id),
      }));
      return { batch, period: batchPeriod(batch, data), rows };
    });
    const bytes = await writeRowsExport([{ period, headers: batch.headers, rows }]);
    return { bytes, period };
  }

  async exportMonth(period: string) {
    if (!isPeriod(period)) throw new PilotError('รูปแบบเดือนไม่ถูกต้อง');
    const { registry } = this.services;
    const sources = await registry.read(data => {
      const reviews = reviewByRow(data);
      const rowsByBatch = new Map<string, { cells: DisplayCell[]; formulaColumns?: string[]; values?: ReviewValues; automatic?: ReviewValues }[]>();
      for (const row of data.rows) {
        const items = rowsByBatch.get(row.batchId) ?? [];
        items.push({ cells: row.cells, formulaColumns: row.formulaColumns, ...reviews.get(row.id) });
        rowsByBatch.set(row.batchId, items);
      }
      return data.batches.filter(batch => batch.ready && batchPeriod(batch, data) === period).map(batch => ({
        period, headers: batch.headers, rows: rowsByBatch.get(batch.id) ?? [],
      }));
    });
    if (!sources.length) throw new PilotError('ไม่พบชุดข้อมูล Excel สำหรับเดือนที่เลือก', 404);
    return writeRowsExport(sources);
  }

  async exportYear(year: number) {
    const { registry, files } = this.services;
    const sources = await registry.read(data => {
      const reviews = reviewByRow(data);
      const rowsByBatch = new Map<string, ExportReview[]>();
      const lightRowsByBatch = new Map<string, { cells: DisplayCell[]; formulaColumns?: string[]; values?: ReviewValues; automatic?: ReviewValues }[]>();
      for (const row of data.rows) {
        const rev = reviews.get(row.id);
        const items = rowsByBatch.get(row.batchId) ?? [];
        items.push({ row: row.row, ...rev });
        rowsByBatch.set(row.batchId, items);
        const light = lightRowsByBatch.get(row.batchId) ?? [];
        light.push({ cells: row.cells, formulaColumns: row.formulaColumns, ...rev });
        lightRowsByBatch.set(row.batchId, light);
      }
      return data.batches.filter(batch => batch.ready).flatMap(batch => {
        const period = batchPeriod(batch, data);
        return periodYear(period) === year
          ? [{
            period, sheet: batch.sheet, headers: batch.headers, sourceId: batch.sourceId,
            rows: rowsByBatch.get(batch.id) ?? [],
            lightRows: lightRowsByBatch.get(batch.id) ?? [],
          }]
          : [];
      });
    });
    if (!sources.length) throw new PilotError('ไม่พบชุดข้อมูล Excel สำหรับปีที่เลือก', 404);
    const totalRows = sources.reduce((sum, item) => sum + item.lightRows.length, 0);
    if (totalRows > 100) {
      return writeRowsExport(sources.map(source => ({
        period: source.period, headers: source.headers, rows: source.lightRows,
      })));
    }
    return writeAnnualExport(sources.map(source => ({
      period: source.period, sheet: source.sheet, rows: source.rows,
      readBytes: async () => (await files.get(source.sourceId)).bytes,
    })));
  }
}
