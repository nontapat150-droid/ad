// The browser build avoids the Workerd stream debugger logging workbook contents.
import ExcelJS from 'exceljs/dist/exceljs.min.js';
import JSZip from 'jszip';
import { DOMParser, XMLSerializer, type Element as XmlElement } from '@xmldom/xmldom';
import { posix } from 'node:path';
import { HEADERS, IMPORT_BYTES, PilotError, columnName, type DisplayCell, type ImportRow, type ReviewValues } from './domain';
import { monthlyTitle, periodFromLabel } from './period';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const normalized = (value: string) => value.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();

function checkArchive(buffer: Buffer) {
  if (buffer.byteLength > IMPORT_BYTES) throw new PilotError('ไฟล์ Excel ต้องมีขนาดไม่เกิน 12 MB', 413);
  if (buffer.byteLength < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw new PilotError('กรุณาเลือกไฟล์ .xlsx ที่เปิดใน Excel ได้');
  }
  let expanded = 0;
  const first = Math.max(0, buffer.byteLength - 65_557);
  for (let offset = buffer.byteLength - 22; offset >= first; offset--) {
    if (buffer.readUInt32LE(offset) !== 0x06054b50 || offset + 22 + buffer.readUInt16LE(offset + 20) !== buffer.byteLength) continue;
    const count = buffer.readUInt16LE(offset + 10);
    let cursor = buffer.readUInt32LE(offset + 16);
    for (let index = 0; index < count; index++) {
      if (cursor + 46 > offset || buffer.readUInt32LE(cursor) !== 0x02014b50) break;
      expanded += buffer.readUInt32LE(cursor + 24);
      if (expanded > 150_000_000) throw new PilotError('ไฟล์ Excel ขยายแล้วมีขนาดใหญ่เกินกำหนด', 413);
      cursor += 46 + buffer.readUInt16LE(cursor + 28) + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
      if (index === count - 1 && cursor <= offset) return;
    }
    break;
  }
  throw new PilotError('โครงสร้างไฟล์ .xlsx ไม่สมบูรณ์');
}

async function loadWorkbook(buffer: Buffer) {
  checkArchive(buffer);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer, { ignoreNodes: [] });
    return workbook;
  } catch {
    throw new PilotError('อ่านไฟล์ Excel ไม่ได้ กรุณาเปิดแล้วบันทึกเป็น .xlsx ใหม่');
  }
}

function decodeXmlEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|apos|quot);/giu, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'amp') return '&';
    if (lower === 'apos') return "'";
    if (lower === 'quot') return '"';
    if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return match;
  });
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siPattern = /<si(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/si>)/gu;
  const tPattern = /<t(?:\s[^>]*?)?>([\s\S]*?)<\/t>/gu;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siPattern.exec(xml)) !== null) {
    let value = '';
    if (siMatch[1]) {
      tPattern.lastIndex = 0;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tPattern.exec(siMatch[1])) !== null) {
        value += decodeXmlEntities(tMatch[1]);
      }
    }
    strings.push(value);
  }
  return strings;
}

const builtinDateFormats = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function parseStyleFormats(xml: string | undefined): string[] {
  if (!xml) return [];
  const custom = new Map<number, string>();
  const fmtPattern = /<numFmt\b([^>]*?)\/?>/gu;
  let match: RegExpExecArray | null;
  while ((match = fmtPattern.exec(xml)) !== null) {
    const idMatch = match[1].match(/\bnumFmtId="(\d+)"/u);
    const codeMatch = match[1].match(/\bformatCode="([^"]*)"/u);
    if (idMatch && codeMatch) custom.set(Number(idMatch[1]), decodeXmlEntities(codeMatch[1]));
  }
  const cellXfsMatch = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/u);
  if (!cellXfsMatch) return [];
  const formats: string[] = [];
  const xfPattern = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/gu;
  while ((match = xfPattern.exec(cellXfsMatch[1])) !== null) {
    const idMatch = match[1].match(/\bnumFmtId="(\d+)"/u);
    const numFmtId = idMatch ? Number(idMatch[1]) : 0;
    if (custom.has(numFmtId)) formats.push(custom.get(numFmtId)!);
    else if (builtinDateFormats.has(numFmtId)) formats.push('yyyy-mm-dd');
    else formats.push('');
  }
  return formats;
}

function isDateFormat(numFmt: string) {
  if (!numFmt) return false;
  const stripped = numFmt.replace(/"[^"]*"|\\./gu, '').replace(/\[[^\]]*\]/gu, '');
  return /[ymdh]/iu.test(stripped) && !/^0+$/u.test(stripped);
}

function excelSerialToBangkokIso(serial: number) {
  const date = new Date(Math.round((serial - 25569) * 86_400_000));
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}+07:00`;
}

function columnIndexFromAddress(address: string) {
  let index = 0;
  for (let i = 0; i < address.length; i++) {
    const code = address.charCodeAt(i);
    if (code >= 65 && code <= 90) index = index * 26 + (code - 64);
    else if (code >= 97 && code <= 122) index = index * 26 + (code - 96);
    else break;
  }
  return index;
}

function parseRowCells(rowXml: string, sharedStrings: string[], styleFormats: string[]) {
  const cells = new Array<DisplayCell>(HEADERS.length).fill(null);
  const numFmts = new Array<string>(HEADERS.length).fill('');
  const formulaColumns: string[] = [];
  const cellPattern = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu;
  let match: RegExpExecArray | null;
  while ((match = cellPattern.exec(rowXml)) !== null) {
    const attrs = match[1];
    const body = match[2] ?? '';
    const refMatch = attrs.match(/\br="([A-Z]+\d+)"/u);
    if (!refMatch) continue;
    const col = columnIndexFromAddress(refMatch[1]);
    // Column A (index 1) is not imported; keep slots B..AS aligned with HEADERS.
    if (col < 2 || col > HEADERS.length) continue;
    const idx = col - 1;
    const hasFormula = /<f(?:\s[^>]*)?\/?>/u.test(body);
    if (hasFormula) formulaColumns.push(columnName(col));
    const typeMatch = attrs.match(/\bt="([^"]+)"/u);
    const type = typeMatch?.[1] ?? 'n';
    const styleMatch = attrs.match(/\bs="(\d+)"/u);
    const numFmt = styleMatch ? (styleFormats[Number(styleMatch[1])] ?? '') : '';
    numFmts[idx] = numFmt;

    if (type === 'inlineStr') {
      const tMatches = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)];
      cells[idx] = tMatches.map(m => decodeXmlEntities(m[1])).join('');
      continue;
    }
    const vMatch = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u);
    if (!vMatch) continue;
    const rawVal = decodeXmlEntities(vMatch[1]);
    if (type === 's') {
      cells[idx] = sharedStrings[Number(rawVal)] ?? '';
    } else if (type === 'b') {
      cells[idx] = rawVal === '1' || rawVal.toLowerCase() === 'true';
    } else if (type === 'str' || type === 'e') {
      cells[idx] = rawVal;
    } else {
      const num = Number(rawVal);
      if (Number.isNaN(num)) cells[idx] = rawVal;
      else if ((isDateFormat(numFmt) || col === 2) && num > 20_000 && num < 2958466) {
        cells[idx] = excelSerialToBangkokIso(num);
      } else {
        cells[idx] = num;
      }
    }
  }
  return { cells, numFmts, formulaColumns };
}

const HEADER_ALIASES: Partial<Record<number, readonly string[]>> = {
  // Column B may be labeled in Thai; I/J (อำเภอ/ตำบล) may appear in either order; T/U may include suffixes.
  1: ['Appointment Date', 'เวลานัด', 'วันนัด'].map(normalized),
  8: ['อำเภอ', 'ตำบล'].map(normalized),
  9: ['ตำบล', 'อำเภอ'].map(normalized),
  19: ['สายRoll', 'สายRoll ตามอนุมัติ'].map(normalized),
  20: ['ค่าL2', 'ค่าL2 OTDR'].map(normalized),
};

function matchesTemplateHeaders(cells: DisplayCell[]) {
  // Column A is not imported and column AS is optional in sheet headers (imported for display when present).
  return HEADERS.slice(1, -1).every((header, offset) => {
    const index = offset + 1;
    const cell = cells[index];
    if (typeof cell !== 'string') return false;
    const got = normalized(cell);
    const aliases = HEADER_ALIASES[index];
    return got === normalized(header) || (aliases?.includes(got) ?? false);
  });
}

function identifierValue(value: DisplayCell, numFmt: string) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return /^0{2,}$/u.test(numFmt) ? String(value).padStart(numFmt.length, '0') : String(value);
  }
  return typeof value === 'string' ? value.trim() : '';
}

export async function listImportSheets(buffer: Buffer) {
  checkArchive(buffer);
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new PilotError('อ่านไฟล์ Excel ไม่ได้ กรุณาเปิดแล้วบันทึกเป็น .xlsx ใหม่');
  }
  const parser = new DOMParser();
  const workbookXml = await zip.file('xl/workbook.xml')?.async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (!workbookXml || !relsXml || /<!DOCTYPE/iu.test(workbookXml) || /<!DOCTYPE/iu.test(relsXml)) {
    throw new PilotError('อ่านไฟล์ Excel ไม่ได้ กรุณาเปิดแล้วบันทึกเป็น .xlsx ใหม่');
  }
  const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const bookDoc = parser.parseFromString(workbookXml, 'application/xml');
  const relsDoc = parser.parseFromString(relsXml, 'application/xml');
  const relTargets = new Map<string, string>();
  for (const rel of Array.from(relsDoc.getElementsByTagNameNS('*', 'Relationship'))) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const type = rel.getAttribute('Type') ?? '';
    if (id && target && type.endsWith('/worksheet')) {
      relTargets.set(id, posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join('xl', target)));
    }
  }
  const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string'));
  const styleFormats = parseStyleFormats(await zip.file('xl/styles.xml')?.async('string'));
  const result: { name: string; valid: boolean }[] = [];
  for (const node of Array.from(bookDoc.getElementsByTagNameNS(sheetNs, 'sheet'))) {
    const name = node.getAttribute('name') ?? '';
    const rId = node.getAttributeNS(relNs, 'id');
    const path = rId ? relTargets.get(rId) : undefined;
    if (!name || !path || !path.startsWith('xl/worksheets/')) continue;
    const xml = await zip.file(path)?.async('string');
    const headerRowMatch = xml?.match(/<row\b[^>]*\br="1"[^>]*>([\s\S]*?)<\/row>/u) ?? xml?.match(/<row\b[^>]*>([\s\S]*?)<\/row>/u);
    let valid = false;
    if (headerRowMatch) {
      const { cells } = parseRowCells(headerRowMatch[0], sharedStrings, styleFormats);
      valid = matchesTemplateHeaders(cells);
    }
    result.push({ name, valid });
  }
  return result;
}

export type SheetColumnSample = { col: string; header: string; samples: string[] };
export type ColumnMapping = Record<string, string>;

function parseAnyRowCells(rowXml: string, sharedStrings: string[], styleFormats: string[], maxCol = 52) {
  const cells = new Map<number, DisplayCell>();
  const numFmts = new Map<number, string>();
  const formulaCols = new Set<number>();
  const cellPattern = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu;
  let match: RegExpExecArray | null;
  while ((match = cellPattern.exec(rowXml)) !== null) {
    const attrs = match[1];
    const body = match[2] ?? '';
    const refMatch = attrs.match(/\br="([A-Z]+\d+)"/u);
    if (!refMatch) continue;
    const col = columnIndexFromAddress(refMatch[1]);
    if (col < 1 || col > maxCol) continue;
    if (/<f(?:\s[^>]*)?\/?>/u.test(body)) formulaCols.add(col);
    const typeMatch = attrs.match(/\bt="([^"]+)"/u);
    const type = typeMatch?.[1] ?? 'n';
    const styleMatch = attrs.match(/\bs="(\d+)"/u);
    const numFmt = styleMatch ? (styleFormats[Number(styleMatch[1])] ?? '') : '';
    numFmts.set(col, numFmt);
    if (type === 'inlineStr') {
      const tMatches = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)];
      cells.set(col, tMatches.map(m => decodeXmlEntities(m[1])).join(''));
      continue;
    }
    const vMatch = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u);
    if (!vMatch) continue;
    const rawVal = decodeXmlEntities(vMatch[1]);
    if (type === 's') cells.set(col, sharedStrings[Number(rawVal)] ?? '');
    else if (type === 'b') cells.set(col, rawVal === '1' || rawVal.toLowerCase() === 'true');
    else if (type === 'str' || type === 'e') cells.set(col, rawVal);
    else {
      const num = Number(rawVal);
      if (Number.isNaN(num)) cells.set(col, rawVal);
      else if (isDateFormat(numFmt) && num > 20_000 && num < 2958466) cells.set(col, excelSerialToBangkokIso(num));
      else cells.set(col, num);
    }
  }
  return { cells, numFmts, formulaCols };
}

export async function readSheetSample(buffer: Buffer, requestedSheet: string) {
  checkArchive(buffer);
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new PilotError('อ่านไฟล์ Excel ไม่ได้ กรุณาเปิดแล้วบันทึกเป็น .xlsx ใหม่');
  }
  const parser = new DOMParser();
  const workbookXml = await zip.file('xl/workbook.xml')?.async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (!workbookXml || !relsXml || /<!DOCTYPE/iu.test(workbookXml) || /<!DOCTYPE/iu.test(relsXml)) {
    throw new PilotError('อ่านไฟล์ Excel ไม่ได้ กรุณาเปิดแล้วบันทึกเป็น .xlsx ใหม่');
  }
  const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const bookDoc = parser.parseFromString(workbookXml, 'application/xml');
  const relsDoc = parser.parseFromString(relsXml, 'application/xml');
  const relTargets = new Map<string, string>();
  for (const rel of Array.from(relsDoc.getElementsByTagNameNS('*', 'Relationship'))) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const type = rel.getAttribute('Type') ?? '';
    if (id && target && type.endsWith('/worksheet')) {
      relTargets.set(id, posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join('xl', target)));
    }
  }
  let targetPath = '';
  let targetName = '';
  for (const node of Array.from(bookDoc.getElementsByTagNameNS(sheetNs, 'sheet'))) {
    const name = node.getAttribute('name') ?? '';
    const rId = node.getAttributeNS(relNs, 'id');
    const path = rId ? relTargets.get(rId) : undefined;
    if (name.trim() === requestedSheet.trim() && path && path.startsWith('xl/worksheets/')) {
      targetPath = path;
      targetName = name;
      break;
    }
  }
  if (!targetPath) throw new PilotError('ไม่พบแท็บที่เลือกในไฟล์ Excel');
  const xml = await zip.file(targetPath)?.async('string');
  if (!xml) throw new PilotError('อ่านข้อมูลแท็บที่เลือกไม่ได้');
  const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string'));
  const styleFormats = parseStyleFormats(await zip.file('xl/styles.xml')?.async('string'));
  const rowPattern = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gu;
  let rowMatch: RegExpExecArray | null;
  let headerMap = new Map<number, DisplayCell>();
  const sampleRows: Map<number, DisplayCell>[] = [];
  let rowIdx = 0;
  while ((rowMatch = rowPattern.exec(xml)) !== null) {
    rowIdx++;
    if (!rowMatch[2]) continue;
    const rAttr = rowMatch[1].match(/\br="(\d+)"/u);
    const num = rAttr ? Number(rAttr[1]) : rowIdx;
    const parsed = parseAnyRowCells(rowMatch[0], sharedStrings, styleFormats);
    if (num === 1) {
      headerMap = parsed.cells;
    } else if (parsed.cells.size > 2) {
      sampleRows.push(parsed.cells);
      if (sampleRows.length >= 3) break;
    }
  }
  const maxCol = Math.max(0, ...headerMap.keys(), ...sampleRows.flatMap(r => [...r.keys()]));
  const columns: SheetColumnSample[] = [];
  for (let col = 1; col <= maxCol; col++) {
    const header = String(headerMap.get(col) ?? '').trim();
    const samples = sampleRows.map(r => String(r.get(col) ?? '').trim()).filter(Boolean).slice(0, 3);
    if (!header && !samples.length) continue;
    columns.push({ col: columnName(col), header, samples });
  }
  return { sheet: targetName, columns };
}

export async function readImport(buffer: Buffer, requestedSheet?: string, preferredPeriod?: string | null, columnMap?: ColumnMapping) {
  checkArchive(buffer);
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new PilotError('อ่านไฟล์ Excel ไม่ได้ กรุณาเปิดแล้วบันทึกเป็น .xlsx ใหม่');
  }
  const parser = new DOMParser();
  const workbookXml = await zip.file('xl/workbook.xml')?.async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (!workbookXml || !relsXml || /<!DOCTYPE/iu.test(workbookXml) || /<!DOCTYPE/iu.test(relsXml)) {
    throw new PilotError('อ่านไฟล์ Excel ไม่ได้ กรุณาเปิดแล้วบันทึกเป็น .xlsx ใหม่');
  }
  const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const bookDoc = parser.parseFromString(workbookXml, 'application/xml');
  const relsDoc = parser.parseFromString(relsXml, 'application/xml');
  const relTargets = new Map<string, string>();
  for (const rel of Array.from(relsDoc.getElementsByTagNameNS('*', 'Relationship'))) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const type = rel.getAttribute('Type') ?? '';
    if (id && target && type.endsWith('/worksheet')) {
      relTargets.set(id, posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join('xl', target)));
    }
  }
  const sheets: { name: string; path: string }[] = [];
  for (const node of Array.from(bookDoc.getElementsByTagNameNS(sheetNs, 'sheet'))) {
    const name = node.getAttribute('name') ?? '';
    const rId = node.getAttributeNS(relNs, 'id');
    const path = rId ? relTargets.get(rId) : undefined;
    if (name && path && path.startsWith('xl/worksheets/')) sheets.push({ name, path });
  }
  const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string'));
  const styleFormats = parseStyleFormats(await zip.file('xl/styles.xml')?.async('string'));

  const targetCandidates = requestedSheet
    ? sheets.filter(item => item.name.trim() === requestedSheet.trim())
    : sheets;
  const validSheets: { name: string; path: string; xml: string; headers: string[] }[] = [];
  const mappedPairs = columnMap
    ? Object.entries(columnMap)
      .map(([targetCol, sourceCol]) => [columnIndexFromAddress(targetCol), columnIndexFromAddress(sourceCol)] as const)
      .filter(([targetIdx, sourceIdx]) => targetIdx >= 2 && targetIdx <= HEADERS.length && sourceIdx >= 1 && sourceIdx <= 52)
    : null;
  for (const candidate of targetCandidates) {
    const xml = await zip.file(candidate.path)?.async('string');
    if (!xml) continue;
    const headerRowMatch = xml.match(/<row\b[^>]*\br="1"[^>]*>([\s\S]*?)<\/row>/u) ?? xml.match(/<row\b[^>]*>([\s\S]*?)<\/row>/u);
    if (!headerRowMatch) continue;
    if (mappedPairs && mappedPairs.length) {
      const anyRow = parseAnyRowCells(headerRowMatch[0], sharedStrings, styleFormats);
      const headers = new Array<string>(HEADERS.length).fill('');
      for (const [targetCol, sourceCol] of mappedPairs) {
        headers[targetCol - 1] = String(anyRow.cells.get(sourceCol) ?? '').trim();
      }
      validSheets.push({ ...candidate, xml, headers });
    } else {
      const { cells } = parseRowCells(headerRowMatch[0], sharedStrings, styleFormats);
      if (matchesTemplateHeaders(cells)) {
        validSheets.push({ ...candidate, xml, headers: cells.map(cell => typeof cell === 'string' ? cell.trim() : '') });
      }
    }
  }
  const matchingPeriod = validSheets.filter(item => preferredPeriod && periodFromLabel(item.name) === preferredPeriod);
  const sheet = requestedSheet
    ? validSheets[0]
    : matchingPeriod.length === 1 ? matchingPeriod[0] : validSheets.length === 1 ? validSheets[0] : undefined;
  if (!sheet) {
    throw new PilotError(validSheets.length
      ? 'กรุณาระบุชื่อแท็บจาก Excel: ' + validSheets.map(item => item.name).join(', ')
      : 'หัวคอลัมน์ B:AR ต้องตรงกับแท็บต้นฉบับเดือนพฤศจิกายน');
  }
  const rows: ImportRow[] = [];
  const rowPattern = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gu;
  let rowMatch: RegExpExecArray | null;
  let fallbackNumber = 0;
  while ((rowMatch = rowPattern.exec(sheet.xml)) !== null) {
    fallbackNumber++;
    const rAttr = rowMatch[1].match(/\br="(\d+)"/u);
    const number = rAttr ? Number(rAttr[1]) : fallbackNumber;
    if (number === 1 || !rowMatch[2]) continue;
    let cells: DisplayCell[];
    let numFmts: string[];
    let formulaColumns: string[];
    if (mappedPairs && mappedPairs.length) {
      const raw = parseAnyRowCells(rowMatch[0], sharedStrings, styleFormats);
      cells = new Array<DisplayCell>(HEADERS.length).fill(null);
      numFmts = new Array<string>(HEADERS.length).fill('');
      formulaColumns = [];
      for (const [targetCol, sourceCol] of mappedPairs) {
        const idx = targetCol - 1;
        let val = raw.cells.get(sourceCol) ?? null;
        if (targetCol === 2 && typeof val === 'number' && val > 20_000 && val < 2958466) {
          val = excelSerialToBangkokIso(val);
        }
        cells[idx] = val;
        numFmts[idx] = raw.numFmts.get(sourceCol) ?? '';
        if (raw.formulaCols.has(sourceCol)) formulaColumns.push(columnName(targetCol));
      }
    } else {
      const parsedRow = parseRowCells(rowMatch[0], sharedStrings, styleFormats);
      cells = parsedRow.cells;
      numFmts = parsedRow.numFmts;
      formulaColumns = parsedRow.formulaColumns;
    }
    const orderNo = identifierValue(cells[2], numFmts[2]);
    const accessNumber = identifierValue(cells[3], numFmts[3]);
    if (!orderNo && !accessNumber) continue;
    rows.push({ row: number, orderNo, accessNumber, cells, ...(formulaColumns.length ? { formulaColumns } : {}) });
  }
  if (!rows.length) throw new PilotError('แท็บนี้ยังไม่มีแถวที่ระบุเลขงาน');
  if (rows.length > 3_000 || rows.some(row => JSON.stringify(row).length > 44_000)) {
    throw new PilotError('ข้อมูลในแท็บมีขนาดเกินที่ทะเบียนรอบทดลองรองรับ', 413);
  }
  return { sheet: sheet.name, rows, headers: sheet.headers };
}

export type ExportReview = { row: number; values?: ReviewValues; automatic?: ReviewValues };

export type AnnualSource = {
  period: string;
  sheet: string;
  rows: ExportReview[];
  readBytes: () => Promise<Buffer>;
};

function copyAnnualRow(source: ExcelJS.Row, target: ExcelJS.Row, review?: ExportReview) {
  if (source.height !== undefined) target.height = source.height;
  for (let column = 1; column <= HEADERS.length; column++) {
    const old = source.getCell(column);
    const cell = target.getCell(column);
    const key = columnName(column);
    const value = old.value;
    cell.style = structuredClone(old.style);
    // References to other worksheets in each source do not exist in a yearly report.
    const originalFormula = value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value);
    const savedValue = originalFormula ? value.result ?? null : value;
    if (review?.values && Object.hasOwn(review.values, key)) cell.value = review.values[key];
    else if (!originalFormula && review?.automatic && Object.hasOwn(review.automatic, key)) cell.value = review.automatic[key];
    else cell.value = structuredClone(savedValue);
  }
}

export type LightweightSheetSource = {
  period: string;
  headers?: string[];
  rows: { cells: DisplayCell[]; formulaColumns?: string[]; values?: ReviewValues; automatic?: ReviewValues }[];
};

function bangkokIsoToExcelDate(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/u);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  return {
    date: new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))),
    hasTime: hh !== '00' || mm !== '00' || ss !== '00',
  };
}

export async function writeRowsExport(sources: LightweightSheetSource[]) {
  const workbook = new ExcelJS.Workbook();
  const sheetsByPeriod = new Map<string, ExcelJS.Worksheet>();
  for (const entry of [...sources].sort((a, b) => a.period.localeCompare(b.period))) {
    let sheet = sheetsByPeriod.get(entry.period);
    if (!sheet) {
      sheet = workbook.addWorksheet(monthlyTitle(entry.period), { views: [{ state: 'frozen', ySplit: 1 }] });
      sheetsByPeriod.set(entry.period, sheet);
      const headerRow = HEADERS.map((fallback, idx) => entry.headers?.[idx] || fallback);
      const row1 = sheet.addRow(headerRow);
      row1.font = { bold: true };
      row1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2E3' } };
      row1.alignment = { vertical: 'middle', horizontal: 'center' };
    }
    for (const item of entry.rows) {
      const seq = sheet.rowCount;
      const outValues: (string | number | boolean | Date | null)[] = new Array(HEADERS.length).fill(null);
      outValues[0] = seq;
      let bHasTime = false;
      for (let col = 2; col <= HEADERS.length; col++) {
        const idx = col - 1;
        const key = columnName(col);
        let value: DisplayCell = item.cells[idx] ?? null;
        if (item.values && Object.hasOwn(item.values, key)) {
          value = item.values[key] ?? null;
        } else if (!item.formulaColumns?.includes(key) && item.automatic && Object.hasOwn(item.automatic, key)) {
          value = item.automatic[key] ?? null;
        }
        if (col === 2 && typeof value === 'string') {
          const parsedDate = bangkokIsoToExcelDate(value);
          if (parsedDate) {
            outValues[idx] = parsedDate.date;
            bHasTime = parsedDate.hasTime;
            continue;
          }
        }
        outValues[idx] = value;
      }
      const added = sheet.addRow(outValues);
      if (outValues[1] instanceof Date) {
        added.getCell(2).numFmt = bHasTime ? 'yyyy-mm-dd h:mm:ss' : 'dd/mm/yyyy';
      }
    }
    sheet.autoFilter = 'A1:AS' + sheet.rowCount;
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function writeAnnualExport(sources: AnnualSource[]) {
  const workbook = new ExcelJS.Workbook();
  const months = new Map<string, ExcelJS.Worksheet>();
  for (const entry of [...sources].sort((a, b) => a.period.localeCompare(b.period))) {
    const source = (await loadWorkbook(await entry.readBytes())).getWorksheet(entry.sheet);
    if (!source) throw new PilotError('ไม่พบแท็บต้นฉบับสำหรับรายงานรายปี', 409);
    let month = months.get(entry.period);
    if (!month) {
      month = workbook.addWorksheet(monthlyTitle(entry.period), { views: [{ state: 'frozen', ySplit: 1 }] });
      months.set(entry.period, month);
      for (let index = 1; index <= HEADERS.length; index++) {
        const column = source.getColumn(index);
        const target = month.getColumn(index);
        if (column.width !== undefined) target.width = column.width;
        target.hidden = column.hidden;
        target.style = structuredClone(column.style);
      }
      copyAnnualRow(source.getRow(1), month.getRow(1));
    }
    for (const row of entry.rows) copyAnnualRow(source.getRow(row.row), month.getRow(month.rowCount + 1), row);
    month.autoFilter = 'A1:AS' + month.rowCount;
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function writeExport(bytes: Buffer, sheetName: string, reviews: ExportReview[]) {
  if (!reviews.some(review => Object.keys(review.values ?? {}).length || Object.keys(review.automatic ?? {}).length)) return bytes;
  checkArchive(bytes);
  const zip = await JSZip.loadAsync(bytes);
  const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xmlNs = 'http://www.w3.org/XML/1998/namespace';
  const parser = new DOMParser();
  async function documentAt(path: string) {
    const content = await zip.file(path)?.async('string');
    if (!content || /<!DOCTYPE/iu.test(content)) throw new PilotError('โครงสร้างไฟล์ Excel สำหรับส่งออกไม่สมบูรณ์', 409);
    return parser.parseFromString(content, 'application/xml');
  }
  const book = await documentAt('xl/workbook.xml');
  const relations = await documentAt('xl/_rels/workbook.xml.rels');
  const sheet = Array.from(book.getElementsByTagNameNS(sheetNs, 'sheet')).find(node => node.getAttribute('name') === sheetName);
  const relationId = sheet?.getAttributeNS(relNs, 'id');
  const relation = relationId && Array.from(relations.getElementsByTagNameNS('*', 'Relationship'))
    .find(node => node.getAttribute('Id') === relationId && node.getAttribute('Type')?.endsWith('/worksheet'));
  const target = relation && relation.getAttribute('Target');
  const sheetPath = target ? posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join('xl', target)) : '';
  if (!sheetPath.startsWith('xl/worksheets/')) throw new PilotError('ไม่พบแท็บต้นฉบับของชุดนี้', 409);
  const doc = await documentAt(sheetPath);
  const rowTargets = new Map(Array.from(doc.getElementsByTagNameNS(sheetNs, 'row')).map(row => [Number(row.getAttribute('r')), row]));
  const cellIndex = (address: string) => Array.from(address.replace(/\d+$/u, '')).reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0);
  const elements = (element: XmlElement) => Array.from(element.childNodes).filter(node => node.nodeType === 1) as XmlElement[];
  const prefix = doc.documentElement?.prefix;
  const make = (tag: string) => doc.createElementNS(sheetNs, prefix ? prefix + ':' + tag : tag);
  for (const { row: rowNumber, values, automatic } of reviews) {
    const row = rowTargets.get(rowNumber);
    if (!row) throw new PilotError('ไม่พบแถวต้นฉบับสำหรับผลตรวจ', 409);
    for (const [column, value] of Object.entries({ ...automatic, ...values })) {
      const address = column + rowNumber;
      const children = elements(row);
      let cell = children.find(child => child.localName === 'c' && child.getAttribute('r') === address);
      if (cell && !Object.hasOwn(values ?? {}, column) && elements(cell).some(child => child.namespaceURI === sheetNs && child.localName === 'f')) continue;
      if (!cell) {
        if (value === null) continue;
        cell = make('c');
        cell.setAttribute('r', address);
        const next = children.find(child => child.localName !== 'c' || cellIndex(child.getAttribute('r') ?? '') > cellIndex(column));
        row.insertBefore(cell, next ?? null);
      }
      for (const child of elements(cell)) {
        if (child.namespaceURI === sheetNs && ['f', 'v', 'is'].includes(child.localName ?? '')) cell.removeChild(child);
      }
      cell.removeAttribute('t');
      if (value === null) continue;
      if (typeof value === 'string') {
        cell.setAttribute('t', 'inlineStr');
        const wrapper = make('is');
        const text = make('t');
        text.setAttributeNS(xmlNs, 'xml:space', 'preserve');
        text.appendChild(doc.createTextNode(value));
        wrapper.appendChild(text);
        cell.insertBefore(wrapper, elements(cell)[0] ?? null);
      } else {
        const number = make('v');
        number.appendChild(doc.createTextNode(String(value)));
        cell.insertBefore(number, elements(cell)[0] ?? null);
      }
    }
  }
  // Preserve all other package parts byte-for-byte after decompression.
  zip.file(sheetPath, new XMLSerializer().serializeToString(doc), { date: zip.file(sheetPath)?.date, createFolders: false });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
