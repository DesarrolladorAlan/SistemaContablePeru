import * as XLSX from 'xlsx';
import {
  Account,
  BankReconciliationMatch,
  BankReconciliationResult,
  BankStatementRow,
  CashBankMovement,
  EntryTemplate,
  ExchangeRate,
  FinancialStatementData,
  FinancialStatementLine,
  JournalEntry,
  OpenDocItem,
  PurchaseDoc,
  SaleDoc,
  Taxpayer,
  WorkSheetRow,
} from '../types';

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10000) / 10000;
}

function sanitizeIdPart(v: string): string {
  return (v || 'x').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'x';
}

export function findAccountName(accounts: Account[], code: string, fallback = 'Cuenta PCGE'): string {
  return accounts.find((a) => a.code === code)?.name || fallback;
}

export function periodLastDate(period: string): string {
  if (!/^\d{6}$/.test(period)) return new Date().toISOString().slice(0, 10);
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(4, 6));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

/**
 * Busca el tipo de cambio SUNAT exacto o el inmediato anterior disponible.
 */
export function lookupExchangeRateForDate(
  rates: ExchangeRate[],
  date: string
): ExchangeRate | undefined {
  if (!rates || rates.length === 0 || !date) return undefined;
  const exact = rates.find((r) => r.date === date);
  if (exact) return exact;
  const prior = rates
    .filter((r) => r.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date));
  return prior[0];
}

/**
 * Obtiene el tipo de cambio de cierre del período (última fecha <= fin de mes).
 */
export function getClosingRatesForPeriod(
  rates: ExchangeRate[],
  period: string
): { buyRate: number; sellRate: number; date: string } | null {
  if (!rates || rates.length === 0) return null;
  const endDate = periodLastDate(period);
  const hit = lookupExchangeRateForDate(rates, endDate);
  if (!hit) return null;
  return { buyRate: hit.buyRate, sellRate: hit.sellRate, date: hit.date };
}

/**
 * Genera el siguiente número de voucher mensual por Origen/Subdiario: {originCode}-{period}-{0001}
 */
export function nextOriginEntryCode(
  originCode: string,
  period: string,
  entries: JournalEntry[]
): string {
  const safeOrigin = /^\d{2}$/.test(originCode) ? originCode : '05';
  const prefix = `${safeOrigin}-${period}-`;
  let maxSeq = 0;
  for (const e of entries) {
    if (e.period !== period) continue;
    if (e.entryCode.startsWith(prefix)) {
      const num = parseInt(e.entryCode.slice(prefix.length), 10);
      if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
    } else if (e.originCode === safeOrigin) {
      const parts = e.entryCode.split('-');
      const tail = parseInt(parts[parts.length - 1] || '', 10);
      if (Number.isFinite(tail) && tail > maxSeq) maxSeq = tail;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * Amarres automáticos (Destinos PCGE estilo SISCONT):
 * Para cada línea de naturaleza (60x -> 20/61, 62x-68x -> 94/95/79) cuya cuenta
 * tenga configurado `destDebitAccount` y `destCreditAccount`, genera asientos
 * de destino idempotentes con ID `amg-{period}-{hash}`.
 */
export function generateAmarresEntries(
  period: string,
  journalEntries: JournalEntry[],
  accounts: Account[]
): Array<{ id: string; data: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'> }> {
  const accountMap = new Map<string, Account>();
  for (const a of accounts) {
    accountMap.set(a.code, a);
  }

  const out: Array<{ id: string; data: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'> }> = [];
  const periodEntries = journalEntries.filter(
    (j) => j.period === period && j.sourceType !== 'DESTINO' && j.sourceType !== 'CIERRE'
  );

  let seq = 1;
  for (const j of periodEntries) {
    const acc = accountMap.get(j.accountCode);
    if (!acc || !acc.destDebitAccount || !acc.destCreditAccount) continue;
    const netAmount = round2(j.debit - j.credit);
    if (Math.abs(netAmount) < 0.01) continue;

    const isPositive = netAmount > 0;
    const absAmount = Math.abs(netAmount);
    const hasSplit =
      Boolean(acc.destDebitAccount2) &&
      typeof acc.destPercent1 === 'number' &&
      acc.destPercent1 > 0 &&
      acc.destPercent1 < 100;
    const pct1 = hasSplit ? acc.destPercent1! : 100;
    const amt1 = hasSplit ? round2((absAmount * pct1) / 100) : absAmount;
    const amt2 = hasSplit ? round2(absAmount - amt1) : 0;

    const entryCode = `08-${period}-${String(seq).padStart(4, '0')}`;
    const baseId = `amg-${period}-${sanitizeIdPart(j.id)}`;
    const desc = `Destino ${j.accountCode} · ${j.description}`.slice(0, 195);

    let line = 1;
    // Debe destino 1
    out.push({
      id: `${baseId}-L${line}`,
      data: {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: acc.destDebitAccount,
        accountName: findAccountName(accounts, acc.destDebitAccount, 'Cuenta destino'),
        operationDate: j.operationDate,
        description: desc,
        debit: isPositive ? amt1 : 0,
        credit: isPositive ? 0 : amt1,
        currency: 'PEN',
        status: j.status,
        sourceType: 'DESTINO',
        sourceId: j.id,
        sourceField: 'dest1',
        costCenter: j.costCenter,
        originCode: '08',
        derivedAuto: true,
      },
    });
    line += 1;

    // Debe destino 2 (si hay reparto %)
    if (hasSplit && acc.destDebitAccount2 && amt2 > 0) {
      out.push({
        id: `${baseId}-L${line}`,
        data: {
          period,
          entryCode,
          lineNumber: String(line).padStart(3, '0'),
          accountCode: acc.destDebitAccount2,
          accountName: findAccountName(accounts, acc.destDebitAccount2, 'Cuenta destino 2'),
          operationDate: j.operationDate,
          description: desc,
          debit: isPositive ? amt2 : 0,
          credit: isPositive ? 0 : amt2,
          currency: 'PEN',
          status: j.status,
          sourceType: 'DESTINO',
          sourceId: j.id,
          sourceField: 'dest2',
          costCenter: j.costCenter,
          originCode: '08',
          derivedAuto: true,
        },
      });
      line += 1;
    }

    // Haber contrapartida (6111 / 791)
    out.push({
      id: `${baseId}-L${line}`,
      data: {
        period,
        entryCode,
        lineNumber: String(line).padStart(3, '0'),
        accountCode: acc.destCreditAccount,
        accountName: findAccountName(accounts, acc.destCreditAccount, 'Contrapartida destino'),
        operationDate: j.operationDate,
        description: desc,
        debit: isPositive ? 0 : absAmount,
        credit: isPositive ? absAmount : 0,
        currency: 'PEN',
        status: j.status,
        sourceType: 'DESTINO',
        sourceId: j.id,
        sourceField: 'destCredit',
        costCenter: j.costCenter,
        originCode: '08',
        derivedAuto: true,
      },
    });

    seq += 1;
  }

  return out;
}

/**
 * Construye líneas balanceadas a partir de una plantilla de Asiento Tipo ("Mago" SISCONT).
 */
export function buildTemplateJournalLines(params: {
  template: EntryTemplate;
  totalAmount: number;
  operationDate: string;
  period: string;
  entryCode: string;
  glosa?: string;
  accounts: Account[];
  costCenter?: string;
  includeDestination?: boolean;
}): Array<Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'>> {
  const { template, totalAmount, operationDate, period, entryCode, accounts } = params;
  const total = round2(totalAmount);
  if (total <= 0) return [];

  const desc = (params.glosa?.trim() || template.defaultGlosa).slice(0, 195);
  const cc = params.costCenter?.trim() || template.defaultCostCenter || undefined;
  const lines: Array<Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'>> = [];

  let lineNo = 1;
  let baseForDest = total;

  if (template.taxMode === 'IGV_18') {
    const base = round2(total / 1.18);
    const igv = round2(total - base);
    const taxAcc = template.taxAccount || '1673';
    baseForDest = base;
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.debitAccount,
      accountName: findAccountName(accounts, template.debitAccount, 'Gasto / Compra'),
      operationDate,
      description: desc,
      debit: base,
      credit: 0,
      currency: 'PEN',
      status: '1',
      sourceType: 'PLANTILLA',
      sourceId: template.id,
      costCenter: cc,
      originCode: template.originCode,
    });
    if (igv > 0) {
      lines.push({
        period,
        entryCode,
        lineNumber: String(lineNo++).padStart(3, '0'),
        accountCode: taxAcc,
        accountName: findAccountName(accounts, taxAcc, 'IGV por acreditar'),
        operationDate,
        description: `IGV · ${desc}`.slice(0, 195),
        debit: igv,
        credit: 0,
        currency: 'PEN',
        status: '1',
        sourceType: 'PLANTILLA',
        sourceId: template.id,
        costCenter: cc,
        originCode: template.originCode,
      });
    }
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.creditAccount,
      accountName: findAccountName(accounts, template.creditAccount, 'Cuenta por pagar'),
      operationDate,
      description: desc,
      debit: 0,
      credit: total,
      currency: 'PEN',
      status: '1',
      sourceType: 'PLANTILLA',
      sourceId: template.id,
      costCenter: cc,
      originCode: template.originCode,
    });
  } else if (template.taxMode === 'RET_4TA_8') {
    const retention = round2(total * 0.08);
    const netPayable = round2(total - retention);
    const taxAcc = template.taxAccount || '40172';
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.debitAccount,
      accountName: findAccountName(accounts, template.debitAccount, 'Honorarios'),
      operationDate,
      description: desc,
      debit: total,
      credit: 0,
      currency: 'PEN',
      status: '1',
      sourceType: 'PLANTILLA',
      sourceId: template.id,
      costCenter: cc,
      originCode: template.originCode,
    });
    if (retention > 0) {
      lines.push({
        period,
        entryCode,
        lineNumber: String(lineNo++).padStart(3, '0'),
        accountCode: taxAcc,
        accountName: findAccountName(accounts, taxAcc, 'Renta 4ta categoría por pagar'),
        operationDate,
        description: `Retención 8% · ${desc}`.slice(0, 195),
        debit: 0,
        credit: retention,
        currency: 'PEN',
        status: '1',
        sourceType: 'PLANTILLA',
        sourceId: template.id,
        costCenter: cc,
        originCode: template.originCode,
      });
    }
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.creditAccount,
      accountName: findAccountName(accounts, template.creditAccount, 'Cuenta por pagar'),
      operationDate,
      description: desc,
      debit: 0,
      credit: netPayable,
      currency: 'PEN',
      status: '1',
      sourceType: 'PLANTILLA',
      sourceId: template.id,
      costCenter: cc,
      originCode: template.originCode,
    });
  } else {
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.debitAccount,
      accountName: findAccountName(accounts, template.debitAccount, 'Cuenta de cargo'),
      operationDate,
      description: desc,
      debit: total,
      credit: 0,
      currency: 'PEN',
      status: '1',
      sourceType: 'PLANTILLA',
      sourceId: template.id,
      costCenter: cc,
      originCode: template.originCode,
    });
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.creditAccount,
      accountName: findAccountName(accounts, template.creditAccount, 'Cuenta de abono'),
      operationDate,
      description: desc,
      debit: 0,
      credit: total,
      currency: 'PEN',
      status: '1',
      sourceType: 'PLANTILLA',
      sourceId: template.id,
      costCenter: cc,
      originCode: template.originCode,
    });
  }

  // Opcional: incluir destino automático en el mismo voucher
  if (
    params.includeDestination !== false &&
    template.destDebitAccount &&
    template.destCreditAccount &&
    baseForDest > 0
  ) {
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.destDebitAccount,
      accountName: findAccountName(accounts, template.destDebitAccount, 'Cuenta destino'),
      operationDate,
      description: `Destino · ${desc}`.slice(0, 195),
      debit: baseForDest,
      credit: 0,
      currency: 'PEN',
      status: '1',
      sourceType: 'DESTINO',
      sourceId: template.id,
      costCenter: cc,
      originCode: '08',
    });
    lines.push({
      period,
      entryCode,
      lineNumber: String(lineNo++).padStart(3, '0'),
      accountCode: template.destCreditAccount,
      accountName: findAccountName(accounts, template.destCreditAccount, 'Cargas imputables'),
      operationDate,
      description: `Destino · ${desc}`.slice(0, 195),
      debit: 0,
      credit: baseForDest,
      currency: 'PEN',
      status: '1',
      sourceType: 'DESTINO',
      sourceId: template.id,
      costCenter: cc,
      originCode: '08',
    });
  }

  return lines;
}

/**
 * Hoja de Trabajo de 10 columnas + Estados Financieros PCGE (acumulado hasta el período).
 */
export function computeWorkSheet(
  period: string,
  journalEntries: JournalEntry[],
  accounts: Account[],
  upToPeriod = true
): FinancialStatementData {
  const entries = journalEntries.filter((j) =>
    upToPeriod ? j.period <= period : j.period === period
  );

  const map = new Map<string, { name: string; sumDebit: number; sumCredit: number }>();
  const ccMap = new Map<string, { debit: number; credit: number }>();

  for (const j of entries) {
    const prev = map.get(j.accountCode) || {
      name: j.accountName || findAccountName(accounts, j.accountCode),
      sumDebit: 0,
      sumCredit: 0,
    };
    prev.sumDebit = round2(prev.sumDebit + j.debit);
    prev.sumCredit = round2(prev.sumCredit + j.credit);
    map.set(j.accountCode, prev);

    if (j.costCenter && j.costCenter.trim()) {
      const ccKey = j.costCenter.trim().toUpperCase();
      const cPrev = ccMap.get(ccKey) || { debit: 0, credit: 0 };
      cPrev.debit = round2(cPrev.debit + j.debit);
      cPrev.credit = round2(cPrev.credit + j.credit);
      ccMap.set(ccKey, cPrev);
    }
  }

  const codes = Array.from(map.keys()).sort((a, b) => a.localeCompare(b));
  const rows: WorkSheetRow[] = [];

  const totals = {
    sumDebit: 0,
    sumCredit: 0,
    balDebit: 0,
    balCredit: 0,
    asset: 0,
    liabilityEquity: 0,
    natLoss: 0,
    natGain: 0,
    funLoss: 0,
    funGain: 0,
  };

  for (const code of codes) {
    const agg = map.get(code)!;
    const elem = code.charAt(0);
    const diff = round2(agg.sumDebit - agg.sumCredit);
    const balDebit = diff > 0 ? diff : 0;
    const balCredit = diff < 0 ? Math.abs(diff) : 0;

    let asset = 0;
    let liabilityEquity = 0;
    let natLoss = 0;
    let natGain = 0;
    let funLoss = 0;
    let funGain = 0;

    // Clasificación estándar PCGE (Perú)
    if (['1', '2', '3', '4', '5'].includes(elem)) {
      asset = balDebit;
      liabilityEquity = balCredit;
    }
    if (['6'].includes(elem)) {
      natLoss = balDebit;
      natGain = balCredit;
    }
    if (code.startsWith('69')) {
      // Costo de ventas aparece en Función
      funLoss = balDebit;
      funGain = balCredit;
    }
    if (['7'].includes(elem)) {
      if (code.startsWith('79')) {
        // Cargas imputables no van a Naturaleza ni Función
      } else {
        natLoss = balDebit;
        natGain = balCredit;
        funLoss = balDebit;
        funGain = balCredit;
      }
    }
    if (['9'].includes(elem)) {
      funLoss = balDebit;
      funGain = balCredit;
    }

    rows.push({
      accountCode: code,
      accountName: agg.name,
      element: elem,
      sumDebit: agg.sumDebit,
      sumCredit: agg.sumCredit,
      balDebit,
      balCredit,
      asset,
      liabilityEquity,
      natLoss,
      natGain,
      funLoss,
      funGain,
    });

    totals.sumDebit = round2(totals.sumDebit + agg.sumDebit);
    totals.sumCredit = round2(totals.sumCredit + agg.sumCredit);
    totals.balDebit = round2(totals.balDebit + balDebit);
    totals.balCredit = round2(totals.balCredit + balCredit);
    totals.asset = round2(totals.asset + asset);
    totals.liabilityEquity = round2(totals.liabilityEquity + liabilityEquity);
    totals.natLoss = round2(totals.natLoss + natLoss);
    totals.natGain = round2(totals.natGain + natGain);
    totals.funLoss = round2(totals.funLoss + funLoss);
    totals.funGain = round2(totals.funGain + funGain);
  }

  const resultBalance = round2(totals.asset - totals.liabilityEquity);
  const resultNature = round2(totals.natGain - totals.natLoss);
  const resultFunction = round2(totals.funGain - totals.funLoss);

  // Estados Financieros resumidos
  const sumPrefix = (prefixes: string[], side: 'debit' | 'credit' | 'net-debit' | 'net-credit') =>
    round2(
      rows
        .filter((r) => prefixes.some((p) => r.accountCode.startsWith(p)))
        .reduce((acc, r) => {
          if (side === 'debit') return acc + r.balDebit;
          if (side === 'credit') return acc + r.balCredit;
          if (side === 'net-debit') return acc + (r.balDebit - r.balCredit);
          return acc + (r.balCredit - r.balDebit);
        }, 0)
    );

  const cash = sumPrefix(['10'], 'net-debit');
  const receivables = sumPrefix(['12', '13', '14', '16', '17'], 'net-debit');
  const inventory = sumPrefix(['20', '21', '22', '23', '24', '25', '26'], 'net-debit');
  const fixedAssets = sumPrefix(['33', '34', '39'], 'net-debit');
  const otherAssets = round2(totals.asset - (cash + receivables + inventory + fixedAssets));

  const balanceSheetAssets: FinancialStatementLine[] = [
    { label: 'Efectivo y equivalentes de efectivo (10)', amount: cash },
    { label: 'Cuentas por cobrar y créditos fiscales (12–17)', amount: receivables },
    { label: 'Existencias / Inventarios (20–26)', amount: inventory },
    { label: 'Activo fijo neto de depreciación (33–39)', amount: fixedAssets },
  ];
  if (Math.abs(otherAssets) >= 0.01) {
    balanceSheetAssets.push({ label: 'Otros activos', amount: otherAssets });
  }
  balanceSheetAssets.push({ label: 'TOTAL ACTIVO', amount: totals.asset, isTotal: true });

  const taxesPayable = sumPrefix(['40'], 'net-credit');
  const payrollPayable = sumPrefix(['41'], 'net-credit');
  const tradePayables = sumPrefix(['42', '43', '44', '45', '46', '47'], 'net-credit');
  const equityCapital = sumPrefix(['50', '51', '52', '56', '57', '58', '59'], 'net-credit');

  const balanceSheetLiabilitiesEquity: FinancialStatementLine[] = [
    { label: 'Tributos por pagar (40)', amount: taxesPayable },
    { label: 'Remuneraciones por pagar (41)', amount: payrollPayable },
    { label: 'Cuentas por pagar comerciales y diversas (42–47)', amount: tradePayables },
    { label: 'Patrimonio acumulado (50–59)', amount: equityCapital },
    { label: 'Resultado del ejercicio', amount: resultBalance },
    {
      label: 'TOTAL PASIVO Y PATRIMONIO',
      amount: round2(totals.liabilityEquity + resultBalance),
      isTotal: true,
    },
  ];

  // Estado de Resultados por Naturaleza
  const ventasNetas = sumPrefix(['70'], 'net-credit');
  const compras60 = sumPrefix(['60'], 'net-debit');
  const varExistencias = sumPrefix(['61'], 'net-credit');
  const margenComercial = round2(ventasNetas - compras60 + varExistencias);
  const gastosPersonal = sumPrefix(['62'], 'net-debit');
  const serviciosTerceros = sumPrefix(['63'], 'net-debit');
  const otrosGastosGestion = sumPrefix(['64', '65', '66', '68'], 'net-debit');
  const otrosIngresos = sumPrefix(['71', '72', '73', '74', '75'], 'net-credit');
  const gastosFinancieros = sumPrefix(['67'], 'net-debit');
  const ingresosFinancieros = sumPrefix(['77'], 'net-credit');

  const incomeNature: FinancialStatementLine[] = [
    { label: 'Ventas netas (70)', amount: ventasNetas },
    { label: '(-) Compras de mercaderías/materiales (60)', amount: -compras60 },
    { label: '(+/-) Variación de existencias (61)', amount: varExistencias },
    { label: 'MARGEN COMERCIAL / VALOR AGREGADO', amount: margenComercial, isTotal: true },
    { label: '(-) Gastos de personal (62)', amount: -gastosPersonal },
    { label: '(-) Servicios prestados por terceros (63)', amount: -serviciosTerceros },
    { label: '(-) Otros gastos, tributos y depreciación (64–68)', amount: -otrosGastosGestion },
    { label: '(+) Otros ingresos de gestión (71–75)', amount: otrosIngresos },
    { label: '(+) Ingresos financieros y dif. cambio (77)', amount: ingresosFinancieros },
    { label: '(-) Gastos financieros y dif. cambio (67)', amount: -gastosFinancieros },
    { label: 'RESULTADO DEL EJERCICIO (NATURALEZA)', amount: resultNature, isTotal: true },
  ];

  // Estado de Resultados por Función
  const costoVentas = sumPrefix(['69'], 'net-debit');
  const utilidadBruta = round2(ventasNetas - costoVentas);
  const gastosAdmin = sumPrefix(['94'], 'net-debit');
  const gastosVentas = sumPrefix(['95'], 'net-debit');
  const otrosFuncion = sumPrefix(['90', '91', '92', '93', '96', '97'], 'net-debit');

  const incomeFunction: FinancialStatementLine[] = [
    { label: 'Ventas netas (70)', amount: ventasNetas },
    { label: '(-) Costo de ventas (69)', amount: -costoVentas },
    { label: 'UTILIDAD BRUTA', amount: utilidadBruta, isTotal: true },
    { label: '(-) Gastos administrativos (94)', amount: -gastosAdmin },
    { label: '(-) Gastos de ventas (95)', amount: -gastosVentas },
    ...(Math.abs(otrosFuncion) >= 0.01
      ? [{ label: '(-) Otros costos de función (90–97)', amount: -otrosFuncion }]
      : []),
    { label: '(+) Otros ingresos y financieros (75, 77)', amount: round2(otrosIngresos + ingresosFinancieros) },
    { label: '(-) Gastos financieros y dif. cambio (67)', amount: -gastosFinancieros },
    { label: 'RESULTADO DEL EJERCICIO (FUNCIÓN)', amount: resultFunction, isTotal: true },
  ];

  const byCostCenter = Array.from(ccMap.entries())
    .map(([costCenter, v]) => ({
      costCenter,
      debit: v.debit,
      credit: v.credit,
      net: round2(v.debit - v.credit),
    }))
    .sort((a, b) => b.debit - a.debit);

  return {
    period,
    rows,
    totals,
    resultBalance,
    resultNature,
    resultFunction,
    balanceSheetAssets,
    balanceSheetLiabilitiesEquity,
    incomeNature,
    incomeFunction,
    byCostCenter,
  };
}

/**
 * Calcula Cuenta Corriente de Documentos (CxC 12 / CxP 42) y diferencia de cambio no realizada.
 */
export function computeOpenDocuments(params: {
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  period: string;
  closingBuyRate: number;
  closingSellRate: number;
}): OpenDocItem[] {
  const { sales, purchases, period, closingBuyRate, closingSellRate } = params;
  const endDate = periodLastDate(period);
  const endMs = new Date(`${endDate}T00:00:00Z`).getTime();

  const items: OpenDocItem[] = [];

  for (const s of sales) {
    if (s.period > period || s.status === '2' || s.paymentCondition === 'CONTADO') continue;
    const paid = round2(s.paidAmount || 0);
    const pending = round2(Math.max(0, s.total - paid));
    const tcOrig = s.currency === 'USD' ? s.exchangeRate || 1 : 1;
    // Activo (CxC) se valúa al tipo de cambio COMPRA de cierre según NIIF / Art. 61 LIR
    const closingRate = s.currency === 'USD' ? closingBuyRate : 1;
    const bookValuePen = round2(pending * tcOrig);
    const revaluedPen = round2(pending * closingRate);
    const fxDiffPen = s.currency === 'USD' ? round2(revaluedPen - bookValuePen) : 0;
    const dueDate = s.dueDate || s.issueDate;
    const dueMs = new Date(`${dueDate}T00:00:00Z`).getTime();
    const daysOverdue =
      pending > 0.01 && Number.isFinite(dueMs) ? Math.max(0, Math.floor((endMs - dueMs) / 86_400_000)) : 0;

    items.push({
      kind: 'CXC',
      docId: s.id,
      period: s.period,
      issueDate: s.issueDate,
      dueDate,
      docType: s.docType,
      series: s.series,
      number: s.number,
      partyDoc: s.customerDocNumber,
      partyName: s.customerName,
      currency: s.currency,
      exchangeRate: tcOrig,
      originalTotal: s.total,
      paidAmount: paid,
      pendingAmount: pending,
      bookValuePen,
      closingRate,
      revaluedPen,
      fxDiffPen,
      daysOverdue,
      settled: pending <= 0.01,
    });
  }

  for (const p of purchases) {
    if (p.period > period || p.paymentCondition === 'CONTADO' || p.isNonResident) continue;
    const paid = round2(p.paidAmount || 0);
    const pending = round2(Math.max(0, p.total - paid));
    const tcOrig = p.currency === 'USD' ? p.exchangeRate || 1 : 1;
    // Pasivo (CxP) se valúa al tipo de cambio VENTA de cierre según NIIF / Art. 61 LIR
    const closingRate = p.currency === 'USD' ? closingSellRate : 1;
    const bookValuePen = round2(pending * tcOrig);
    const revaluedPen = round2(pending * closingRate);
    // Para pasivo, si el tipo de cambio sube, debemos MÁS soles -> pérdida (fxDiffPen negativo)
    const fxDiffPen = p.currency === 'USD' ? round2(bookValuePen - revaluedPen) : 0;
    const dueDate = p.dueDate || p.issueDate;
    const dueMs = new Date(`${dueDate}T00:00:00Z`).getTime();
    const daysOverdue =
      pending > 0.01 && Number.isFinite(dueMs) ? Math.max(0, Math.floor((endMs - dueMs) / 86_400_000)) : 0;

    items.push({
      kind: 'CXP',
      docId: p.id,
      period: p.period,
      issueDate: p.issueDate,
      dueDate,
      docType: p.docType,
      series: p.series,
      number: p.number,
      partyDoc: p.supplierRuc,
      partyName: p.supplierName,
      currency: p.currency,
      exchangeRate: tcOrig,
      originalTotal: p.total,
      paidAmount: paid,
      pendingAmount: pending,
      bookValuePen,
      closingRate,
      revaluedPen,
      fxDiffPen,
      daysOverdue,
      settled: pending <= 0.01,
    });
  }

  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/**
 * Genera asientos idempotentes mensuales de Ajuste por Diferencia de Cambio (Origen 07)
 * usando cuentas 6761 (Pérdida) / 7761 (Ganancia) contra 1212 (CxC) / 4212 (CxP).
 */
export function generateFxAdjustmentEntries(
  period: string,
  openDocs: OpenDocItem[],
  accounts: Account[]
): Array<{ id: string; data: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'> }> {
  const opDate = periodLastDate(period);
  const out: Array<{ id: string; data: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'> }> = [];
  let seq = 1;

  for (const d of openDocs) {
    if (d.currency !== 'USD' || d.settled || Math.abs(d.fxDiffPen) < 0.01) continue;
    const isGain = d.fxDiffPen > 0;
    const absPen = Math.abs(round2(d.fxDiffPen));
    const entryCode = `07-${period}-${String(seq).padStart(4, '0')}`;
    const baseId = `fx-${period}-${d.kind}-${sanitizeIdPart(d.docId)}`;
    const desc = `Ajuste Dif. Cambio ${d.series}-${d.number} ${d.partyName} (TC ${d.closingRate.toFixed(3)})`.slice(0, 195);

    const partyAccount = d.kind === 'CXC' ? '1212' : '4212';
    const fxAccount = isGain ? '7761' : '6761';

    if (d.kind === 'CXC') {
      out.push({
        id: `${baseId}-L1`,
        data: {
          period,
          entryCode,
          lineNumber: '001',
          accountCode: partyAccount,
          accountName: findAccountName(accounts, partyAccount, 'Facturas por cobrar'),
          operationDate: opDate,
          description: desc,
          debit: isGain ? absPen : 0,
          credit: isGain ? 0 : absPen,
          currency: 'PEN',
          status: '1',
          sourceType: 'DIF_CAMBIO',
          sourceId: d.docId,
          originCode: '07',
          derivedAuto: true,
        },
      });
      out.push({
        id: `${baseId}-L2`,
        data: {
          period,
          entryCode,
          lineNumber: '002',
          accountCode: fxAccount,
          accountName: findAccountName(accounts, fxAccount, isGain ? 'Diferencia en cambio - Ganancia' : 'Diferencia en cambio - Pérdida'),
          operationDate: opDate,
          description: desc,
          debit: isGain ? 0 : absPen,
          credit: isGain ? absPen : 0,
          currency: 'PEN',
          status: '1',
          sourceType: 'DIF_CAMBIO',
          sourceId: d.docId,
          originCode: '07',
          derivedAuto: true,
        },
      });
    } else {
      // CXP
      out.push({
        id: `${baseId}-L1`,
        data: {
          period,
          entryCode,
          lineNumber: '001',
          accountCode: partyAccount,
          accountName: findAccountName(accounts, partyAccount, 'Facturas por pagar'),
          operationDate: opDate,
          description: desc,
          debit: isGain ? absPen : 0,
          credit: isGain ? 0 : absPen,
          currency: 'PEN',
          status: '1',
          sourceType: 'DIF_CAMBIO',
          sourceId: d.docId,
          originCode: '07',
          derivedAuto: true,
        },
      });
      out.push({
        id: `${baseId}-L2`,
        data: {
          period,
          entryCode,
          lineNumber: '002',
          accountCode: fxAccount,
          accountName: findAccountName(accounts, fxAccount, isGain ? 'Diferencia en cambio - Ganancia' : 'Diferencia en cambio - Pérdida'),
          operationDate: opDate,
          description: desc,
          debit: isGain ? 0 : absPen,
          credit: isGain ? absPen : 0,
          currency: 'PEN',
          status: '1',
          sourceType: 'DIF_CAMBIO',
          sourceId: d.docId,
          originCode: '07',
          derivedAuto: true,
        },
      });
    }
    seq += 1;
  }

  return out;
}

// ---- Conciliación Bancaria ----
function normalizeHeader(h: string): string {
  return String(h || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function parseFlexDate(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 25000 && raw < 80000) {
    const ms = Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000;
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const s = String(raw || '').trim();
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return '';
}

function parseFlexNum(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let s = String(raw || '').trim().replace(/[^\d.,-]/g, '');
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',') && !s.includes('.')) {
    const parts = s.split(',');
    s = parts[parts.length - 1].length <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export async function parseBankStatementFile(file: File): Promise<BankStatementRow[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

  let headerIdx = -1;
  let dateCol = -1;
  let descCol = -1;
  let amtCol = -1;
  let inflowCol = -1;
  let outflowCol = -1;
  let refCol = -1;

  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const row = matrix[i].map((c) => normalizeHeader(String(c)));
    const fDate = row.findIndex((c) => c.includes('fecha') || c.includes('date'));
    const fDesc = row.findIndex(
      (c) => c.includes('descrip') || c.includes('glosa') || c.includes('concept') || c.includes('detalle') || c.includes('movimiento')
    );
    if (fDate >= 0 && fDesc >= 0) {
      headerIdx = i;
      dateCol = fDate;
      descCol = fDesc;
      amtCol = row.findIndex((c) => c === 'monto' || c === 'importe' || c.includes('amount'));
      inflowCol = row.findIndex((c) => c.includes('abono') || c.includes('ingreso') || c.includes('haber') || c.includes('deposito'));
      outflowCol = row.findIndex((c) => c.includes('cargo') || c.includes('egreso') || c.includes('debe') || c.includes('retiro'));
      refCol = row.findIndex((c) => c.includes('operacion') || c.includes('referen') || c.includes('nro'));
      break;
    }
  }

  if (headerIdx < 0) {
    throw new Error('No se encontraron columnas Fecha y Descripción en el extracto bancario.');
  }

  const out: BankStatementRow[] = [];
  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const r = matrix[i];
    const date = parseFlexDate(r[dateCol]);
    const description = String(r[descCol] || '').trim();
    if (!date || !description) continue;

    let inflow = 0;
    let outflow = 0;
    if (inflowCol >= 0 || outflowCol >= 0) {
      inflow = inflowCol >= 0 ? Math.abs(parseFlexNum(r[inflowCol])) : 0;
      outflow = outflowCol >= 0 ? Math.abs(parseFlexNum(r[outflowCol])) : 0;
    } else if (amtCol >= 0) {
      const val = parseFlexNum(r[amtCol]);
      if (val >= 0) inflow = val;
      else outflow = Math.abs(val);
    }
    inflow = round2(inflow);
    outflow = round2(outflow);
    if (inflow === 0 && outflow === 0) continue;

    out.push({
      rowIndex: i + 1,
      date,
      description: description.slice(0, 180),
      amount: round2(inflow - outflow),
      inflow,
      outflow,
      reference: refCol >= 0 ? String(r[refCol] || '').trim() : undefined,
    });
  }
  return out;
}

export function reconcileBankStatement(
  statementRows: BankStatementRow[],
  movements: CashBankMovement[],
  dateToleranceDays = 3
): BankReconciliationResult {
  const bankMovements = movements.filter((m) => m.bookKind === '010200');
  const usedIds = new Set<string>();
  const matches: BankReconciliationMatch[] = [];

  for (const row of statementRows) {
    const rowMs = new Date(`${row.date}T00:00:00Z`).getTime();
    let best: CashBankMovement | undefined;
    let bestDiffDays = Infinity;

    for (const m of bankMovements) {
      if (usedIds.has(m.id)) continue;
      const mNet = round2(m.inflow - m.outflow);
      if (Math.abs(mNet - row.amount) > 0.02) continue;
      const mMs = new Date(`${m.operationDate}T00:00:00Z`).getTime();
      const diffDays = Number.isFinite(rowMs) && Number.isFinite(mMs)
        ? Math.abs(Math.round((rowMs - mMs) / 86_400_000))
        : 0;
      if (diffDays <= dateToleranceDays && diffDays < bestDiffDays) {
        best = m;
        bestDiffDays = diffDays;
      }
    }

    if (best) {
      usedIds.add(best.id);
      matches.push({
        statementRow: row,
        matchedMovementId: best.id,
        matchedMovement: best,
        status: 'MATCHED',
        dateDiffDays: bestDiffDays,
      });
    } else {
      matches.push({
        statementRow: row,
        status: 'UNMATCHED_BANK',
      });
    }
  }

  const unmatchedBookMovements = bankMovements.filter((m) => !usedIds.has(m.id));
  const statementNet = round2(statementRows.reduce((a, r) => a + r.amount, 0));
  const bookNet = round2(bankMovements.reduce((a, m) => a + (m.inflow - m.outflow), 0));

  return {
    matches,
    unmatchedBookMovements,
    matchedCount: matches.filter((m) => m.status === 'MATCHED').length,
    unmatchedBankCount: matches.filter((m) => m.status === 'UNMATCHED_BANK').length,
    unmatchedBookCount: unmatchedBookMovements.length,
    statementNet,
    bookNet,
    difference: round2(statementNet - bookNet),
  };
}

/**
 * Exporta Hoja de Trabajo (10 columnas) y Estados Financieros a un libro Excel (.xlsx) real.
 */
export function exportWorkSheetToExcel(
  data: FinancialStatementData,
  taxpayer: Taxpayer,
  period: string
): void {
  const wb = XLSX.utils.book_new();

  // Hoja 1: Hoja de Trabajo 10 columnas
  const wsRows: Array<Array<string | number>> = [
    [`HOJA DE TRABAJO — ${taxpayer.businessName} (RUC ${taxpayer.ruc}) — Período ${period}`],
    [],
    [
      'Cuenta',
      'Descripción',
      'Sumas Debe',
      'Sumas Haber',
      'Saldo Deudor',
      'Saldo Acreedor',
      'Activo',
      'Pasivo y Pat.',
      'Nat. Pérdida',
      'Nat. Ganancia',
      'Fun. Pérdida',
      'Fun. Ganancia',
    ],
  ];
  for (const r of data.rows) {
    wsRows.push([
      r.accountCode,
      r.accountName,
      r.sumDebit,
      r.sumCredit,
      r.balDebit,
      r.balCredit,
      r.asset,
      r.liabilityEquity,
      r.natLoss,
      r.natGain,
      r.funLoss,
      r.funGain,
    ]);
  }
  wsRows.push([
    'TOTAL',
    '',
    data.totals.sumDebit,
    data.totals.sumCredit,
    data.totals.balDebit,
    data.totals.balCredit,
    data.totals.asset,
    data.totals.liabilityEquity,
    data.totals.natLoss,
    data.totals.natGain,
    data.totals.funLoss,
    data.totals.funGain,
  ]);
  const s1 = XLSX.utils.aoa_to_sheet(wsRows);
  XLSX.utils.book_append_sheet(wb, s1, 'Hoja de Trabajo');

  // Hoja 2: Situación Financiera
  const bsRows: Array<Array<string | number>> = [
    [`ESTADO DE SITUACIÓN FINANCIERA — ${taxpayer.businessName} — ${period}`],
    [],
    ['ACTIVO', 'PEN'],
    ...data.balanceSheetAssets.map((l) => [l.label, l.amount]),
    [],
    ['PASIVO Y PATRIMONIO', 'PEN'],
    ...data.balanceSheetLiabilitiesEquity.map((l) => [l.label, l.amount]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(bsRows), 'Situación Financiera');

  // Hoja 3: Estado de Resultados
  const erRows: Array<Array<string | number>> = [
    [`ESTADO DE RESULTADOS — ${taxpayer.businessName} — ${period}`],
    [],
    ['POR NATURALEZA', 'PEN'],
    ...data.incomeNature.map((l) => [l.label, l.amount]),
    [],
    ['POR FUNCIÓN', 'PEN'],
    ...data.incomeFunction.map((l) => [l.label, l.amount]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(erRows), 'Resultados');

  // Hoja 4: Gastos por Centro de Costos
  const ccRows: Array<Array<string | number>> = [
    ['Centro de Costos', 'Debe (PEN)', 'Haber (PEN)', 'Neto (PEN)'],
    ...data.byCostCenter.map((c) => [c.costCenter, c.debit, c.credit, c.net]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ccRows), 'Centros de Costos');

  XLSX.writeFile(wb, `HojaTrabajo_${taxpayer.ruc}_${period}.xlsx`);
}

export function formatPen(n: number): string {
  return `S/ ${round2(n).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function roundAmount2(n: number): number {
  return round2(n);
}

export function roundRate4(n: number): number {
  return round4(n);
}
