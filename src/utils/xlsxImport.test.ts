import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { inspectCsvImportTable, MAX_CSV_IMPORT_ROWS } from './revenueLogic.ts';
import { MAX_XLSX_IMPORT_BYTES, parseXlsxBufferToCsv } from './xlsxImport.ts';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildMinimalZip(files: Array<{ name: string; content: string; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const raw = Buffer.from(file.content, 'utf8');
    const nameBuf = Buffer.from(file.name, 'utf8');
    const useDeflate = file.deflate !== false;
    const payload = useDeflate ? deflateRawSync(raw) : raw;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(raw);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(localHeader, 30);

    const cdHeader = Buffer.alloc(46 + nameBuf.length);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(method, 10);
    cdHeader.writeUInt32LE(checksum, 16);
    cdHeader.writeUInt32LE(payload.length, 20);
    cdHeader.writeUInt32LE(raw.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(cdHeader, 46);

    localParts.push(localHeader, payload);
    cdParts.push(cdHeader);
    offset += localHeader.length + payload.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('parseXlsxBufferToCsv extracts sharedStrings, aligned sparse cells, Excel serial dates, and preserves formula prefixes for inspection', () => {
  const xlsx = buildMinimalZip([
    {
      name: 'xl/workbook.xml',
      content: '<workbook><sheets><sheet name="Leads Import" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    },
    {
      name: 'xl/sharedStrings.xml',
      content:
        '<sst><si><t>student</t></si><si><t>guardian</t></si><si><t>phone</t></si><si><t>class</t></si><si><t>total</t></si><si><t>paid</t></si><si><t>due_date</t></si><si><t>Aarav &amp; Co</t></si><si><t>Sunita Rao</t></si><si><t>Class 10-A</t></si></sst>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      content: [
        '<worksheet><sheetData>',
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c><c r="G1" t="s"><v>6</v></c></row>',
        '<row r="2"><c r="A2" t="s"><v>7</v></c><c r="B2" t="s"><v>8</v></c><c r="C2" t="inlineStr"><is><t>+91 9876543210</t></is></c><c r="D2" t="s"><v>9</v></c><c r="E2"><v>50000</v></c><c r="F2"><v>20000</v></c><c r="G2"><v>46367</v></c></row>',
        '<row r="3"><c r="A3" t="inlineStr"><is><t>=CMD("calc")</t></is></c><c r="B3" t="inlineStr"><is><t>Meera</t></is></c><c r="C3" t="inlineStr"><is><t>09811122334</t></is></c><c r="D3" t="s"><v>9</v></c><c r="E3"><v>40000</v></c><c r="F3"><v>0</v></c><c r="G3" t="inlineStr"><is><t>2026-12-30</t></is></c></row>',
        '</sheetData></worksheet>',
      ].join(''),
    },
  ]);

  const parsed = parseXlsxBufferToCsv(xlsx);
  assert.equal(parsed.sheetName, 'Leads Import');
  assert.equal(parsed.rowCount, 2);
  assert.equal(parsed.columnCount, 7);

  const inspection = inspectCsvImportTable(parsed.csvText, [], 50000, 'fees');
  assert.equal(inspection.invalidRows.length, 0);
  assert.equal(inspection.validRows.length, 2);
  assert.equal(inspection.validRows[0].student, 'Aarav & Co');
  assert.equal(inspection.validRows[0].due_date, '2026-12-11');
  assert.equal(inspection.formulaInjectionCells, 1);
});

test('parseXlsxBufferToCsv rejects oversized files, >500 rows, and non-zip payloads', () => {
  assert.throws(() => parseXlsxBufferToCsv(Buffer.from('not-a-zip')), /Invalid .xlsx archive header/);
  assert.throws(() => parseXlsxBufferToCsv(Buffer.alloc(MAX_XLSX_IMPORT_BYTES + 1)), /exceeds 2 MB/);

  const tooManyRows = ['<row r="1"><c r="A1" t="inlineStr"><is><t>student</t></is></c></row>'];
  for (let i = 2; i <= MAX_CSV_IMPORT_ROWS + 3; i++) {
    tooManyRows.push(`<row r="${i}"><c r="A${i}" t="inlineStr"><is><t>S${i}</t></is></c></row>`);
  }
  const bigXlsx = buildMinimalZip([
    {
      name: 'xl/worksheets/sheet1.xml',
      content: `<worksheet><sheetData>${tooManyRows.join('')}</sheetData></worksheet>`,
    },
  ]);
  assert.throws(() => parseXlsxBufferToCsv(bigXlsx), /exceeds 500 row limit/);
});

test('HTTP POST /api/imports/parse-xlsx and GET /api/admin/telemetry enforce validation, MFA, and trace headers', async () => {
  const { createApp } = await import('../server/app.ts');
  const { TenantDataStore } = await import('./tenantEngine.ts');
  const http = await import('node:http');

  const app = createApp({
    store: new TenantDataStore(),
    verifyToken: async (token: string) => ({
      userId: token === 'admin-mfa' ? 'uid-admin' : 'uid-staff',
      email: token === 'admin-mfa' ? 'admin@eduyield.in' : 'staff@inst.in',
      emailVerified: true,
      mfaVerified: token === 'admin-mfa',
    }),
    superAdminUserIds: ['uid-admin'],
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const sampleXlsx = buildMinimalZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: [
          '<worksheet><sheetData>',
          '<row r="1"><c r="A1" t="inlineStr"><is><t>student</t></is></c><c r="B1" t="inlineStr"><is><t>guardian</t></is></c><c r="C1" t="inlineStr"><is><t>phone</t></is></c></row>',
          '<row r="2"><c r="A2" t="inlineStr"><is><t>Kavya Nair</t></is></c><c r="B2" t="inlineStr"><is><t>Meera Nair</t></is></c><c r="C2" t="inlineStr"><is><t>9876543210</t></is></c></row>',
          '</sheetData></worksheet>',
        ].join(''),
      },
    ]);

    const okRes = await fetch(`${base}/api/imports/parse-xlsx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      body: new Uint8Array(sampleXlsx),
    });
    assert.equal(okRes.status, 200);
    assert.ok(okRes.headers.get('x-request-id'));
    assert.ok(okRes.headers.get('traceparent'));
    const body = (await okRes.json()) as { csvText: string; rowCount: number };
    assert.equal(body.rowCount, 1);
    assert.match(body.csvText, /Kavya Nair,Meera Nair,9876543210/);

    const badRes = await fetch(`${base}/api/imports/parse-xlsx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      body: new Uint8Array(Buffer.from('corrupt-bytes')),
    });
    assert.equal(badRes.status, 400);

    const deniedTel = await fetch(`${base}/api/admin/telemetry`, {
      headers: { Authorization: 'Bearer staff' },
    });
    assert.equal(deniedTel.status, 403);

    const adminTel = await fetch(`${base}/api/admin/telemetry`, {
      headers: { Authorization: 'Bearer admin-mfa' },
    });
    assert.equal(adminTel.status, 200);
    const telJson = (await adminTel.json()) as { telemetry: { totalRequests: number; sentryConfigured: boolean } };
    assert.ok(telJson.telemetry.totalRequests >= 2);
    assert.equal(telJson.telemetry.sentryConfigured, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
