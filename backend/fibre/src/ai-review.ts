import { normalizeNonCode, type Evidence, type Job, type NoteValues, type ReviewValues } from './domain';

export const GEMINI_CATEGORIES = ['checkin', 'non', 'wifi', 'l2', 'l3', 'cable', 'entry_fee', 'equipment', 'job_details', 'sign', 'playbox_present', 'other', 'unknown'] as const;
export type GeminiCategory = (typeof GEMINI_CATEGORIES)[number];
export const GEMINI_LABELS: Record<GeminiCategory, string> = {
  checkin: 'รูปเช็กอิน', non: 'NON บนอุปกรณ์', wifi: 'หลักฐานตั้งค่า Wi-Fi',
  l2: 'ค่าสัญญาณ L2', l3: 'ค่าสัญญาณ L3', cable: 'อนุมัติใช้สาย', entry_fee: 'ค่าแรกเข้า',
  equipment: 'อุปกรณ์และเลขเครื่อง', job_details: 'รายละเอียดงาน', sign: 'ป้ายโฆษณา AIS Fibre',
  playbox_present: 'พบ Playbox', other: 'รูปทั่วไป', unknown: 'ยังแยกประเภทไม่ได้',
};

export const SERIAL_DEVICES = ['mesh', 'ip_camera', 'playbox', 'onu', 'wifi_router', 'ata_t3', 'sim', 'returned'] as const;
type SerialDevice = (typeof SERIAL_DEVICES)[number];
const serialColumns: Record<SerialDevice, [column: string, label: string]> = {
  mesh: ['AG', 'Mesh'], ip_camera: ['AH', 'กล้อง IP'], playbox: ['AI', 'Playbox'],
  onu: ['AJ', 'ONU'], wifi_router: ['AK', 'เราเตอร์ Wi-Fi'], ata_t3: ['AL', 'ATA / กล้อง T3'], sim: ['AM', 'ซิม'],
  returned: ['AS', 'อุปกรณ์ส่งคืน'],
};

export const IMAGE_QUALITIES = ['clear', 'blurry', 'dark', 'glare', 'cropped', 'unreadable'] as const;
export type ImageQuality = (typeof IMAGE_QUALITIES)[number];

export const L2_LOCATIONS = ['outdoor_pole', 'indoor', 'unknown'] as const;
export type L2Location = (typeof L2_LOCATIONS)[number];

const CRITICAL_AI_CATEGORIES = new Set<GeminiCategory>(['job_details', 'non', 'equipment', 'l2', 'l3', 'cable', 'entry_fee']);
const QUALITY_LABELS: Record<ImageQuality, string> = {
  clear: 'ชัดเจน',
  blurry: 'ภาพเบลอ',
  dark: 'ภาพมืด',
  glare: 'แสงสะท้อน',
  cropped: 'ภาพถูกตัดขอบ',
  unreadable: 'อ่านภาพไม่ได้',
};

export type GeminiFinding = {
  slot: number;
  categories: GeminiCategory[];
  quality?: ImageQuality | null;
  confidence?: number | null;
  reviewReason?: string | null;
  nonCode: string | null;
  l2Location?: L2Location | null;
  l2Dbm: number | null;
  l3Dbm: number | null;
  approved: boolean | null;
  cableMeters: number | null;
  entryFee?: number | null;
  serials: { device: SerialDevice; value: string }[];
  orderNo?: string | null;
  ttNo?: string | null;
  orderType?: string | null;
  accessNumber?: string | null;
  jobNon?: string | null;
  fibreNumber?: string | null;
  customerName?: string | null;
  mainPackage?: string | null;
  installDate?: string | null;
  l3Name?: string | null;
  l3NameConflict?: boolean;
};
export type GeminiCheck = {
  category: GeminiCategory;
  status: 'verified' | 'different' | 'read' | 'missing' | 'uncertain';
  summary: string;
  evidenceIds: string[];
};
export type GeminiReview = {
  state: 'running' | 'complete' | 'error';
  model: string;
  startedAt: string;
  completedAt?: string;
  imageCount?: number;
  processedCount?: number;
  totalCount?: number;
  checks?: GeminiCheck[];
  nonCodes?: string[];
  classifications?: Record<string, GeminiCategory[]>;
  suggestions?: ReviewValues;
  needsReview?: boolean;
  reviewFlags?: string[];
  photoData?: {
    fields: Partial<NoteValues>;
    conflicts: string[];
    fibreMatch: 'match' | 'different' | 'missing' | 'uncertain';
  };
  error?: string;
};

export function eligibleGeminiEvidence(evidence: Evidence[]) {
  return evidence.filter(item => item.state === 'ready');
}

function cleanCode(value?: string | null) {
  const code = normalizeNonCode(value);
  return code.length >= 4 ? code : null;
}

function noteDistance(text?: string | null) {
  if (!text) return null;
  const thaiDigits = text.replace(/[๐-๙]/gu, digit => String(digit.charCodeAt(0) - 0x0e50));
  const match = thaiDigits.match(/^\s*(\d+(?:[.,]\d+)?)\s*(?:เมตร|ม\.?|m)?\s*$/iu);
  return match ? Number(match[1].replace(',', '.')) : null;
}

const distinct = <T,>(values: T[]) => [...new Set(values)];
type ClassifiedPhoto = { id: string; finding: GeminiFinding | null; categories: GeminiCategory[] };

const normalizeWhitespace = (value: string) => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const packageComparable = (value: string) => normalizeWhitespace(value).replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
const normalizeSerialKey = (value: string) => value.replace(/[\s-]+/gu, '').toUpperCase();
const isAisFibreNon = (code: string) => /^(?:880|888)\d{7}$/u.test(code);
const AIS_ORDER_NO_RE = /^P\d{16}$/u;

function editDistance(a: string, b: string, maxDist = 2) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  let prev = Array.from({ length: lb + 1 }, (_, i) => i);
  for (let i = 1; i <= la; i++) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      curr.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[lb];
}

const HIGH_CONFIDENCE_THRESHOLD = 0.85;
const DEGRADED_QUALITY_PENALTY = 0.2;

type ResolveResult = { value?: string; conflict: boolean };
type WeightedValue = { value: string; weight: number; authoritative?: boolean };

function isAuthoritativePhoto(photo: ClassifiedPhoto): boolean {
  const finding = photo.finding;
  if (!finding || photo.categories.includes('unknown')) return false;
  const quality = finding.quality;
  if (quality && quality !== 'clear') return false;
  const conf = typeof finding.confidence === 'number' ? finding.confidence : 0.8;
  return quality === 'clear' ? conf >= 0.8 : conf >= HIGH_CONFIDENCE_THRESHOLD;
}

function photoWeight(photo: ClassifiedPhoto): number {
  const quality = photo.finding?.quality;
  const base = typeof photo.finding?.confidence === 'number' ? photo.finding.confidence : 0.8;
  const qualityBonus = quality === 'clear' ? 0.25 : 0;
  const degradedPenalty = quality && quality !== 'clear' ? DEGRADED_QUALITY_PENALTY : 0;
  const unknownPenalty = photo.categories.includes('unknown') ? 0.35 : 0;
  return Math.max(0.1, base + qualityBonus - degradedPenalty - unknownPenalty);
}

/**
 * Resolves multiple OCR readings by grouping on a canonical key and selecting the most
 * authoritative value via corroborating evidence, clear/high-confidence consensus,
 * photo count, and quality/confidence weight.
 */
function resolveValues(
  entries: WeightedValue[],
  keyOf: (value: string) => string,
  corroboratorKeys?: Set<string>,
  pickBest: (a: string, b: string) => string = (a, b) => (b.length > a.length ? b : a),
): ResolveResult {
  const groups = new Map<string, {
    best: string;
    count: number;
    totalWeight: number;
    maxWeight: number;
    authCount: number;
    authWeight: number;
  }>();
  for (const { value: raw, weight, authoritative = false } of entries) {
    const key = keyOf(raw);
    if (!key) continue;
    const entry = groups.get(key);
    if (entry) {
      entry.count += 1;
      entry.totalWeight += weight;
      if (weight > entry.maxWeight) entry.maxWeight = weight;
      if (authoritative) {
        entry.authCount += 1;
        entry.authWeight += weight;
      }
      entry.best = pickBest(entry.best, raw);
    } else {
      groups.set(key, {
        best: raw,
        count: 1,
        totalWeight: weight,
        maxWeight: weight,
        authCount: authoritative ? 1 : 0,
        authWeight: authoritative ? weight : 0,
      });
    }
  }
  if (!groups.size) return { conflict: false };
  if (groups.size === 1) return { value: [...groups.values()][0].best, conflict: false };

  type GroupStat = {
    best: string;
    count: number;
    totalWeight: number;
    maxWeight: number;
    authCount: number;
    authWeight: number;
  };

  const rankGroups = (items: GroupStat[]) =>
    [...items].sort((a, b) =>
      (b.count - a.count)
      || (b.totalWeight - a.totalWeight)
      || (b.maxWeight - a.maxWeight)
      || (b.best.length - a.best.length));

  const rankAuthoritative = (items: GroupStat[]) =>
    [...items].sort((a, b) =>
      (b.authCount - a.authCount)
      || (b.authWeight - a.authWeight)
      || (b.totalWeight - a.totalWeight)
      || (b.maxWeight - a.maxWeight)
      || (b.best.length - a.best.length));

  if (corroboratorKeys?.size) {
    const corroborated = [...groups.entries()].filter(([key]) => corroboratorKeys.has(key)).map(([, group]) => group);
    if (corroborated.length) {
      return { value: rankGroups(corroborated)[0].best, conflict: false };
    }
  }

  // Prefer clear/high-confidence photos over blurry/low-confidence outliers.
  const authGroups = [...groups.values()].filter(group => group.authCount > 0);
  if (authGroups.length === 1) {
    return { value: authGroups[0].best, conflict: false };
  }
  if (authGroups.length > 1) {
    const ranked = rankAuthoritative(authGroups);
    const conflict = ranked[0].authCount === ranked[1].authCount;
    return { value: ranked[0].best, conflict };
  }

  return { value: rankGroups([...groups.values()])[0].best, conflict: false };
}

function resolveSubsetField(
  items: WeightedValue[],
  keyOf: (value: string) => string,
  extraResolver?: (representatives: string[]) => string | undefined,
): ResolveResult {
  const authItems = items.filter(item => item.authoritative);
  const activeItems = authItems.length ? authItems : items;
  const rawValues = distinct(activeItems.map(item => item.value));
  if (!rawValues.length) return { conflict: false };
  if (rawValues.length === 1) return { value: rawValues[0], conflict: false };

  // Deduplicate by normalized key and collapse subset strings into the fuller description.
  const sorted = [...rawValues].sort((a, b) => b.length - a.length);
  const representatives: string[] = [];
  for (const candidate of sorted) {
    const candKey = keyOf(candidate);
    if (!candKey) continue;
    if (!representatives.some(rep => {
      const repKey = keyOf(rep);
      return repKey === candKey || repKey.includes(candKey);
    })) representatives.push(candidate);
  }
  if (representatives.length === 1) return { value: representatives[0], conflict: false };

  const extra = extraResolver?.(representatives);
  if (extra) return { value: extra, conflict: false };

  const repStats = new Map<string, { count: number; totalWeight: number }>();
  const repKeys = representatives.map(rep => ({ rep, key: keyOf(rep) }));
  for (const item of activeItems) {
    const itemKey = keyOf(item.value);
    const exact = repKeys.find(r => r.key === itemKey);
    const matching = exact ? [exact] : repKeys.filter(r => r.key.includes(itemKey));
    if (matching.length === 1) {
      const prev = repStats.get(matching[0].rep) ?? { count: 0, totalWeight: 0 };
      prev.count += 1;
      prev.totalWeight += item.weight;
      repStats.set(matching[0].rep, prev);
    }
  }
  const ranked = [...repStats.entries()].sort((a, b) =>
    (b[1].count - a[1].count)
    || (b[1].totalWeight - a[1].totalWeight)
    || (b[0].length - a[0].length));
  if (!ranked.length) return { value: representatives[0], conflict: false };
  const conflict = authItems.length > 0 && ranked.length > 1 && ranked[0][1].count === ranked[1][1].count;
  return { value: ranked[0][0], conflict };
}

type NumericEntry = { photo: ClassifiedPhoto; value: number; weight: number };

function resolveNumericConsensus(
  entries: NumericEntry[],
  options: { tolerance?: number; tieBreak?: (a: number, b: number) => number } = {},
): { value: number; conflict: boolean } {
  const { tolerance = 0, tieBreak = (a, b) => b - a } = options;
  const authEntries = entries.filter(entry => isAuthoritativePhoto(entry.photo));
  const pool = authEntries.length ? authEntries : entries;
  const distinctValues = distinct(pool.map(entry => entry.value));
  if (distinctValues.length === 1) return { value: distinctValues[0], conflict: false };

  const stats = new Map<number, { value: number; count: number; totalWeight: number; maxWeight: number }>();
  for (const entry of pool) {
    const item = stats.get(entry.value) ?? { value: entry.value, count: 0, totalWeight: 0, maxWeight: 0 };
    item.count += 1;
    item.totalWeight += entry.weight;
    if (entry.weight > item.maxWeight) item.maxWeight = entry.weight;
    stats.set(entry.value, item);
  }
  const byCount = [...stats.values()].sort((a, b) => b.count - a.count);
  if (byCount.length > 1 && byCount[0].count > byCount[1].count) {
    return { value: byCount[0].value, conflict: false };
  }
  if (tolerance > 0 && Math.max(...distinctValues) - Math.min(...distinctValues) <= tolerance) {
    const sortedNums = pool.map(entry => entry.value).sort((a, b) => a - b);
    return { value: sortedNums[Math.floor(sortedNums.length / 2)], conflict: false };
  }
  const byWeight = [...stats.values()].sort((a, b) =>
    (b.totalWeight - a.totalWeight)
    || (b.maxWeight - a.maxWeight)
    || tieBreak(a.value, b.value));
  return {
    value: byWeight[0].value,
    conflict: authEntries.length > 0 && byCount.length > 1 && byCount[0].count === byCount[1].count,
  };
}

function readPackageField(source: ClassifiedPhoto[]): ResolveResult {
  const items = source.flatMap(photo => {
    const cleaned = photo.finding?.mainPackage ? normalizeWhitespace(photo.finding.mainPackage) : '';
    return cleaned && /^[^\x00-\x1f]{1,320}$/u.test(cleaned)
      ? [{ value: cleaned, weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }]
      : [];
  });
  return resolveSubsetField(items, packageComparable, representatives => {
    const speeds = distinct(representatives.flatMap(item => item.match(/\d{2,4}\s*\/\s*\d{2,4}/gu)?.map(s => s.replace(/\s+/gu, '')) ?? []));
    return speeds.length === 1 ? representatives[0] : undefined;
  });
}

function readCustomerNameField(source: ClassifiedPhoto[]): ResolveResult {
  const items = source.flatMap(photo => {
    const cleaned = photo.finding?.customerName ? normalizeWhitespace(photo.finding.customerName) : '';
    return cleaned && /^[^\x00-\x1f]{1,150}$/u.test(cleaned)
      ? [{ value: cleaned, weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }]
      : [];
  });
  const stripHonorific = (s: string) =>
    s.replace(/^(?:นาย|นางสาว|นาง|น\.ส\.|คุณ|ด\.ช\.|ดช\.|ด\.ญ\.|ดญ\.|mr\.?|mrs\.?|ms\.?|miss)\s*/iu, '')
      .replace(/\s+/gu, '').toLowerCase();
  return resolveSubsetField(items, stripHonorific);
}

function canonicalOrderType(raw?: string | null) {
  const value = raw?.trim().toLowerCase();
  if (value === 'ma') return 'MA';
  if (value === 'change home device') return 'Change Home Device';
  if (value === 'new connection') return 'New Connection';
  return null;
}

export function summarizeGemini(job: Pick<Job, 'fields' | 'photoUploadIncomplete' | 'photoOnly'>, evidence: Evidence[], findings: GeminiFinding[]) {
  const suggestions: ReviewValues = {};
  const checks: GeminiCheck[] = [];
  const reviewFlags: string[] = [];
  const bySlot = new Map<number, GeminiFinding | null>();
  for (const item of findings) {
    if (Number.isInteger(item.slot) && item.slot > 0 && item.slot <= evidence.length) {
      bySlot.set(item.slot, bySlot.has(item.slot) ? null : item);
    }
  }
  const photos: ClassifiedPhoto[] = evidence.map((item, index) => {
    const rawFinding = bySlot.get(index + 1) ?? null;
    const isIndoorMeter = rawFinding?.l2Location === 'indoor';
    const rawCategories = distinct(
      (rawFinding?.categories ?? []).filter(c => !(isIndoorMeter && c === 'l2')),
    );
    let finding = rawFinding && isIndoorMeter ? { ...rawFinding, categories: rawCategories, l2Dbm: null } : rawFinding;
    let categories = rawCategories.length ? rawCategories : (isIndoorMeter ? ['other' as GeminiCategory] : []);
    if (finding) {
      const isCritical = categories.some(c => CRITICAL_AI_CATEGORIES.has(c));
      if (isCritical && ((finding.quality && finding.quality !== 'clear') || (typeof finding.confidence === 'number' && finding.confidence < 0.8))) {
        const reason = finding.reviewReason?.trim()
          || (finding.quality && finding.quality !== 'clear'
            ? QUALITY_LABELS[finding.quality]
            : `ความมั่นใจต่ำ (${Math.round((finding.confidence ?? 0) * 100)}%)`);
        reviewFlags.push(`รูปที่ ${finding.slot}: ${reason}`);
      }
      if (finding.l2Location !== 'indoor' && typeof finding.l2Dbm === 'number' && (finding.l2Dbm > -5 || finding.l2Dbm < -35)) {
        reviewFlags.push(`รูปที่ ${finding.slot}: ค่า L2 (${finding.l2Dbm} dBm) อยู่นอกช่วงปกติ`);
      }
      if (typeof finding.l3Dbm === 'number' && (finding.l3Dbm > -5 || finding.l3Dbm < -35)) {
        reviewFlags.push(`รูปที่ ${finding.slot}: ค่า L3 (${finding.l3Dbm} dBm) อยู่นอกช่วงปกติ`);
      }
      if (typeof finding.cableMeters === 'number' && (finding.cableMeters < 0 || finding.cableMeters > 1000)) {
        reviewFlags.push(`รูปที่ ${finding.slot}: ระยะสาย (${finding.cableMeters} ม.) อยู่นอกช่วงปกติ`);
      }
      if (finding.quality === 'unreadable' || (typeof finding.confidence === 'number' && finding.confidence < 0.55)) {
        categories = distinct([...categories, 'unknown']);
        finding = {
          ...finding,
          categories,
          nonCode: null,
          l2Location: null,
          l2Dbm: null,
          l3Dbm: null,
          approved: null,
          cableMeters: null,
          entryFee: null,
          serials: [],
          orderNo: null,
          ttNo: null,
          orderType: null,
          accessNumber: null,
          jobNon: null,
          fibreNumber: null,
          customerName: null,
          mainPackage: null,
          installDate: null,
          l3Name: null,
        };
      }
    }
    return { id: item.id, finding, categories: categories.length ? categories : ['unknown'] };
  });
  const unclear = photos.filter(photo => photo.categories.includes('unknown'));
  const photosFor = (category: GeminiCategory) => photos.filter(photo => photo.categories.includes(category));
  const allDeviceNonEntries = photosFor('non').flatMap(photo => {
    const code = cleanCode(photo.finding?.nonCode);
    return code ? [{ photo, code }] : [];
  });
  const allDeviceNonCodes = allDeviceNonEntries.map(entry => entry.code);
  const nonCodes = distinct(allDeviceNonCodes);
  const photoData: GeminiReview['photoData'] = job.photoOnly
    ? { fields: {}, conflicts: [], fibreMatch: 'missing' } : undefined;
  if (photoData) {
    const detailPictures = photosFor('job_details');
    const detailIds = new Set(detailPictures.map(photo => photo.id));
    const identifier = /^[A-Z0-9._-]{1,80}$/iu;

    const separateCableOrders = distinct(
      photosFor('cable')
        .filter(photo => !detailIds.has(photo.id))
        .flatMap(({ finding }) => cleanCode(finding?.orderNo) ?? []),
    );
    const orderValues = detailPictures.flatMap(photo => {
      const value = photo.finding?.orderNo?.trim();
      return value && identifier.test(value) ? [{ value, weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }] : [];
    });
    const validOrderValues = orderValues.filter(entry => AIS_ORDER_NO_RE.test(cleanCode(entry.value) ?? entry.value.toUpperCase()));
    const orderRes = resolveValues(
      validOrderValues.length ? validOrderValues : orderValues,
      v => cleanCode(v) ?? v.toUpperCase(),
      new Set(separateCableOrders),
      (a, b) => (a.length >= b.length ? a : b),
    );
    if (orderRes.value) photoData.fields.orderNo = orderRes.value;
    if (orderRes.conflict) photoData.conflicts.push('พบเลข Order No ขัดกันในรูปที่ชัดเจน');

    const ttValues = detailPictures.flatMap(photo => {
      const value = photo.finding?.ttNo?.trim();
      return value && identifier.test(value) ? [{ value, weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }] : [];
    });
    const ttRes = resolveValues(ttValues, v => cleanCode(v) ?? v.toUpperCase());
    if (ttRes.value) photoData.fields.ttNo = ttRes.value;
    if (ttRes.conflict) photoData.conflicts.push('พบเลข TT No ขัดกันในรูปที่ชัดเจน');

    const orderTypeValues = detailPictures.flatMap(photo => {
      const canonical = canonicalOrderType(photo.finding?.orderType);
      return canonical ? [{ value: canonical, weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }] : [];
    });
    const orderTypeRes = resolveValues(orderTypeValues, v => v);
    if (orderTypeRes.value) photoData.fields.orderType = orderTypeRes.value;
    if (orderTypeRes.conflict) photoData.conflicts.push('พบประเภทงาน (Order Type) ขัดกันในรูปที่ชัดเจน');

    const detailNons = detailPictures.flatMap(photo => {
      const code = cleanCode(photo.finding?.accessNumber?.trim() || photo.finding?.jobNon);
      return code && identifier.test(code)
        ? [{ value: code, weight: photoWeight(photo) + (isAisFibreNon(code) ? 0.5 : 0), authoritative: isAuthoritativePhoto(photo) }]
        : [];
    });
    const cableFibreEntries = photosFor('cable').flatMap(photo => {
      const code = cleanCode(photo.finding?.fibreNumber);
      return code ? [{ value: code, weight: photoWeight(photo) + (isAisFibreNon(code) ? 0.5 : 0), authoritative: isAuthoritativePhoto(photo) }] : [];
    });
    const cableFibreRaw = distinct(cableFibreEntries.map(entry => entry.value));
    const corroboratingNons = new Set([...nonCodes, ...cableFibreRaw]);
    let resolvedNon: string | undefined;
    let nonConflict = false;
    if (detailNons.length) {
      const nonRes = resolveValues(detailNons, v => v, corroboratingNons);
      resolvedNon = nonRes.value;
      nonConflict = nonRes.conflict;
    } else {
      const validDeviceNons = allDeviceNonEntries
        .filter(({ code }) => identifier.test(code))
        .map(({ photo, code }) => ({
          value: code,
          weight: photoWeight(photo) + (isAisFibreNon(code) ? 0.5 : 0),
          authoritative: isAuthoritativePhoto(photo),
        }));
      if (validDeviceNons.length) {
        const nonRes = resolveValues(validDeviceNons, v => v, new Set(cableFibreRaw));
        resolvedNon = nonRes.value;
        nonConflict = nonRes.conflict;
      }
    }
    if (resolvedNon) {
      photoData.fields.accessNumber = resolvedNon;
      photoData.fields.non = resolvedNon;
    }
    if (nonConflict) photoData.conflicts.push('พบเลข NON ขัดกันในรูปที่ชัดเจน');

    const cust = readCustomerNameField(detailPictures);
    if (cust.value) photoData.fields.customerName = cust.value;
    if (cust.conflict) photoData.conflicts.push('พบชื่อลูกค้าขัดกันในรูปที่ชัดเจน');
    const pkg = readPackageField(detailPictures);
    if (pkg.value) photoData.fields.package = pkg.value;
    if (pkg.conflict) photoData.conflicts.push('พบชื่อแพ็กเกจขัดกันในรูปที่ชัดเจน');

    const checkinDatesRaw = photosFor('checkin').flatMap(photo =>
      photo.finding?.installDate && /^\d{4}-\d{2}-\d{2}$/u.test(photo.finding.installDate.trim())
        ? [{ value: photo.finding.installDate.trim(), weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }]
        : []);
    const detailDatesRaw = detailPictures.flatMap(photo =>
      photo.finding?.installDate && /^\d{4}-\d{2}-\d{2}$/u.test(photo.finding.installDate.trim())
        ? [{ value: photo.finding.installDate.trim(), weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }]
        : []);
    const checkinDateRes = resolveValues(checkinDatesRaw, v => v);
    const detailDateRes = resolveValues(detailDatesRaw, v => v);
    if (checkinDateRes.value) {
      photoData.fields.installDate = checkinDateRes.value;
      if (checkinDateRes.conflict) photoData.conflicts.push('พบวันที่ติดตั้งขัดกันในรูปที่ชัดเจน');
    } else if (detailDateRes.value) {
      photoData.fields.installDate = detailDateRes.value;
      if (detailDateRes.conflict) photoData.conflicts.push('พบวันที่ติดตั้งขัดกันในรูปที่ชัดเจน');
    }

    const l3Values = photosFor('l3').flatMap(photo => {
      const value = photo.finding?.l3Name?.trim().toUpperCase();
      return value && /^L3[- ]?[A-Z0-9][A-Z0-9._ -]{0,49}$/u.test(value)
        ? [{ value, weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }]
        : [];
    });
    const l3Res = resolveValues(
      l3Values,
      v => v.replace(/[\s-]+/gu, ''),
      undefined,
      (a, b) => {
        const aHyphens = (a.match(/-/gu) ?? []).length;
        const bHyphens = (b.match(/-/gu) ?? []).length;
        return bHyphens !== aHyphens ? (bHyphens > aHyphens ? b : a) : (b.length > a.length ? b : a);
      },
    );
    if (l3Res.value) photoData.fields.l3 = l3Res.value;
    if (l3Res.conflict) photoData.conflicts.push('พบชื่อ L3 ขัดกันในรูปที่ชัดเจน');

    const cableOrderEntries = photosFor('cable').flatMap(photo => {
      const code = cleanCode(photo.finding?.orderNo);
      return code ? [{ value: code, weight: photoWeight(photo), authoritative: isAuthoritativePhoto(photo) }] : [];
    });
    const expectedOrder = cleanCode(photoData.fields.orderNo);
    const orderCorroborators = expectedOrder
      ? new Set(
          cableOrderEntries
            .map(entry => entry.value)
            .filter(val => val === expectedOrder || (val.length >= 6 && expectedOrder.length >= 6 && editDistance(val, expectedOrder, 1) <= 1)),
        )
      : undefined;
    const cableOrder = resolveValues(cableOrderEntries, v => v, orderCorroborators).value;

    const expected = cleanCode(photoData.fields.non);
    const fibreCorroborators = expected
      ? new Set(
          cableFibreEntries
            .map(entry => entry.value)
            .filter(val => val === expected || (val.length >= 8 && expected.length >= 8 && editDistance(val, expected, 1) <= 1)),
        )
      : undefined;
    const cableFibre = resolveValues(cableFibreEntries, v => v, fibreCorroborators).value;

    const orderMatches = (val: string) => Boolean(
      expectedOrder && (val === expectedOrder || (val.length >= 6 && expectedOrder.length >= 6 && editDistance(val, expectedOrder, 1) <= 1)),
    );
    const fibreMatches = (val: string) => Boolean(
      expected && (val === expected || (val.length >= 8 && expected.length >= 8 && editDistance(val, expected, 1) <= 1)),
    );
    if (expectedOrder && cableOrder) {
      photoData.fibreMatch = orderMatches(cableOrder) ? 'match' : 'different';
    } else if (expected && cableFibre) {
      photoData.fibreMatch = fibreMatches(cableFibre) ? 'match' : 'different';
    }
    if (photoData.fields.l3) suggestions.AD = photoData.fields.l3;
  }
  const rankEvidencePhotos = (items: ClassifiedPhoto[], bonusScore: (photo: ClassifiedPhoto) => number = () => 0): ClassifiedPhoto[] => {
    const seen = new Set<string>();
    const unique: ClassifiedPhoto[] = [];
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      unique.push(item);
    }
    return unique.sort((a, b) =>
      (bonusScore(b) - bonusScore(a))
      || ((isAuthoritativePhoto(b) ? 1 : 0) - (isAuthoritativePhoto(a) ? 1 : 0))
      || (photoWeight(b) - photoWeight(a))
      || (a.categories.length - b.categories.length));
  };
  const add = (category: GeminiCategory, status: GeminiCheck['status'], summary: string, used: ClassifiedPhoto[] = []) => {
    checks.push({ category, status, summary, evidenceIds: used.map(photo => photo.id) });
  };

  for (const [category, column] of [['checkin', 'Y'], ['non', 'Z'], ['wifi', 'AA'], ['sign', 'S'], ['playbox_present', 'O']] as const) {
    if (!photoData && (category === 'sign' || category === 'playbox_present')) continue;
    const copies = photosFor(category);
    if (!copies.length) {
      if (unclear.length) add(category, 'uncertain', 'ยังมีรูปที่ดูไม่ชัด ควรเปิดดูอีกครั้ง', unclear);
      else if (job.photoUploadIncomplete) add(category, 'uncertain', 'มีรูปที่ส่งไม่สำเร็จ จึงยังเช็กไม่ครบ');
      else {
        suggestions[column] = 0;
        add(category, 'missing', 'ไม่พบจากรูปที่ช่างส่ง');
      }
      continue;
    }
    suggestions[column] = 1;
    if (category === 'non') {
      const note = cleanCode(photoData ? photoData.fields.non : job.fields.non ?? job.fields.onu);
      const weightedDeviceNons = allDeviceNonEntries
        .filter(({ code }) => code.length >= 4)
        .map(({ photo, code }) => {
          const snapped = note && note.length >= 8 && editDistance(code, note, 2) <= 2 ? note : code;
          return {
            value: snapped,
            weight: photoWeight(photo) + (isAisFibreNon(snapped) ? 0.5 : 0),
            authoritative: isAuthoritativePhoto(photo),
          };
        });
      const deviceRes = resolveValues(weightedDeviceNons, v => v, note ? new Set([note]) : undefined);
      const rankedNon = rankEvidencePhotos(copies, (photo) => {
        const code = cleanCode(photo.finding?.nonCode);
        if (!code) return 0;
        if (deviceRes.value && code === deviceRes.value) return 2;
        return 1;
      });
      if (deviceRes.value && note && deviceRes.value !== note) add(category, 'different', 'พบ NON ' + deviceRes.value + ' ต่างจากเลข NON ของงาน', rankedNon);
      else add(category, 'verified', deviceRes.value ? 'พบ NON ' + deviceRes.value : 'พบข้อความกำกับ NON ในรูป', rankedNon);
    } else {
      const rankedCopies = rankEvidencePhotos(copies, (photo) =>
        (!photo.categories.includes('unknown') && photo.finding?.quality === 'clear') ? 1 : 0);
      add(category, 'verified', 'พบ' + GEMINI_LABELS[category], rankedCopies);
    }
  }

  const l3Photos = photosFor('l3');
  const l3Named = !photoData || Boolean(photoData.fields.l3);
  const unnamedL3Entries = !l3Named
    ? l3Photos
      .filter(photo => photo.finding?.l2Location !== 'indoor')
      .flatMap(photo => {
        const value = photo.finding?.l3Dbm;
        return typeof value === 'number' && Number.isFinite(value) && value >= -100 && value < 0
          ? [{ photo, value }]
          : [];
      })
    : [];

  for (const [category, field, column] of [['l2', 'l2Dbm', 'U'], ['l3', 'l3Dbm', 'AC']] as const) {
    if (category === 'l3' && l3Photos.length && photoData && !photoData.fields.l3) {
      add(category, 'missing',
        unnamedL3Entries.length
          ? 'ไม่พบชื่อจุด L3 จึงนำค่าที่วัดได้ไปลงช่อง L2'
          : 'ไม่พบชื่อจุด L3 จึงถือว่าไม่มีค่า L3',
        l3Photos);
      continue;
    }
    const copies = category === 'l2'
      ? photosFor(category).filter(photo => photo.finding?.l2Location !== 'indoor')
      : l3Photos;
    const explicitEntries = copies.flatMap(photo => {
      const value = photo.finding?.[field];
      return typeof value === 'number' && Number.isFinite(value) && value >= -100 && value < 0
        ? [{ photo, value }]
        : [];
    });
    const useUnnamedL3AsL2 = category === 'l2' && explicitEntries.length === 0 && unnamedL3Entries.length > 0;
    const activeCopies = useUnnamedL3AsL2 ? unnamedL3Entries.map(entry => entry.photo) : copies;
    if (!activeCopies.length) continue;
    const candidateEntries = useUnnamedL3AsL2 ? unnamedL3Entries : explicitEntries;
    const outdoorEntries = category === 'l2' && !useUnnamedL3AsL2
      ? candidateEntries.filter(({ photo }) => photo.finding?.l2Location === 'outdoor_pole')
      : [];
    // Strict outdoor-only rule for L2: never fall back to unknown/indoor meter readings
    if (category === 'l2' && !useUnnamedL3AsL2 && outdoorEntries.length === 0) {
      const hasUnconfirmedMeter = activeCopies.some(photo => photo.finding?.l2Location !== 'outdoor_pole');
      if (hasUnconfirmedMeter) {
        add('l2', 'uncertain', 'พบมิเตอร์แต่ยืนยันไม่ได้ว่าเป็นจุด L2 ด้านนอก (ใช้เฉพาะค่าที่วัดด้านนอกเท่านั้น)', rankEvidencePhotos(activeCopies));
      } else {
        const noMeter = photoData && activeCopies.every(photo =>
          photo.finding?.[field] == null && !photo.categories.includes('unknown'));
        add(category, noMeter ? 'missing' : 'uncertain',
          noMeter ? 'พบรูปจุดวัด แต่ไม่พบค่าที่วัด' : 'อ่านค่า dBm จากรูปไม่ชัด', rankEvidencePhotos(activeCopies));
      }
      continue;
    }
    const rawEntries = outdoorEntries.length ? outdoorEntries : candidateEntries;
    const values = distinct(rawEntries.map(entry => entry.value));
    const rankOptical = (items: ClassifiedPhoto[], chosen?: number) =>
      rankEvidencePhotos(items, (photo) => {
        const val = photo.finding?.[field];
        if (chosen !== undefined && val === chosen) return 2;
        if (category === 'l2' && photo.finding?.l2Location === 'outdoor_pole') return 1;
        return 0;
      });
    if (values.length === 1) {
      suggestions[column] = values[0];
      add(category, 'read', 'อ่านค่าได้ ' + values[0] + ' dBm', rankOptical(rawEntries.map(entry => entry.photo), values[0]));
    } else if (values.length > 1) {
      const normalEntries = rawEntries.filter(entry => entry.value >= -35 && entry.value <= -5);
      const pool = normalEntries.length ? normalEntries : rawEntries;
      const numericRes = resolveNumericConsensus(
        pool.map(entry => ({ ...entry, weight: photoWeight(entry.photo) })),
        {
          tolerance: 0.501,
          tieBreak: (a, b) => Math.abs(a - (-20)) - Math.abs(b - (-20)),
        },
      );
      suggestions[column] = numericRes.value;
      if (numericRes.conflict) {
        const msg = `ค่า ${category.toUpperCase()} ขัดกันในรูปที่ชัดเจน`;
        reviewFlags.push(msg);
        if (photoData) photoData.conflicts.push(msg);
      }
      add(category, 'read', 'อ่านค่าได้ ' + numericRes.value + ' dBm', rankOptical(rawEntries.map(entry => entry.photo), numericRes.value));
    } else {
      const noMeter = photoData && activeCopies.every(photo =>
        photo.finding?.[field] == null && !photo.categories.includes('unknown'));
      add(category, noMeter ? 'missing' : 'uncertain',
        noMeter ? 'พบรูปจุดวัด แต่ไม่พบค่าที่วัด' : 'อ่านค่า dBm จากรูปไม่ชัด', rankOptical(activeCopies));
    }
  }

  const cable = photosFor('cable');
  if (cable.length) {
    const cableConflictRef = { conflict: false };
    const approved = summarizeCable(
      job.fields.cable,
      cable,
      (status, summary, used = cable, matchedMeters) => {
        const rankedCable = rankEvidencePhotos(used, (photo) => {
          if (matchedMeters !== undefined && photo.finding?.cableMeters === matchedMeters && photo.finding?.approved === true) return 2;
          if (photo.finding?.cableMeters != null) return 1;
          return 0;
        });
        add('cable', status, summary, rankedCable);
      },
      cableConflictRef,
    );
    if (cableConflictRef.conflict) {
      const msg = 'พบระยะสายอนุมัติขัดกันในรูปที่ชัดเจน';
      reviewFlags.push(msg);
      if (photoData) photoData.conflicts.push(msg);
    }
    if (photoData && approved !== undefined) suggestions.T = approved;
  }

  const entryFeePhotos = photos.filter(photo =>
    photo.categories.includes('entry_fee')
    || (typeof photo.finding?.entryFee === 'number' && Number.isFinite(photo.finding.entryFee)));
  const entryFeeEntries = entryFeePhotos.flatMap(photo => {
    const value = photo.finding?.entryFee;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100_000
      ? [{ photo, value: Math.round(value * 100) / 100, weight: photoWeight(photo) + (photo.categories.includes('entry_fee') ? 0.3 : 0) }]
      : [];
  });
  if (entryFeeEntries.length) {
    const positives = entryFeeEntries.filter(entry => entry.value > 0);
    const pool = positives.length ? positives : entryFeeEntries;
    const feeRes = resolveNumericConsensus(pool);
    const chosenFee = feeRes.value;
    suggestions.Q = chosenFee;
    if (feeRes.conflict) {
      const msg = 'พบค่าแรกเข้าขัดกันในรูปที่ชัดเจน';
      reviewFlags.push(msg);
      if (photoData) photoData.conflicts.push(msg);
    }
    const rankedFee = rankEvidencePhotos(entryFeePhotos, (photo) => {
      if (photo.finding?.entryFee === chosenFee) return 2;
      if (photo.categories.includes('entry_fee')) return 1;
      return 0;
    });
    add('entry_fee', 'read', chosenFee === 0 ? 'ไม่มีค่าแรกเข้า (0 บาท)' : `ค่าแรกเข้า ${chosenFee} บาท`, rankedFee);
  } else if (photosFor('entry_fee').length) {
    add('entry_fee', 'uncertain', 'อ่านค่าแรกเข้าจากรูปไม่ชัด', rankEvidencePhotos(photosFor('entry_fee'), (photo) =>
      photo.categories.includes('entry_fee') ? 1 : 0));
  }

  const equipment = photos.filter(photo => photo.categories.includes('equipment') || (photo.finding?.serials?.length ?? 0) > 0);
  if (equipment.length) {
    const messages: string[] = [];
    for (const device of SERIAL_DEVICES) {
      const [column, label] = serialColumns[device];
      const groups = new Map<string, { count: number; totalWeight: number; maxWeight: number; hasClean: boolean; variants: Map<string, number> }>();
      const photoKeySets: Set<string>[] = [];

      for (const photo of equipment) {
        const keysInPhoto = new Set<string>();
        const isUnknown = photo.categories.includes('unknown');
        const weight = photoWeight(photo) + (photo.categories.includes('job_details') ? 0.3 : 0);
        for (const serial of photo.finding?.serials ?? []) {
          const value = serial.value.trim();
          if (serial.device !== device || !/^[A-Z0-9][A-Z0-9 ._/-]{1,78}[A-Z0-9]$/iu.test(value)) continue;
          const key = normalizeSerialKey(value);
          if (!key) continue;
          const isNewToPhoto = !keysInPhoto.has(key);
          keysInPhoto.add(key);
          const group = groups.get(key) ?? { count: 0, totalWeight: 0, maxWeight: 0, hasClean: false, variants: new Map<string, number>() };
          if (isNewToPhoto) {
            group.count += 1;
            group.totalWeight += weight;
            if (weight > group.maxWeight) group.maxWeight = weight;
          }
          if (!isUnknown) group.hasClean = true;
          group.variants.set(value, (group.variants.get(value) ?? 0) + 1);
          groups.set(key, group);
        }
        if (keysInPhoto.size) photoKeySets.push(keysInPhoto);
      }

      // Collapse truncated/partial serial reads (length >= 4) into a unique fuller serial (length >= 8)
      // when they never appeared together on the same photo.
      if (groups.size > 1) {
        const allKeys = [...groups.keys()].sort((a, b) => a.length - b.length);
        for (const shortKey of allKeys) {
          if (shortKey.length < 4) continue;
          const parents = allKeys.filter(longKey =>
            longKey.length >= 8
            && longKey.length > shortKey.length
            && longKey.includes(shortKey)
            && !photoKeySets.some(set => set.has(shortKey) && set.has(longKey)));
          if (parents.length === 1) {
            const shortGroup = groups.get(shortKey)!;
            const parentGroup = groups.get(parents[0])!;
            parentGroup.count += shortGroup.count;
            parentGroup.totalWeight += shortGroup.totalWeight;
            if (shortGroup.maxWeight > parentGroup.maxWeight) parentGroup.maxWeight = shortGroup.maxWeight;
            if (shortGroup.hasClean) parentGroup.hasClean = true;
            groups.delete(shortKey);
          }
        }
      }

      // Merge 1-character (or 2-char on >= 14-char keys) OCR near-duplicates unless seen together on the same photo.
      if (groups.size > 1) {
        const byLengthDesc = [...groups.keys()].sort((a, b) => {
          const countDiff = groups.get(b)!.count - groups.get(a)!.count;
          if (countDiff !== 0) return countDiff;
          const weightDiff = groups.get(b)!.totalWeight - groups.get(a)!.totalWeight;
          return weightDiff !== 0 ? weightDiff : b.length - a.length;
        });
        for (let i = byLengthDesc.length - 1; i >= 0; i--) {
          const candKey = byLengthDesc[i];
          if (!groups.has(candKey) || candKey.length < 10) continue;
          const parents = byLengthDesc.slice(0, i).filter(parentKey => {
            if (!groups.has(parentKey) || parentKey.length < candKey.length) return false;
            const threshold = candKey.length >= 14 && parentKey.length >= 14 ? 2 : 1;
            return editDistance(candKey, parentKey, threshold) <= threshold
              && !photoKeySets.some(set => set.has(candKey) && set.has(parentKey));
          });
          if (parents.length === 1) {
            const targetKey = parents[0];
            const candGroup = groups.get(candKey)!;
            const parentGroup = groups.get(targetKey)!;
            parentGroup.count += candGroup.count;
            parentGroup.totalWeight += candGroup.totalWeight;
            if (candGroup.maxWeight > parentGroup.maxWeight) parentGroup.maxWeight = candGroup.maxWeight;
            if (candGroup.hasClean) parentGroup.hasClean = true;
            for (const set of photoKeySets) {
              if (set.has(candKey)) {
                set.delete(candKey);
                set.add(targetKey);
              }
            }
            groups.delete(candKey);
          }
        }
      }

      const pickSerialVariant = (group: { variants: Map<string, number> }) => {
        const rankedVariants = [...group.variants.entries()].sort((a, b) => {
          if (b[1] !== a[1]) return b[1] - a[1];
          const upperDiff = (b[0].match(/[A-Z]/gu)?.length ?? 0) - (a[0].match(/[A-Z]/gu)?.length ?? 0);
          if (upperDiff !== 0) return upperDiff;
          return a[0].length - b[0].length;
        });
        return rankedVariants[0][0];
      };

      if (groups.size > 1) {
        const keys = [...groups.keys()];
        const multiAllowed = device === 'onu' || device === 'wifi_router' || device === 'mesh' || device === 'returned';
        const listedTogether = multiAllowed && photoKeySets.some(set => keys.every(key => set.has(key)));
        const twoDistinctUnits = multiAllowed
          && keys.length === 2
          && keys[0].length >= 10
          && keys[1].length >= 10
          && editDistance(keys[0], keys[1], 2) > 2
          && groups.get(keys[0])!.hasClean
          && groups.get(keys[1])!.hasClean;
        if (listedTogether || twoDistinctUnits) {
          suggestions[column] = [...groups.values()].map(pickSerialVariant).join(' / ');
          messages.push(label + ' ' + suggestions[column]);
          continue;
        }
        const ranked = [...groups.entries()].sort((a, b) =>
          ((b[1].hasClean ? 1 : 0) - (a[1].hasClean ? 1 : 0))
          || (b[1].count - a[1].count)
          || (b[1].totalWeight - a[1].totalWeight)
          || (b[1].maxWeight - a[1].maxWeight)
          || (b[0].length - a[0].length));
        const chosen = pickSerialVariant(ranked[0][1]);
        suggestions[column] = chosen;
        messages.push(label + ' ' + chosen);
      } else if (groups.size === 1) {
        const chosen = pickSerialVariant([...groups.values()][0]);
        suggestions[column] = chosen;
        messages.push(label + ' ' + chosen);
      }
    }
    if (!suggestions.AJ && suggestions.AK) {
      suggestions.AJ = suggestions.AK;
      delete suggestions.AK;
      const akPrefix = serialColumns.wifi_router[1] + ' ';
      const ajPrefix = serialColumns.onu[1] + ' ';
      for (let i = 0; i < messages.length; i++) {
        if (messages[i].startsWith(akPrefix)) {
          messages[i] = ajPrefix + messages[i].slice(akPrefix.length);
        }
      }
    }
    const rankedEquipment = rankEvidencePhotos(equipment, (photo) => {
      const count = photo.finding?.serials?.length ?? 0;
      return count > 0 ? 2 + Math.min(count, 5) * 0.1 : 0;
    });
    add('equipment', !messages.length ? 'uncertain' : 'read',
      messages.join(' · ') || 'ยังอ่านเลขเครื่องจากรูปไม่ได้', rankedEquipment);
  }
  if (photoData && suggestions.AI) suggestions.O = 1;
  if (unclear.length) add('unknown', 'uncertain', 'เปิดรูปเพื่อเช็กประเภทอีกครั้ง', unclear);

  // Explicit immediate alerts for the 4 critical closeout fields (Order No., NON, L2, L3)
  if (photoData) {
    if (!photoData.fields.orderNo) {
      reviewFlags.push('ไม่พบหรืออ่านเลข Order No. ไม่ชัด — กรุณาถ่ายเพิ่มหรือกรอกเอง');
    } else if (!AIS_ORDER_NO_RE.test(photoData.fields.orderNo)) {
      reviewFlags.push(`เลข Order No. "${photoData.fields.orderNo}" ไม่ครบ 17 หลัก (ปกติขึ้นต้น P + ตัวเลข 16 หลัก เช่น P2612231029175484) — กรุณาตรวจสอบ`);
    } else if (photoData.conflicts.includes('orderNo')) {
      reviewFlags.push('เลข Order No. ขัดกันในรูป — กรุณาตรวจสอบให้ถูกต้อง');
    }
    if (!photoData.fields.accessNumber && !photoData.fields.non) {
      reviewFlags.push('ไม่พบหรืออ่านเลข NON ไม่ชัด — กรุณาถ่ายเพิ่มหรือกรอกเอง');
    } else if (photoData.conflicts.includes('accessNumber') || photoData.conflicts.includes('non')) {
      reviewFlags.push('เลข NON ขัดกันในรูป — กรุณาตรวจสอบให้ถูกต้อง');
    }
    const l2Check = checks.find(c => c.category === 'l2');
    if (l2Check && l2Check.status === 'uncertain' && suggestions.U === undefined) {
      reviewFlags.push('ค่า L2 (dBm) อ่านไม่ชัด — กรุณาถ่ายมิเตอร์ L2 ใหม่หรือกรอกค่าเอง');
    }
    const l3Check = checks.find(c => c.category === 'l3');
    if (l3Check && l3Check.status === 'uncertain' && suggestions.AC === undefined) {
      reviewFlags.push('ค่า L3 (dBm) อ่านไม่ชัด — กรุณาถ่ายมิเตอร์ L3 ใหม่หรือกรอกค่าเอง');
    }
  }

  const uniqueFlags = distinct(reviewFlags);
  const needsReview = uniqueFlags.length > 0
    || (photoData?.conflicts.length ?? 0) > 0
    || checks.some(c => c.status === 'uncertain' || c.status === 'different');
  const classifications = Object.fromEntries(photos.map(photo => [photo.id, photo.categories]));
  const finalNonCodes = photoData && photoData.fields.non ? [photoData.fields.non] : nonCodes;
  return {
    checks,
    suggestions,
    classifications,
    nonCodes: finalNonCodes,
    needsReview,
    ...(uniqueFlags.length ? { reviewFlags: uniqueFlags } : {}),
    ...(photoData ? { photoData } : {}),
  };
}

function summarizeCable(
  recordedDistance: string,
  photos: ClassifiedPhoto[],
  add: (status: GeminiCheck['status'], summary: string, used?: ClassifiedPhoto[], matchedMeters?: number) => void,
  conflictOut?: { conflict: boolean },
) {
  const approvals = distinct(photos.flatMap(photo => typeof photo.finding?.approved === 'boolean' ? [photo.finding.approved] : []));
  const measured = photos.flatMap(photo => {
    const value = photo.finding?.cableMeters;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100_000
      ? [{ photo, value, weight: photoWeight(photo) }]
      : [];
  });
  const pickBestDistance = (items: NumericEntry[]) => {
    const positives = items.filter(item => item.value > 0);
    const pool = positives.length ? positives : items;
    const resolved = resolveNumericConsensus(pool);
    if (resolved.conflict && conflictOut) conflictOut.conflict = true;
    return resolved.value;
  };
  const paired = measured.filter(item => item.photo.finding?.approved === true);
  const actual = noteDistance(recordedDistance);

  if (approvals.includes(false) && !approvals.includes(true)) {
    add('different', 'พบข้อความระบุว่ายังไม่ได้อนุมัติ');
    return undefined;
  }

  let approvedLimit: number | undefined;
  let usedSource: { photo: ClassifiedPhoto; value: number; weight: number }[] = [];
  if (paired.length) {
    approvedLimit = pickBestDistance(paired);
    usedSource = paired;
  } else if (measured.length && approvals.includes(true)) {
    approvedLimit = pickBestDistance(measured);
    usedSource = measured;
  }

  if (approvedLimit !== undefined) {
    const used = usedSource.filter(item => item.value === approvedLimit).map(item => item.photo);
    if (actual !== null) {
      add(actual <= approvedLimit ? 'verified' : 'different', 'อนุมัติ ' + approvedLimit + ' เมตร · ระยะจริง ' + actual + ' เมตร' +
        (actual > approvedLimit ? ' เกินระยะอนุมัติ' : ' อยู่ในระยะอนุมัติ'), used, approvedLimit);
    } else {
      add('read', 'อนุมัติ ' + approvedLimit + ' เมตร', used, approvedLimit);
    }
    return approvedLimit;
  } else if (measured.length) {
    const bestDistance = pickBestDistance(measured);
    const used = measured.filter(item => item.value === bestDistance).map(item => item.photo);
    add('read', 'อ่านระยะได้ ' + bestDistance + ' เมตร', used, bestDistance);
  } else if (approvals.includes(true)) {
    add('read', 'พบข้อความอนุมัติ แต่ไม่พบระยะที่อ่านได้');
  } else {
    add('uncertain', 'อ่านสถานะอนุมัติใช้สายหรือระยะจากรูปไม่ชัด');
  }
}
