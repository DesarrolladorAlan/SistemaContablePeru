import * as XLSX from 'xlsx';
import {
  CurrencyCode,
  PurchaseDoc,
  SaleDoc,
  SscoEntry,
} from '../types';

export type SireBook = 'RCE' | 'RVIE';

export interface ParsedSireDoc {
  key: string;
  book: SireBook;
  car?: string;
  period: string;
  issueDate: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  docType: string; // '01' | '03' | '07' | '08' | '12' | '14'
  series: string;
  number: string;
  partyDocType: '0' | '1' | '4' | '6' | '7';
  partyDocNumber: string;
  partyName: string;
  taxBase: number;
  igv: number;
  exemptOrNonTaxable: number;
  total: number;
  currency: CurrencyCode;
  exchangeRate: number;
  refDocType?: string;
  refSeries?: string;
  refNumber?: string;
  glosa?: string;
}

export type SireMatchStatus = 'NUEVO' | 'EXISTE' | 'DIFERENCIA';

export interface ReconciledSireRow {
  doc: ParsedSireDoc;
  matchStatus: SireMatchStatus;
  diffAmount: number;
  existingTotal?: number;
  sscoEntry?: SscoEntry;
}

function normHeader(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseNum(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  const s = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!s) return fallback;
  // Handle commas as thousands or decimal separator gracefully
  const normalized =
    s.includes(',') && s.includes('.')
      ? s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '')
      : s.includes(',') && !s.includes('.')
        ? s.replace(',', '.')
        : s;
  const n = Number(normalized);
  return Number.isFinite(n) ? Number(n.toFixed(4)) : fallback;
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function parseDateIso(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1000 && raw < 100000) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000;
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return '';
}

function normalizeDocType(raw: unknown, book: SireBook): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  const code = digits ? digits.padStart(2, '0').slice(-2) : '01';
  if (book === 'RVIE') {
    if (code === '01' || code === '03' || code === '07' || code === '08') return code;
    return '01';
  }
  if (code === '01' || code === '03' || code === '07' || code === '08' || code === '12' || code === '14') {
    return code;
  }
  return '01';
}

function normalizePartyDocType(raw: unknown, docNumber: string): '0' | '1' | '4' | '6' | '7' {
  const c = String(raw ?? '').trim().slice(0, 1);
  if (c === '0' || c === '1' || c === '4' || c === '6' || c === '7') return c;
  const digits = docNumber.replace(/\D/g, '');
  if (digits.length === 11) return '6';
  if (digits.length === 8) return '1';
  return '0';
}

function normalizeCurrency(raw: unknown): CurrencyCode {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'USD' || s === 'US$' || s === 'DOLARES' || s === 'DÓLARES' || s === '2') return 'USD';
  return 'PEN';
}

function normalizeDocNumber(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '1';
  return s.slice(0, 20);
}

function normalizeSeries(raw: unknown, fallback = 'F001'): string {
  const s = String(raw ?? '').trim().toUpperCase();
  return (s || fallback).slice(0, 20);
}

function normalizePartyId(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '00000000';
  return s.slice(0, 15);
}

function normalizePeriod(raw: unknown, issueDate: string, defaultPeriod: string): string {
  const p = String(raw ?? '').replace(/\D/g, '');
  if (p.length === 6) return p;
  if (/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return issueDate.slice(0, 4) + issueDate.slice(5, 7);
  return defaultPeriod;
}

function findHeaderIndex(headers: string[], patterns: Array<(h: string) => boolean>): number {
  for (const pred of patterns) {
    const idx = headers.findIndex(pred);
    if (idx !== -1) return idx;
  }
  return -1;
}

export function buildDuplicateKey(
  partyDocNumber: string,
  docType: string,
  series: string,
  number: string
): string {
  const cleanParty = String(partyDocNumber || '').trim().toUpperCase();
  const cleanType = String(docType || '').replace(/\D/g, '').padStart(2, '0').slice(-2) || '01';
  const cleanSeries = String(series || '').trim().toUpperCase();
  const cleanNum = String(number || '').trim().replace(/^0+/, '') || '0';
  return `${cleanParty}|${cleanType}|${cleanSeries}|${cleanNum}`;
}

export function buildSaleSerialKey(docType: string, series: string, number: string): string {
  const cleanType = String(docType || '').replace(/\D/g, '').padStart(2, '0').slice(-2) || '01';
  const cleanSeries = String(series || '').trim().toUpperCase();
  const cleanNum = String(number || '').trim().replace(/^0+/, '') || '0';
  return `${cleanType}|${cleanSeries}|${cleanNum}`;
}

export function deduplicateParsedDocs(docs: ParsedSireDoc[]): {
  unique: ParsedSireDoc[];
  duplicatesRemoved: number;
} {
  const seen = new Set<string>();
  const unique: ParsedSireDoc[] = [];
  let duplicatesRemoved = 0;
  for (const doc of docs) {
    const key = buildDuplicateKey(doc.partyDocNumber, doc.docType, doc.series, doc.number);
    if (seen.has(key)) {
      duplicatesRemoved++;
      continue;
    }
    seen.add(key);
    unique.push(doc);
  }
  return { unique, duplicatesRemoved };
}

function buildKey(book: SireBook, docType: string, series: string, number: string, partyDocNumber: string): string {
  if (book === 'RCE') {
    return buildDuplicateKey(partyDocNumber, docType, series, number);
  }
  return buildDuplicateKey(partyDocNumber, docType, series, number);
}

function parseRowsFromMatrix(
  matrix: unknown[][],
  book: SireBook,
  defaultPeriod: string
): ParsedSireDoc[] {
  if (!matrix || matrix.length === 0) return [];

  // Detect header row (within first 5 rows)
  let headerIdx = -1;
  let headers: string[] = [];
  const scan = Math.min(5, matrix.length);
  for (let i = 0; i < scan; i++) {
    const norm = (matrix[i] || []).map(normHeader);
    const hasFecha = norm.some((h) => h.includes('fecha') && (h.includes('emision') || h.includes('comp')));
    const hasTipo = norm.some((h) => h.includes('tipo cp') || h.includes('tipo comp') || h.includes('tipo_comprobante'));
    const hasSerie = norm.some((h) => h.includes('serie'));
    if ((hasFecha && hasSerie) || (hasTipo && hasSerie)) {
      headerIdx = i;
      headers = norm;
      break;
    }
  }

  const useHeaders = headerIdx !== -1;
  const startRow = useHeaders ? headerIdx + 1 : 0;

  // Map column indexes either by header name or official SUNAT SIRE positional specs
  // RVIE v30 (Ventas):
  //   [0] RUC, [1] Razón Social, [2] Periodo, [3] CAR, [4] FecEmision, [5] FecVcto, [6] TipoCP,
  //   [7] Serie, [8] NroInicial, [9] NroFinal, [10] TipoDocCli, [11] NroDocCli, [12] RazonCli,
  //   [13] Exportacion, [14] BI Gravada, [15] Dscto BI, [16] IGV, [17] Dscto IGV, [18] Exonerado,
  //   [19] Inafecto, [20] ISC, [21] BI IVAP, [22] IVAP, [23] ICBPER, [24] Otros, [25] Total,
  //   [26] Moneda, [27] TC, [28] FecMod, [29] TipoMod, [30] SerieMod, [31] NroMod
  // RCE v22 (Compras):
  //   [0] RUC, [1] Razón Social, [2] Periodo, [3] CAR, [4] FecEmision, [5] FecVcto, [6] TipoCP,
  //   [7] Serie, [8] AñoDUA, [9] NroCP, [10] NroFinal, [11] TipoDocProv, [12] NroDocProv, [13] RazonProv,
  //   [14] BI DG, [15] IGV DG, [16] BI DGNG, [17] IGV DGNG, [18] BI DNG, [19] IGV DNG,
  //   [20] ValorAdqNG, [21] ISC, [22] ICBPER, [23] Otros, [24] Total, [25] Moneda, [26] TC,
  //   [27] FecMod, [28] TipoMod, [29] SerieMod, [30] CodDAM, [31] NroMod
  const col = useHeaders
    ? {
        period: findHeaderIndex(headers, [(h) => h === 'periodo' || h === 'per tributario']),
        car: findHeaderIndex(headers, [(h) => h.includes('car sunat') || h === 'car']),
        issueDate: findHeaderIndex(headers, [
          (h) => h.includes('fecha') && h.includes('emision'),
          (h) => h === 'fecha_emision' || h === 'fec emision',
        ]),
        dueDate: findHeaderIndex(headers, [
          (h) => h.includes('fecha') && (h.includes('vcto') || h.includes('venc') || h.includes('pago')),
        ]),
        docType: findHeaderIndex(headers, [
          (h) => h === 'tipo cp doc' || h === 'tipo cp' || h.includes('tipo comprobante') || h === 'tipo_comprobante',
          (h) => h.startsWith('tipo cp'),
        ]),
        series: findHeaderIndex(headers, [
          (h) => h.includes('serie del cdp') || h === 'serie',
          (h) => h.startsWith('serie') && !h.includes('mod'),
        ]),
        number: findHeaderIndex(headers, [
          (h) => h.includes('nro cp o doc') || h.includes('nro inicial') || h === 'nro cp' || h === 'numero',
          (h) => (h.includes('nro') || h.includes('numero')) && !h.includes('final') && !h.includes('doc') && !h.includes('mod'),
        ]),
        partyDocType: findHeaderIndex(headers, [
          (h) => h.includes('tipo doc identidad'),
          (h) => h.includes('tipo doc') && (h.includes('cliente') || h.includes('proveedor')),
        ]),
        partyDocNumber: findHeaderIndex(headers, [
          (h) => h.includes('nro doc identidad'),
          (h) => h.includes('ruc proveedor') || h.includes('ruc cliente') || h === 'ruc',
        ]),
        partyName: findHeaderIndex(headers, [
          (h) => h.includes('apellidos nombres') || h.includes('razon social') && !headers.slice(0, 2).includes(h),
          (h) => h.includes('razon social') || h.includes('denominacion') || h.includes('cliente') || h.includes('proveedor'),
        ]),
        // RVIE amounts
        biExport: findHeaderIndex(headers, [(h) => h.includes('exportacion')]),
        biGravada: findHeaderIndex(headers, [
          (h) => h === 'bi gravada' || h === 'bi gravado dg' || h === 'base',
          (h) => h.includes('bi gravad') && !h.includes('dgng') && !h.includes('dng'),
        ]),
        dsctoBi: findHeaderIndex(headers, [(h) => h.includes('dscto bi')]),
        igv: findHeaderIndex(headers, [
          (h) => h === 'igv ipm' || h === 'igv ipm dg' || h === 'igv',
          (h) => h.startsWith('igv') && !h.includes('dgng') && !h.includes('dng'),
        ]),
        dsctoIgv: findHeaderIndex(headers, [(h) => h.includes('dscto igv')]),
        exonerado: findHeaderIndex(headers, [(h) => h.includes('exonerado')]),
        inafecto: findHeaderIndex(headers, [(h) => h.includes('inafecto') || h.includes('valor adq ng') || h.includes('no gravado')]),
        // RCE extra BI/IGV buckets
        biDgng: findHeaderIndex(headers, [(h) => h.includes('bi gravado dgng')]),
        igvDgng: findHeaderIndex(headers, [(h) => h.includes('igv ipm dgng')]),
        biDng: findHeaderIndex(headers, [(h) => h.includes('bi gravado dng')]),
        igvDng: findHeaderIndex(headers, [(h) => h.includes('igv ipm dng')]),
        total: findHeaderIndex(headers, [
          (h) => h === 'total cp' || h === 'total',
          (h) => h.includes('total') && !h.includes('tributos'),
        ]),
        currency: findHeaderIndex(headers, [(h) => h.includes('moneda')]),
        exchangeRate: findHeaderIndex(headers, [(h) => h.includes('tipo de cambio') || h === 'tc' || h.includes('tipo cambio')]),
        refDocType: findHeaderIndex(headers, [(h) => h.includes('tipo cp mod')]),
        refSeries: findHeaderIndex(headers, [(h) => h.includes('serie cp mod')]),
        refNumber: findHeaderIndex(headers, [(h) => h.includes('nro cp mod')]),
      }
    : book === 'RVIE'
      ? {
          period: 2,
          car: 3,
          issueDate: 4,
          dueDate: 5,
          docType: 6,
          series: 7,
          number: 8,
          partyDocType: 10,
          partyDocNumber: 11,
          partyName: 12,
          biExport: 13,
          biGravada: 14,
          dsctoBi: 15,
          igv: 16,
          dsctoIgv: 17,
          exonerado: 18,
          inafecto: 19,
          biDgng: -1,
          igvDgng: -1,
          biDng: -1,
          igvDng: -1,
          total: 25,
          currency: 26,
          exchangeRate: 27,
          refDocType: 29,
          refSeries: 30,
          refNumber: 31,
        }
      : {
          period: 2,
          car: 3,
          issueDate: 4,
          dueDate: 5,
          docType: 6,
          series: 7,
          number: 9,
          partyDocType: 11,
          partyDocNumber: 12,
          partyName: 13,
          biExport: -1,
          biGravada: 14,
          dsctoBi: -1,
          igv: 15,
          dsctoIgv: -1,
          exonerado: -1,
          inafecto: 20,
          biDgng: 16,
          igvDgng: 17,
          biDng: 18,
          igvDng: 19,
          total: 24,
          currency: 25,
          exchangeRate: 26,
          refDocType: 28,
          refSeries: 29,
          refNumber: 31,
        };

  // Fix ambiguity when both taxpayer "Razon Social" (col 1) and counterparty "Razon Social" (col 12/13) exist
  if (useHeaders) {
    const rSocIdxs = headers
      .map((h, idx) => (h.includes('razon social') || h.includes('apellidos nombres') || h.includes('denominacion') ? idx : -1))
      .filter((idx) => idx !== -1);
    if (rSocIdxs.length >= 2) {
      col.partyName = rSocIdxs[rSocIdxs.length - 1];
    }
  }

  const parsed: ParsedSireDoc[] = [];
  const seenKeys = new Set<string>();

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    if (!Array.isArray(row) || row.length < 4) continue;

    // Skip single-cell footer/blank lines
    const nonEmptyCount = row.filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmptyCount < 4) continue;

    const get = (idx: number) => (idx >= 0 && idx < row.length ? row[idx] : '');

    // If positional fallback runs on a simplified CSV/Excel (<= 12 columns), don't crash
    const issueDate = parseDateIso(get(col.issueDate));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) continue;

    const docType = normalizeDocType(get(col.docType), book);
    const series = normalizeSeries(get(col.series), docType === '03' ? 'B001' : 'F001');
    const number = normalizeDocNumber(get(col.number));
    const partyDocNumber = normalizePartyId(get(col.partyDocNumber));
    const partyDocType = normalizePartyDocType(get(col.partyDocType), partyDocNumber);
    const partyNameRaw = String(get(col.partyName) ?? '').replace(/\s+/g, ' ').trim();
    const partyName = (partyNameRaw || (book === 'RVIE' ? 'CLIENTE VARIOS' : 'PROVEEDOR')).slice(0, 150);

    const biBase =
      parseNum(get(col.biGravada)) +
      (col.dsctoBi !== -1 ? parseNum(get(col.dsctoBi)) : 0) +
      (col.biDgng !== -1 ? parseNum(get(col.biDgng)) : 0) +
      (col.biDng !== -1 ? parseNum(get(col.biDng)) : 0);

    const igvVal =
      parseNum(get(col.igv)) +
      (col.dsctoIgv !== -1 ? parseNum(get(col.dsctoIgv)) : 0) +
      (col.igvDgng !== -1 ? parseNum(get(col.igvDgng)) : 0) +
      (col.igvDng !== -1 ? parseNum(get(col.igvDng)) : 0);

    const exemptOrNonTaxable =
      (col.biExport !== -1 ? parseNum(get(col.biExport)) : 0) +
      (col.exonerado !== -1 ? parseNum(get(col.exonerado)) : 0) +
      (col.inafecto !== -1 ? parseNum(get(col.inafecto)) : 0);

    const totalRaw = parseNum(get(col.total));
    const computedTotal = round2(biBase + igvVal + exemptOrNonTaxable);
    const total = totalRaw !== 0 ? round2(totalRaw) : computedTotal;

    const currency = normalizeCurrency(get(col.currency));
    const tcRaw = parseNum(get(col.exchangeRate), 1);
    const exchangeRate = tcRaw > 0 ? Number(tcRaw.toFixed(4)) : 1;

    const period = normalizePeriod(get(col.period), issueDate, defaultPeriod);
    const dueDateRaw = parseDateIso(get(col.dueDate));
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDateRaw) ? dueDateRaw : undefined;
    const car = String(get(col.car) ?? '').trim() || undefined;

    const refDocType = String(get(col.refDocType) ?? '').trim().slice(0, 2) || undefined;
    const refSeries = String(get(col.refSeries) ?? '').trim().slice(0, 20) || undefined;
    const refNumber = String(get(col.refNumber) ?? '').trim().slice(0, 20) || undefined;

    const key = buildKey(book, docType, series, number, partyDocNumber);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    parsed.push({
      key,
      book,
      car,
      period,
      issueDate,
      dueDate,
      docType,
      series,
      number,
      partyDocType,
      partyDocNumber,
      partyName,
      taxBase: round2(biBase),
      igv: round2(igvVal),
      exemptOrNonTaxable: round2(exemptOrNonTaxable),
      total,
      currency,
      exchangeRate,
      refDocType,
      refSeries,
      refNumber,
      glosa: car ? `Importado SIRE ${book} · CAR ${car.slice(0, 32)}` : `Importado SIRE ${book}`,
    });
  }

  return parsed;
}

export function parseSireText(
  text: string,
  book: SireBook,
  defaultPeriod: string
): ParsedSireDoc[] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  // Detect delimiter (SUNAT SIRE uses "|", fall back to ";" or ",")
  const sample = lines[0];
  const pipeCount = (sample.match(/\|/g) || []).length;
  const semiCount = (sample.match(/;/g) || []).length;
  const commaCount = (sample.match(/,/g) || []).length;
  const delim = pipeCount >= 4 ? '|' : semiCount >= 4 ? ';' : commaCount >= 4 ? ',' : '|';

  const matrix = lines.map((line) => line.split(delim).map((cell) => cell.trim()));
  return parseRowsFromMatrix(matrix, book, defaultPeriod);
}

export async function parseSireExcelOrCsv(
  file: File,
  book: SireBook,
  defaultPeriod: string
): Promise<ParsedSireDoc[]> {
  if (/\.(txt|tsv|dat)$/i.test(file.name)) {
    const text = await file.text();
    return parseSireText(text, book, defaultPeriod);
  }
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    defval: '',
  });
  // Some CSVs read via XLSX keep pipe-delimited text in column 0
  if (
    matrix.length > 0 &&
    matrix[0].length === 1 &&
    String(matrix[0][0] ?? '').includes('|')
  ) {
    const text = matrix.map((r) => String(r[0] ?? '')).join('\n');
    return parseSireText(text, book, defaultPeriod);
  }
  return parseRowsFromMatrix(matrix, book, defaultPeriod);
}

export function reconcileSireWithSales(
  docs: ParsedSireDoc[],
  existingSales: SaleDoc[]
): ReconciledSireRow[] {
  const byPartyKey = new Map<string, SaleDoc>();
  const bySerialKey = new Map<string, SaleDoc>();
  for (const s of existingSales) {
    byPartyKey.set(buildDuplicateKey(s.customerDocNumber, s.docType, s.series, s.number), s);
    bySerialKey.set(buildSaleSerialKey(s.docType, s.series, s.number), s);
  }
  return docs.map((doc) => {
    const match =
      byPartyKey.get(buildDuplicateKey(doc.partyDocNumber, doc.docType, doc.series, doc.number)) ||
      bySerialKey.get(buildSaleSerialKey(doc.docType, doc.series, doc.number));
    if (!match) {
      return { doc, matchStatus: 'NUEVO', diffAmount: doc.total };
    }
    const diff = round2(doc.total - match.total);
    return {
      doc,
      matchStatus: Math.abs(diff) <= 0.01 ? 'EXISTE' : 'DIFERENCIA',
      diffAmount: diff,
      existingTotal: match.total,
    };
  });
}

export function reconcileSireWithPurchases(
  docs: ParsedSireDoc[],
  existingPurchases: PurchaseDoc[],
  sscoEntries: SscoEntry[]
): ReconciledSireRow[] {
  const byKey = new Map<string, PurchaseDoc>();
  for (const p of existingPurchases) {
    byKey.set(buildDuplicateKey(p.supplierRuc, p.docType, p.series, p.number), p);
  }
  const sscoByRuc = new Map<string, SscoEntry>();
  for (const entry of sscoEntries) {
    sscoByRuc.set(entry.ruc.trim(), entry);
  }
  return docs.map((doc) => {
    const match = byKey.get(buildDuplicateKey(doc.partyDocNumber, doc.docType, doc.series, doc.number));
    const sscoEntry = sscoByRuc.get(doc.partyDocNumber.trim());
    if (!match) {
      return { doc, matchStatus: 'NUEVO', diffAmount: doc.total, sscoEntry };
    }
    const diff = round2(doc.total - match.total);
    return {
      doc,
      matchStatus: Math.abs(diff) <= 0.01 ? 'EXISTE' : 'DIFERENCIA',
      diffAmount: diff,
      existingTotal: match.total,
      sscoEntry,
    };
  });
}

export function buildSalePayloadFromSire(
  rows: ReconciledSireRow[],
  period: string,
  existingCount: number
): Array<Omit<SaleDoc, 'id' | 'ownerId' | 'createdAt'>> {
  return rows.map((row, idx) => {
    const d = row.doc;
    const seq = String(existingCount + idx + 1).padStart(4, '0');
    const docType = (['01', '03', '07', '08'].includes(d.docType) ? d.docType : '01') as SaleDoc['docType'];
    const payload: Omit<SaleDoc, 'id' | 'ownerId' | 'createdAt'> = {
      period,
      correlative: `RV-${period}-${seq}`,
      issueDate: d.issueDate,
      ...(d.dueDate ? { dueDate: d.dueDate } : {}),
      docType,
      series: d.series,
      number: d.number,
      customerDocType: d.partyDocType,
      customerDocNumber: d.partyDocNumber,
      customerName: d.partyName,
      taxBase: d.taxBase,
      igv: d.igv,
      exemptAmount: d.exemptOrNonTaxable,
      total: d.total,
      currency: d.currency,
      exchangeRate: d.exchangeRate > 0 ? d.exchangeRate : 1,
      status: '1',
      igvAffectation: d.taxBase !== 0 ? 'GRAVADO' : 'EXONERADO',
      paymentCondition: 'CONTADO',
      ...(d.refDocType ? { refDocType: d.refDocType } : {}),
      ...(d.refSeries ? { refSeries: d.refSeries } : {}),
      ...(d.refNumber ? { refNumber: d.refNumber } : {}),
      ...(d.glosa ? { glosa: d.glosa.slice(0, 200) } : {}),
      cdrAccepted: true,
    };
    return payload;
  });
}

export function buildPurchasePayloadFromSire(
  rows: ReconciledSireRow[],
  period: string,
  existingCount: number
): Array<Omit<PurchaseDoc, 'id' | 'ownerId' | 'createdAt'>> {
  return rows.map((row, idx) => {
    const d = row.doc;
    const seq = String(existingCount + idx + 1).padStart(4, '0');
    const docType = (['01', '03', '07', '08', '12', '14'].includes(d.docType)
      ? d.docType
      : '01') as PurchaseDoc['docType'];
    const isSsco = Boolean(row.sscoEntry);
    const payload: Omit<PurchaseDoc, 'id' | 'ownerId' | 'createdAt'> = {
      period,
      correlative: `RC-${period}-${seq}`,
      issueDate: d.issueDate,
      ...(d.dueDate ? { dueDate: d.dueDate } : {}),
      docType,
      series: d.series,
      number: d.number,
      supplierDocType: d.partyDocType,
      supplierRuc: d.partyDocNumber,
      supplierName: d.partyName,
      taxBase: d.taxBase,
      igv: d.igv,
      nonTaxable: d.exemptOrNonTaxable,
      total: d.total,
      currency: d.currency,
      exchangeRate: d.exchangeRate > 0 ? d.exchangeRate : 1,
      status: '1',
      sscoFlagged: isSsco,
      creditFiscalValid: !isSsco,
      ...(isSsco && row.sscoEntry
        ? {
            sscoNote: `Incluido en Padrón SSCO (${row.sscoEntry.resolutionNumber})`.slice(0, 240),
          }
        : {}),
      includedInRce: true,
      igvAffectation: d.taxBase !== 0 ? 'GRAVADO' : 'NO_GRAVADO',
      paymentCondition: 'CONTADO',
      ...(d.glosa ? { glosa: d.glosa.slice(0, 200) } : {}),
    };
    return payload;
  });
}
