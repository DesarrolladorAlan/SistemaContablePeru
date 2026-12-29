import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Building,
  Download,
  FileBarChart2,
  Landmark,
  PieChart as PieIcon,
  Scale,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Account,
  CashBankMovement,
  CostCenter,
  ExchangeRate,
  JournalEntry,
  NonResidentPurchase,
  PurchaseDoc,
  SaleDoc,
  Taxpayer,
} from '../types';
import {
  computeAgingSummary,
  computeBalanceSummary,
  computeBankBalances,
  computeCostCenterSummary,
  computeMonthlyCashFlow,
  computeMonthlyPl,
  computeOperationalPl,
  computePurchasesReport,
  computeSalesReport,
  exportSheetsToExcel,
  ReportId,
  ReportScope,
} from '../lib/reportsEngine';
import { formatMoneyDisplay, getPeriodLabel } from '../lib/validators';
import { btnPrimary, EmptyState, PageHeader } from '../components/UiPrimitives';

const REPORT_MENU: Array<{
  id: ReportId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'banks', label: 'Saldo de Bancos', icon: Landmark },
  { id: 'cashflow', label: 'Flujo de Caja', icon: BarChart3 },
  { id: 'aging', label: 'Cuentas x Cobrar / Pagar', icon: Wallet },
  { id: 'pl', label: 'Resultado Operacional', icon: PieIcon },
  { id: 'costcenters', label: 'Saldo por U. Negocio', icon: Building },
  { id: 'pl_monthly', label: 'Resultado Mensual', icon: TrendingUp },
  { id: 'balance', label: 'Balance Mensual', icon: Scale },
  { id: 'sales_report', label: 'Informe de Ventas', icon: FileBarChart2 },
  { id: 'purchases_report', label: 'Informe de Compras e IGV', icon: ShoppingBag },
];

function compactAxis(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(0)}k`;
  return v.toFixed(0);
}

export function ReportsView({
  taxpayer,
  period,
  initialReport,
  accounts,
  sales,
  purchases,
  nonResident,
  journal,
  cashBank,
  costCenters,
  exchangeRates,
}: {
  taxpayer: Taxpayer;
  period: string;
  initialReport?: ReportId;
  accounts: Account[];
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  nonResident: NonResidentPurchase[];
  journal: JournalEntry[];
  cashBank: CashBankMovement[];
  costCenters: CostCenter[];
  exchangeRates: ExchangeRate[];
}) {
  const [activeReport, setActiveReport] = useState<ReportId>(initialReport || 'banks');
  const [scope, setScope] = useState<ReportScope>('ANIO');
  const year = period.slice(0, 4);

  const banks = useMemo(
    () => computeBankBalances(cashBank, journal, period, scope),
    [cashBank, journal, period, scope]
  );

  const cashFlow = useMemo(
    () => computeMonthlyCashFlow(cashBank, journal, year),
    [cashBank, journal, year]
  );

  const aging = useMemo(
    () => computeAgingSummary({ sales, purchases, exchangeRates, period }),
    [sales, purchases, exchangeRates, period]
  );

  const pl = useMemo(
    () =>
      computeOperationalPl({
        journal,
        sales,
        purchases,
        period,
        scope,
        taxRegime: taxpayer.taxRegime,
      }),
    [journal, sales, purchases, period, scope, taxpayer.taxRegime]
  );

  const plMonthly = useMemo(
    () => computeMonthlyPl(journal, sales, purchases, year),
    [journal, sales, purchases, year]
  );

  const ccRows = useMemo(
    () =>
      computeCostCenterSummary({
        journal,
        sales,
        purchases,
        costCenters,
        period,
        scope,
      }),
    [journal, sales, purchases, costCenters, period, scope]
  );

  const balance = useMemo(
    () => computeBalanceSummary(journal, accounts, period, pl.netResult, pl.revenues),
    [journal, accounts, period, pl.netResult, pl.revenues]
  );

  const salesRep = useMemo(
    () => computeSalesReport(sales, period, scope),
    [sales, period, scope]
  );

  const purchasesRep = useMemo(
    () => computePurchasesReport(purchases, sales, nonResident, period, scope),
    [purchases, sales, nonResident, period, scope]
  );

  function handleExportExcel() {
    const suffix = `${taxpayer.ruc}_${period}_${scope}`;
    switch (activeReport) {
      case 'banks':
        exportSheetsToExcel(`Saldo_Bancos_${suffix}.xlsx`, [
          {
            name: 'Saldo Bancos',
            rows: banks.accounts.map((a) => ({
              Cuenta: a.accountCode,
              Descripcion: a.label,
              Moneda: a.currency,
              Ingresos: a.inflow,
              Egresos: a.outflow,
              Saldo: a.balance,
              Movimientos: a.movements,
              Conciliados: a.reconciled,
            })),
          },
        ]);
        break;
      case 'cashflow':
        exportSheetsToExcel(`Flujo_Caja_${taxpayer.ruc}_${year}.xlsx`, [
          {
            name: 'Flujo de Caja',
            rows: cashFlow.points.map((p) => ({
              Periodo: p.period,
              Mes: p.label,
              Ingresos_PEN: p.inflow,
              Egresos_PEN: p.outflow,
              Flujo_Neto_PEN: p.net,
              Saldo_Acumulado_PEN: p.cumulative,
            })),
          },
        ]);
        break;
      case 'aging':
        exportSheetsToExcel(`CxC_CxP_Aging_${suffix}.xlsx`, [
          {
            name: 'Tramos Vencimiento',
            rows: aging.buckets.map((b) => ({
              Tramo: b.label,
              CxC_PEN: b.cxc,
              Docs_CxC: b.cxcCount,
              CxP_PEN: b.cxp,
              Docs_CxP: b.cxpCount,
            })),
          },
          { name: 'Top CxC', rows: aging.topCxc },
          { name: 'Top CxP', rows: aging.topCxp },
        ]);
        break;
      case 'pl':
        exportSheetsToExcel(`Resultado_Operacional_${suffix}.xlsx`, [
          {
            name: 'Estado Resultados',
            rows: [
              { Concepto: '70 Ventas Netas', Monto_PEN: pl.salesNet },
              { Concepto: '69 Costo de Ventas', Monto_PEN: -pl.costOfSales },
              { Concepto: 'Utilidad Bruta', Monto_PEN: pl.grossProfit },
              { Concepto: '75/76 Otros Ingresos', Monto_PEN: pl.otherIncome },
              { Concepto: '62 Gastos de Personal', Monto_PEN: -pl.g62Personal },
              { Concepto: '63 Servicios Terceros', Monto_PEN: -pl.g63Servicios },
              { Concepto: '64 Tributos', Monto_PEN: -pl.g64Tributos },
              { Concepto: '65 Otros Gastos', Monto_PEN: -pl.g65Otros },
              { Concepto: '68 Depreciación', Monto_PEN: -pl.g68Deprec },
              { Concepto: 'Resultado Operativo', Monto_PEN: pl.operatingResult },
              { Concepto: '77 Ingresos Financieros', Monto_PEN: pl.financialIncome },
              { Concepto: '67 Gastos Financieros', Monto_PEN: -pl.financialExpenses },
              { Concepto: 'Resultado Antes de Impuestos', Monto_PEN: pl.netResult },
              { Concepto: pl.taxLabel, Monto_PEN: pl.estimatedTax },
            ],
          },
        ]);
        break;
      case 'costcenters':
        exportSheetsToExcel(`Unidad_Negocio_${suffix}.xlsx`, [
          {
            name: 'Centros de Costos',
            rows: ccRows.map((c) => ({
              Codigo: c.code,
              Unidad_Negocio: c.name,
              Ingresos_PEN: c.income,
              Gastos_PEN: c.expense,
              Resultado_PEN: c.net,
              Participacion_Pct: c.sharePct,
            })),
          },
        ]);
        break;
      case 'pl_monthly':
        exportSheetsToExcel(`Resultado_Mensual_${taxpayer.ruc}_${year}.xlsx`, [
          {
            name: 'Resultado Mensual',
            rows: plMonthly.points.map((p) => ({
              Periodo: p.period,
              Mes: p.month,
              Ingresos_PEN: p.revenues,
              Gastos_Costos_PEN: p.expenses,
              Resultado_PEN: p.net,
              Margen_Pct: p.marginPct,
            })),
          },
        ]);
        break;
      case 'balance':
        exportSheetsToExcel(`Balance_Ratios_${suffix}.xlsx`, [
          {
            name: 'Balance Resumido',
            rows: [
              { Rubro: 'Activo Corriente (Elem 1 y 2)', Monto_PEN: balance.activoCorriente },
              { Rubro: 'Activo No Corriente (Elem 3)', Monto_PEN: balance.activoNoCorriente },
              { Rubro: 'TOTAL ACTIVO', Monto_PEN: balance.activoTotal },
              { Rubro: 'Pasivo Total (Elem 4)', Monto_PEN: balance.pasivoTotal },
              { Rubro: 'Patrimonio Base (Elem 5)', Monto_PEN: balance.patrimonioBase },
              { Rubro: 'Resultado del Ejercicio', Monto_PEN: balance.resultadoEjercicio },
              { Rubro: 'TOTAL PASIVO + PATRIMONIO', Monto_PEN: balance.pasivoMasPatrimonio },
            ],
          },
          {
            name: 'Ratios Financieros',
            rows: [
              { Ratio: 'Capital de Trabajo (PEN)', Valor: balance.capitalTrabajo },
              { Ratio: 'Liquidez Corriente (veces)', Valor: balance.liquidezCorriente ?? 'N/A' },
              { Ratio: 'Endeudamiento (%)', Valor: balance.endeudamientoPct ?? 'N/A' },
              { Ratio: 'Margen Neto (%)', Valor: balance.margenNetoPct ?? 'N/A' },
              { Ratio: 'ROA (%)', Valor: balance.roaPct ?? 'N/A' },
            ],
          },
        ]);
        break;
      case 'sales_report':
        exportSheetsToExcel(`Informe_Ventas_${suffix}.xlsx`, [
          { name: 'Top Clientes', rows: salesRep.topCustomers as unknown as Array<Record<string, unknown>> },
          { name: 'Mensual', rows: salesRep.monthly },
          { name: 'Por Tipo CP', rows: salesRep.byDocType },
        ]);
        break;
      case 'purchases_report':
        exportSheetsToExcel(`Informe_Compras_IGV_${suffix}.xlsx`, [
          { name: 'Liquidacion IGV', rows: purchasesRep.igvSchedule },
          { name: 'Top Proveedores', rows: purchasesRep.topSuppliers as unknown as Array<Record<string, unknown>> },
          { name: 'Por Tipo CP', rows: purchasesRep.byDocType },
        ]);
        break;
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Informes gerenciales"
        description={`${taxpayer.businessName} · RUC ${taxpayer.ruc} · ${getPeriodLabel(period)} (${scope === 'MES' ? 'Solo mes' : `Acumulado ${year}`})`}
        actions={
          <>
            <div className="inline-flex items-center p-1 bg-[#EAEFF5] rounded-lg border border-[#D8E0EA] text-xs">
              <button
                type="button"
                onClick={() => setScope('MES')}
                className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                  scope === 'MES' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                }`}
              >
                Mes ({period.slice(4, 6)})
              </button>
              <button
                type="button"
                onClick={() => setScope('ANIO')}
                className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                  scope === 'ANIO' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                }`}
              >
                Año {year}
              </button>
            </div>
            <button type="button" onClick={handleExportExcel} className={btnPrimary}>
              <Download className="w-4 h-4" />
              Exportar Excel
            </button>
          </>
        }
      />

      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* Report sub-navigation */}
        <nav className="w-full lg:w-60 shrink-0 bg-white border border-[#E2E6EC] rounded-lg p-2 flex lg:flex-col gap-1 overflow-x-auto">
          {REPORT_MENU.map(({ id, label, icon: Icon }) => {
            const active = activeReport === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveReport(id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium whitespace-nowrap shrink-0 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#144587] text-white'
                    : 'text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active report canvas */}
        <div className="flex-1 min-w-0 w-full space-y-5">
          {activeReport === 'banks' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <KpiBox label="Saldo disponible S/" value={formatMoneyDisplay(banks.penBalance, 'PEN')} tone={banks.penBalance < 0 ? 'error' : 'default'} />
                <KpiBox label="Saldo disponible US$" value={formatMoneyDisplay(banks.usdBalance, 'USD')} tone={banks.usdBalance < 0 ? 'error' : 'default'} />
                <KpiBox label="Cuentas con movimiento" value={`${banks.accounts.length}`} hint={banks.source === 'CAJA_BANCOS' ? 'Desde Caja y Bancos' : 'Derivado del Libro Diario'} />
              </div>
              {banks.accounts.length === 0 ? (
                <EmptyState title="Sin saldos bancarios" description="Registra movimientos en Caja y Bancos o asientos en cuentas 10x del Libro Diario." />
              ) : (
                <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                      <tr>
                        <th className="py-2.5 px-4">Cuenta</th>
                        <th className="py-2.5 px-4">Moneda</th>
                        <th className="py-2.5 px-4 text-right">Ingresos</th>
                        <th className="py-2.5 px-4 text-right">Egresos</th>
                        <th className="py-2.5 px-4 text-right">Saldo actual</th>
                        <th className="py-2.5 px-4 text-right">Mov. / Conc.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {banks.accounts.map((a) => (
                        <tr key={a.accountKey}>
                          <td className="py-2.5 px-4 font-medium text-[#0F172A]">{a.label}</td>
                          <td className="py-2.5 px-4 font-mono text-xs text-[#64748B]">{a.currency}</td>
                          <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-right text-emerald-700">{formatMoneyDisplay(a.inflow, a.currency)}</td>
                          <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-right text-red-700">{formatMoneyDisplay(a.outflow, a.currency)}</td>
                          <td className={`py-2.5 px-4 font-mono text-xs font-semibold tabular-nums text-right ${a.balance < 0 ? 'text-red-700' : 'text-[#0F172A]'}`}>{formatMoneyDisplay(a.balance, a.currency)}</td>
                          <td className="py-2.5 px-4 font-mono text-xs text-right text-[#64748B]">{a.movements} / {a.reconciled}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {activeReport === 'cashflow' && (
            <>
              <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
                <h2 className="text-sm font-semibold text-[#0F172A] mb-3">
                  Flujo de Caja Mensual y Saldo Acumulado ({year} · PEN)
                </h2>
                <div className="h-[270px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={cashFlow.points}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EC" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis tickFormatter={compactAxis} tick={{ fontSize: 11, fill: '#64748B' }} width={50} />
                      <Tooltip formatter={(val: unknown) => formatMoneyDisplay(Number(val || 0), 'PEN')} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="inflow" name="Ingresos" fill="#059669" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="outflow" name="Egresos" fill="#DC2626" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="cumulative" name="Saldo acum." fill="#144587" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                    <tr>
                      <th className="py-2.5 px-4">Mes</th>
                      <th className="py-2.5 px-4 text-right">Ingresos (PEN)</th>
                      <th className="py-2.5 px-4 text-right">Egresos (PEN)</th>
                      <th className="py-2.5 px-4 text-right">Flujo neto</th>
                      <th className="py-2.5 px-4 text-right">Saldo acumulado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                    {cashFlow.points.map((p) => (
                      <tr key={p.period} className={p.period === period ? 'bg-[#EFF6FF]' : ''}>
                        <td className="py-2 px-4 font-sans font-medium text-[#0F172A]">{p.label}</td>
                        <td className="py-2 px-4 text-right text-emerald-700">{formatMoneyDisplay(p.inflow, 'PEN')}</td>
                        <td className="py-2 px-4 text-right text-red-700">{formatMoneyDisplay(p.outflow, 'PEN')}</td>
                        <td className={`py-2 px-4 text-right font-medium ${p.net >= 0 ? 'text-[#0F172A]' : 'text-red-700'}`}>{formatMoneyDisplay(p.net, 'PEN')}</td>
                        <td className={`py-2 px-4 text-right font-semibold ${p.cumulative >= 0 ? 'text-[#144587]' : 'text-red-700'}`}>{formatMoneyDisplay(p.cumulative, 'PEN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {activeReport === 'aging' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiBox label="Por cobrar (CxC)" value={formatMoneyDisplay(aging.totalCxc, 'PEN')} />
                <KpiBox label="CxC vencidas" value={formatMoneyDisplay(aging.overdueCxc, 'PEN')} tone={aging.overdueCxc > 0 ? 'error' : 'default'} />
                <KpiBox label="Por pagar (CxP)" value={formatMoneyDisplay(aging.totalCxp, 'PEN')} />
                <KpiBox label="CxP vencidas" value={formatMoneyDisplay(aging.overdueCxp, 'PEN')} tone={aging.overdueCxp > 0 ? 'warn' : 'default'} />
              </div>

              <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                    <tr>
                      <th className="py-2.5 px-4">Tramo de antigüedad</th>
                      <th className="py-2.5 px-4 text-right">CxC (PEN)</th>
                      <th className="py-2.5 px-4 text-right">Docs. CxC</th>
                      <th className="py-2.5 px-4 text-right">CxP (PEN)</th>
                      <th className="py-2.5 px-4 text-right">Docs. CxP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] font-mono text-xs tabular-nums">
                    {aging.buckets.map((b) => (
                      <tr key={b.label}>
                        <td className="py-2.5 px-4 font-sans font-medium text-[#0F172A]">{b.label}</td>
                        <td className="py-2.5 px-4 text-right text-[#144587] font-semibold">{formatMoneyDisplay(b.cxc, 'PEN')}</td>
                        <td className="py-2.5 px-4 text-right text-[#64748B]">{b.cxcCount}</td>
                        <td className="py-2.5 px-4 text-right text-red-700 font-semibold">{formatMoneyDisplay(b.cxp, 'PEN')}</td>
                        <td className="py-2.5 px-4 text-right text-[#64748B]">{b.cxpCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <TopAgingCard title="Mayores saldos por cobrar (CxC)" rows={aging.topCxc} />
                <TopAgingCard title="Mayores saldos por pagar (CxP)" rows={aging.topCxp} />
              </div>
            </>
          )}

          {activeReport === 'pl' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E2E6EC] bg-[#F8FAFC] flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#0F172A]">Estado de Resultados (PEN)</span>
                  <span className="text-[11px] text-[#64748B]">
                    {pl.source === 'DIARIO_PCGE' ? 'Libro Diario PCGE' : 'Est. RVIE / RCE'}
                  </span>
                </div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#F1F5F9]">
                    <PlRow label="70 · Ventas netas" value={pl.salesNet} bold />
                    <PlRow label="69 · Costo de ventas" value={-pl.costOfSales} />
                    <PlRow label="Utilidad bruta" value={pl.grossProfit} subtotal />
                    <PlRow label="75 / 76 · Otros ingresos operativos" value={pl.otherIncome} />
                    <PlRow label="62 · Gastos de personal y directores" value={-pl.g62Personal} />
                    <PlRow label="63 · Servicios prestados por terceros" value={-pl.g63Servicios} />
                    <PlRow label="64 · Gastos por tributos" value={-pl.g64Tributos} />
                    <PlRow label="65 · Otros gastos de gestión" value={-pl.g65Otros} />
                    <PlRow label="68 · Valuación y deterioro / depreciación" value={-pl.g68Deprec} />
                    <PlRow label="Resultado operativo" value={pl.operatingResult} subtotal />
                    <PlRow label="77 · Ingresos financieros" value={pl.financialIncome} />
                    <PlRow label="67 · Gastos financieros" value={-pl.financialExpenses} />
                    <PlRow label="Resultado antes de Impuesto a la Renta" value={pl.netResult} highlight />
                    <PlRow label={`Impuesto referencial · ${pl.taxLabel}`} value={-pl.estimatedTax} />
                  </tbody>
                </table>
              </div>

              <div className="lg:col-span-5 bg-white border border-[#E2E6EC] rounded-lg p-4 flex flex-col">
                <h3 className="text-sm font-semibold text-[#0F172A] mb-3">Composición del resultado</h3>
                {pl.slices.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-10 text-center">Sin datos para graficar.</p>
                ) : (
                  <div className="h-[260px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={pl.slices} dataKey="value" nameKey="name" innerRadius={56} outerRadius={88} paddingAngle={1.5}>
                          {pl.slices.map((s) => (
                            <Cell key={s.name} fill={s.color} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(val: unknown) => formatMoneyDisplay(Number(val || 0), 'PEN')} />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
                <div className="mt-4 pt-3 border-t border-[#F1F5F9] text-xs text-[#64748B] flex justify-between">
                  <span>Margen neto</span>
                  <span className={`font-mono font-semibold ${pl.netMarginPct >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                    {pl.netMarginPct.toFixed(2)}%
                  </span>
                </div>
              </div>
            </div>
          )}

          {activeReport === 'costcenters' && (
            <>
              {ccRows.length === 0 ? (
                <EmptyState title="Sin movimientos por centro de costos" description="Asigna un centro de costos a tus ventas, compras o asientos del Libro Diario." />
              ) : (
                <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                      <tr>
                        <th className="py-2.5 px-4">Código</th>
                        <th className="py-2.5 px-4">Unidad de negocio / CC</th>
                        <th className="py-2.5 px-4 text-right">Ingresos</th>
                        <th className="py-2.5 px-4 text-right">Gastos / Costos</th>
                        <th className="py-2.5 px-4 text-right">Resultado</th>
                        <th className="py-2.5 px-4 text-right">% Gasto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] font-mono text-xs tabular-nums">
                      {ccRows.map((c) => (
                        <tr key={c.code}>
                          <td className="py-2.5 px-4 text-[#0F172A] font-semibold">{c.code}</td>
                          <td className="py-2.5 px-4 font-sans text-[#334155]">{c.name}</td>
                          <td className="py-2.5 px-4 text-right text-emerald-700">{formatMoneyDisplay(c.income, 'PEN')}</td>
                          <td className="py-2.5 px-4 text-right text-red-700">{formatMoneyDisplay(c.expense, 'PEN')}</td>
                          <td className={`py-2.5 px-4 text-right font-semibold ${c.net >= 0 ? 'text-[#144587]' : 'text-red-700'}`}>{formatMoneyDisplay(c.net, 'PEN')}</td>
                          <td className="py-2.5 px-4 text-right text-[#64748B]">{c.sharePct.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {activeReport === 'pl_monthly' && (
            <>
              <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
                <h2 className="text-sm font-semibold text-[#0F172A] mb-3">
                  Ingresos vs Gastos y Utilidad Mensual ({year} · PEN)
                </h2>
                <div className="h-[270px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={plMonthly.points}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EC" vertical={false} />
                      <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis tickFormatter={compactAxis} tick={{ fontSize: 11, fill: '#64748B' }} width={50} />
                      <Tooltip formatter={(val: unknown) => formatMoneyDisplay(Number(val || 0), 'PEN')} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Line type="monotone" dataKey="revenues" name="Ingresos" stroke="#144587" strokeWidth={2} />
                      <Line type="monotone" dataKey="expenses" name="Costos/Gastos" stroke="#DC2626" strokeWidth={2} />
                      <Line type="monotone" dataKey="net" name="Resultado" stroke="#059669" strokeWidth={2.5} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                    <tr>
                      <th className="py-2.5 px-4">Mes</th>
                      <th className="py-2.5 px-4 text-right">Ingresos</th>
                      <th className="py-2.5 px-4 text-right">Costos / Gastos</th>
                      <th className="py-2.5 px-4 text-right">Resultado</th>
                      <th className="py-2.5 px-4 text-right">Margen %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                    {plMonthly.points.map((p) => (
                      <tr key={p.period} className={p.period === period ? 'bg-[#EFF6FF]' : ''}>
                        <td className="py-2 px-4 font-sans font-medium text-[#0F172A]">{p.month}</td>
                        <td className="py-2 px-4 text-right text-[#144587]">{formatMoneyDisplay(p.revenues, 'PEN')}</td>
                        <td className="py-2 px-4 text-right text-red-700">{formatMoneyDisplay(p.expenses, 'PEN')}</td>
                        <td className={`py-2 px-4 text-right font-semibold ${p.net >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{formatMoneyDisplay(p.net, 'PEN')}</td>
                        <td className="py-2 px-4 text-right text-[#64748B]">{p.marginPct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {activeReport === 'balance' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiBox label="Liquidez corriente" value={balance.liquidezCorriente !== null ? `${balance.liquidezCorriente.toFixed(2)}x` : 'N/A'} hint="Activo cte. / Pasivo" />
                <KpiBox label="Capital de trabajo" value={formatMoneyDisplay(balance.capitalTrabajo, 'PEN')} tone={balance.capitalTrabajo < 0 ? 'error' : 'default'} />
                <KpiBox label="Endeudamiento" value={balance.endeudamientoPct !== null ? `${balance.endeudamientoPct.toFixed(1)}%` : 'N/A'} hint="Pasivo / Activo" />
                <KpiBox label="ROA" value={balance.roaPct !== null ? `${balance.roaPct.toFixed(1)}%` : 'N/A'} hint="Resultado / Activo" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E6EC] text-sm font-semibold text-[#0F172A]">
                    Activo (al corte {period})
                  </div>
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-[#F1F5F9]">
                      <PlRow label="Activo Corriente (Elem. 1 y 2)" value={balance.activoCorriente} />
                      <PlRow label="Activo No Corriente (Elem. 3)" value={balance.activoNoCorriente} />
                      <PlRow label="Total Activo" value={balance.activoTotal} highlight />
                    </tbody>
                  </table>
                </div>

                <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E6EC] flex items-center justify-between">
                    <span className="text-sm font-semibold text-[#0F172A]">Pasivo y Patrimonio</span>
                    <span className={`text-[11px] font-medium ${balance.cuadrado ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {balance.cuadrado ? 'Balance cuadrado' : 'Revisar asientos'}
                    </span>
                  </div>
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-[#F1F5F9]">
                      <PlRow label="Pasivo Total (Elem. 4)" value={balance.pasivoTotal} />
                      <PlRow label="Patrimonio Base (Elem. 5)" value={balance.patrimonioBase} />
                      <PlRow label="Resultado del Ejercicio" value={balance.resultadoEjercicio} />
                      <PlRow label="Total Pasivo + Patrimonio" value={balance.pasivoMasPatrimonio} highlight />
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {activeReport === 'sales_report' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiBox label="Comprobantes" value={`${salesRep.count}`} />
                <KpiBox label="Base gravada + exon." value={formatMoneyDisplay(salesRep.basePen + salesRep.exemptPen, 'PEN')} />
                <KpiBox label="IGV Débito Fiscal" value={formatMoneyDisplay(salesRep.igvPen, 'PEN')} />
                <KpiBox label="Total vendido" value={formatMoneyDisplay(salesRep.totalPen, 'PEN')} />
              </div>

              <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
                <h2 className="text-sm font-semibold text-[#0F172A] mb-3">Evolución mensual de ventas ({year} · PEN)</h2>
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={salesRep.monthly}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EC" vertical={false} />
                      <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis tickFormatter={compactAxis} tick={{ fontSize: 11, fill: '#64748B' }} width={48} />
                      <Tooltip formatter={(val: unknown) => formatMoneyDisplay(Number(val || 0), 'PEN')} />
                      <Bar dataKey="total" name="Ventas" fill="#144587" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <PartyTable title="Top 10 clientes" rows={salesRep.topCustomers} />
            </>
          )}

          {activeReport === 'purchases_report' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiBox label="Compras incluidas RCE" value={`${purchasesRep.count}`} hint={`${purchasesRep.nonResidentCount} no domiciliados`} />
                <KpiBox label="IGV Crédito Fiscal válido" value={formatMoneyDisplay(purchasesRep.igvValidPen, 'PEN')} />
                <KpiBox label="IGV observado (SSCO)" value={formatMoneyDisplay(purchasesRep.igvObservedSscoPen, 'PEN')} tone={purchasesRep.sscoCount > 0 ? 'error' : 'default'} hint={`${purchasesRep.sscoCount} doc. observados`} />
                <KpiBox label="Total compras" value={formatMoneyDisplay(purchasesRep.totalPen, 'PEN')} />
              </div>

              <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E6EC] text-sm font-semibold text-[#0F172A]">
                  Liquidación mensual de IGV referencial (PDT 621 · {year})
                </div>
                <table className="w-full text-xs">
                  <thead className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                    <tr>
                      <th className="py-2 px-4">Mes</th>
                      <th className="py-2 px-4 text-right">Débito IGV</th>
                      <th className="py-2 px-4 text-right">Crédito IGV válido</th>
                      <th className="py-2 px-4 text-right">Por pagar / (A favor)</th>
                      <th className="py-2 px-4 text-right">Saldo arrastrado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                    {purchasesRep.igvSchedule.map((row) => (
                      <tr key={row.period} className={row.period === period ? 'bg-[#EFF6FF]' : ''}>
                        <td className="py-2 px-4 font-sans font-medium text-[#0F172A]">{row.month}</td>
                        <td className="py-2 px-4 text-right text-[#0F172A]">{formatMoneyDisplay(row.debitoIgv, 'PEN')}</td>
                        <td className="py-2 px-4 text-right text-emerald-700">{formatMoneyDisplay(row.creditoIgv, 'PEN')}</td>
                        <td className={`py-2 px-4 text-right font-semibold ${row.netoIgv > 0 ? 'text-[#144587]' : 'text-emerald-700'}`}>
                          {row.netoIgv > 0
                            ? formatMoneyDisplay(row.netoIgv, 'PEN')
                            : `(${formatMoneyDisplay(Math.abs(row.netoIgv), 'PEN')})`}
                        </td>
                        <td className="py-2 px-4 text-right text-[#64748B]">{formatMoneyDisplay(row.saldoArrastrado, 'PEN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <PartyTable title="Top 10 proveedores" rows={purchasesRep.topSuppliers} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function KpiBox({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'error' | 'warn';
}) {
  const color =
    tone === 'error' ? 'text-red-700' : tone === 'warn' ? 'text-amber-700' : 'text-[#0F172A]';
  return (
    <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
      <div className="text-[11px] font-medium text-[#64748B]">{label}</div>
      <div className={`mt-1 font-mono tabular-nums text-lg font-bold ${color}`}>{value}</div>
      {hint && <div className="mt-1 text-[11px] text-[#64748B]">{hint}</div>}
    </div>
  );
}

function PlRow({
  label,
  value,
  bold,
  subtotal,
  highlight,
}: {
  label: string;
  value: number;
  bold?: boolean;
  subtotal?: boolean;
  highlight?: boolean;
}) {
  return (
    <tr className={highlight ? 'bg-[#F0F4FA]' : subtotal ? 'bg-[#F8FAFC]' : ''}>
      <td
        className={`py-2.5 px-4 ${
          highlight || subtotal || bold ? 'font-semibold text-[#0F172A]' : 'text-[#334155]'
        }`}
      >
        {label}
      </td>
      <td
        className={`py-2.5 px-4 font-mono tabular-nums text-right ${
          highlight ? 'font-bold text-sm' : subtotal || bold ? 'font-semibold' : ''
        } ${value < 0 ? 'text-red-700' : highlight ? 'text-[#144587]' : 'text-[#0F172A]'}`}
      >
        {formatMoneyDisplay(value, 'PEN')}
      </td>
    </tr>
  );
}

function PartyTable({
  title,
  rows,
}: {
  title: string;
  rows: Array<{
    docNumber: string;
    name: string;
    count: number;
    base: number;
    igv: number;
    total: number;
    sharePct: number;
  }>;
}) {
  return (
    <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
      <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E6EC] text-sm font-semibold text-[#0F172A]">
        {title}
      </div>
      {rows.length === 0 ? (
        <p className="p-4 text-xs text-[#64748B]">Sin registros para este período.</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
            <tr>
              <th className="py-2 px-4">Razón social / RUC</th>
              <th className="py-2 px-4 text-right">Docs.</th>
              <th className="py-2 px-4 text-right">Base</th>
              <th className="py-2 px-4 text-right">IGV</th>
              <th className="py-2 px-4 text-right">Total</th>
              <th className="py-2 px-4 text-right">%</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
            {rows.map((r) => (
              <tr key={r.docNumber}>
                <td className="py-2 px-4 font-sans">
                  <div className="font-medium text-[#0F172A] truncate max-w-[260px]">{r.name}</div>
                  <div className="font-mono text-[11px] text-[#64748B]">{r.docNumber}</div>
                </td>
                <td className="py-2 px-4 text-right text-[#64748B]">{r.count}</td>
                <td className="py-2 px-4 text-right text-[#334155]">{formatMoneyDisplay(r.base, 'PEN')}</td>
                <td className="py-2 px-4 text-right text-[#334155]">{formatMoneyDisplay(r.igv, 'PEN')}</td>
                <td className="py-2 px-4 text-right font-semibold text-[#0F172A]">{formatMoneyDisplay(r.total, 'PEN')}</td>
                <td className="py-2 px-4 text-right text-[#64748B]">{r.sharePct.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TopAgingCard({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ party: string; doc: string; pendingPen: number; daysOverdue: number }>;
}) {
  return (
    <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
      <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E6EC] text-xs font-semibold text-[#0F172A]">
        {title}
      </div>
      {rows.length === 0 ? (
        <p className="p-4 text-xs text-[#64748B]">Sin documentos pendientes al corte.</p>
      ) : (
        <div className="divide-y divide-[#F1F5F9]">
          {rows.map((r, i) => (
            <div key={`${r.doc}-${i}`} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-[#0F172A] truncate">{r.party}</div>
                <div className="text-[11px] font-mono text-[#64748B]">
                  {r.doc} · {r.daysOverdue > 0 ? `${r.daysOverdue}d vencido` : 'Por vencer'}
                </div>
              </div>
              <div className="font-mono font-semibold tabular-nums text-[#0F172A] shrink-0">
                {formatMoneyDisplay(r.pendingPen, 'PEN')}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
