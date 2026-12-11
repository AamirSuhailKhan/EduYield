import { inflateRawSync } from 'node:zlib';
import { MAX_CSV_IMPORT_ROWS } from './revenueLogic.ts';

export const MAX_XLSX_IMPORT_BYTES = 2_000_000;
const MAX_XLSX_ENTRY_BYTES = 8_000_000;
const MAX_ZIP_ENTRIES = 128;

interface ZipEntryMeta {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ParsedXlsxWorkbook {
  csvText: string;
  sheetName: string;
  rowCount: number;
  columnCount: number;
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(amp|lt|gt|quot|apos);|&#(\d+);|&#x([0-9a-fA-F]+);/g, (_m, named, dec, hex) => {
    if (named === 'amp') return '&';
    if (named === 'lt') return '<';
    if (named === 'gt') return '>';
    if (named === 'quot') return '"';
    if (named === 'apos') return "'";
    const code = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    idx = idx * 26 + (code - 64);
  }
  return idx - 1;
}

function parseAttributes(tagAttrs: string): Record<string, string> {
  const out: Record<string, string> = {};
  const attrRegex = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tagAttrs)) !== null) {
    out[match[1]] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  }
  return out;
}

function readZipCentralDirectory(buf: Buffer): Map<string, ZipEntryMeta> {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Invalid .xlsx archive header.');
  }

  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Corrupt .xlsx archive: missing zip directory.');
  }

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (entryCount > MAX_ZIP_ENTRIES || cdOffset + cdSize > eocdOffset) {
    throw new Error('Unsafe or unsupported .xlsx zip directory bounds.');
  }

  const entries = new Map<string, ZipEntryMeta>();
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Corrupt .xlsx central directory entry.');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLen > buf.length) {
      throw new Error('Truncated .xlsx entry metadata.');
    }
    const name = buf
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString('utf8')
      .replace(/^\/+/, '');
    cursor += 46 + nameLen + extraLen + commentLen;

    entries.set(name, {
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }
  return entries;
}

function readZipEntryText(buf: Buffer, entry: ZipEntryMeta | undefined): string | null {
  if (!entry) return null;
  if (entry.uncompressedSize > MAX_XLSX_ENTRY_BYTES) {
    throw new Error(`Worksheet ${entry.name} exceeds safety uncompressed size limit.`);
  }
  const loc = entry.localHeaderOffset;
  if (loc + 30 > buf.length || buf.readUInt32LE(loc) !== 0x04034b50) {
    throw new Error(`Invalid local zip header for ${entry.name}.`);
  }
  const localNameLen = buf.readUInt16LE(loc + 26);
  const localExtraLen = buf.readUInt16LE(loc + 28);
  const dataStart = loc + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error(`Truncated zip payload for ${entry.name}.`);
  }
  const compressed = buf.subarray(dataStart, dataEnd);

  let out: Buffer;
  if (entry.method === 0) {
    out = compressed;
  } else if (entry.method === 8) {
    out = inflateRawSync(compressed, { maxOutputLength: MAX_XLSX_ENTRY_BYTES });
  } else {
    throw new Error(`Unsupported compression method (${entry.method}) in .xlsx entry ${entry.name}.`);
  }
  if (out.length > MAX_XLSX_ENTRY_BYTES) {
    throw new Error(`Worksheet ${entry.name} exceeded memory decompression cap.`);
  }
  return out.toString('utf8');
}

function parseSharedStringsXml(xml: string | null): string[] {
  if (!xml) return [];
  const items: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    let text = '';
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      text += decodeXmlEntities(tMatch[1]);
    }
    items.push(text);
  }
  return items;
}

function resolveFirstWorksheetMeta(
  entries: Map<string, ZipEntryMeta>,
  buf: Buffer,
): { sheetName: string; sheetPath: string } {
  const workbookXml = readZipEntryText(buf, entries.get('xl/workbook.xml'));
  const relsXml = readZipEntryText(buf, entries.get('xl/_rels/workbook.xml.rels'));

  let sheetName = 'Sheet1';
  let relId = '';
  if (workbookXml) {
    const sheetMatch = /<sheet\b([^>]*?)\/?>/.exec(workbookXml);
    if (sheetMatch) {
      const attrs = parseAttributes(sheetMatch[1]);
      if (attrs.name) sheetName = attrs.name;
      relId = attrs['r:id'] || '';
    }
  }

  if (relsXml && relId) {
    const relRegex = /<Relationship\b([^>]*?)\/?>/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRegex.exec(relsXml)) !== null) {
      const attrs = parseAttributes(relMatch[1]);
      if (attrs.Id === relId && attrs.Target) {
        const cleanedTarget = attrs.Target.replace(/^\/+/, '');
        const candidate = cleanedTarget.startsWith('xl/') ? cleanedTarget : `xl/${cleanedTarget}`;
        if (entries.has(candidate)) {
          return { sheetName, sheetPath: candidate };
        }
      }
    }
  }

  const fallback =
    Array.from(entries.keys())
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0] ?? '';
  if (!fallback) {
    throw new Error('No worksheet found inside .xlsx workbook.');
  }
  return { sheetName, sheetPath: fallback };
}

function serializeCsvCellPreservingRawFormula(value: string): string {
  const text = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function maybeExcelSerialToIsoDate(headerName: string, rawNumeric: string): string | null {
  if (!/(^|_)date$/i.test(headerName.trim())) return null;
  const num = Number(rawNumeric);
  if (!Number.isFinite(num) || num < 20_000 || num > 75_000) return null;
  const utcMs = Math.trunc(num - 25_569) * 86_400_000;
  const iso = new Date(utcMs).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

/**
 * Safely parses a `.xlsx` (Office Open XML) binary buffer entirely in memory using Node's native zlib,
 * enforcing size/zip-bomb/row limits and preserving cell alignment into clean CSV text for inspection.
 */
export function parseXlsxBufferToCsv(input: Buffer | Uint8Array): ParsedXlsxWorkbook {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length === 0) {
    throw new Error('Uploaded .xlsx file is empty.');
  }
  if (buf.length > MAX_XLSX_IMPORT_BYTES) {
    throw new Error(`.xlsx file exceeds ${Math.round(MAX_XLSX_IMPORT_BYTES / 1_000_000)} MB limit.`);
  }

  const entries = readZipCentralDirectory(buf);
  const { sheetName, sheetPath } = resolveFirstWorksheetMeta(entries, buf);
  const sharedStrings = parseSharedStringsXml(readZipEntryText(buf, entries.get('xl/sharedStrings.xml')));
  const sheetXml = readZipEntryText(buf, entries.get(sheetPath));
  if (!sheetXml) {
    throw new Error('Unable to read primary worksheet XML.');
  }

  const matrix: string[][] = [];
  let maxCols = 0;

  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    const rowContent = rowMatch[1];
    const rowCells: string[] = [];
    let fallbackCol = 0;

    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
      const attrs = parseAttributes(cellMatch[1]);
      const inner = cellMatch[2] ?? '';

      let colIdx = fallbackCol;
      if (attrs.r) {
        const refMatch = /^([A-Za-z]+)\d+$/.exec(attrs.r);
        if (refMatch) {
          const parsedCol = columnLettersToIndex(refMatch[1]);
          if (parsedCol >= 0) colIdx = parsedCol;
        }
      }
      fallbackCol = colIdx + 1;
      while (rowCells.length <= colIdx) rowCells.push('');

      const type = attrs.t || '';
      const fMatch = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner);
      const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);

      let value = '';
      if (type === 's' && vMatch) {
        const strIdx = Number.parseInt(vMatch[1].trim(), 10);
        value = Number.isInteger(strIdx) && strIdx >= 0 && strIdx < sharedStrings.length ? sharedStrings[strIdx] : '';
      } else if (type === 'inlineStr') {
        let inlineText = '';
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRegex.exec(inner)) !== null) {
          inlineText += decodeXmlEntities(tMatch[1]);
        }
        value = inlineText;
      } else if (type === 'b' && vMatch) {
        value = vMatch[1].trim() === '1' ? 'TRUE' : 'FALSE';
      } else if (vMatch && vMatch[1].trim() !== '') {
        value = decodeXmlEntities(vMatch[1].trim());
      } else if (fMatch && fMatch[1].trim() !== '') {
        // Uncached formula cell retains literal leading '=' so CSV inspection treats/flags it safely.
        const rawFormula = decodeXmlEntities(fMatch[1].trim());
        value = rawFormula.startsWith('=') ? rawFormula : `=${rawFormula}`;
      }

      rowCells[colIdx] = value;
    }

    if (rowCells.some((c) => c.trim() !== '')) {
      matrix.push(rowCells);
      if (rowCells.length > maxCols) maxCols = rowCells.length;
      if (matrix.length - 1 > MAX_CSV_IMPORT_ROWS) {
        throw new Error(`.xlsx worksheet exceeds ${MAX_CSV_IMPORT_ROWS} row limit per upload.`);
      }
    }
  }

  if (matrix.length === 0 || maxCols === 0) {
    throw new Error('The uploaded .xlsx worksheet contains no tabular data.');
  }

  const headers = Array.from({ length: maxCols }, (_, i) => (matrix[0][i] ?? '').trim());
  const normalizedRows = matrix.map((row, rowIdx) =>
    Array.from({ length: maxCols }, (_, colIdx) => {
      const cell = row[colIdx] ?? '';
      if (rowIdx > 0 && cell) {
        const isoDate = maybeExcelSerialToIsoDate(headers[colIdx] ?? '', cell);
        if (isoDate) return isoDate;
      }
      return serializeCsvCellPreservingRawFormula(cell);
    }),
  );

  return {
    csvText: normalizedRows.map((r) => r.join(',')).join('\n'),
    sheetName,
    rowCount: Math.max(0, matrix.length - 1),
    columnCount: maxCols,
  };
}
