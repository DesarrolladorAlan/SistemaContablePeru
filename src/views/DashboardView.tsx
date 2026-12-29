import React, { useMemo } from 'react';
import {
  ArrowRight,
  BarChart3,
  Building,
  Calendar,
  ChevronRight,
  Download,
  FileBarChart2,
  Landmark,
  PieChart as PieIcon,
  Scale,
  ShieldAlert,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CashBankMovement,
  JournalEntry,
  NonResidentPurchase,
  PurchaseDoc,
  SaleDoc,
  SscoEntry,
  Taxpayer,
} from '../types';
import {
  computeBankBalances,
  computeMonthlyCashFlow,
  computeOperationalPl,
  MONTH_LONG,
  ReportId,
} from '../lib/reportsEngine';
import { formatMoneyDisplay, getPeriodLabel, isPeriodInSire } from '../lib/validators';
import { btnPrimary, btnSecondary, PageHeader, StatusNotice } from '../components/UiPrimitives';

function compactMoney(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(0)}k`;
  return value.toFixed(0);
}

const REPORT_SHORTCUTS: Array<{
  id: ReportId;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'banks', label: 'Saldo de Bancos', desc: 'Saldos PEN y USD por cuenta', icon: Landmark },
  { id: 'cashflow', label: 'Flujo de Caja', desc: 'Evolución mensual Ene–Dic', icon: BarChart3 },
  { id: 'aging', label: 'Cuentas x Cobrar / Pagar', desc: 'Antigüedad y vencidos', icon: Wallet },
  { id: 'pl', label: 'Resultado Operacional', desc: 'Estado de Resultados e IR', icon: PieIcon },
  { id: 'costcenters', label: 'Saldo por U. Negocio', desc: 'Por centro de costos', icon: Building },
  { id: 'pl_monthly', label: 'Resultado Mensual', desc: 'Comparativo Ene–Dic', icon: TrendingUp },
  { id: 'balance', label: 'Balance Mensual', desc: 'Activo, pasivo y ratios', icon: Scale },
  { id: 'sales_report', label: 'Informe de Ventas', desc: 'Top clientes y comprobantes', icon: FileBarChart2 },
  { id: 'purchases_report', label: 'Informe de Compras', desc: 'Proveedores e IGV PDT 621', icon: ShoppingBag },
];

export function DashboardView({
  taxpayer,
  period,
  sales,
  purchases,
  nonResident,
  journal,
  cashBank,
  sscoEntries,
  onNavigate,
  onOpenReport,
}: {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  nonResident: NonResidentPurchase[];
  journal: JournalEntry[];
  cashBank: CashBankMovement[];
  sscoEntries: SscoEntry[];
  onNavigate: (view: string) => void;
  onOpenReport: (reportId: ReportId) => void;
}) {
  const inSire = isPeriodInSire(taxpayer.sireEnabled, taxpayer.sireStartDate, period);
  const year = period.slice(0, 4);
  const monthIdx = Math.max(0, Math.min(11, Number(period.slice(4, 6)) - 1));
  const monthName = MONTH_LONG[monthIdx] || period;

  const banks = useMemo(
    () => computeBankBalances(cashBank, journal, period, 'ANIO'),
    [cashBank, journal, period]
  );

  const cashFlow = useMemo(
    () => computeMonthlyCashFlow(cashBank, journal, year),
    [cashBank, journal, year]
  );

  const plYtd = useMemo(
    () =>
      computeOperationalPl({
        journal,
        sales,
        purchases,
        period,
        scope: 'ANIO',
        taxRegime: taxpayer.taxRegime,
      }),
    [journal, sales, purchases, period, taxpayer.taxRegime]
  );

  const stats = useMemo(() => {
    const pSales = sales.filter((s) => s.period === period);
    const pPurchases = purchases.filter((p) => p.period === period && p.includedInRce);
    const pNonRes = nonResident.filter((n) => n.period === period);
    const pJournal = journal.filter((j) => j.period === period);
    const pCash = cashBank.filter((c) => c.period === period);

    const salesIgv = pSales.reduce((acc, s) => acc + (s.docType === '07' ? -s.igv : s.igv), 0);
    const creditIgv = pPurchases.reduce(
      (acc, p) => acc + (p.creditFiscalValid && !p.sscoFlagged ? (p.docType === '07' ? -p.igv : p.igv) : 0),
      0
    );
    const sscoAlerts = pPurchases.filter((p) => p.sscoFlagged).length;

    const debit = pJournal.reduce((acc, j) => acc + j.debit, 0);
    const credit = pJournal.reduce((acc, j) => acc + j.credit, 0);
    const journalBalanced = Math.abs(debit - credit) <= 0.01;

    return {
      salesCount: pSales.length,
      purchasesCount: pPurchases.length,
      nonResCount: pNonRes.length,
      journalCount: pJournal.length,
      cashCount: pCash.filter((c) => c.bookKind === '010100').length,
      bankCount: pCash.filter((c) => c.bookKind === '010200').length,
      igvNet: Number((salesIgv - creditIgv).toFixed(2)),
      sscoAlerts,
      journalBalanced,
    };
  }, [sales, purchases, nonResident, journal, cashBank, period]);

  const checklist = [
    {
      label: inSire ? 'Registro de Ventas (RVIE · 140400)' : 'Registro de Ventas (PLE · 140100)',
      count: `${stats.salesCount} comprobantes`,
      route: 'sales',
      ready: stats.salesCount > 0,
    },
    {
      label: inSire ? 'Registro de Compras (RCE · 080400)' : 'Registro de Compras (PLE · 080100)',
      count: `${stats.purchasesCount} comprobantes`,
      route: 'purchases',
      ready: stats.purchasesCount > 0,
    },
    {
      label: 'No Domiciliados (Anexo 9 · 080500)',
      count: `${stats.nonResCount} operaciones`,
      route: 'nondom',
      ready: stats.nonResCount > 0,
    },
    {
      label: `Libro Diario (${taxpayer.journalFormat === '050200' ? '5.3 · 050200' : '5.1 · 050100'})`,
      count: `${stats.journalCount} líneas · ${stats.journalBalanced ? 'Cuadrado' : 'Descuadre'}`,
      route: 'journal',
      ready: stats.journalCount > 0 && stats.journalBalanced,
    },
    {
      label: 'Libro Mayor (6.1 · 060100)',
      count: 'Calculado desde Diario',
      route: 'ledger',
      ready: stats.journalCount > 0,
    },
    {
      label: 'Caja y Bancos (010100 / 010200)',
      count: `${stats.cashCount} caja · ${stats.bankCount} bancos`,
      route: 'cashbank',
      ready: stats.cashCount + stats.bankCount > 0,
    },
  ];

  const isGain = plYtd.netResult >= 0;
  const hasCashData = cashFlow.points.some((pt) => pt.inflow !== 0 || pt.outflow !== 0 || pt.cumulative !== 0);
  const hasPlData = plYtd.slices.length > 0 || plYtd.revenues > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Panel de Control"
        description={`${taxpayer.businessName} · RUC ${taxpayer.ruc} · ${taxpayer.taxRegime} · ${inSire ? 'SIRE activo' : 'PLE histórico'} · ${getPeriodLabel(period)}`}
        actions={
          <>
            <button type="button" onClick={() => onOpenReport('pl')} className={btnSecondary}>
              <BarChart3 className="w-4 h-4" />
              Informes gerenciales
            </button>
            <button type="button" onClick={() => onNavigate('export')} className={btnPrimary}>
              <Download className="w-4 h-4" />
              Exportar TXT
            </button>
          </>
        }
      />

      {stats.sscoAlerts > 0 && (
        <StatusNotice tone="error" title="Alerta de crédito fiscal — Padrón SSCO">
          Se detectaron {stats.sscoAlerts} comprobante(s) de compra en el período {period} cuyo proveedor figura en el padrón SSCO. Estos montos fueron excluidos del crédito fiscal en el TXT exportado.
        </StatusNotice>
      )}

      {/* 4 EXECUTIVE KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onOpenReport('banks')}
          className="text-left bg-white border border-[#E2E6EC] hover:border-[#144587]/40 rounded-lg p-4 transition-colors cursor-pointer group"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                Saldo bancos US$
              </div>
              <div
                className={`font-mono tabular-nums text-lg font-bold leading-tight ${
                  banks.usdBalance < 0 ? 'text-red-700' : 'text-[#0F172A]'
                }`}
              >
                {formatMoneyDisplay(banks.usdBalance, 'USD')}
              </div>
              <div className="mt-2 text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                Saldo bancos S/
              </div>
              <div
                className={`font-mono tabular-nums text-lg font-bold leading-tight ${
                  banks.penBalance < 0 ? 'text-red-700' : 'text-[#0F172A]'
                }`}
              >
                {formatMoneyDisplay(banks.penBalance, 'PEN')}
              </div>
            </div>
            <Landmark className="w-7 h-7 text-[#144587]/25 group-hover:text-[#144587]/50 transition-colors shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenReport('pl')}
          className="text-left bg-white border border-[#E2E6EC] hover:border-emerald-600/40 rounded-lg p-4 transition-colors cursor-pointer group"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                Resultado neto (acum. {year})
              </div>
              <div
                className={`mt-2 font-mono tabular-nums text-2xl font-bold leading-tight ${
                  isGain ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {formatMoneyDisplay(plYtd.netResult, 'PEN')}
              </div>
              <div className="mt-2 text-xs text-[#64748B]">
                {plYtd.source === 'DIARIO_PCGE' ? 'Desde Libro Diario PCGE' : 'Est. desde Ventas / Compras'} · Margen {plYtd.netMarginPct.toFixed(1)}%
              </div>
            </div>
            <PieIcon className={`w-7 h-7 shrink-0 ${isGain ? 'text-emerald-600/25' : 'text-red-600/25'}`} />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenReport('purchases_report')}
          className="text-left bg-white border border-[#E2E6EC] hover:border-[#144587]/40 rounded-lg p-4 transition-colors cursor-pointer group"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                Período tributario
              </div>
              <div className="mt-2 font-display text-2xl font-bold text-[#0F172A] leading-tight">
                {monthName}
              </div>
              <div className="mt-2 text-xs text-[#64748B] font-mono tabular-nums">
                {stats.igvNet >= 0 ? 'IGV por pagar: ' : 'Saldo a favor: '}
                <span className={stats.igvNet >= 0 ? 'text-[#144587] font-semibold' : 'text-emerald-700 font-semibold'}>
                  {formatMoneyDisplay(Math.abs(stats.igvNet), 'PEN')}
                </span>
              </div>
            </div>
            <Calendar className="w-7 h-7 text-amber-500/35 shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenReport('balance')}
          className="text-left bg-white border border-[#E2E6EC] hover:border-[#144587]/40 rounded-lg p-4 transition-colors cursor-pointer group"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                Ejercicio
              </div>
              <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-[#0F172A] leading-tight">
                {year}
              </div>
              <div className="mt-2 text-xs text-[#64748B] flex items-center gap-1.5">
                <span className={stats.journalBalanced ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                  {stats.journalBalanced ? 'Diario cuadrado' : 'Diario descuadrado'}
                </span>
                <span>·</span>
                <span>{sscoEntries.length} SSCO</span>
                {stats.sscoAlerts > 0 && <ShieldAlert className="w-3.5 h-3.5 text-red-700" />}
              </div>
            </div>
            <Scale className="w-7 h-7 text-[#144587]/25 shrink-0" />
          </div>
        </button>
      </div>

      {/* PRIMARY EXECUTIVE CHARTS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Flujo de Caja Bar Chart */}
        <section className="lg:col-span-7 bg-white border border-[#E2E6EC] rounded-lg overflow-hidden flex flex-col">
          <button
            type="button"
            onClick={() => onOpenReport('cashflow')}
            className="px-5 py-3 bg-[#144587] hover:bg-[#0F356A] text-white flex items-center justify-between transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <BarChart3 className="w-4 h-4" />
              Flujo de Caja acumulado ({year} · PEN)
            </span>
            <ChevronRight className="w-4 h-4 opacity-90" />
          </button>

          <div className="p-4 flex-1 min-h-[280px] flex flex-col justify-center">
            {!hasCashData ? (
              <div className="text-center py-10 px-4">
                <p className="text-sm font-medium text-[#0F172A]">
                  Sin movimientos de efectivo o bancos en {year}
                </p>
                <p className="mt-1 text-xs text-[#64748B]">
                  Registra operaciones en Caja y Bancos o deriva asientos al Libro Diario para visualizar la curva anual.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('cashbank')}
                  className={`${btnSecondary} mt-4`}
                >
                  Ir a Caja y Bancos
                </button>
              </div>
            ) : (
              <div className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cashFlow.points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EC" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#475569' }}
                      axisLine={{ stroke: '#E2E6EC' }}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={compactMoney}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                    />
                    <Tooltip
                      formatter={(val: unknown) => [formatMoneyDisplay(Number(val || 0), 'PEN'), 'Saldo acum.']}
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #E2E6EC',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="cumulative" radius={[3, 3, 0, 0]} maxBarSize={36}>
                      {cashFlow.points.map((entry) => (
                        <Cell
                          key={entry.period}
                          fill={entry.cumulative >= 0 ? '#144587' : '#DC2626'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </section>

        {/* Resultado Donut Chart */}
        <section className="lg:col-span-5 bg-white border border-[#E2E6EC] rounded-lg overflow-hidden flex flex-col">
          <button
            type="button"
            onClick={() => onOpenReport('pl')}
            className={`px-5 py-3 text-white flex items-center justify-between transition-colors cursor-pointer ${
              isGain ? 'bg-[#047857] hover:bg-[#065F46]' : 'bg-[#B91C1C] hover:bg-[#991B1B]'
            }`}
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <PieIcon className="w-4 h-4" />
              Resultado: {isGain ? 'GANANCIA' : 'PÉRDIDA'} ({year})
            </span>
            <ChevronRight className="w-4 h-4 opacity-90" />
          </button>

          <div className="p-4 flex-1 min-h-[280px] flex flex-col justify-center">
            {!hasPlData ? (
              <div className="text-center py-10 px-4">
                <p className="text-sm font-medium text-[#0F172A]">
                  Sin ingresos ni gastos registrados en {year}
                </p>
                <p className="mt-1 text-xs text-[#64748B]">
                  Carga tus comprobantes de Ventas y Compras o asientos del Libro Diario para ver la composición del resultado.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('sales')}
                  className={`${btnSecondary} mt-4`}
                >
                  Ir a Ventas (RVIE)
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap justify-center gap-x-3 gap-y-1.5 mb-2 text-[11px] text-[#334155]">
                  {plYtd.slices.map((s) => (
                    <span key={s.name} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: s.color }}
                      />
                      <span>{s.name}</span>
                    </span>
                  ))}
                </div>
                <div className="relative h-[200px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={plYtd.slices}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={56}
                        outerRadius={84}
                        paddingAngle={1.5}
                      >
                        {plYtd.slices.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(val: unknown) => formatMoneyDisplay(Number(val || 0), 'PEN')}
                        contentStyle={{
                          borderRadius: '8px',
                          border: '1px solid #E2E6EC',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-[10px] uppercase tracking-wide text-[#64748B]">
                      {isGain ? 'Utilidad' : 'Pérdida'}
                    </span>
                    <span
                      className={`font-mono tabular-nums text-xs font-bold ${
                        isGain ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatMoneyDisplay(plYtd.netResult, 'PEN')}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      {/* REPORT SHORTCUTS + BOOK CHECKLIST */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              Reportes gerenciales para el contador
            </h2>
            <button
              type="button"
              onClick={() => onOpenReport('banks')}
              className="text-xs font-medium text-[#144587] hover:underline cursor-pointer"
            >
              Abrir todos
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-[#F1F5F9]">
            {REPORT_SHORTCUTS.map(({ id, label, desc, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => onOpenReport(id)}
                className="bg-white hover:bg-[#F8FAFC] p-4 text-left transition-colors cursor-pointer flex flex-col gap-1.5"
              >
                <Icon className="w-4 h-4 text-[#144587]" />
                <div className="text-sm font-semibold text-[#0F172A]">{label}</div>
                <div className="text-xs text-[#64748B]">{desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E6EC]">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              Estado de libros · {getPeriodLabel(period)}
            </h2>
          </div>
          <div className="divide-y divide-[#F1F5F9]">
            {checklist.map((item) => (
              <button
                key={item.route}
                type="button"
                onClick={() => onNavigate(item.route)}
                className="w-full px-5 py-3 flex items-center justify-between gap-4 text-left hover:bg-[#F8FAFC] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#0F172A] truncate">{item.label}</div>
                  <div className="text-xs text-[#64748B] mt-0.5">{item.count}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-xs font-medium ${
                      item.ready ? 'text-emerald-700' : 'text-[#64748B]'
                    }`}
                  >
                    {item.ready ? 'Con datos' : 'Pendiente'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#94A3B8]" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
