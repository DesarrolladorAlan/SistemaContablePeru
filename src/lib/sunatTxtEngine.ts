import {
  BookKey,
  CashBankMovement,
  InventoryItem,
  InventoryMovement,
  JournalEntry,
  LedgerRow,
  NonResidentPurchase,
  PurchaseDoc,
  SaleDoc,
  Taxpayer,
} from '../types';
import { buildKardex } from './inventoryEngine';
import {
  buildSunatFileName,
  fmtAmount,
  fmtExchangeRate,
  isPeriodInSire,
  isValidIsoDate,
  sanitizeSunatField,
  toSunatDate,
} from './validators';

export interface GeneratedTxtResult {
  bookKey: BookKey;
  bookLabel: string;
  bookCode: string;
  regime: 'PLE' | 'SIRE';
  fileName: string;
  baseName: string;
  baseNameLength: number;
  rowCount: number;
  lines: string[];
  content: string;
  blockedBySireRule: boolean;
  validationErrors: string[];
  validationWarnings: string[];
}

/**
 * Calcula filas del Libro Mayor (6.1 - 060100) a partir del Libro Diario del contribuyente.
 */
export function buildLedgerFromJournal(
  entries: JournalEntry[],
  period: string
): LedgerRow[] {
  const map = new Map<string, LedgerRow>();

  for (const row of entries) {
    if (!map.has(row.accountCode)) {
      map.set(row.accountCode, {
        accountCode: row.accountCode,
        accountName: row.accountName,
        openingDebit: 0,
        openingCredit: 0,
        periodDebit: 0,
        periodCredit: 0,
        closingDebit: 0,
        closingCredit: 0,
      });
    }
    const acc = map.get(row.accountCode)!;
    if (row.period < period) {
      acc.openingDebit += row.debit;
      acc.openingCredit += row.credit;
    } else if (row.period === period) {
      acc.periodDebit += row.debit;
      acc.periodCredit += row.credit;
    }
  }

  const rows = Array.from(map.values()).sort((a, b) =>
    a.accountCode.localeCompare(b.accountCode)
  );
  for (const r of rows) {
    const net =
      r.openingDebit - r.openingCredit + r.periodDebit - r.periodCredit;
    if (net >= 0) {
      r.closingDebit = Number(net.toFixed(2));
      r.closingCredit = 0;
    } else {
      r.closingDebit = 0;
      r.closingCredit = Number(Math.abs(net).toFixed(2));
    }
  }
  return rows;
}

/**
 * Genera el archivo TXT de Ventas (RVIE SIRE 140400 o PLE histórico 140100).
 */
export function generateSalesTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  requestedMode: 'AUTO' | 'PLE_LEGACY' | 'SIRE';
}): GeneratedTxtResult {
  const { taxpayer, period, requestedMode } = params;
  const rows = params.sales.filter((s) => s.period === period);
  const inSire = isPeriodInSire(taxpayer.sireEnabled, taxpayer.sireStartDate, period);

  // Regla crítica SUNAT: Prohibir emisión de PLE 140100 si el contribuyente ya está en SIRE
  if (requestedMode === 'PLE_LEGACY' && inSire) {
    const nameInfo = buildSunatFileName({
      ruc: taxpayer.ruc,
      period,
      bookCode: '140100',
      hasContent: rows.length > 0,
      currency: taxpayer.currency,
    });
    return {
      bookKey: 'RVIE',
      bookLabel: 'Registro de Ventas (PLE 140100)',
      bookCode: '140100',
      regime: 'PLE',
      fileName: nameInfo.fullName,
      baseName: nameInfo.baseName,
      baseNameLength: nameInfo.baseName.length,
      rowCount: 0,
      lines: [],
      content: '',
      blockedBySireRule: true,
      validationErrors: [
        `Bloqueado por normativa SIRE: el RUC ${taxpayer.ruc} se encuentra incorporado al SIRE desde ${taxpayer.sireStartDate || 'inicio de vigencia'}. No se permite emitir código PLE 140100 para evitar duplicidad con RVIE (140400).`,
      ],
      validationWarnings: [],
    };
  }

  const useSire = requestedMode === 'SIRE' || (requestedMode === 'AUTO' && inSire);
  const bookCode = useSire ? '140400' : '140100';
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const lines: string[] = [];

  rows.forEach((s, idx) => {
    const label = `Fila ${idx + 1} (${s.series}-${s.number})`;
    if (!isValidIsoDate(s.issueDate)) validationErrors.push(`${label}: fecha de emisión inválida.`);
    if (!s.customerDocNumber) validationErrors.push(`${label}: falta documento del cliente.`);
    if (s.customerDocType === '6' && s.customerDocNumber.length !== 11) {
      validationWarnings.push(`${label}: RUC cliente no tiene 11 dígitos.`);
    }

    const sanitizedName = sanitizeSunatField(s.customerName, 100);
    const car = `${taxpayer.ruc}${s.docType}${s.series.padStart(4, '0')}${s.number.padStart(10, '0')}`;

    if (useSire) {
      // Estructura simplificada compatible con SIRE RVIE (Anexo 2 / R.S. 112-2021/SUNAT)
      lines.push(
        [
          taxpayer.ruc,
          sanitizeSunatField(taxpayer.businessName, 100),
          period,
          car,
          toSunatDate(s.issueDate),
          toSunatDate(s.dueDate),
          s.docType,
          sanitizeSunatField(s.series, 20),
          sanitizeSunatField(s.number, 20),
          '',
          s.customerDocType,
          sanitizeSunatField(s.customerDocNumber, 15),
          sanitizedName,
          '0.00',
          fmtAmount(s.taxBase),
          '0.00',
          fmtAmount(s.igv),
          '0.00',
          fmtAmount(s.exemptAmount),
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          fmtAmount(s.total),
          s.currency,
          fmtExchangeRate(s.exchangeRate),
          '',
          s.refDocType || '',
          sanitizeSunatField(s.refSeries, 20),
          sanitizeSunatField(s.refNumber, 20),
          '',
        ].join('|') + '|'
      );
    } else {
      // Estructura PLE 14.1 (140100) - R.S. 286-2009/SUNAT
      lines.push(
        [
          `${period}00`,
          sanitizeSunatField(s.correlative, 40),
          `M${String(idx + 1).padStart(4, '0')}`,
          toSunatDate(s.issueDate),
          toSunatDate(s.dueDate),
          s.docType,
          sanitizeSunatField(s.series, 20),
          sanitizeSunatField(s.number, 20),
          '',
          s.customerDocType,
          sanitizeSunatField(s.customerDocNumber, 15),
          sanitizedName,
          '0.00',
          fmtAmount(s.taxBase),
          '0.00',
          fmtAmount(s.igv),
          '0.00',
          fmtAmount(s.exemptAmount),
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          fmtAmount(s.total),
          s.currency,
          fmtExchangeRate(s.exchangeRate),
          '',
          s.refDocType || '',
          sanitizeSunatField(s.refSeries, 20),
          sanitizeSunatField(s.refNumber, 20),
          s.status,
        ].join('|') + '|'
      );
    }
  });

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode,
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'RVIE',
    bookLabel: useSire
      ? 'Registro de Ventas e Ingresos (SIRE RVIE)'
      : 'Registro de Ventas e Ingresos (PLE 140100)',
    bookCode,
    regime: useSire ? 'SIRE' : 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Genera el archivo TXT de Compras (RCE SIRE 080400 o PLE histórico 080100).
 */
export function generatePurchasesTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  purchases: PurchaseDoc[];
  requestedMode: 'AUTO' | 'PLE_LEGACY' | 'SIRE';
}): GeneratedTxtResult {
  const { taxpayer, period, requestedMode } = params;
  const rows = params.purchases.filter((p) => p.period === period && p.includedInRce);
  const inSire = isPeriodInSire(taxpayer.sireEnabled, taxpayer.sireStartDate, period);

  // Regla crítica SUNAT: Prohibir emisión de PLE 080100 si el contribuyente ya está en SIRE
  if (requestedMode === 'PLE_LEGACY' && inSire) {
    const nameInfo = buildSunatFileName({
      ruc: taxpayer.ruc,
      period,
      bookCode: '080100',
      hasContent: rows.length > 0,
      currency: taxpayer.currency,
    });
    return {
      bookKey: 'RCE',
      bookLabel: 'Registro de Compras (PLE 080100)',
      bookCode: '080100',
      regime: 'PLE',
      fileName: nameInfo.fullName,
      baseName: nameInfo.baseName,
      baseNameLength: nameInfo.baseName.length,
      rowCount: 0,
      lines: [],
      content: '',
      blockedBySireRule: true,
      validationErrors: [
        `Bloqueado por normativa SIRE: el RUC ${taxpayer.ruc} se encuentra incorporado al SIRE desde ${taxpayer.sireStartDate || 'inicio de vigencia'}. No se permite emitir código PLE 080100 para evitar duplicidad con RCE (080400).`,
      ],
      validationWarnings: [],
    };
  }

  const useSire = requestedMode === 'SIRE' || (requestedMode === 'AUTO' && inSire);
  const bookCode = useSire ? '080400' : '080100';
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const lines: string[] = [];

  rows.forEach((p, idx) => {
    const label = `Fila ${idx + 1} (${p.series}-${p.number})`;
    if (!isValidIsoDate(p.issueDate)) validationErrors.push(`${label}: fecha inválida.`);
    if (!p.supplierRuc) validationErrors.push(`${label}: falta RUC del proveedor.`);
    if (p.sscoFlagged) {
      validationWarnings.push(
        `${label}: proveedor ${p.supplierRuc} figura en Padrón SSCO (marcado sin derecho a crédito fiscal).`
      );
    }

    const sanitizedName = sanitizeSunatField(p.supplierName, 100);
    const car = `${p.supplierRuc}${p.docType}${p.series.padStart(4, '0')}${p.number.padStart(10, '0')}`;
    const validBase = p.creditFiscalValid ? p.taxBase : 0;
    const validIgv = p.creditFiscalValid ? p.igv : 0;
    const nonCredit = p.creditFiscalValid ? p.nonTaxable : p.nonTaxable + p.taxBase + p.igv;

    if (useSire) {
      // Estructura SIRE RCE (Anexo 8 / R.S. 040-2022/SUNAT)
      lines.push(
        [
          taxpayer.ruc,
          sanitizeSunatField(taxpayer.businessName, 100),
          period,
          car,
          toSunatDate(p.issueDate),
          toSunatDate(p.dueDate),
          p.docType,
          sanitizeSunatField(p.series, 20),
          '',
          sanitizeSunatField(p.number, 20),
          '',
          p.supplierDocType,
          sanitizeSunatField(p.supplierRuc, 15),
          sanitizedName,
          fmtAmount(validBase),
          fmtAmount(validIgv),
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          fmtAmount(nonCredit),
          '0.00',
          '0.00',
          '0.00',
          fmtAmount(p.total),
          p.currency,
          fmtExchangeRate(p.exchangeRate),
          '',
          '',
          '',
          '',
          p.sscoFlagged ? 'SSCO' : '',
        ].join('|') + '|'
      );
    } else {
      // Estructura PLE 8.1 (080100) - R.S. 286-2009/SUNAT
      lines.push(
        [
          `${period}00`,
          sanitizeSunatField(p.correlative, 40),
          `M${String(idx + 1).padStart(4, '0')}`,
          toSunatDate(p.issueDate),
          toSunatDate(p.dueDate),
          p.docType,
          sanitizeSunatField(p.series, 20),
          '',
          sanitizeSunatField(p.number, 20),
          '',
          p.supplierDocType,
          sanitizeSunatField(p.supplierRuc, 15),
          sanitizedName,
          fmtAmount(validBase),
          fmtAmount(validIgv),
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          fmtAmount(nonCredit),
          '0.00',
          '0.00',
          fmtAmount(p.total),
          p.currency,
          fmtExchangeRate(p.exchangeRate),
          '',
          '',
          '',
          '',
          '',
          p.status,
        ].join('|') + '|'
      );
    }
  });

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode,
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'RCE',
    bookLabel: useSire
      ? 'Registro de Compras (SIRE RCE)'
      : 'Registro de Compras (PLE 080100)',
    bookCode,
    regime: useSire ? 'SIRE' : 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Genera TXT de Compras No Domiciliados (Anexo 9 / SIRE RCE 080500).
 */
export function generateNonResidentTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  items: NonResidentPurchase[];
}): GeneratedTxtResult {
  const { taxpayer, period } = params;
  const rows = params.items.filter((i) => i.period === period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const lines: string[] = [];

  rows.forEach((n, idx) => {
    const label = `Fila ${idx + 1} (${n.docNumber})`;
    if (!isValidIsoDate(n.issueDate)) validationErrors.push(`${label}: fecha inválida.`);
    if (!n.countryCode || n.countryCode.length !== 4) {
      validationErrors.push(`${label}: código de país (Tabla 35) debe tener 4 dígitos.`);
    }

    lines.push(
      [
        `${period}00`,
        sanitizeSunatField(n.correlative, 40),
        `M${String(idx + 1).padStart(4, '0')}`,
        toSunatDate(n.issueDate),
        n.docType,
        sanitizeSunatField(n.series, 20),
        sanitizeSunatField(n.docNumber, 20),
        fmtAmount(n.taxBase),
        '0.00',
        fmtAmount(n.total),
        '',
        '',
        '',
        '',
        '0.00',
        n.currency,
        fmtExchangeRate(n.exchangeRate),
        n.countryCode,
        sanitizeSunatField(n.vendorName, 100),
        sanitizeSunatField(n.foreignAddress, 100),
        sanitizeSunatField(n.taxId, 50),
        '',
        '',
        '',
        '',
        '',
        '',
        fmtAmount(n.igv),
        n.treatyCode || '00',
        n.exemptionCode || '',
        n.incomeType || '00',
        n.serviceMode || '1',
        n.art76Lir ? '1' : '',
        n.status,
      ].join('|') + '|'
    );
  });

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: '080500',
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'NO_DOM',
    bookLabel: 'Registro de Compras – No Domiciliados (Anexo 9)',
    bookCode: '080500',
    regime: 'SIRE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Genera TXT del Libro Diario (Formato 5.1 código 050100 o Simplificado 5.3 código 050200).
 */
export function generateJournalTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  entries: JournalEntry[];
  formatOverride?: '050100' | '050200';
}): GeneratedTxtResult {
  const { taxpayer, period } = params;
  const bookCode = params.formatOverride || taxpayer.journalFormat || '050100';
  const rows = params.entries.filter((e) => e.period === period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const lines: string[] = [];

  let totalDebit = 0;
  let totalCredit = 0;

  rows.forEach((e, idx) => {
    const label = `Asiento ${e.entryCode} L${e.lineNumber || idx + 1}`;
    if (!isValidIsoDate(e.operationDate)) validationErrors.push(`${label}: fecha inválida.`);
    totalDebit += e.debit;
    totalCredit += e.credit;

    if (bookCode === '050200') {
      // Formato 5.3 Simplificado (RMT hasta 300 UIT)
      lines.push(
        [
          `${period}00`,
          sanitizeSunatField(e.entryCode, 40),
          `M${sanitizeSunatField(e.lineNumber, 9)}`,
          sanitizeSunatField(e.accountCode, 24),
          '',
          '',
          e.currency,
          '',
          '',
          '00',
          '',
          sanitizeSunatField(e.entryCode, 20),
          toSunatDate(e.operationDate),
          toSunatDate(e.operationDate),
          toSunatDate(e.operationDate),
          sanitizeSunatField(e.description, 200),
          '',
          fmtAmount(e.debit),
          fmtAmount(e.credit),
          '',
          e.status,
        ].join('|') + '|'
      );
    } else {
      // Formato 5.1 General
      lines.push(
        [
          `${period}00`,
          sanitizeSunatField(e.entryCode, 40),
          `M${sanitizeSunatField(e.lineNumber, 9)}`,
          sanitizeSunatField(e.accountCode, 24),
          '',
          '',
          e.currency,
          '',
          '',
          '00',
          '',
          sanitizeSunatField(e.entryCode, 20),
          toSunatDate(e.operationDate),
          toSunatDate(e.operationDate),
          toSunatDate(e.operationDate),
          sanitizeSunatField(e.description, 200),
          '',
          fmtAmount(e.debit),
          fmtAmount(e.credit),
          '',
          e.status,
        ].join('|') + '|'
      );
    }
  });

  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    validationErrors.push(
      `Descuadre en Libro Diario: Debe (${fmtAmount(totalDebit)}) ≠ Haber (${fmtAmount(totalCredit)}).`
    );
  }

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode,
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'DIARIO',
    bookLabel:
      bookCode === '050200'
        ? 'Libro Diario Simplificado 5.3 (PLE 050200)'
        : 'Libro Diario General 5.1 (PLE 050100)',
    bookCode,
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Genera TXT del Libro Mayor (PLE 060100 - Formato 6.1).
 */
export function generateLedgerTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  entries: JournalEntry[];
}): GeneratedTxtResult {
  const { taxpayer, period, entries } = params;
  const ledgerRows = buildLedgerFromJournal(entries, period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];

  const lines = ledgerRows.map((r, idx) =>
    [
      `${period}00`,
      `MAY-${String(idx + 1).padStart(4, '0')}`,
      `M${String(idx + 1).padStart(4, '0')}`,
      sanitizeSunatField(r.accountCode, 24),
      sanitizeSunatField(r.accountName, 100),
      taxpayer.currency,
      fmtAmount(r.openingDebit),
      fmtAmount(r.openingCredit),
      fmtAmount(r.periodDebit),
      fmtAmount(r.periodCredit),
      fmtAmount(r.closingDebit),
      fmtAmount(r.closingCredit),
      '1',
    ].join('|') + '|'
  );

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: '060100',
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'MAYOR',
    bookLabel: 'Libro Mayor 6.1 (PLE 060100)',
    bookCode: '060100',
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Genera TXT de Caja (010100) o Bancos (010200).
 */
export function generateCashBankTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  movements: CashBankMovement[];
  kind: '010100' | '010200';
}): GeneratedTxtResult {
  const { taxpayer, period, kind } = params;
  const rows = params.movements.filter((m) => m.period === period && m.bookKind === kind);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const lines: string[] = [];

  rows.forEach((m, idx) => {
    if (!isValidIsoDate(m.operationDate)) {
      validationErrors.push(`Fila ${idx + 1}: fecha inválida.`);
    }
    if (kind === '010100') {
      // Formato 1.1 Caja (010100)
      lines.push(
        [
          `${period}00`,
          sanitizeSunatField(m.correlative, 40),
          `M${String(idx + 1).padStart(4, '0')}`,
          sanitizeSunatField(m.accountCode, 24),
          '',
          '',
          m.currency,
          '00',
          '',
          sanitizeSunatField(m.correlative, 20),
          toSunatDate(m.operationDate),
          toSunatDate(m.operationDate),
          toSunatDate(m.operationDate),
          sanitizeSunatField(m.description, 200),
          '',
          fmtAmount(m.inflow),
          fmtAmount(m.outflow),
          '',
          m.status,
        ].join('|') + '|'
      );
    } else {
      // Formato 1.2 Bancos (010200)
      lines.push(
        [
          `${period}00`,
          sanitizeSunatField(m.correlative, 40),
          `M${String(idx + 1).padStart(4, '0')}`,
          sanitizeSunatField(m.bankEntityCode || '02', 2),
          sanitizeSunatField(m.bankAccountNumber || '', 30),
          toSunatDate(m.operationDate),
          sanitizeSunatField(m.paymentMethod || '003', 3),
          sanitizeSunatField(m.description, 200),
          '0',
          '0',
          'VARIOS',
          sanitizeSunatField(m.correlative, 20),
          fmtAmount(m.inflow),
          fmtAmount(m.outflow),
          m.status,
        ].join('|') + '|'
      );
    }
  });

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: kind,
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: kind === '010100' ? 'CAJA' : 'BANCOS',
    bookLabel:
      kind === '010100'
        ? 'Libro Caja y Bancos — Efectivo (PLE 010100)'
        : 'Libro Caja y Bancos — Cta. Corriente (PLE 010200)',
    bookCode: kind,
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

function periodEndYyyymmdd(period: string): string {
  const year = Number(period.slice(0, 4)) || 2026;
  const month = Number(period.slice(4, 6)) || 12;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}${String(month).padStart(2, '0')}${String(lastDay).padStart(2, '0')}`;
}

/**
 * Formato 3.1 — Libro de Inventarios y Balances: Estado de Situación Financiera (PLE 030100).
 * Derivado automáticamente de las cuentas patrimoniales (Elementos 1–5) del Libro Diario.
 */
export function generateInventoryBalanceSheetTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  entries: JournalEntry[];
}): GeneratedTxtResult {
  const { taxpayer, period, entries } = params;
  const ledger = buildLedgerFromJournal(entries, period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const endYmd = periodEndYyyymmdd(period);

  const lines: string[] = [];
  let assetSum = 0;
  let liabEqSum = 0;

  for (const r of ledger) {
    const elem = r.accountCode.charAt(0);
    if (!['1', '2', '3', '4', '5'].includes(elem)) continue;
    const net = Math.round((r.closingDebit - r.closingCredit) * 100) / 100;
    if (Math.abs(net) < 0.005) continue;
    if (net > 0) assetSum += net;
    else liabEqSum += Math.abs(net);
    lines.push(
      [
        endYmd,
        '01', // Plan Contable General Empresarial (PCGE)
        sanitizeSunatField(r.accountCode, 12),
        fmtAmount(Math.abs(net)),
        '1',
      ].join('|') + '|'
    );
  }

  if (lines.length === 0) {
    validationWarnings.push(
      'Sin saldos en cuentas de Activo/Pasivo/Patrimonio (Elementos 1–5) en el Diario. Se emitirá constancia sin movimiento.'
    );
  } else if (Math.abs(assetSum - liabEqSum) > 0.05) {
    validationWarnings.push(
      `Diferencia temporal de resultado del ejercicio entre Activo (S/ ${assetSum.toFixed(2)}) y Pasivo+Patrimonio (S/ ${liabEqSum.toFixed(2)}): S/ ${(assetSum - liabEqSum).toFixed(2)}.`
    );
  }

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: '030100',
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'INV_BAL_31',
    bookLabel: 'Inventarios y Balances — Sit. Financiera (3.1 · 030100)',
    bookCode: '030100',
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Formato 3.7 — Libro de Inventarios y Balances: Detalle de Cuenta 20 y 21 (PLE 030700).
 * Derivado automáticamente del saldo de cierre del Kardex.
 */
export function generateInventoryDetail20Txt(params: {
  taxpayer: Taxpayer;
  period: string;
  items: InventoryItem[];
  movements: InventoryMovement[];
}): GeneratedTxtResult {
  const { taxpayer, period, items, movements } = params;
  const summaries = buildKardex(items, movements, period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const endYmd = periodEndYyyymmdd(period);
  const lines: string[] = [];

  for (const s of summaries) {
    if (s.hasNegativeStock || s.closingQty < -0.0001) {
      validationErrors.push(
        `Existencia ${s.item.code} (${s.item.description}) presenta saldo negativo (${s.closingQty.toFixed(2)}). Corrige entradas/salidas.`
      );
      continue;
    }
    if (s.closingQty <= 0.0001) continue;
    lines.push(
      [
        endYmd,
        s.item.catalogCode || '9',
        s.item.existenceType,
        sanitizeSunatField(s.item.code, 24),
        sanitizeSunatField(s.item.description, 80),
        sanitizeSunatField(s.item.unitCode, 3),
        s.item.valuationMethod === 'PEPS' ? '2' : '1',
        s.closingQty.toFixed(2),
        s.closingUnitCost.toFixed(4),
        fmtAmount(s.closingTotal),
        '1',
      ].join('|') + '|'
    );
  }

  if (items.length === 0) {
    validationWarnings.push(
      'Aún no registras existencias en el Catálogo de Inventarios. Se generará archivo sin información.'
    );
  }

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: '030700',
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'INV_BAL_37',
    bookLabel: 'Inventarios y Balances — Cta. 20 y 21 (3.7 · 030700)',
    bookCode: '030700',
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Formato 3.17 — Libro de Inventarios y Balances: Balance de Comprobación (PLE 031700).
 * Derivado automáticamente de los movimientos acumulados del Libro Diario.
 */
export function generateTrialBalance317Txt(params: {
  taxpayer: Taxpayer;
  period: string;
  entries: JournalEntry[];
}): GeneratedTxtResult {
  const { taxpayer, period, entries } = params;
  const ledger = buildLedgerFromJournal(entries, period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const endYmd = periodEndYyyymmdd(period);

  const lines = ledger.map((r) => {
    const sumDebit = r.openingDebit + r.periodDebit;
    const sumCredit = r.openingCredit + r.periodCredit;
    return (
      [
        endYmd,
        sanitizeSunatField(r.accountCode, 12),
        fmtAmount(r.openingDebit),
        fmtAmount(r.openingCredit),
        fmtAmount(r.periodDebit),
        fmtAmount(r.periodCredit),
        fmtAmount(sumDebit),
        fmtAmount(sumCredit),
        fmtAmount(r.closingDebit),
        fmtAmount(r.closingCredit),
        '1',
      ].join('|') + '|'
    );
  });

  if (lines.length === 0) {
    validationWarnings.push(
      'No hay movimientos en el Libro Diario para generar el Balance de Comprobación (3.17).'
    );
  }

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: '031700',
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'INV_BAL_317',
    bookLabel: 'Inventarios y Balances — Balance Compr. (3.17 · 031700)',
    bookCode: '031700',
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Formato 12.1 — Registro de Inventario Permanente en Unidades Físicas (PLE 120100).
 * Obligatorio RMT de 500 a 1,500 UIT (y > 1,500 UIT).
 */
export function generatePhysicalInventoryTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  items: InventoryItem[];
  movements: InventoryMovement[];
}): GeneratedTxtResult {
  const { taxpayer, period, items, movements } = params;
  const summaries = buildKardex(items, movements, period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const lines: string[] = [];
  let seq = 1;

  for (const s of summaries) {
    if (s.hasNegativeStock) {
      validationWarnings.push(
        `Stock negativo detectado en ${s.item.code} (${s.item.description}). Revisa la cronología de salidas.`
      );
    }
    for (const l of s.lines) {
      if (!isValidIsoDate(l.movementDate)) {
        validationErrors.push(`Movimiento de ${s.item.code} con fecha inválida: ${l.movementDate}`);
      }
      const cuo = `KDX-${period}-${String(seq).padStart(5, '0')}`;
      const corr = `M${String(seq).padStart(4, '0')}`;
      seq += 1;
      lines.push(
        [
          `${period}00`,
          cuo,
          corr,
          '0000',
          s.item.catalogCode || '9',
          s.item.existenceType,
          sanitizeSunatField(s.item.code, 24),
          '', // UNSPSC opcional si catálogo 9
          toSunatDate(l.movementDate),
          sanitizeSunatField(l.docType || '00', 2),
          sanitizeSunatField(l.series || '0000', 20),
          sanitizeSunatField(l.number || '0', 20),
          sanitizeSunatField(l.operationType || '99', 2),
          sanitizeSunatField(s.item.description, 80),
          sanitizeSunatField(s.item.unitCode, 3),
          l.inQty > 0 ? l.inQty.toFixed(2) : '0.00',
          l.outQty > 0 ? l.outQty.toFixed(2) : '0.00',
          '1',
        ].join('|') + '|'
      );
    }
  }

  if (items.length === 0) {
    validationWarnings.push('Sin ítems en catálogo de existencias. Archivo 12.1 vacío (sin información).');
  } else if (lines.length === 0) {
    validationWarnings.push(`Sin movimientos de Kardex en el período ${period}.`);
  }

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: '120100',
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'INV_FISICO',
    bookLabel: 'Inventario Permanente Unidades Físicas (12.1 · 120100)',
    bookCode: '120100',
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

/**
 * Formato 13.1 — Registro de Inventario Permanente Valorizado (PLE 130100).
 * Obligatorio RMT > 1,500 UIT (método Promedio Ponderado móvil).
 */
export function generateValuedInventoryTxt(params: {
  taxpayer: Taxpayer;
  period: string;
  items: InventoryItem[];
  movements: InventoryMovement[];
}): GeneratedTxtResult {
  const { taxpayer, period, items, movements } = params;
  const summaries = buildKardex(items, movements, period);
  const validationErrors: string[] = [];
  const validationWarnings: string[] = [];
  const lines: string[] = [];
  let seq = 1;

  for (const s of summaries) {
    if (s.hasNegativeStock) {
      validationErrors.push(
        `Existencia ${s.item.code} (${s.item.description}) con saldo negativo; no es válido emitir Kardex Valorizado (13.1).`
      );
      continue;
    }
    for (const l of s.lines) {
      if (!isValidIsoDate(l.movementDate)) {
        validationErrors.push(`Movimiento de ${s.item.code} con fecha inválida: ${l.movementDate}`);
      }
      if (l.direction === 'ENTRADA' && l.inUnitCost <= 0 && l.operationType === '02') {
        validationWarnings.push(
          `Entrada por compra de ${s.item.code} (${l.movementDate}) tiene costo unitario S/ 0.00.`
        );
      }
      const cuo = `KDV-${period}-${String(seq).padStart(5, '0')}`;
      const corr = `M${String(seq).padStart(4, '0')}`;
      seq += 1;
      lines.push(
        [
          `${period}00`,
          cuo,
          corr,
          '0000',
          s.item.catalogCode || '9',
          s.item.existenceType,
          sanitizeSunatField(s.item.code, 24),
          '', // UNSPSC
          toSunatDate(l.movementDate),
          sanitizeSunatField(l.docType || '00', 2),
          sanitizeSunatField(l.series || '0000', 20),
          sanitizeSunatField(l.number || '0', 20),
          sanitizeSunatField(l.operationType || '99', 2),
          sanitizeSunatField(s.item.description, 80),
          sanitizeSunatField(s.item.unitCode, 3),
          s.item.valuationMethod === 'PEPS' ? '2' : '1',
          l.inQty > 0 ? l.inQty.toFixed(2) : '0.00',
          l.inQty > 0 ? l.inUnitCost.toFixed(4) : '0.0000',
          l.inQty > 0 ? fmtAmount(l.inTotal) : '0.00',
          l.outQty > 0 ? l.outQty.toFixed(2) : '0.00',
          l.outQty > 0 ? l.outUnitCost.toFixed(4) : '0.0000',
          l.outQty > 0 ? fmtAmount(l.outTotal) : '0.00',
          l.balanceQty.toFixed(2),
          l.balanceUnitCost.toFixed(4),
          fmtAmount(l.balanceTotal),
          '1',
        ].join('|') + '|'
      );
    }
  }

  if (items.length === 0) {
    validationWarnings.push('Sin ítems en catálogo de existencias. Archivo 13.1 vacío (sin información).');
  } else if (lines.length === 0) {
    validationWarnings.push(`Sin movimientos de Kardex en el período ${period}.`);
  }

  const nameInfo = buildSunatFileName({
    ruc: taxpayer.ruc,
    period,
    bookCode: '130100',
    hasContent: lines.length > 0,
    currency: taxpayer.currency,
  });
  validationErrors.push(...nameInfo.errors);

  return {
    bookKey: 'INV_VALORIZADO',
    bookLabel: 'Inventario Permanente Valorizado (13.1 · 130100)',
    bookCode: '130100',
    regime: 'PLE',
    fileName: nameInfo.fullName,
    baseName: nameInfo.baseName,
    baseNameLength: nameInfo.baseName.length,
    rowCount: lines.length,
    lines,
    content: lines.join('\r\n'),
    blockedBySireRule: false,
    validationErrors,
    validationWarnings,
  };
}

export interface SaveFileResult {
  saved: boolean;
  cancelled: boolean;
  method: 'picker' | 'download';
  fileName: string;
}

export interface SaveBatchResult {
  savedCount: number;
  cancelled: boolean;
  method: 'directory' | 'download';
  directoryName?: string;
}

interface FsWritable {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandle {
  name: string;
  createWritable: () => Promise<FsWritable>;
}

interface FsDirectoryHandle {
  name: string;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
}

type FsWindow = Window & {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FsFileHandle>;
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirectoryHandle>;
};

function buildTxtBlob(content: string, encoding: 'UTF-8' | 'ASCII'): Blob {
  const normalized = encoding === 'ASCII' ? content.replace(/[^\x00-\x7F]/g, '') : content;
  return new Blob([normalized], {
    type: `text/plain;charset=${encoding === 'ASCII' ? 'us-ascii' : 'utf-8'}`,
  });
}

/**
 * Descarga un archivo TXT con codificación UTF-8 o ASCII y retorno de línea CRLF.
 */
export function downloadTxtFile(
  fileName: string,
  content: string,
  encoding: 'UTF-8' | 'ASCII'
): void {
  const blob = buildTxtBlob(content, encoding);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Pregunta al usuario dónde guardar el archivo TXT en su PC mediante File System Access API.
 * Si el usuario cancela, no realiza descarga ni registro. Si el navegador o el iframe
 * bloquean el selector nativo, usa la descarga estándar del navegador.
 */
export async function saveTxtFileWithPicker(
  fileName: string,
  content: string,
  encoding: 'UTF-8' | 'ASCII'
): Promise<SaveFileResult> {
  const blob = buildTxtBlob(content, encoding);
  const w = typeof window !== 'undefined' ? (window as FsWindow) : undefined;

  if (w?.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: 'Archivo plano SUNAT (TXT)',
            accept: { 'text/plain': ['.txt', '.TXT'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        saved: true,
        cancelled: false,
        method: 'picker',
        fileName: handle.name || fileName,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { saved: false, cancelled: true, method: 'picker', fileName };
      }
    }
  }

  downloadTxtFile(fileName, content, encoding);
  return { saved: true, cancelled: false, method: 'download', fileName };
}

/**
 * Pregunta al usuario la carpeta local de su PC donde guardar varios libros TXT en lote.
 * Si el navegador o el iframe bloquean el selector de carpetas, descarga cada archivo.
 */
export async function saveTxtBatchToDirectory(
  files: Array<{ fileName: string; content: string }>,
  encoding: 'UTF-8' | 'ASCII'
): Promise<SaveBatchResult> {
  if (files.length === 0) {
    return { savedCount: 0, cancelled: false, method: 'directory' };
  }
  const w = typeof window !== 'undefined' ? (window as FsWindow) : undefined;

  if (w?.showDirectoryPicker) {
    try {
      const dirHandle = await w.showDirectoryPicker({ mode: 'readwrite' });
      let savedCount = 0;
      for (const file of files) {
        const blob = buildTxtBlob(file.content, encoding);
        const fileHandle = await dirHandle.getFileHandle(file.fileName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        savedCount++;
      }
      return {
        savedCount,
        cancelled: false,
        method: 'directory',
        directoryName: dirHandle.name,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { savedCount: 0, cancelled: true, method: 'directory' };
      }
    }
  }

  for (const file of files) {
    downloadTxtFile(file.fileName, file.content, encoding);
  }
  return { savedCount: files.length, cancelled: false, method: 'download' };
}
