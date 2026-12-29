/**
 * Orquestador `GeneradorLibros` — Derivación contable, conciliación y generación
 * en 10 pasos de los 6 libros electrónicos SUNAT (PLE y SIRE).
 *
 * Principio rector: no se digitan libros, se derivan con idempotencia y trazabilidad.
 *
 * Flujo de 10 pasos:
 *  1. chequearSuficiencia(ruc, período)
 *  2. Bloquear si falta cualquier campo obligatorio SUNAT
 *  3. derivarAsientos(ruc, período) de manera idempotente y trazable
 *  4. generarDiario() -> validar partida doble (Debe = Haber)
 *  5. generarMayor() -> validar saldos (inicial + debe - haber = final)
 *  6. generarCajaBancos() -> validar saldos no negativos (alerta sobregiro) y medios de pago
 *  7. generarVentas() / generarCompras() / generarNoDomiciliados()
 *  8. conciliar() -> registros SUNAT vs asientos del Diario
 *  9. exportarTXT() -> nomenclatura 33 chars, '|', UTF-8, anti-duplicidad SIRE
 * 10. Registrar constancias versionadas (sin duplicar asientos ni logs en regeneraciones)
 */

import {
  Account,
  BookKey,
  CashBankMovement,
  ExportLog,
  GeneratedBookArtifact,
  InventoryItem,
  InventoryMovement,
  JournalEntry,
  NonResidentPurchase,
  OrchestratorRunResult,
  OrchestratorStepResult,
  PurchaseDoc,
  ReconciliationLine,
  ReconciliationResult,
  SaleDoc,
  Taxpayer,
} from '../types';
import { chequearSuficiencia } from './requerimientosLibro';
import {
  buildLedgerFromJournal,
  generateCashBankTxt,
  generateInventoryBalanceSheetTxt,
  generateInventoryDetail20Txt,
  generateJournalTxt,
  generateLedgerTxt,
  generateNonResidentTxt,
  generatePhysicalInventoryTxt,
  generatePurchasesTxt,
  generateSalesTxt,
  generateTrialBalance317Txt,
  generateValuedInventoryTxt,
} from './sunatTxtEngine';
import { fmtAmount } from './validators';

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Normaliza un fragmento para que sea un ID válido de Firestore (^[a-zA-Z0-9_-]+$) */
export function sanitizeIdPart(raw: string): string {
  return (raw || 'x').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'x';
}

/** Calcula checksum SHA-256 hex (con fallback determinista si crypto.subtle no está disponible) */
export async function computeChecksum(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const data = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 16)
        .toUpperCase();
    } catch {
      // Fallback below
    }
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function getPenFactor(currency: string, exchangeRate: number): number {
  if (currency === 'PEN') return 1;
  return exchangeRate > 0 ? exchangeRate : 1;
}

function findAccountName(accounts: Account[], code: string, fallback: string): string {
  return accounts.find((a) => a.code === code)?.name || fallback;
}

/**
 * Fusiona registros dedicados de No Domiciliados con compras marcadas `isNonResident = true`,
 * evitando duplicidades por tipo+serie+número.
 */
export function mergeNonResidentSources(
  period: string,
  purchases: PurchaseDoc[],
  nonResident: NonResidentPurchase[]
): NonResidentPurchase[] {
  const existingKeys = new Set(
    nonResident
      .filter((n) => n.period === period)
      .map((n) => `${n.docType}|${(n.series || '').trim()}|${n.docNumber.trim()}`)
  );
  const result = nonResident.filter((n) => n.period === period);

  for (const p of purchases) {
    if (p.period !== period || !p.isNonResident) continue;
    const key = `${p.docType}|${p.series.trim()}|${p.number.trim()}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    result.push({
      id: `nd-from-cmp-${p.id}`,
      ownerId: p.ownerId,
      period: p.period,
      correlative: p.correlative,
      docType: p.docType === '01' ? '91' : p.docType,
      series: p.series,
      docNumber: p.number,
      issueDate: p.issueDate,
      countryCode: p.countryCode || '9249',
      vendorName: p.supplierName,
      foreignAddress: p.foreignAddress || '',
      taxId: p.foreignTaxId || p.supplierRuc,
      taxBase: p.taxBase,
      igv: p.igv,
      total: p.total,
      currency: p.currency === 'USD' ? 'USD' : 'PEN',
      exchangeRate: p.exchangeRate,
      treatyCode: p.treatyApplied === 'S' ? p.treatyCode || '00' : '00',
      exemptionCode: p.exemptionCode || '',
      incomeType: p.incomeType || '20',
      serviceMode: p.serviceMode || '3',
      art76Lir: p.art76Lir === 'S',
      status: '0',
    });
  }

  return result;
}

export interface DerivedArtifactsResult {
  journalIds: string[];
  journalEntries: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'>[];
  cashBankIds: string[];
  cashBankMovements: Omit<CashBankMovement, 'id' | 'ownerId' | 'createdAt'>[];
}

/**
 * Deriva asientos del Libro Diario (5.1/5.3) y movimientos de Caja y Bancos (1.1/1.2)
 * a partir de Ventas, Compras y No Domiciliados del período, en moneda funcional PEN.
 *
 * Usa IDs deterministas (`drv-{periodo}-{origen}-{idFuente}-L{n}`) para garantizar idempotencia.
 */
export function derivarAsientos(params: {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  nonResident: NonResidentPurchase[];
  accounts: Account[];
}): DerivedArtifactsResult {
  const { period, accounts } = params;
  const sales = params.sales.filter((s) => s.period === period && s.status !== '2');
  const purchases = params.purchases.filter((p) => p.period === period && p.includedInRce);
  const nonResMerged = mergeNonResidentSources(period, params.purchases, params.nonResident);

  const journalIds: string[] = [];
  const journalEntries: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'>[] = [];
  const cashBankIds: string[] = [];
  const cashBankMovements: Omit<CashBankMovement, 'id' | 'ownerId' | 'createdAt'>[] = [];

  const pushEntry = (
    id: string,
    data: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'>
  ) => {
    journalIds.push(id.slice(0, 120));
    journalEntries.push(data);
  };

  const pushCashBank = (
    id: string,
    data: Omit<CashBankMovement, 'id' | 'ownerId' | 'createdAt'>
  ) => {
    cashBankIds.push(id.slice(0, 120));
    cashBankMovements.push(data);
  };

  // ---- 1. Ventas (RVIE -> Diario 12x/10x vs 40111 + 70x) ----
  sales.forEach((s, idx) => {
    const tc = getPenFactor(s.currency, s.exchangeRate);
    const basePen = round2((s.taxBase + s.exemptAmount) * tc);
    const igvPen = round2(s.igv * tc);
    const totalPen = round2(basePen + igvPen);
    if (totalPen <= 0) return;

    const isCreditNote = s.docType === '07';
    const isContado = s.paymentCondition === 'CONTADO';
    const paymentMethod = s.paymentMethod || '003';
    const isCash = paymentMethod === '008' || paymentMethod === '009';
    const debitAccount = isContado
      ? s.cashBankAccount || (isCash ? '1011' : '1041')
      : '1212';
    const debitAccName = findAccountName(
      accounts,
      debitAccount,
      isContado ? (isCash ? 'Caja' : 'Cuentas corrientes operativas') : 'Emitidas en cartera - Facturas y boletas'
    );
    const revAccount =
      s.revenueAccountCode?.trim() ||
      (s.igvAffectation === 'EXONERADO' || s.igvAffectation === 'INAFECTO' ? '70321' : '70121');
    const revAccName = findAccountName(
      accounts,
      revAccount,
      revAccount === '70321'
        ? 'Servicios / Ingresos exonerados o inafectos'
        : revAccount === '7041'
          ? 'Prestación de servicios - Terceros'
          : 'Venta de mercaderías - Terceros'
    );
    const entryCode = `VTA-${period}-${String(idx + 1).padStart(4, '0')}`;
    const desc =
      s.glosa?.trim() ||
      `${isCreditNote ? 'NC ' : ''}VTA ${s.docType} ${s.series}-${s.number} ${s.customerName}`.slice(0, 195);
    const srcId = sanitizeIdPart(s.id);
    const status = s.status === '8' || s.status === '9' ? s.status : '1';

    let line = 1;
    // Línea 1: 1212 / 10x
    pushEntry(`drv-${period}-VTA-${srcId}-L${line}`, {
      period,
      entryCode,
      lineNumber: String(line).padStart(3, '0'),
      accountCode: debitAccount,
      accountName: debitAccName,
      operationDate: s.issueDate,
      description: desc,
      debit: isCreditNote ? 0 : totalPen,
      credit: isCreditNote ? totalPen : 0,
      currency: 'PEN',
      status,
      sourceType: 'VENTA',
      sourceId: s.id,
      sourceField: 'total',
      costCenter: s.costCenter,
      originCode: '02',
      derivedAuto: true,
    });
    line += 1;

    // Línea 2: 40111 IGV (si aplica)
    if (igvPen > 0) {
      pushEntry(`drv-${period}-VTA-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: '40111',
        accountName: findAccountName(accounts, '40111', 'IGV - Cuenta propia'),
        operationDate: s.issueDate,
        description: desc,
        debit: isCreditNote ? igvPen : 0,
        credit: isCreditNote ? 0 : igvPen,
        currency: 'PEN',
        status,
        sourceType: 'VENTA',
        sourceId: s.id,
        sourceField: 'igv',
        costCenter: s.costCenter,
        originCode: '02',
        derivedAuto: true,
      });
      line += 1;
    }

    // Línea 3: 70x Ingreso
    if (basePen > 0) {
      pushEntry(`drv-${period}-VTA-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: revAccount,
        accountName: revAccName,
        operationDate: s.issueDate,
        description: desc,
        debit: isCreditNote ? basePen : 0,
        credit: isCreditNote ? 0 : basePen,
        currency: 'PEN',
        status,
        sourceType: 'VENTA',
        sourceId: s.id,
        sourceField: 'taxBase',
        costCenter: s.costCenter,
        originCode: '02',
        derivedAuto: true,
      });
    }

    // Movimiento automático de Caja/Bancos para ventas al contado
    if (isContado) {
      const bookKind: '010100' | '010200' = isCash ? '010100' : '010200';
      pushCashBank(`cb-drv-${period}-VTA-${srcId}`, {
        period,
        correlative: `CB-VTA-${String(idx + 1).padStart(4, '0')}`,
        operationDate: s.paymentDate || s.issueDate,
        bookKind,
        accountCode: debitAccount,
        bankEntityCode: bookKind === '010200' ? s.bankEntityCode || '02' : undefined,
        bankAccountNumber: bookKind === '010200' ? s.bankAccountNumber : undefined,
        paymentMethod,
        description: desc,
        inflow: isCreditNote ? 0 : totalPen,
        outflow: isCreditNote ? totalPen : 0,
        currency: 'PEN',
        status,
        sourceType: 'VENTA',
        sourceId: s.id,
        derivedAuto: true,
      });
    }
  });

  // ---- 2. Compras (RCE -> Diario 60x/63x + 1673 vs 4212/10x) ----
  // Excluimos las compras que también están marcadas como No Domiciliados para evitar doble contabilización
  const regularPurchases = purchases.filter((p) => !p.isNonResident);
  regularPurchases.forEach((p, idx) => {
    const tc = getPenFactor(p.currency, p.exchangeRate);
    const hasCredit = p.creditFiscalValid && !p.sscoFlagged;
    const basePen = round2((p.taxBase + p.nonTaxable) * tc);
    const igvPen = round2(p.igv * tc);
    const expensePen = hasCredit ? basePen : round2(basePen + igvPen);
    const creditIgvPen = hasCredit ? igvPen : 0;
    const totalPen = round2(expensePen + creditIgvPen);
    if (totalPen <= 0) return;

    const isCreditNote = p.docType === '07';
    const isContado = p.paymentCondition === 'CONTADO';
    const paymentMethod = p.paymentMethod || '003';
    const isCash = paymentMethod === '008' || paymentMethod === '009';
    const expAccount = p.expenseAccountCode || (p.docType === '14' ? '6361' : '6011');
    const expAccName = findAccountName(
      accounts,
      expAccount,
      expAccount === '6361' ? 'Energía eléctrica / Servicios básicos' : 'Mercaderías'
    );
    const creditAccount = isContado
      ? p.cashBankAccount || (isCash ? '1011' : '1041')
      : '4212';
    const creditAccName = findAccountName(
      accounts,
      creditAccount,
      isContado ? (isCash ? 'Caja' : 'Cuentas corrientes operativas') : 'Emitidas - Facturas por pagar'
    );
    const entryCode = `CMP-${period}-${String(idx + 1).padStart(4, '0')}`;
    const desc =
      p.glosa?.trim() ||
      `${isCreditNote ? 'NC ' : ''}CMP ${p.docType} ${p.series}-${p.number} ${p.supplierName}`.slice(0, 195);
    const srcId = sanitizeIdPart(p.id);
    const status = p.status === '8' || p.status === '9' ? p.status : '1';

    let line = 1;
    // Línea 1: 60x/63x Gasto o compra
    pushEntry(`drv-${period}-CMP-${srcId}-L${line}`, {
      period,
      entryCode,
      lineNumber: String(line).padStart(3, '0'),
      accountCode: expAccount,
      accountName: expAccName,
      operationDate: p.issueDate,
      description: desc,
      debit: isCreditNote ? 0 : expensePen,
      credit: isCreditNote ? expensePen : 0,
      currency: 'PEN',
      status,
      sourceType: 'COMPRA',
      sourceId: p.id,
      sourceField: 'taxBase',
      costCenter: p.costCenter,
      originCode: '01',
      derivedAuto: true,
    });
    line += 1;

    // Línea 2: 1673 IGV por acreditar (solo si hay derecho a crédito fiscal)
    if (creditIgvPen > 0) {
      pushEntry(`drv-${period}-CMP-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: '1673',
        accountName: findAccountName(accounts, '1673', 'IGV por acreditar en compras'),
        operationDate: p.issueDate,
        description: desc,
        debit: isCreditNote ? 0 : creditIgvPen,
        credit: isCreditNote ? creditIgvPen : 0,
        currency: 'PEN',
        status,
        sourceType: 'COMPRA',
        sourceId: p.id,
        sourceField: 'igv',
        costCenter: p.costCenter,
        originCode: '01',
        derivedAuto: true,
      });
      line += 1;
    }

    // Línea 3: Contrapartida 4212 o 10x (si hay detracción, la fracción detraída va a 4212/BN)
    const detractionPen =
      p.hasDetraction && p.detractionAmount && p.detractionAmount > 0
        ? Math.min(round2(p.detractionAmount), totalPen)
        : 0;
    const netPayablePen = round2(totalPen - detractionPen);

    if (netPayablePen > 0) {
      pushEntry(`drv-${period}-CMP-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: creditAccount,
        accountName: creditAccName,
        operationDate: p.issueDate,
        description: detractionPen > 0 ? `${desc} (neto sin detracción)` : desc,
        debit: isCreditNote ? netPayablePen : 0,
        credit: isCreditNote ? 0 : netPayablePen,
        currency: 'PEN',
        status,
        sourceType: 'COMPRA',
        sourceId: p.id,
        sourceField: 'total',
        costCenter: p.costCenter,
        originCode: '01',
        derivedAuto: true,
      });
      line += 1;
    }

    if (detractionPen > 0) {
      pushEntry(`drv-${period}-CMP-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: '4212',
        accountName: findAccountName(accounts, '4212', 'Emitidas - Facturas por pagar (Detracción BN)'),
        operationDate: p.issueDate,
        description: `Detracción SPOT ${p.detractionCode || ''} ${p.series}-${p.number}`.slice(0, 195),
        debit: isCreditNote ? detractionPen : 0,
        credit: isCreditNote ? 0 : detractionPen,
        currency: 'PEN',
        status,
        sourceType: 'COMPRA',
        sourceId: p.id,
        sourceField: 'detractionAmount',
        costCenter: p.costCenter,
        originCode: '01',
        derivedAuto: true,
      });
    }

    // Movimiento automático de Caja/Bancos para compras al contado
    if (isContado && netPayablePen > 0) {
      const bookKind: '010100' | '010200' = isCash ? '010100' : '010200';
      pushCashBank(`cb-drv-${period}-CMP-${srcId}`, {
        period,
        correlative: `CB-CMP-${String(idx + 1).padStart(4, '0')}`,
        operationDate: p.paymentDate || p.issueDate,
        bookKind,
        accountCode: creditAccount,
        bankEntityCode: bookKind === '010200' ? p.bankEntityCode || '02' : undefined,
        bankAccountNumber: bookKind === '010200' ? p.bankAccountNumber : undefined,
        paymentMethod,
        description: desc,
        inflow: isCreditNote ? netPayablePen : 0,
        outflow: isCreditNote ? 0 : netPayablePen,
        currency: 'PEN',
        status,
        sourceType: 'COMPRA',
        sourceId: p.id,
        derivedAuto: true,
      });
    }
  });

  // ---- 3. Compras No Domiciliados (Anexo 9 -> Diario 6323 vs 4699 + IGV no dom.) ----
  nonResMerged.forEach((n, idx) => {
    const tc = getPenFactor(n.currency, n.exchangeRate);
    const basePen = round2(n.taxBase * tc);
    const igvPen = round2(n.igv * tc);
    if (basePen <= 0 && igvPen <= 0) return;

    const entryCode = `NDM-${period}-${String(idx + 1).padStart(4, '0')}`;
    const desc = `ND ${n.docType} ${n.series || ''}-${n.docNumber} ${n.vendorName}`.slice(0, 195);
    const srcId = sanitizeIdPart(n.id);
    const status = n.status === '8' || n.status === '9' ? n.status : '1';

    const linkedPurchase = n.id.startsWith('nd-from-cmp-')
      ? params.purchases.find((p) => p.id === n.id.slice('nd-from-cmp-'.length))
      : undefined;
    const ndAccount = linkedPurchase?.expenseAccountCode?.trim() || '6323';

    let line = 1;
    if (basePen > 0) {
      pushEntry(`drv-${period}-NDM-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: ndAccount,
        accountName: findAccountName(accounts, ndAccount, 'Asesoría contable / Servicios no domiciliados'),
        operationDate: n.issueDate,
        description: desc,
        debit: basePen,
        credit: 0,
        currency: 'PEN',
        status,
        sourceType: 'NO_DOM',
        sourceId: n.id,
        sourceField: 'taxBase',
        originCode: '09',
        derivedAuto: true,
      });
      line += 1;

      pushEntry(`drv-${period}-NDM-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: '4699',
        accountName: findAccountName(accounts, '4699', 'Otras cuentas por pagar diversas'),
        operationDate: n.issueDate,
        description: desc,
        debit: 0,
        credit: basePen,
        currency: 'PEN',
        status,
        sourceType: 'NO_DOM',
        sourceId: n.id,
        sourceField: 'total',
        originCode: '09',
        derivedAuto: true,
      });
      line += 1;
    }

    // IGV utilización de servicios no domiciliados: 1673 (crédito fiscal) / 40111 (obligación)
    if (igvPen > 0) {
      pushEntry(`drv-${period}-NDM-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: '1673',
        accountName: findAccountName(accounts, '1673', 'IGV por acreditar - No domiciliados'),
        operationDate: n.issueDate,
        description: `IGV utilización servicios ${n.docNumber}`.slice(0, 195),
        debit: igvPen,
        credit: 0,
        currency: 'PEN',
        status,
        sourceType: 'NO_DOM',
        sourceId: n.id,
        sourceField: 'igv',
        originCode: '09',
        derivedAuto: true,
      });
      line += 1;

      pushEntry(`drv-${period}-NDM-${srcId}-L${line}`, {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: '40111',
        accountName: findAccountName(accounts, '40111', 'IGV - Cuenta propia (Utilización servicios)'),
        operationDate: n.issueDate,
        description: `IGV utilización servicios ${n.docNumber}`.slice(0, 195),
        debit: 0,
        credit: igvPen,
        currency: 'PEN',
        status,
        sourceType: 'NO_DOM',
        sourceId: n.id,
        sourceField: 'igv',
        originCode: '09',
        derivedAuto: true,
      });
    }
  });

  return { journalIds, journalEntries, cashBankIds, cashBankMovements };
}

/**
 * Concilia los totales de los registros SUNAT (RVIE, RCE, No Domiciliados)
 * contra las líneas correspondientes del Libro Diario en moneda funcional PEN.
 */
export function conciliarLibrosVsAsientos(params: {
  period: string;
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  nonResident: NonResidentPurchase[];
  journalEntries: JournalEntry[];
  tolerance?: number;
}): ReconciliationResult {
  const tolerance = params.tolerance ?? 0.02;
  const { period } = params;

  const sales = params.sales.filter((s) => s.period === period && s.status !== '2');
  const regularPurchases = params.purchases.filter(
    (p) => p.period === period && p.includedInRce && !p.isNonResident
  );
  const ndMerged = mergeNonResidentSources(period, params.purchases, params.nonResident);
  const journal = params.journalEntries.filter((j) => j.period === period);

  // Totales en registros SUNAT (signo invertido para Nota de Crédito 07)
  const rvieBase = round2(
    sales.reduce((acc, s) => {
      const sign = s.docType === '07' ? -1 : 1;
      return acc + sign * (s.taxBase + s.exemptAmount) * getPenFactor(s.currency, s.exchangeRate);
    }, 0)
  );
  const rvieIgv = round2(
    sales.reduce((acc, s) => {
      const sign = s.docType === '07' ? -1 : 1;
      return acc + sign * s.igv * getPenFactor(s.currency, s.exchangeRate);
    }, 0)
  );
  const rvieTotal = round2(rvieBase + rvieIgv);

  const rceTotal = round2(
    regularPurchases.reduce((acc, p) => {
      const sign = p.docType === '07' ? -1 : 1;
      return acc + sign * (p.taxBase + p.nonTaxable + p.igv) * getPenFactor(p.currency, p.exchangeRate);
    }, 0)
  );
  const rceIgvCredit = round2(
    regularPurchases.reduce((acc, p) => {
      if (!p.creditFiscalValid || p.sscoFlagged) return acc;
      const sign = p.docType === '07' ? -1 : 1;
      return acc + sign * p.igv * getPenFactor(p.currency, p.exchangeRate);
    }, 0)
  );

  const ndBase = round2(
    ndMerged.reduce((acc, n) => acc + n.taxBase * getPenFactor(n.currency, n.exchangeRate), 0)
  );

  // Totales en Libro Diario (netos por naturaleza, excluyendo destinos/cierres/dif. cambio)
  const jSalesBase = round2(
    journal
      .filter(
        (j) =>
          j.sourceType !== 'DESTINO' &&
          j.sourceType !== 'CIERRE' &&
          j.sourceType !== 'DIF_CAMBIO' &&
          ((j.sourceType === 'VENTA' && j.sourceField === 'taxBase') ||
            j.accountCode.startsWith('70') ||
            j.accountCode.startsWith('75'))
      )
      .reduce((acc, j) => acc + (j.credit - j.debit), 0)
  );
  const jSalesIgv = round2(
    journal
      .filter((j) => j.sourceType === 'VENTA' && j.accountCode === '40111')
      .reduce((acc, j) => acc + (j.credit - j.debit), 0)
  );
  const jSalesTotal = round2(jSalesBase + jSalesIgv);

  const jPurchasesTotal = round2(
    journal
      .filter(
        (j) =>
          j.sourceType === 'COMPRA' &&
          (j.accountCode.startsWith('6') ||
            j.accountCode.startsWith('3') ||
            j.accountCode === '1673')
      )
      .reduce((acc, j) => acc + (j.debit - j.credit), 0)
  );
  const jPurchasesIgv = round2(
    journal
      .filter((j) => j.sourceType === 'COMPRA' && j.accountCode === '1673')
      .reduce((acc, j) => acc + (j.debit - j.credit), 0)
  );

  const jNdBase = round2(
    journal
      .filter(
        (j) =>
          j.sourceType === 'NO_DOM' &&
          (j.sourceField === 'taxBase' || j.accountCode.startsWith('6') || j.accountCode.startsWith('3'))
      )
      .reduce((acc, j) => acc + (j.debit - j.credit), 0)
  );

  const makeLine = (
    concept: string,
    bookRef: string,
    registerTotal: number,
    journalTotal: number,
    note?: string
  ): ReconciliationLine => {
    const difference = round2(registerTotal - journalTotal);
    return {
      concept,
      bookRef,
      registerTotal,
      journalTotal,
      difference,
      ok: Math.abs(difference) <= tolerance,
      note,
    };
  };

  const lines: ReconciliationLine[] = [
    makeLine('Ventas — Base + Exonerado (PEN)', 'RVIE vs 70x/75x', rvieBase, jSalesBase),
    makeLine('Ventas — IGV Débito Fiscal (PEN)', 'RVIE vs 40111', rvieIgv, jSalesIgv),
    makeLine('Ventas — Total Comprobantes (PEN)', 'RVIE vs Diario', rvieTotal, jSalesTotal),
    makeLine('Compras — IGV Crédito Fiscal (PEN)', 'RCE vs 1673', rceIgvCredit, jPurchasesIgv),
    makeLine('Compras — Total c/ IGV (PEN)', 'RCE vs 6x/3x+1673', rceTotal, jPurchasesTotal),
    makeLine('No Domiciliados — Base (PEN)', 'Anexo 9 vs 6x/3x', ndBase, jNdBase),
  ];

  return {
    ok: lines.every((l) => l.ok),
    tolerance,
    lines,
  };
}

export interface RunOrchestratorParams {
  taxpayer: Taxpayer;
  period: string;
  requestedMode: 'AUTO' | 'SIRE' | 'PLE_LEGACY';
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  nonResident: NonResidentPurchase[];
  accounts: Account[];
  existingJournal: JournalEntry[];
  existingCashBank: CashBankMovement[];
  existingExportLogs: ExportLog[];
  inventoryItems?: InventoryItem[];
  inventoryMovements?: InventoryMovement[];
}

/**
 * Orquestador principal de 10 pasos para derivar, validar, conciliar y empaquetar
 * los libros electrónicos SUNAT (PLE / SIRE), incluyendo los libros de inventarios RMT.
 */
export class GeneradorLibros {
  async ejecutar(params: RunOrchestratorParams): Promise<OrchestratorRunResult> {
    const { taxpayer, period, requestedMode } = params;
    const batchId = `BAT-${taxpayer.ruc}-${period}-${Date.now().toString(36).toUpperCase()}`;
    const startedAt = new Date().toISOString();
    const steps: OrchestratorStepResult[] = [];

    // ---- PASO 1: Chequeo de suficiencia ----
    const sufficiency = chequearSuficiencia({
      taxpayer,
      period,
      sales: params.sales,
      purchases: params.purchases,
      nonResident: params.nonResident,
      accounts: params.accounts,
      journal: params.existingJournal,
      cashBank: params.existingCashBank,
      inventoryItems: params.inventoryItems,
      inventoryMovements: params.inventoryMovements,
    });
    steps.push({
      step: 1,
      key: 'suficiencia',
      title: 'chequearSuficiencia(ruc, período)',
      status: sufficiency.overallReady ? 'OK' : 'WARN',
      detail: sufficiency.overallReady
        ? `Campos obligatorios completos. ${sufficiency.totalDerived} campo(s) opcional(es) serán derivados automáticamente.`
        : `Se detectaron ${sufficiency.totalBlockers} campo(s) obligatorio(s) faltante(s).`,
      metrics: [
        `Bloqueantes: ${sufficiency.totalBlockers}`,
        `Derivados: ${sufficiency.totalDerived}`,
      ],
    });

    // ---- PASO 2: Bloqueo estricto si faltan obligatorios ----
    if (!sufficiency.overallReady) {
      const blockedReason = `Generación bloqueada: completa los ${sufficiency.totalBlockers} campo(s) obligatorio(s) en los comprobantes de origen antes de emitir TXT.`;
      steps.push({
        step: 2,
        key: 'bloqueo',
        title: 'Validación de bloqueo normativo',
        status: 'BLOCKED',
        detail: blockedReason,
      });
      for (let i = 3; i <= 10; i += 1) {
        steps.push({
          step: i,
          key: `skip-${i}`,
          title: STEP_TITLES[i],
          status: 'SKIPPED',
          detail: 'Omitido hasta resolver los campos obligatorios faltantes.',
        });
      }
      return {
        batchId,
        ruc: taxpayer.ruc,
        period,
        startedAt,
        completed: false,
        blockedReason,
        steps,
        sufficiency,
        derivedJournalEntries: [],
        derivedJournalIds: [],
        derivedCashBankMovements: [],
        derivedCashBankIds: [],
        reconciliation: { ok: false, tolerance: 0.02, lines: [] },
        artifacts: [],
        doubleEntryOk: false,
        totalDebit: 0,
        totalCredit: 0,
        ledgerBalanceOk: false,
        cashBankBalanceOk: false,
        overdraftWarnings: [],
      };
    }
    steps.push({
      step: 2,
      key: 'bloqueo',
      title: 'Validación de bloqueo normativo',
      status: 'OK',
      detail: 'Sin bloqueantes obligatorios; se habilita la derivación contable.',
    });

    // ---- PASO 3: Derivar asientos y Caja/Bancos (idempotente) ----
    const derived = derivarAsientos({
      taxpayer,
      period,
      sales: params.sales,
      purchases: params.purchases,
      nonResident: params.nonResident,
      accounts: params.accounts,
    });
    const derivedSet = new Set(derived.journalIds);
    const manualJournal = params.existingJournal.filter(
      (j) => !j.derivedAuto && !derivedSet.has(j.id)
    );
    const mergedJournal: JournalEntry[] = [
      ...manualJournal,
      ...derived.journalEntries.map((data, idx) => ({
        ...data,
        id: derived.journalIds[idx],
        ownerId: taxpayer.ownerId,
      })),
    ];

    const derivedCbSet = new Set(derived.cashBankIds);
    const manualCb = params.existingCashBank.filter(
      (m) => !m.derivedAuto && !derivedCbSet.has(m.id)
    );
    const mergedCashBank: CashBankMovement[] = [
      ...manualCb,
      ...derived.cashBankMovements.map((data, idx) => ({
        ...data,
        id: derived.cashBankIds[idx],
        ownerId: taxpayer.ownerId,
      })),
    ];

    steps.push({
      step: 3,
      key: 'derivar',
      title: 'derivarAsientos(ruc, período)',
      status: 'OK',
      detail: `Se derivaron ${derived.journalEntries.length} línea(s) de Diario y ${derived.cashBankMovements.length} movimiento(s) de Caja/Bancos con IDs deterministas.`,
      metrics: [
        `Asientos derivados: ${derived.journalEntries.length}`,
        `Caja/Bancos derivados: ${derived.cashBankMovements.length}`,
      ],
    });

    // ---- PASO 4: generarDiario() -> Partida doble ----
    const periodJournal = mergedJournal.filter((j) => j.period === period);
    const totalDebit = round2(periodJournal.reduce((acc, j) => acc + j.debit, 0));
    const totalCredit = round2(periodJournal.reduce((acc, j) => acc + j.credit, 0));
    const doubleEntryOk = Math.abs(totalDebit - totalCredit) <= 0.01;
    const journalTxt = generateJournalTxt({
      taxpayer,
      period,
      entries: mergedJournal,
    });
    steps.push({
      step: 4,
      key: 'diario',
      title: `generarDiario() (${journalTxt.bookCode})`,
      status: doubleEntryOk ? 'OK' : 'BLOCKED',
      detail: doubleEntryOk
        ? `Partida doble cuadrada (${fmtAmount(totalDebit)} = ${fmtAmount(totalCredit)}).`
        : `Descuadre detectado: Debe ${fmtAmount(totalDebit)} ≠ Haber ${fmtAmount(totalCredit)}.`,
      metrics: [
        `Debe: S/ ${fmtAmount(totalDebit)}`,
        `Haber: S/ ${fmtAmount(totalCredit)}`,
        `Dif: S/ ${fmtAmount(totalDebit - totalCredit)}`,
      ],
    });

    // ---- PASO 5: generarMayor() -> Validar saldos ----
    const ledgerRows = buildLedgerFromJournal(mergedJournal, period);
    const ledgerBalanceOk = ledgerRows.every((r) => {
      const expected = round2(r.openingDebit - r.openingCredit + r.periodDebit - r.periodCredit);
      const actual = round2(r.closingDebit - r.closingCredit);
      return Math.abs(expected - actual) <= 0.01;
    });
    const ledgerTxt = generateLedgerTxt({
      taxpayer,
      period,
      entries: mergedJournal,
    });
    steps.push({
      step: 5,
      key: 'mayor',
      title: 'generarMayor() (060100)',
      status: ledgerBalanceOk ? 'OK' : 'WARN',
      detail: ledgerBalanceOk
        ? `${ledgerRows.length} cuenta(s) cuadradas: Saldo Inicial + Debe − Haber = Saldo Final.`
        : 'Una o más cuentas presentan inconsistencia de saldo.',
      metrics: [`Cuentas con movimiento: ${ledgerRows.length}`],
    });

    // ---- PASO 6: generarCajaBancos() -> Sobregiros y medios de pago ----
    const cajaTxt = generateCashBankTxt({
      taxpayer,
      period,
      movements: mergedCashBank,
      kind: '010100',
    });
    const bancosTxt = generateCashBankTxt({
      taxpayer,
      period,
      movements: mergedCashBank,
      kind: '010200',
    });

    const overdraftWarnings: string[] = [];
    const balanceByAcc = new Map<string, number>();
    const periodCb = mergedCashBank
      .filter((m) => m.period === period)
      .sort((a, b) => a.operationDate.localeCompare(b.operationDate));
    for (const m of periodCb) {
      const next = round2((balanceByAcc.get(m.accountCode) || 0) + m.inflow - m.outflow);
      balanceByAcc.set(m.accountCode, next);
      if (next < -0.01) {
        overdraftWarnings.push(
          `Sobregiro en cuenta ${m.accountCode} (${m.operationDate}): saldo acumulado S/ ${fmtAmount(next)}.`
        );
      }
    }
    const cashBankBalanceOk = overdraftWarnings.length === 0;
    steps.push({
      step: 6,
      key: 'cajabancos',
      title: 'generarCajaBancos() (010100 / 010200)',
      status: cashBankBalanceOk ? 'OK' : 'WARN',
      detail: cashBankBalanceOk
        ? `Caja (${cajaTxt.rowCount} mov.) y Bancos (${bancosTxt.rowCount} mov.) sin sobregiros.`
        : `${overdraftWarnings.length} alerta(s) de sobregiro en cuentas 10x (falta saldo inicial o ingreso previo).`,
      metrics: [`Caja: ${cajaTxt.rowCount}`, `Bancos: ${bancosTxt.rowCount}`],
    });

    // ---- PASO 7: generarVentas() / generarCompras() / generarNoDomiciliados() ----
    const nonResMerged = mergeNonResidentSources(period, params.purchases, params.nonResident);
    const salesTxt = generateSalesTxt({
      taxpayer,
      period,
      sales: params.sales,
      requestedMode,
    });
    const purchasesTxt = generatePurchasesTxt({
      taxpayer,
      period,
      purchases: params.purchases.filter((p) => !p.isNonResident),
      requestedMode,
    });
    const nonResTxt = generateNonResidentTxt({
      taxpayer,
      period,
      items: nonResMerged,
    });

    const anyBlockedBySire = salesTxt.blockedBySireRule || purchasesTxt.blockedBySireRule;
    steps.push({
      step: 7,
      key: 'registros',
      title: 'generarVentas() / Compras() / NoDom()',
      status: anyBlockedBySire ? 'WARN' : 'OK',
      detail: anyBlockedBySire
        ? 'Se aplicó bloqueo anti-duplicidad SIRE sobre códigos PLE históricos (080100/140100).'
        : `RVIE (${salesTxt.rowCount}), RCE (${purchasesTxt.rowCount}), No Dom. (${nonResTxt.rowCount}).`,
      metrics: [
        `RVIE: ${salesTxt.rowCount}`,
        `RCE: ${purchasesTxt.rowCount}`,
        `No Dom: ${nonResTxt.rowCount}`,
      ],
    });

    // ---- PASO 8: conciliar() ----
    const reconciliation = conciliarLibrosVsAsientos({
      period,
      sales: params.sales,
      purchases: params.purchases,
      nonResident: params.nonResident,
      journalEntries: mergedJournal,
    });
    steps.push({
      step: 8,
      key: 'conciliar',
      title: 'conciliar() (Registros vs Diario)',
      status: reconciliation.ok ? 'OK' : 'WARN',
      detail: reconciliation.ok
        ? 'Todos los registros tributarios concilian exactamente con el Libro Diario.'
        : 'Existen diferencias entre los registros SUNAT y el Libro Diario (revisa asientos manuales o redondeos).',
      metrics: reconciliation.lines
        .filter((l) => !l.ok)
        .map((l) => `${l.concept}: dif ${fmtAmount(l.difference)}`),
    });

    // ---- PASO 9: exportarTXT() con versionamiento y checksum ----
    const invItems = params.inventoryItems || [];
    const invMovs = params.inventoryMovements || [];
    const invBal31Txt = generateInventoryBalanceSheetTxt({
      taxpayer,
      period,
      entries: mergedJournal,
    });
    const invBal37Txt = generateInventoryDetail20Txt({
      taxpayer,
      period,
      items: invItems,
      movements: invMovs,
    });
    const invBal317Txt = generateTrialBalance317Txt({
      taxpayer,
      period,
      entries: mergedJournal,
    });
    const invFisicoTxt = generatePhysicalInventoryTxt({
      taxpayer,
      period,
      items: invItems,
      movements: invMovs,
    });
    const invValorizadoTxt = generateValuedInventoryTxt({
      taxpayer,
      period,
      items: invItems,
      movements: invMovs,
    });

    const rawResults = [
      salesTxt,
      purchasesTxt,
      nonResTxt,
      journalTxt,
      ledgerTxt,
      cajaTxt,
      bancosTxt,
      invBal31Txt,
      invBal37Txt,
      invBal317Txt,
      invFisicoTxt,
      invValorizadoTxt,
    ];
    const artifacts: GeneratedBookArtifact[] = [];
    for (const r of rawResults) {
      const priorVersions = params.existingExportLogs.filter(
        (l) => l.period === period && l.bookCode === r.bookCode
      );
      const nextVersion =
        priorVersions.length > 0
          ? Math.max(...priorVersions.map((v) => v.version || 1)) + 1
          : 1;
      const checksum = await computeChecksum(r.content || r.fileName);
      artifacts.push({
        book: r.bookKey as BookKey,
        bookCode: r.bookCode,
        regime: r.regime,
        fileName: r.fileName,
        content: r.content,
        rowCount: r.rowCount,
        checksum,
        version: nextVersion,
        errors: r.validationErrors,
        warnings: r.validationWarnings,
        blockedBySireAntiDup: r.blockedBySireRule,
      });
    }
    const totalErrors = artifacts.reduce((acc, a) => acc + a.errors.length, 0);
    steps.push({
      step: 9,
      key: 'exportar',
      title: 'exportarTXT() (33 chars · UTF-8 · "|")',
      status: totalErrors === 0 ? 'OK' : 'WARN',
      detail: `${artifacts.length} archivo(s) preparado(s) con nomenclatura de 33 caracteres y checksum SHA-256.`,
      metrics: [`Archivos listos: ${artifacts.filter((a) => a.errors.length === 0).length}/${artifacts.length}`],
    });

    // ---- PASO 10: Listo para constancias versionadas ----
    steps.push({
      step: 10,
      key: 'constancias',
      title: 'Registrar constancias versionadas',
      status: 'OK',
      detail: `Lote ${batchId} listo. Al guardar/descargar se registra una nueva versión auditable sin duplicar asientos.`,
    });

    return {
      batchId,
      ruc: taxpayer.ruc,
      period,
      startedAt,
      completed: true,
      steps,
      sufficiency,
      derivedJournalEntries: derived.journalEntries,
      derivedJournalIds: derived.journalIds,
      derivedCashBankMovements: derived.cashBankMovements,
      derivedCashBankIds: derived.cashBankIds,
      reconciliation,
      artifacts,
      doubleEntryOk,
      totalDebit,
      totalCredit,
      ledgerBalanceOk,
      cashBankBalanceOk,
      overdraftWarnings,
    };
  }
}

const STEP_TITLES: Record<number, string> = {
  3: 'derivarAsientos(ruc, período)',
  4: 'generarDiario() (partida doble)',
  5: 'generarMayor() (saldos 6.1)',
  6: 'generarCajaBancos() (1.1 / 1.2)',
  7: 'generarVentas() / Compras() / NoDom()',
  8: 'conciliar() (Registros vs Diario)',
  9: 'exportarTXT() (33 chars · UTF-8 · "|")',
  10: 'Registrar constancias versionadas',
};
