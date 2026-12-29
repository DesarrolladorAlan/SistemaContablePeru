import React, { useMemo, useState } from 'react';
import { Download, Lock, Unlock } from 'lucide-react';
import {
  EmptyState,
  Field,
  PageHeader,
  StatusNotice,
  btnPrimary,
  btnSecondary,
  inputClass,
} from '../components/UiPrimitives';
import { setPeriodLock } from '../lib/firestoreRepo';
import { computeWorkSheet, exportWorkSheetToExcel, formatPen } from '../lib/siscontEngine';
import { Account, JournalEntry, LockedPeriod, Taxpayer } from '../types';

interface Props {
  taxpayer: Taxpayer;
  period: string;
  accounts: Account[];
  journalEntries: JournalEntry[];
  lockedPeriods: LockedPeriod[];
  onRefresh: () => Promise<void>;
}

type TabKey = 'hoja' | 'balance' | 'resultados' | 'costos';

export function WorkSheetView({
  taxpayer,
  period,
  accounts,
  journalEntries,
  lockedPeriods,
  onRefresh,
}: Props) {
  const [tab, setTab] = useState<TabKey>('hoja');
  const [scope, setScope] = useState<'acumulado' | 'mes'>('acumulado');
  const [lockNote, setLockNote] = useState('');
  const [busyLock, setBusyLock] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const currentLock = useMemo(
    () => lockedPeriods.find((l) => l.period === period),
    [lockedPeriods, period]
  );
  const isLocked = Boolean(currentLock?.locked);

  const data = useMemo(
    () => computeWorkSheet(period, journalEntries, accounts, scope === 'acumulado'),
    [period, journalEntries, accounts, scope]
  );

  const handleToggleLock = async () => {
    setBusyLock(true);
    setNotice(null);
    try {
      const existingIds = new Set(lockedPeriods.map((l) => l.id));
      await setPeriodLock(
        taxpayer.id,
        period,
        !isLocked,
        existingIds,
        !isLocked ? lockNote.trim() || `Cierre mensual ${period}` : 'Período reabierto'
      );
      await onRefresh();
      setLockNote('');
      setNotice({
        tone: 'success',
        text: !isLocked
          ? `Período ${period} cerrado y bloqueado contra ediciones.`
          : `Período ${period} reabierto para ajustes.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No se pudo actualizar el estado del período.',
      });
    } finally {
      setBusyLock(false);
    }
  };

  const handleExport = () => {
    exportWorkSheetToExcel(data, taxpayer, period);
    setNotice({
      tone: 'success',
      text: `Se descargó HojaTrabajo_${taxpayer.ruc}_${period}.xlsx con 4 hojas (Hoja de Trabajo, Situación Financiera, Resultados y Centros de Costos).`,
    });
  };

  const diffBalance = Math.abs(data.totals.sumDebit - data.totals.sumCredit);
  const sumBalanced = diffBalance < 0.02;

  return (
    <div>
      <PageHeader
        title="Hoja de Trabajo y Estados Financieros"
        description="Balance de comprobación de 10 columnas, Situación Financiera, Resultados por Naturaleza y Función, y control de cierre mensual."
        actions={
          <>
            <select
              className={`${inputClass} w-44`}
              value={scope}
              onChange={(e) => setScope(e.target.value as 'acumulado' | 'mes')}
              aria-label="Alcance del cálculo"
            >
              <option value="acumulado">Acumulado hasta {period}</option>
              <option value="mes">Solo mes {period}</option>
            </select>
            <button
              type="button"
              className={btnSecondary}
              onClick={handleExport}
              disabled={data.rows.length === 0}
            >
              <Download className="w-4 h-4" />
              Exportar Excel
            </button>
          </>
        }
      />

      {notice && (
        <div className="mb-4">
          <StatusNotice tone={notice.tone}>{notice.text}</StatusNotice>
        </div>
      )}

      {/* Control de cierre de período */}
      <div className="bg-white border border-[#E2E6EC] rounded-lg p-4 mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
            {isLocked ? (
              <Lock className="w-4 h-4 text-amber-700" />
            ) : (
              <Unlock className="w-4 h-4 text-emerald-700" />
            )}
            <span>
              Estado del período <span className="font-mono">{period}</span>:{' '}
              {isLocked ? 'Cerrado (solo lectura)' : 'Abierto'}
            </span>
          </div>
          <p className="text-xs text-[#64748B] mt-0.5">
            {isLocked
              ? currentLock?.note || 'Las ventas, compras, diario y caja/bancos están protegidos contra cambios.'
              : 'Al cerrar el período se bloquean altas, ediciones y eliminaciones hasta reabrirlo.'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {!isLocked && (
            <div className="w-56">
              <Field label="">
                <input
                  type="text"
                  className={inputClass}
                  placeholder="Nota de cierre (opcional)"
                  value={lockNote}
                  onChange={(e) => setLockNote(e.target.value)}
                  maxLength={160}
                />
              </Field>
            </div>
          )}
          <button
            type="button"
            className={isLocked ? btnSecondary : btnPrimary}
            onClick={handleToggleLock}
            disabled={busyLock}
          >
            {isLocked ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            {isLocked ? 'Reabrir período' : `Cerrar período ${period}`}
          </button>
        </div>
      </div>

      {/* KPIs principales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Cuadre Sumas (Debe / Haber)</div>
          <div className="mt-1 font-mono tabular-nums text-base font-semibold text-[#0F172A]">
            {formatPen(data.totals.sumDebit)}
          </div>
          <div className={`text-xs mt-0.5 ${sumBalanced ? 'text-emerald-700' : 'text-red-700'}`}>
            {sumBalanced ? 'Cuadrado' : `Diferencia: ${formatPen(diffBalance)}`}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Total Activo</div>
          <div className="mt-1 font-mono tabular-nums text-base font-semibold text-[#0F172A]">
            {formatPen(data.totals.asset)}
          </div>
          <div className="text-xs text-[#64748B] mt-0.5">Elementos 1, 2 y 3</div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Resultado por Naturaleza</div>
          <div
            className={`mt-1 font-mono tabular-nums text-base font-semibold ${
              data.resultNature >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatPen(data.resultNature)}
          </div>
          <div className="text-xs text-[#64748B] mt-0.5">Elementos 6 y 7 (sin 79)</div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Resultado por Función</div>
          <div
            className={`mt-1 font-mono tabular-nums text-base font-semibold ${
              data.resultFunction >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatPen(data.resultFunction)}
          </div>
          <div className="text-xs text-[#64748B] mt-0.5">Ingresos menos 69 y 9x</div>
        </div>
      </div>

      {/* Pestañas */}
      <div className="flex border-b border-[#E2E6EC] mb-4 overflow-x-auto">
        {(
          [
            ['hoja', 'Hoja de Trabajo (10 col.)'],
            ['balance', 'Situación Financiera'],
            ['resultados', 'Estado de Resultados'],
            ['costos', 'Centros de Costos'],
          ] as Array<[TabKey, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors cursor-pointer ${
              tab === k
                ? 'border-[#144587] text-[#144587]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {data.rows.length === 0 ? (
        <EmptyState
          title="Sin movimientos contables en el alcance seleccionado"
          description="Registra o deriva asientos en el Libro Diario para calcular la Hoja de Trabajo y los Estados Financieros."
        />
      ) : tab === 'hoja' ? (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F7F8FA] text-[#334155] border-b border-[#E2E6EC]">
              <tr>
                <th className="text-left px-3 py-2.5 font-semibold" rowSpan={2}>
                  Cuenta
                </th>
                <th className="text-left px-3 py-2.5 font-semibold" rowSpan={2}>
                  Descripción
                </th>
                <th className="text-center px-2 py-1.5 font-semibold border-l border-[#E2E6EC]" colSpan={2}>
                  Sumas del Mayor
                </th>
                <th className="text-center px-2 py-1.5 font-semibold border-l border-[#E2E6EC]" colSpan={2}>
                  Saldos
                </th>
                <th className="text-center px-2 py-1.5 font-semibold border-l border-[#E2E6EC]" colSpan={2}>
                  Situación Financiera
                </th>
                <th className="text-center px-2 py-1.5 font-semibold border-l border-[#E2E6EC]" colSpan={2}>
                  Nat. (6–7)
                </th>
                <th className="text-center px-2 py-1.5 font-semibold border-l border-[#E2E6EC]" colSpan={2}>
                  Función (69, 9x, 7)
                </th>
              </tr>
              <tr className="border-t border-[#E2E6EC]">
                {['Debe', 'Haber', 'Deudor', 'Acreedor', 'Activo', 'Pas./Pat.', 'Pérdida', 'Ganancia', 'Pérdida', 'Ganancia'].map(
                  (h, i) => (
                    <th
                      key={`${h}-${i}`}
                      className={`text-right px-2 py-1.5 font-medium ${i % 2 === 0 ? 'border-l border-[#E2E6EC]' : ''}`}
                    >
                      {h}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F6]">
              {data.rows.map((r) => (
                <tr key={r.accountCode} className="hover:bg-[#F7F8FA]">
                  <td className="px-3 py-2 font-mono font-semibold text-[#144587] whitespace-nowrap">
                    {r.accountCode}
                  </td>
                  <td className="px-3 py-2 text-[#0F172A] max-w-[200px] truncate" title={r.accountName}>
                    {r.accountName}
                  </td>
                  {[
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
                  ].map((v, i) => (
                    <td
                      key={i}
                      className={`px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                        i % 2 === 0 ? 'border-l border-[#F1F5F9]' : ''
                      } ${v > 0 ? 'text-[#0F172A]' : 'text-[#CBD5E1]'}`}
                    >
                      {v > 0 ? v.toFixed(2) : '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-[#F7F8FA] border-t-2 border-[#CBD5E1] font-mono tabular-nums font-semibold">
              <tr>
                <td className="px-3 py-2.5 text-[#0F172A]" colSpan={2}>
                  SUMAS
                </td>
                {[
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
                ].map((v, i) => (
                  <td
                    key={i}
                    className={`px-2 py-2.5 text-right whitespace-nowrap ${
                      i % 2 === 0 ? 'border-l border-[#E2E6EC]' : ''
                    }`}
                  >
                    {v.toFixed(2)}
                  </td>
                ))}
              </tr>
              <tr className="border-t border-[#E2E6EC] text-[#144587]">
                <td className="px-3 py-2" colSpan={2}>
                  RESULTADO DEL EJERCICIO
                </td>
                <td className="px-2 py-2 text-right border-l border-[#E2E6EC]" colSpan={4}>
                  {formatPen(data.resultBalance)}
                </td>
                <td className="px-2 py-2 text-right border-l border-[#E2E6EC]">
                  {data.resultBalance < 0 ? Math.abs(data.resultBalance).toFixed(2) : '—'}
                </td>
                <td className="px-2 py-2 text-right">
                  {data.resultBalance > 0 ? data.resultBalance.toFixed(2) : '—'}
                </td>
                <td className="px-2 py-2 text-right border-l border-[#E2E6EC]">
                  {data.resultNature > 0 ? data.resultNature.toFixed(2) : '—'}
                </td>
                <td className="px-2 py-2 text-right">
                  {data.resultNature < 0 ? Math.abs(data.resultNature).toFixed(2) : '—'}
                </td>
                <td className="px-2 py-2 text-right border-l border-[#E2E6EC]">
                  {data.resultFunction > 0 ? data.resultFunction.toFixed(2) : '—'}
                </td>
                <td className="px-2 py-2 text-right">
                  {data.resultFunction < 0 ? Math.abs(data.resultFunction).toFixed(2) : '—'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : tab === 'balance' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#F7F8FA] border-b border-[#E2E6EC] text-sm font-semibold text-[#0F172A]">
              Activo
            </div>
            <div className="divide-y divide-[#EEF2F6]">
              {data.balanceSheetAssets.map((line) => (
                <div
                  key={line.label}
                  className={`px-4 py-2.5 flex items-center justify-between text-sm ${
                    line.isTotal ? 'bg-[#F7F8FA] font-semibold text-[#144587]' : 'text-[#0F172A]'
                  }`}
                >
                  <span>{line.label}</span>
                  <span className="font-mono tabular-nums">{formatPen(line.amount)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#F7F8FA] border-b border-[#E2E6EC] text-sm font-semibold text-[#0F172A]">
              Pasivo y Patrimonio
            </div>
            <div className="divide-y divide-[#EEF2F6]">
              {data.balanceSheetLiabilitiesEquity.map((line) => (
                <div
                  key={line.label}
                  className={`px-4 py-2.5 flex items-center justify-between text-sm ${
                    line.isTotal ? 'bg-[#F7F8FA] font-semibold text-[#144587]' : 'text-[#0F172A]'
                  }`}
                >
                  <span>{line.label}</span>
                  <span className="font-mono tabular-nums">{formatPen(line.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : tab === 'resultados' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#F7F8FA] border-b border-[#E2E6EC] text-sm font-semibold text-[#0F172A]">
              Por Naturaleza (60–68, 70–77)
            </div>
            <div className="divide-y divide-[#EEF2F6]">
              {data.incomeNature.map((line) => (
                <div
                  key={line.label}
                  className={`px-4 py-2.5 flex items-center justify-between text-sm ${
                    line.isTotal ? 'bg-[#F7F8FA] font-semibold text-[#144587]' : 'text-[#0F172A]'
                  }`}
                >
                  <span>{line.label}</span>
                  <span
                    className={`font-mono tabular-nums ${
                      line.amount < 0 ? 'text-red-700' : ''
                    }`}
                  >
                    {formatPen(line.amount)}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#F7F8FA] border-b border-[#E2E6EC] text-sm font-semibold text-[#0F172A]">
              Por Función (69, 94, 95, 70–77)
            </div>
            <div className="divide-y divide-[#EEF2F6]">
              {data.incomeFunction.map((line) => (
                <div
                  key={line.label}
                  className={`px-4 py-2.5 flex items-center justify-between text-sm ${
                    line.isTotal ? 'bg-[#F7F8FA] font-semibold text-[#144587]' : 'text-[#0F172A]'
                  }`}
                >
                  <span>{line.label}</span>
                  <span
                    className={`font-mono tabular-nums ${
                      line.amount < 0 ? 'text-red-700' : ''
                    }`}
                  >
                    {formatPen(line.amount)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : data.byCostCenter.length === 0 ? (
        <EmptyState
          title="Sin imputaciones por Centro de Costos"
          description="Asigna un centro de costos en ventas, compras o asientos del Libro Diario para ver este desglose."
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#F7F8FA] border-b border-[#E2E6EC] text-[#334155] text-xs">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Centro de Costos</th>
                <th className="text-right px-4 py-2.5 font-semibold">Debe (PEN)</th>
                <th className="text-right px-4 py-2.5 font-semibold">Haber (PEN)</th>
                <th className="text-right px-4 py-2.5 font-semibold">Neto (PEN)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F6]">
              {data.byCostCenter.map((c) => (
                <tr key={c.costCenter}>
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#144587]">
                    {c.costCenter}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {formatPen(c.debit)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {formatPen(c.credit)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium">
                    {formatPen(c.net)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
