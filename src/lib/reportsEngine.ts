import * as XLSX from 'xlsx';
import {
  Account,
  CashBankMovement,
  CostCenter,
  ExchangeRate,
  JournalEntry,
  NonResidentPurchase,
  PurchaseDoc,
  SaleDoc,
  TaxRegime,
} from '../types';
import { computeOpenDocuments, getClosingRatesForPeriod } from './siscontEngine';

export type ReportId =
  | 'banks'
  | 'cashflow'
  | 'aging'
  | 'pl'
  | 'costcenters'
  | 'pl_monthly'
  | 'balance'
  | 'sales_report'
  | 'purchases_report';

export type ReportScope = 'MES' | 'ANIO';

export const MONTH_SHORT = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Dic',
];

export const MONTH_LONG = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function r2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function docToPen(amount: number, currency: string, exchangeRate: number): number {
  const rate = currency === 'USD' ? (exchangeRate > 0 ? exchangeRate : 1) : 1;
  return r2(amount * rate);
}

// Signed contribution for sales/purchases (07 = Nota de crédito reduces totals)
function signedDocMultiplier(docType: string): number {
  return docType === '07' ? -1 : 1;
}

// -------- 1. SALDO DE BANCOS Y CAJA --------
export interface BankAccountSummary {
  accountKey: string;
  accountCode: string;
  label: string;
  bookKind: '010100' | '010200';
  currency: 'PEN' | 'USD';
  inflow: number;
  outflow: number;
  balance: number;
  movements: number;
  reconciled: number;
}

export interface BankBalancesReport {
  penBalance: number;
  usdBalance: number;
  source: 'CAJA_BANCOS' | 'LIBRO_DIARIO';
  accounts: BankAccountSummary[];
}

export function computeBankBalances(
  cashBank: CashBankMovement[],
  journal: JournalEntry[],
  period: string,
  scope: ReportScope = 'ANIO'
): BankBalancesReport {
  const year = period.slice(0, 4);
  const filteredCb = cashBank.filter((c) =>
    scope === 'MES' ? c.period <= period && c.period.startsWith(year) : c.period <= period
  );

  if (filteredCb.length > 0) {
    const map = new Map<string, BankAccountSummary>();
    let penBalance = 0;
    let usdBalance = 0;

    for (const m of filteredCb) {
      const bankPart = m.bankAccountNumber?.trim() || m.bankEntityCode?.trim() || '';
      const key = `${m.accountCode}|${m.currency}|${bankPart}`;
      const existing = map.get(key) || {
        accountKey: key,
        accountCode: m.accountCode,
        label: bankPart
          ? `${m.accountCode} · ${m.bankEntityCode ? `Bco ${m.bankEntityCode} ` : ''}${bankPart}`
          : m.accountCode.startsWith('101')
            ? `${m.accountCode} · Caja Efectivo`
            : `${m.accountCode} · Cuenta Bancaria`,
        bookKind: m.bookKind,
        currency: m.currency,
        inflow: 0,
        outflow: 0,
        balance: 0,
        movements: 0,
        reconciled: 0,
      };
      existing.inflow = r2(existing.inflow + m.inflow);
      existing.outflow = r2(existing.outflow + m.outflow);
      existing.balance = r2(existing.inflow - existing.outflow);
      existing.movements += 1;
      if (m.reconciled) existing.reconciled += 1;
      map.set(key, existing);

      const delta = m.inflow - m.outflow;
      if (m.currency === 'USD') usdBalance = r2(usdBalance + delta);
      else penBalance = r2(penBalance + delta);
    }

    return {
      penBalance,
      usdBalance,
      source: 'CAJA_BANCOS',
      accounts: Array.from(map.values()).sort((a, b) => a.accountCode.localeCompare(b.accountCode)),
    };
  }

  // Fallback: derive from Libro Diario accounts 10x
  const filteredJr = journal.filter(
    (j) => j.period <= period && j.accountCode.startsWith('10')
  );
  const map = new Map<string, BankAccountSummary>();
  let penBalance = 0;
  let usdBalance = 0;

  for (const j of filteredJr) {
    const key = `${j.accountCode}|${j.currency}`;
    const existing = map.get(key) || {
      accountKey: key,
      accountCode: j.accountCode,
      label: `${j.accountCode} · ${j.accountName || 'Efectivo y equivalentes'}`,
      bookKind: j.accountCode.startsWith('101') ? '010100' : '010200',
      currency: j.currency,
      inflow: 0,
      outflow: 0,
      balance: 0,
      movements: 0,
      reconciled: 0,
    };
    existing.inflow = r2(existing.inflow + j.debit);
    existing.outflow = r2(existing.outflow + j.credit);
    existing.balance = r2(existing.inflow - existing.outflow);
    existing.movements += 1;
    map.set(key, existing);

    const delta = j.debit - j.credit;
    if (j.currency === 'USD') usdBalance = r2(usdBalance + delta);
    else penBalance = r2(penBalance + delta);
  }

  return {
    penBalance,
    usdBalance,
    source: 'LIBRO_DIARIO',
    accounts: Array.from(map.values()).sort((a, b) => a.accountCode.localeCompare(b.accountCode)),
  };
}

// -------- 2. FLUJO DE CAJA MENSUAL (Ini + Ene..Dic) --------
export interface CashFlowMonthPoint {
  period: string;
  label: string;
  inflow: number;
  outflow: number;
  net: number;
  cumulative: number;
}

export function computeMonthlyCashFlow(
  cashBank: CashBankMovement[],
  journal: JournalEntry[],
  year: string
): { points: CashFlowMonthPoint[]; source: 'CAJA_BANCOS' | 'LIBRO_DIARIO' } {
  const useCb = cashBank.length > 0;
  const startPeriod = `${year}01`;

  let opening = 0;
  const monthlyIn = new Array<number>(12).fill(0);
  const monthlyOut = new Array<number>(12).fill(0);

  if (useCb) {
    for (const m of cashBank) {
      if (m.currency !== 'PEN') continue;
      const delta = m.inflow - m.outflow;
      if (m.period < startPeriod) {
        opening = r2(opening + delta);
      } else if (m.period.startsWith(year)) {
        const idx = Number(m.period.slice(4, 6)) - 1;
        if (idx >= 0 && idx < 12) {
          monthlyIn[idx] = r2(monthlyIn[idx] + m.inflow);
          monthlyOut[idx] = r2(monthlyOut[idx] + m.outflow);
        }
      }
    }
  } else {
    for (const j of journal) {
      if (!j.accountCode.startsWith('10') || j.currency !== 'PEN') continue;
      const delta = j.debit - j.credit;
      if (j.period < startPeriod) {
        opening = r2(opening + delta);
      } else if (j.period.startsWith(year)) {
        const idx = Number(j.period.slice(4, 6)) - 1;
        if (idx >= 0 && idx < 12) {
          monthlyIn[idx] = r2(monthlyIn[idx] + j.debit);
          monthlyOut[idx] = r2(monthlyOut[idx] + j.credit);
        }
      }
    }
  }

  const points: CashFlowMonthPoint[] = [
    {
      period: `${year}00`,
      label: 'Ini',
      inflow: opening > 0 ? opening : 0,
      outflow: opening < 0 ? Math.abs(opening) : 0,
      net: opening,
      cumulative: opening,
    },
  ];

  let running = opening;
  for (let i = 0; i < 12; i++) {
    const net = r2(monthlyIn[i] - monthlyOut[i]);
    running = r2(running + net);
    points.push({
      period: `${year}${String(i + 1).padStart(2, '0')}`,
      label: MONTH_SHORT[i],
      inflow: monthlyIn[i],
      outflow: monthlyOut[i],
      net,
      cumulative: running,
    });
  }

  return {
    points,
    source: useCb ? 'CAJA_BANCOS' : 'LIBRO_DIARIO',
  };
}

// -------- 3. RESULTADO OPERACIONAL & DONUT BREAKDOWN --------
export interface ResultSlice {
  name: string;
  value: number;
  color: string;
}

export interface OperationalPlReport {
  source: 'DIARIO_PCGE' | 'REGISTROS_RVIE_RCE';
  revenues: number; // 70 + 75 + 77
  salesNet: number; // 70
  otherIncome: number; // 75 + 76
  financialIncome: number; // 77
  costOfSales: number; // 69 (or 60 fallback)
  grossProfit: number;
  g62Personal: number;
  g63Servicios: number;
  g64Tributos: number;
  g65Otros: number;
  g68Deprec: number;
  operatingExpenses: number;
  operatingResult: number;
  financialExpenses: number; // 67
  netResult: number;
  estimatedTax: number;
  taxLabel: string;
  netMarginPct: number;
  slices: ResultSlice[];
}

export function computeOperationalPl(params: {
  journal: JournalEntry[];
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  period: string;
  scope: ReportScope;
  taxRegime: TaxRegime;
}): OperationalPlReport {
  const { journal, sales, purchases, period, scope, taxRegime } = params;
  const year = period.slice(0, 4);

  const matchPeriod = (p: string) =>
    scope === 'MES' ? p === period : p.startsWith(year) && p <= period;

  const jr = journal.filter((j) => matchPeriod(j.period) && j.sourceType !== 'CIERRE');

  let salesNet = 0;
  let otherIncome = 0;
  let financialIncome = 0;
  let costOfSales = 0;
  let compras60 = 0;
  let g62 = 0;
  let g63 = 0;
  let g64 = 0;
  let g65 = 0;
  let g68 = 0;
  let g67 = 0;

  let source: 'DIARIO_PCGE' | 'REGISTROS_RVIE_RCE' = 'DIARIO_PCGE';

  if (jr.length > 0) {
    for (const j of jr) {
      const c2 = j.accountCode.slice(0, 2);
      const debitNet = j.debit - j.credit;
      const creditNet = j.credit - j.debit;

      if (c2 === '70') salesNet = r2(salesNet + creditNet);
      else if (c2 === '75' || c2 === '76') otherIncome = r2(otherIncome + creditNet);
      else if (c2 === '77') financialIncome = r2(financialIncome + creditNet);
      else if (c2 === '69') costOfSales = r2(costOfSales + debitNet);
      else if (c2 === '60') compras60 = r2(compras60 + debitNet);
      else if (c2 === '62') g62 = r2(g62 + debitNet);
      else if (c2 === '63') g63 = r2(g63 + debitNet);
      else if (c2 === '64') g64 = r2(g64 + debitNet);
      else if (c2 === '65') g65 = r2(g65 + debitNet);
      else if (c2 === '67') g67 = r2(g67 + debitNet);
      else if (c2 === '68') g68 = r2(g68 + debitNet);
    }
    if (costOfSales === 0 && compras60 > 0) {
      costOfSales = compras60;
    }
  } else {
    source = 'REGISTROS_RVIE_RCE';
    for (const s of sales) {
      if (!matchPeriod(s.period) || s.status === '2') continue;
      const sign = signedDocMultiplier(s.docType);
      salesNet = r2(salesNet + sign * docToPen(s.taxBase + s.exemptAmount, s.currency, s.exchangeRate));
    }
    for (const p of purchases) {
      if (!matchPeriod(p.period) || !p.includedInRce) continue;
      const sign = signedDocMultiplier(p.docType);
      const basePen = docToPen(p.taxBase + p.nonTaxable, p.currency, p.exchangeRate);
      if (p.expenseAccountCode?.startsWith('62')) g62 = r2(g62 + sign * basePen);
      else if (p.expenseAccountCode?.startsWith('63')) g63 = r2(g63 + sign * basePen);
      else if (p.expenseAccountCode?.startsWith('64')) g64 = r2(g64 + sign * basePen);
      else if (p.expenseAccountCode?.startsWith('65')) g65 = r2(g65 + sign * basePen);
      else if (p.expenseAccountCode?.startsWith('67')) g67 = r2(g67 + sign * basePen);
      else if (p.expenseAccountCode?.startsWith('68')) g68 = r2(g68 + sign * basePen);
      else costOfSales = r2(costOfSales + sign * basePen);
    }
  }

  const revenues = r2(salesNet + otherIncome + financialIncome);
  const grossProfit = r2(salesNet - costOfSales);
  const operatingExpenses = r2(g62 + g63 + g64 + g65 + g68);
  const operatingResult = r2(grossProfit + otherIncome - operatingExpenses);
  const netResult = r2(operatingResult + financialIncome - g67);

  let estimatedTax = 0;
  let taxLabel = 'IR referencial';
  if (taxRegime === 'RER') {
    estimatedTax = r2(Math.max(0, revenues * 0.015));
    taxLabel = 'RER (1.5% ingresos)';
  } else if (taxRegime === 'RMT') {
    estimatedTax = r2(Math.max(0, netResult > 0 ? netResult * 0.1 : 0));
    taxLabel = 'RMT (10% ref. hasta 15 UIT)';
  } else if (taxRegime === 'RG') {
    estimatedTax = r2(Math.max(0, netResult > 0 ? netResult * 0.295 : 0));
    taxLabel = 'RG (29.5% anual ref.)';
  } else {
    taxLabel = 'NRUS (cuota fija)';
  }

  const netMarginPct = revenues > 0 ? r2((netResult / revenues) * 100) : 0;

  const slices: ResultSlice[] = [];
  if (g62 > 0) slices.push({ name: '62 Gtos. de Personal', value: g62, color: '#DC2626' });
  if (g63 > 0) slices.push({ name: '63 Serv. Terceros', value: g63, color: '#B91C1C' });
  if (g65 > 0) slices.push({ name: '65 Otros Gastos', value: g65, color: '#F59E0B' });
  if (costOfSales > 0) slices.push({ name: '69 Costo de Ventas', value: costOfSales, color: '#EA580C' });
  const otrosExp = r2(g64 + g67 + g68);
  if (otrosExp > 0) slices.push({ name: '64/67/68 Otros', value: otrosExp, color: '#64748B' });
  if (netResult > 0) slices.push({ name: 'GANANCIA', value: netResult, color: '#059669' });

  return {
    source,
    revenues,
    salesNet,
    otherIncome,
    financialIncome,
    costOfSales,
    grossProfit,
    g62Personal: g62,
    g63Servicios: g63,
    g64Tributos: g64,
    g65Otros: g65,
    g68Deprec: g68,
    operatingExpenses,
    operatingResult,
    financialExpenses: g67,
    netResult,
    estimatedTax,
    taxLabel,
    netMarginPct,
    slices,
  };
}

// -------- 4. RESULTADO OPERACIONAL MENSUAL --------
export interface MonthlyPlPoint {
  period: string;
  month: string;
  revenues: number;
  expenses: number;
  net: number;
  marginPct: number;
}

export function computeMonthlyPl(
  journal: JournalEntry[],
  sales: SaleDoc[],
  purchases: PurchaseDoc[],
  year: string
): { points: MonthlyPlPoint[]; source: 'DIARIO_PCGE' | 'REGISTROS_RVIE_RCE' } {
  const yearJournal = journal.filter((j) => j.period.startsWith(year) && j.sourceType !== 'CIERRE');
  const useJournal = yearJournal.length > 0;
  const rev = new Array<number>(12).fill(0);
  const exp = new Array<number>(12).fill(0);

  if (useJournal) {
    for (const j of yearJournal) {
      const idx = Number(j.period.slice(4, 6)) - 1;
      if (idx < 0 || idx >= 12) continue;
      const c2 = j.accountCode.slice(0, 2);
      if (c2 === '70' || c2 === '75' || c2 === '76' || c2 === '77') {
        rev[idx] = r2(rev[idx] + (j.credit - j.debit));
      } else if (['60', '62', '63', '64', '65', '67', '68', '69'].includes(c2)) {
        exp[idx] = r2(exp[idx] + (j.debit - j.credit));
      }
    }
  } else {
    for (const s of sales) {
      if (!s.period.startsWith(year) || s.status === '2') continue;
      const idx = Number(s.period.slice(4, 6)) - 1;
      if (idx < 0 || idx >= 12) continue;
      const sign = signedDocMultiplier(s.docType);
      rev[idx] = r2(rev[idx] + sign * docToPen(s.taxBase + s.exemptAmount, s.currency, s.exchangeRate));
    }
    for (const p of purchases) {
      if (!p.period.startsWith(year) || !p.includedInRce) continue;
      const idx = Number(p.period.slice(4, 6)) - 1;
      if (idx < 0 || idx >= 12) continue;
      const sign = signedDocMultiplier(p.docType);
      exp[idx] = r2(exp[idx] + sign * docToPen(p.taxBase + p.nonTaxable, p.currency, p.exchangeRate));
    }
  }

  const points: MonthlyPlPoint[] = MONTH_SHORT.map((m, idx) => {
    const net = r2(rev[idx] - exp[idx]);
    return {
      period: `${year}${String(idx + 1).padStart(2, '0')}`,
      month: m,
      revenues: rev[idx],
      expenses: exp[idx],
      net,
      marginPct: rev[idx] > 0 ? r2((net / rev[idx]) * 100) : 0,
    };
  });

  return {
    points,
    source: useJournal ? 'DIARIO_PCGE' : 'REGISTROS_RVIE_RCE',
  };
}

// -------- 5. BALANCE MENSUAL Y RATIOS FINANCIEROS --------
export interface BalanceSummaryReport {
  activoCorriente: number;
  activoNoCorriente: number;
  activoTotal: number;
  pasivoTotal: number;
  patrimonioBase: number;
  resultadoEjercicio: number;
  pasivoMasPatrimonio: number;
  cuadrado: boolean;
  capitalTrabajo: number;
  liquidezCorriente: number | null;
  endeudamientoPct: number | null;
  margenNetoPct: number | null;
  roaPct: number | null;
}

export function computeBalanceSummary(
  journal: JournalEntry[],
  accounts: Account[],
  period: string,
  netResultForPeriod: number,
  revenuesForPeriod: number
): BalanceSummaryReport {
  const upTo = journal.filter((j) => j.period <= period);
  const byElem = new Map<string, number>();

  for (const j of upTo) {
    const elem = j.accountCode.charAt(0);
    const prev = byElem.get(elem) || 0;
    if (['1', '2', '3'].includes(elem)) {
      byElem.set(elem, r2(prev + (j.debit - j.credit)));
    } else if (['4', '5'].includes(elem)) {
      byElem.set(elem, r2(prev + (j.credit - j.debit)));
    }
  }

  // Note: ignore unused accounts param intentionally kept for future element-level mapping
  void accounts;

  const activoCorriente = r2(Math.max(0, (byElem.get('1') || 0) + (byElem.get('2') || 0)));
  const activoNoCorriente = r2(Math.max(0, byElem.get('3') || 0));
  const activoTotal = r2(activoCorriente + activoNoCorriente);
  const pasivoTotal = r2(Math.max(0, byElem.get('4') || 0));
  const patrimonioBase = r2(byElem.get('5') || 0);
  const resultadoEjercicio = r2(netResultForPeriod);
  const pasivoMasPatrimonio = r2(pasivoTotal + patrimonioBase + resultadoEjercicio);
  const cuadrado = Math.abs(activoTotal - pasivoMasPatrimonio) <= 1;

  return {
    activoCorriente,
    activoNoCorriente,
    activoTotal,
    pasivoTotal,
    patrimonioBase,
    resultadoEjercicio,
    pasivoMasPatrimonio,
    cuadrado,
    capitalTrabajo: r2(activoCorriente - pasivoTotal),
    liquidezCorriente: pasivoTotal > 0 ? r2(activoCorriente / pasivoTotal) : null,
    endeudamientoPct: activoTotal > 0 ? r2((pasivoTotal / activoTotal) * 100) : null,
    margenNetoPct: revenuesForPeriod > 0 ? r2((resultadoEjercicio / revenuesForPeriod) * 100) : null,
    roaPct: activoTotal > 0 ? r2((resultadoEjercicio / activoTotal) * 100) : null,
  };
}

// -------- 6. SALDO POR UNIDAD DE NEGOCIO / CENTRO DE COSTOS --------
export interface CostCenterSummaryRow {
  code: string;
  name: string;
  income: number;
  expense: number;
  net: number;
  sharePct: number;
}

export function computeCostCenterSummary(params: {
  journal: JournalEntry[];
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  costCenters: CostCenter[];
  period: string;
  scope: ReportScope;
}): CostCenterSummaryRow[] {
  const { journal, sales, purchases, costCenters, period, scope } = params;
  const year = period.slice(0, 4);
  const matchPeriod = (p: string) =>
    scope === 'MES' ? p === period : p.startsWith(year) && p <= period;

  const nameMap = new Map<string, string>();
  for (const cc of costCenters) {
    nameMap.set(cc.code.trim().toUpperCase(), cc.name);
  }

  const agg = new Map<string, { income: number; expense: number }>();
  const touch = (rawCode?: string) => {
    const code = (rawCode || 'SIN_CC').trim().toUpperCase();
    if (!agg.has(code)) agg.set(code, { income: 0, expense: 0 });
    return code;
  };

  const jr = journal.filter((j) => matchPeriod(j.period) && j.sourceType !== 'CIERRE');
  if (jr.length > 0) {
    for (const j of jr) {
      const c1 = j.accountCode.charAt(0);
      if (c1 !== '6' && c1 !== '7') continue;
      const code = touch(j.costCenter);
      const b = agg.get(code)!;
      if (c1 === '7') b.income = r2(b.income + (j.credit - j.debit));
      else b.expense = r2(b.expense + (j.debit - j.credit));
    }
  } else {
    for (const s of sales) {
      if (!matchPeriod(s.period) || s.status === '2') continue;
      const code = touch(s.costCenter);
      const b = agg.get(code)!;
      b.income = r2(
        b.income +
          signedDocMultiplier(s.docType) * docToPen(s.taxBase + s.exemptAmount, s.currency, s.exchangeRate)
      );
    }
    for (const p of purchases) {
      if (!matchPeriod(p.period) || !p.includedInRce) continue;
      const code = touch(p.costCenter);
      const b = agg.get(code)!;
      b.expense = r2(
        b.expense +
          signedDocMultiplier(p.docType) * docToPen(p.taxBase + p.nonTaxable, p.currency, p.exchangeRate)
      );
    }
  }

  const totalAbsExpense = Array.from(agg.values()).reduce((sum, v) => sum + Math.abs(v.expense), 0);
  return Array.from(agg.entries())
    .map(([code, v]) => ({
      code,
      name: code === 'SIN_CC' ? 'Sin centro de costos asignado' : nameMap.get(code) || code,
      income: v.income,
      expense: v.expense,
      net: r2(v.income - v.expense),
      sharePct: totalAbsExpense > 0 ? r2((Math.abs(v.expense) / totalAbsExpense) * 100) : 0,
    }))
    .sort((a, b) => Math.abs(b.income) + Math.abs(b.expense) - (Math.abs(a.income) + Math.abs(a.expense)));
}

// -------- 7. AGING CxC y CxP --------
export interface AgingBucketRow {
  label: string;
  cxc: number;
  cxcCount: number;
  cxp: number;
  cxpCount: number;
}

export function computeAgingSummary(params: {
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  exchangeRates: ExchangeRate[];
  period: string;
}): {
  buckets: AgingBucketRow[];
  totalCxc: number;
  totalCxp: number;
  overdueCxc: number;
  overdueCxp: number;
  topCxc: Array<{ party: string; doc: string; pendingPen: number; daysOverdue: number }>;
  topCxp: Array<{ party: string; doc: string; pendingPen: number; daysOverdue: number }>;
} {
  const closing = getClosingRatesForPeriod(params.exchangeRates, params.period);
  const open = computeOpenDocuments({
    sales: params.sales,
    purchases: params.purchases,
    period: params.period,
    closingBuyRate: closing?.buyRate || 1,
    closingSellRate: closing?.sellRate || 1,
  }).filter((item) => !item.settled);

  const buckets: AgingBucketRow[] = [
    { label: 'Por vencer (0 días)', cxc: 0, cxcCount: 0, cxp: 0, cxpCount: 0 },
    { label: '1 – 30 días vencidos', cxc: 0, cxcCount: 0, cxp: 0, cxpCount: 0 },
    { label: '31 – 60 días vencidos', cxc: 0, cxcCount: 0, cxp: 0, cxpCount: 0 },
    { label: '61 – 90 días vencidos', cxc: 0, cxcCount: 0, cxp: 0, cxpCount: 0 },
    { label: '+90 días vencidos', cxc: 0, cxcCount: 0, cxp: 0, cxpCount: 0 },
  ];

  let totalCxc = 0;
  let totalCxp = 0;
  let overdueCxc = 0;
  let overdueCxp = 0;

  for (const item of open) {
    const idx =
      item.daysOverdue <= 0
        ? 0
        : item.daysOverdue <= 30
          ? 1
          : item.daysOverdue <= 60
            ? 2
            : item.daysOverdue <= 90
              ? 3
              : 4;
    if (item.kind === 'CXC') {
      buckets[idx].cxc = r2(buckets[idx].cxc + item.revaluedPen);
      buckets[idx].cxcCount += 1;
      totalCxc = r2(totalCxc + item.revaluedPen);
      if (item.daysOverdue > 0) overdueCxc = r2(overdueCxc + item.revaluedPen);
    } else {
      buckets[idx].cxp = r2(buckets[idx].cxp + item.revaluedPen);
      buckets[idx].cxpCount += 1;
      totalCxp = r2(totalCxp + item.revaluedPen);
      if (item.daysOverdue > 0) overdueCxp = r2(overdueCxp + item.revaluedPen);
    }
  }

  const topCxc = open
    .filter((i) => i.kind === 'CXC')
    .sort((a, b) => b.revaluedPen - a.revaluedPen)
    .slice(0, 8)
    .map((i) => ({
      party: `${i.partyName} (${i.partyDoc})`,
      doc: `${i.docType} ${i.series}-${i.number}`,
      pendingPen: i.revaluedPen,
      daysOverdue: i.daysOverdue,
    }));

  const topCxp = open
    .filter((i) => i.kind === 'CXP')
    .sort((a, b) => b.revaluedPen - a.revaluedPen)
    .slice(0, 8)
    .map((i) => ({
      party: `${i.partyName} (${i.partyDoc})`,
      doc: `${i.docType} ${i.series}-${i.number}`,
      pendingPen: i.revaluedPen,
      daysOverdue: i.daysOverdue,
    }));

  return { buckets, totalCxc, totalCxp, overdueCxc, overdueCxp, topCxc, topCxp };
}

// -------- 8. INFORME DE VENTAS --------
export interface PartyRankRow {
  docNumber: string;
  name: string;
  count: number;
  base: number;
  igv: number;
  total: number;
  sharePct: number;
}

export interface SalesReportData {
  count: number;
  basePen: number;
  exemptPen: number;
  igvPen: number;
  totalPen: number;
  byDocType: Array<{ docType: string; label: string; count: number; total: number }>;
  topCustomers: PartyRankRow[];
  monthly: Array<{ month: string; period: string; total: number; igv: number }>;
}

const DOC_TYPE_LABEL: Record<string, string> = {
  '01': '01 · Factura',
  '03': '03 · Boleta de venta',
  '07': '07 · Nota de crédito',
  '08': '08 · Nota de débito',
  '12': '12 · Ticket POS',
  '14': '14 · Recibo serv. públicos',
};

export function computeSalesReport(
  sales: SaleDoc[],
  period: string,
  scope: ReportScope
): SalesReportData {
  const year = period.slice(0, 4);
  const filtered = sales.filter((s) => {
    if (s.status === '2') return false;
    return scope === 'MES' ? s.period === period : s.period.startsWith(year) && s.period <= period;
  });

  let basePen = 0;
  let exemptPen = 0;
  let igvPen = 0;
  let totalPen = 0;

  const byType = new Map<string, { count: number; total: number }>();
  const byCust = new Map<string, { name: string; count: number; base: number; igv: number; total: number }>();

  for (const s of filtered) {
    const sign = signedDocMultiplier(s.docType);
    const b = sign * docToPen(s.taxBase, s.currency, s.exchangeRate);
    const ex = sign * docToPen(s.exemptAmount, s.currency, s.exchangeRate);
    const ig = sign * docToPen(s.igv, s.currency, s.exchangeRate);
    const tot = sign * docToPen(s.total, s.currency, s.exchangeRate);

    basePen = r2(basePen + b);
    exemptPen = r2(exemptPen + ex);
    igvPen = r2(igvPen + ig);
    totalPen = r2(totalPen + tot);

    const t = byType.get(s.docType) || { count: 0, total: 0 };
    t.count += 1;
    t.total = r2(t.total + tot);
    byType.set(s.docType, t);

    const cKey = s.customerDocNumber.trim() || '00000000';
    const c = byCust.get(cKey) || { name: s.customerName, count: 0, base: 0, igv: 0, total: 0 };
    c.count += 1;
    c.base = r2(c.base + b + ex);
    c.igv = r2(c.igv + ig);
    c.total = r2(c.total + tot);
    byCust.set(cKey, c);
  }

  const topCustomers: PartyRankRow[] = Array.from(byCust.entries())
    .map(([docNumber, c]) => ({
      docNumber,
      name: c.name,
      count: c.count,
      base: c.base,
      igv: c.igv,
      total: c.total,
      sharePct: totalPen > 0 ? r2((c.total / totalPen) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const monthlyTotals = new Array<number>(12).fill(0);
  const monthlyIgv = new Array<number>(12).fill(0);
  for (const s of sales) {
    if (!s.period.startsWith(year) || s.status === '2') continue;
    const idx = Number(s.period.slice(4, 6)) - 1;
    if (idx < 0 || idx >= 12) continue;
    const sign = signedDocMultiplier(s.docType);
    monthlyTotals[idx] = r2(monthlyTotals[idx] + sign * docToPen(s.total, s.currency, s.exchangeRate));
    monthlyIgv[idx] = r2(monthlyIgv[idx] + sign * docToPen(s.igv, s.currency, s.exchangeRate));
  }

  return {
    count: filtered.length,
    basePen,
    exemptPen,
    igvPen,
    totalPen,
    byDocType: Array.from(byType.entries()).map(([docType, v]) => ({
      docType,
      label: DOC_TYPE_LABEL[docType] || docType,
      count: v.count,
      total: v.total,
    })),
    topCustomers,
    monthly: MONTH_SHORT.map((month, idx) => ({
      month,
      period: `${year}${String(idx + 1).padStart(2, '0')}`,
      total: monthlyTotals[idx],
      igv: monthlyIgv[idx],
    })),
  };
}

// -------- 9. INFORME DE COMPRAS & LIQUIDACIÓN IGV --------
export interface PurchasesReportData {
  count: number;
  basePen: number;
  nonTaxablePen: number;
  igvValidPen: number;
  igvObservedSscoPen: number;
  sscoCount: number;
  nonResidentCount: number;
  totalPen: number;
  byDocType: Array<{ docType: string; label: string; count: number; total: number }>;
  topSuppliers: PartyRankRow[];
  igvSchedule: Array<{
    period: string;
    month: string;
    debitoIgv: number;
    creditoIgv: number;
    netoIgv: number;
    saldoArrastrado: number;
  }>;
}

export function computePurchasesReport(
  purchases: PurchaseDoc[],
  sales: SaleDoc[],
  nonResident: NonResidentPurchase[],
  period: string,
  scope: ReportScope
): PurchasesReportData {
  const year = period.slice(0, 4);
  const filtered = purchases.filter((p) => {
    if (!p.includedInRce) return false;
    return scope === 'MES' ? p.period === period : p.period.startsWith(year) && p.period <= period;
  });

  let basePen = 0;
  let nonTaxablePen = 0;
  let igvValidPen = 0;
  let igvObservedSscoPen = 0;
  let sscoCount = 0;
  let totalPen = 0;

  const byType = new Map<string, { count: number; total: number }>();
  const bySup = new Map<string, { name: string; count: number; base: number; igv: number; total: number }>();

  for (const p of filtered) {
    const sign = signedDocMultiplier(p.docType);
    const b = sign * docToPen(p.taxBase, p.currency, p.exchangeRate);
    const nt = sign * docToPen(p.nonTaxable, p.currency, p.exchangeRate);
    const ig = sign * docToPen(p.igv, p.currency, p.exchangeRate);
    const tot = sign * docToPen(p.total, p.currency, p.exchangeRate);

    basePen = r2(basePen + b);
    nonTaxablePen = r2(nonTaxablePen + nt);
    totalPen = r2(totalPen + tot);

    if (p.sscoFlagged || !p.creditFiscalValid) {
      igvObservedSscoPen = r2(igvObservedSscoPen + ig);
      if (p.sscoFlagged) sscoCount += 1;
    } else {
      igvValidPen = r2(igvValidPen + ig);
    }

    const t = byType.get(p.docType) || { count: 0, total: 0 };
    t.count += 1;
    t.total = r2(t.total + tot);
    byType.set(p.docType, t);

    const sKey = p.supplierRuc.trim() || '00000000';
    const s = bySup.get(sKey) || { name: p.supplierName, count: 0, base: 0, igv: 0, total: 0 };
    s.count += 1;
    s.base = r2(s.base + b + nt);
    s.igv = r2(s.igv + ig);
    s.total = r2(s.total + tot);
    bySup.set(sKey, s);
  }

  const nonResidentCount = nonResident.filter((n) =>
    scope === 'MES' ? n.period === period : n.period.startsWith(year) && n.period <= period
  ).length;

  const topSuppliers: PartyRankRow[] = Array.from(bySup.entries())
    .map(([docNumber, s]) => ({
      docNumber,
      name: s.name,
      count: s.count,
      base: s.base,
      igv: s.igv,
      total: s.total,
      sharePct: totalPen > 0 ? r2((s.total / totalPen) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  // Determinación mensual de IGV (PDT 621 referencial)
  const debArr = new Array<number>(12).fill(0);
  const credArr = new Array<number>(12).fill(0);
  for (const s of sales) {
    if (!s.period.startsWith(year) || s.status === '2') continue;
    const idx = Number(s.period.slice(4, 6)) - 1;
    if (idx < 0 || idx >= 12) continue;
    debArr[idx] = r2(debArr[idx] + signedDocMultiplier(s.docType) * docToPen(s.igv, s.currency, s.exchangeRate));
  }
  for (const p of purchases) {
    if (!p.period.startsWith(year) || !p.includedInRce || !p.creditFiscalValid || p.sscoFlagged) continue;
    const idx = Number(p.period.slice(4, 6)) - 1;
    if (idx < 0 || idx >= 12) continue;
    credArr[idx] = r2(credArr[idx] + signedDocMultiplier(p.docType) * docToPen(p.igv, p.currency, p.exchangeRate));
  }

  let carryCredit = 0;
  const igvSchedule = MONTH_SHORT.map((month, idx) => {
    const debitoIgv = debArr[idx];
    const creditoIgv = credArr[idx];
    const neto = r2(debitoIgv - creditoIgv - carryCredit);
    if (neto < 0) {
      carryCredit = Math.abs(neto);
    } else {
      carryCredit = 0;
    }
    return {
      period: `${year}${String(idx + 1).padStart(2, '0')}`,
      month,
      debitoIgv,
      creditoIgv,
      netoIgv: neto,
      saldoArrastrado: r2(carryCredit),
    };
  });

  return {
    count: filtered.length,
    basePen,
    nonTaxablePen,
    igvValidPen,
    igvObservedSscoPen,
    sscoCount,
    nonResidentCount,
    totalPen,
    byDocType: Array.from(byType.entries()).map(([docType, v]) => ({
      docType,
      label: DOC_TYPE_LABEL[docType] || docType,
      count: v.count,
      total: v.total,
    })),
    topSuppliers,
    igvSchedule,
  };
}

// -------- EXCEL EXPORT HELPER --------
export function exportSheetsToExcel(
  fileName: string,
  sheets: Array<{ name: string; rows: Array<Record<string, unknown>> }>
) {
  const wb = XLSX.utils.book_new();
  for (const sh of sheets) {
    const ws = XLSX.utils.json_to_sheet(sh.rows.length > 0 ? sh.rows : [{ Mensaje: 'Sin datos para el período seleccionado' }]);
    XLSX.utils.book_append_sheet(wb, ws, sh.name.slice(0, 31));
  }
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}
