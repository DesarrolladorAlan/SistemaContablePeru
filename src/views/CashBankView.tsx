import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Lock, Plus, Trash2, Upload } from 'lucide-react';
import {
  BankReconciliationResult,
  BankStatementRow,
  CashBankMovement,
  Taxpayer,
} from '../types';
import {
  createCashBank,
  deleteCashBank,
  updateCashBankReconciliation,
} from '../lib/firestoreRepo';
import { BANK_ENTITIES_TABLE_3, PAYMENT_METHODS_TABLE_1 } from '../lib/sunatCatalogs';
import { formatMoneyDisplay } from '../lib/validators';
import { BookImportToolbar } from '../components/BookImportToolbar';
import { normalizeImportedDate, toNumber } from '../lib/excelTemplates';
import {
  formatPen,
  parseBankStatementFile,
  reconcileBankStatement,
} from '../lib/siscontEngine';
import {
  btnDangerGhost,
  btnPrimary,
  btnSecondary,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  StatusNotice,
} from '../components/UiPrimitives';

export function CashBankView({
  taxpayer,
  period,
  movements,
  isPeriodLocked = false,
  onRefresh,
}: {
  taxpayer: Taxpayer;
  period: string;
  movements: CashBankMovement[];
  isPeriodLocked?: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [activeTab, setActiveTab] = useState<'movements' | 'reconcile'>('movements');
  const [kindFilter, setKindFilter] = useState<'ALL' | '010100' | '010200'>('ALL');
  const [showForm, setShowForm] = useState(false);
  const [bookKind, setBookKind] = useState<'010100' | '010200'>('010200');
  const [operationDate, setOperationDate] = useState(`${period.slice(0, 4)}-${period.slice(4, 6)}-15`);
  const [accountCode, setAccountCode] = useState('1041');
  const [bankEntityCode, setBankEntityCode] = useState('02');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('003');
  const [description, setDescription] = useState('');
  const [inflow, setInflow] = useState('0');
  const [outflow, setOutflow] = useState('0');

  // Conciliación bancaria
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [statementName, setStatementName] = useState('');
  const [statementRows, setStatementRows] = useState<BankStatementRow[]>([]);
  const [reconEntity, setReconEntity] = useState('02');
  const [reconAccountNo, setReconAccountNo] = useState('');

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const periodMovements = useMemo(
    () => movements.filter((m) => m.period === period),
    [movements, period]
  );

  const rows = useMemo(() => {
    const filtered = periodMovements
      .filter((m) => kindFilter === 'ALL' || m.bookKind === kindFilter)
      .sort((a, b) => a.operationDate.localeCompare(b.operationDate) || a.correlative.localeCompare(b.correlative));
    let running = 0;
    return filtered.map((m) => {
      running += m.inflow - m.outflow;
      return { ...m, runningBalance: Number(running.toFixed(2)) };
    });
  }, [periodMovements, kindFilter]);

  const reconResult: BankReconciliationResult | null = useMemo(() => {
    if (statementRows.length === 0) return null;
    return reconcileBankStatement(statementRows, periodMovements, 3);
  }, [statementRows, periodMovements]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isPeriodLocked) return;
    setError('');
    setNotice('');
    const ing = Number(inflow) || 0;
    const egr = Number(outflow) || 0;
    if (ing <= 0 && egr <= 0) {
      setError('Ingresa un monto mayor a cero en Ingreso o Egreso.');
      return;
    }
    setBusy(true);
    try {
      const correlative = `CB-${period}-${String(periodMovements.length + 1).padStart(4, '0')}`;
      await createCashBank(taxpayer.id, {
        period,
        correlative,
        operationDate,
        bookKind,
        accountCode: accountCode.trim(),
        ...(bookKind === '010200'
          ? { bankEntityCode, bankAccountNumber: bankAccountNumber.trim(), paymentMethod }
          : {}),
        description: description.trim(),
        inflow: ing,
        outflow: egr,
        currency: taxpayer.currency,
        status: '1',
        sourceType: 'MANUAL',
      });
      await onRefresh();
      setDescription('');
      setInflow('0');
      setOutflow('0');
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar el movimiento.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportRows(importRows: Array<Record<string, string>>) {
    if (isPeriodLocked) {
      return { imported: 0, skipped: importRows.length, note: 'El período está cerrado.' };
    }
    let imported = 0;
    let skipped = 0;
    let seq = periodMovements.length;
    for (const r of importRows) {
      const opDate = normalizeImportedDate(r.fecha_operacion);
      const kindVal = (r.tipo_libro || '').trim() === '010100' ? '010100' : '010200';
      const acc = (r.codigo_cuenta || (kindVal === '010100' ? '1011' : '1041')).replace(/\D/g, '');
      const desc = (r.descripcion || '').trim();
      const ing = toNumber(r.ingreso, 0);
      const egr = toNumber(r.egreso, 0);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(opDate) || !desc || (ing <= 0 && egr <= 0)) {
        skipped++;
        continue;
      }
      seq++;
      await createCashBank(taxpayer.id, {
        period,
        correlative: `CB-${period}-${String(seq).padStart(4, '0')}`,
        operationDate: opDate,
        bookKind: kindVal,
        accountCode: acc,
        ...(kindVal === '010200'
          ? {
              bankEntityCode: (r.entidad_financiera_t3 || '02').slice(0, 2),
              bankAccountNumber: (r.cuenta_bancaria || '').slice(0, 30),
              paymentMethod: (r.medio_pago_t1 || '003').slice(0, 3),
            }
          : {}),
        description: desc.slice(0, 200),
        inflow: ing,
        outflow: egr,
        currency: taxpayer.currency,
        status: '1',
        sourceType: 'MANUAL',
      });
      imported++;
    }
    await onRefresh();
    return { imported, skipped, note: 'El saldo acumulado se recalculó automáticamente.' };
  }

  async function handleToggleReconciled(m: CashBankMovement) {
    if (isPeriodLocked) return;
    setError('');
    try {
      await updateCashBankReconciliation(taxpayer.id, m.id, !m.reconciled);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el estado de conciliación.');
    }
  }

  async function handleStatementUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    try {
      const parsed = await parseBankStatementFile(file);
      if (parsed.length === 0) {
        setError('No se encontraron filas válidas en el extracto bancario. Usa columnas: Fecha, Descripción, Monto (o Cargo/Abono).');
        return;
      }
      setStatementName(file.name);
      setStatementRows(parsed);
      setNotice(`Extracto "${file.name}" cargado: ${parsed.length} movimientos detectados.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el extracto bancario.');
    } finally {
      e.target.value = '';
    }
  }

  async function handleMarkAllMatched() {
    if (!reconResult || isPeriodLocked) return;
    setError('');
    setNotice('');
    const pending = reconResult.matches.filter(
      (x) => x.status === 'MATCHED' && x.matchedMovementId && !x.matchedMovement?.reconciled
    );
    if (pending.length === 0) {
      setNotice('Todos los movimientos coincidentes ya están marcados como conciliados.');
      return;
    }
    setBusy(true);
    try {
      for (const item of pending) {
        await updateCashBankReconciliation(taxpayer.id, item.matchedMovementId!, true);
      }
      await onRefresh();
      setNotice(`Se marcaron ${pending.length} movimientos como conciliados.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron marcar los movimientos conciliados.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterBankRow(row: BankStatementRow) {
    if (isPeriodLocked) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const correlative = `CB-${period}-${String(periodMovements.length + 1).padStart(4, '0')}`;
      await createCashBank(taxpayer.id, {
        period,
        correlative,
        operationDate: /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : `${period.slice(0, 4)}-${period.slice(4, 6)}-15`,
        bookKind: '010200',
        accountCode: '1041',
        bankEntityCode: reconEntity,
        bankAccountNumber: reconAccountNo.trim(),
        paymentMethod: '003',
        description: row.description.slice(0, 200),
        inflow: row.inflow,
        outflow: row.outflow,
        currency: taxpayer.currency,
        status: '1',
        sourceType: 'CONCILIACION',
        reconciled: true,
      });
      await onRefresh();
      setNotice(`Movimiento "${row.description.slice(0, 40)}" registrado y conciliado en Bancos (010200).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar el movimiento bancario.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Caja y Bancos (PLE 010100 / 010200)"
        description={`Control de efectivo (010100), cuentas corrientes (010200) y conciliación bancaria · Período ${period}.`}
        actions={
          activeTab === 'movements' ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              disabled={isPeriodLocked}
              className={btnPrimary}
            >
              <Plus className="w-4 h-4" />
              Nuevo movimiento
            </button>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className={btnPrimary}
            >
              <Upload className="w-4 h-4" />
              Subir extracto (.xlsx / .csv)
            </button>
          )
        }
      />

      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xls,.csv,.txt"
        onChange={handleStatementUpload}
        className="hidden"
      />

      <div className="mb-5 flex items-center gap-1 p-1 bg-[#EAEFF5] rounded-lg w-fit">
        {([
          ['movements', 'Movimientos'],
          ['reconcile', 'Conciliación bancaria'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === key ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {isPeriodLocked && (
        <div className="mb-4">
          <StatusNotice tone="warning" title="Período cerrado">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              El período {period} está bloqueado. Reábrelo desde Hoja de Trabajo para registrar o modificar movimientos.
            </span>
          </StatusNotice>
        </div>
      )}

      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      {activeTab === 'movements' ? (
        <>
          {!isPeriodLocked && (
            <div className="mb-5">
              <BookImportToolbar bookId="cashbank" onImportRows={handleImportRows} />
            </div>
          )}

          <div className="mb-5 flex items-center gap-1 p-1 bg-[#EAEFF5] rounded-lg w-fit">
            {([
              ['ALL', 'Todos'],
              ['010100', 'Caja · 010100'],
              ['010200', 'Bancos · 010200'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setKindFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  kindFilter === key ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {showForm && (
            <form onSubmit={handleSubmit} className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <Field label="Sublibro" required>
                  <select
                    className={inputClass}
                    value={bookKind}
                    onChange={(e) => {
                      const v = e.target.value as '010100' | '010200';
                      setBookKind(v);
                      setAccountCode(v === '010100' ? '1011' : '1041');
                    }}
                  >
                    <option value="010100">010100 · Caja (efectivo)</option>
                    <option value="010200">010200 · Bancos (cta. cte.)</option>
                  </select>
                </Field>
                <Field label="Fecha operación" required>
                  <input type="date" className={inputClass} value={operationDate} onChange={(e) => setOperationDate(e.target.value)} required />
                </Field>
                <Field label="Cuenta PCGE" required>
                  <input className={`${inputClass} font-mono`} value={accountCode} onChange={(e) => setAccountCode(e.target.value.replace(/\D/g, ''))} required />
                </Field>
                <Field label="Descripción / glosa" required>
                  <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} required />
                </Field>
                {bookKind === '010200' && (
                  <>
                    <Field label="Entidad financiera (Tabla 3)">
                      <select className={inputClass} value={bankEntityCode} onChange={(e) => setBankEntityCode(e.target.value)}>
                        {BANK_ENTITIES_TABLE_3.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
                      </select>
                    </Field>
                    <Field label="N° cuenta bancaria">
                      <input className={`${inputClass} font-mono`} value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} placeholder="191-2345678-0-90" />
                    </Field>
                    <Field label="Medio de pago (Tabla 1)">
                      <select className={inputClass} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                        {PAYMENT_METHODS_TABLE_1.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                      </select>
                    </Field>
                  </>
                )}
                <Field label="Ingreso">
                  <input type="number" step="0.01" min="0" className={`${inputClass} font-mono tabular-nums`} value={inflow} onChange={(e) => setInflow(e.target.value)} />
                </Field>
                <Field label="Egreso">
                  <input type="number" step="0.01" min="0" className={`${inputClass} font-mono tabular-nums`} value={outflow} onChange={(e) => setOutflow(e.target.value)} />
                </Field>
              </div>
              <div className="flex items-center gap-2">
                <button type="submit" disabled={busy} className={btnPrimary}>Guardar movimiento</button>
                <button type="button" onClick={() => setShowForm(false)} className={btnSecondary}>Cancelar</button>
              </div>
            </form>
          )}

          {rows.length === 0 ? (
            <EmptyState
              title="Sin movimientos de tesorería en este período"
              description="Registra cobros y pagos de caja o cuentas corrientes para exportar 010100 y 010200."
              action={
                <button type="button" onClick={() => setShowForm(true)} disabled={isPeriodLocked} className={btnPrimary}>
                  Registrar movimiento
                </button>
              }
            />
          ) : (
            <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                    <th className="py-3 px-4">Correlativo</th>
                    <th className="py-3 px-4">Fecha</th>
                    <th className="py-3 px-4">Libro</th>
                    <th className="py-3 px-4">Cuenta / Banco</th>
                    <th className="py-3 px-4">Descripción</th>
                    <th className="py-3 px-4 text-right">Ingreso</th>
                    <th className="py-3 px-4 text-right">Egreso</th>
                    <th className="py-3 px-4 text-right">Saldo</th>
                    <th className="py-3 px-4 text-center">Concil.</th>
                    <th className="py-3 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {rows.map((m) => (
                    <tr key={m.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 px-4 font-mono text-xs text-[#64748B] whitespace-nowrap">{m.correlative}</td>
                      <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">{m.operationDate}</td>
                      <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">{m.bookKind === '010100' ? 'Caja' : 'Bancos'}</td>
                      <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">{m.accountCode}{m.bankAccountNumber ? ` · ${m.bankAccountNumber}` : ''}</td>
                      <td className="py-2.5 px-4 max-w-[220px] truncate">{m.description}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-emerald-700">{m.inflow.toFixed(2)}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-red-700">{m.outflow.toFixed(2)}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right font-medium text-[#0F172A]">{formatMoneyDisplay(m.runningBalance, m.currency)}</td>
                      <td className="py-2.5 px-4 text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(m.reconciled)}
                          disabled={isPeriodLocked}
                          onChange={() => handleToggleReconciled(m)}
                          aria-label="Marcar como conciliado"
                        />
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          disabled={isPeriodLocked}
                          onClick={async () => {
                            await deleteCashBank(taxpayer.id, m.id);
                            await onRefresh();
                          }}
                          className={btnDangerGhost}
                          aria-label="Eliminar movimiento"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-5">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <Field label="Banco por defecto para faltantes">
                <select className={inputClass} value={reconEntity} onChange={(e) => setReconEntity(e.target.value)}>
                  {BANK_ENTITIES_TABLE_3.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
                </select>
              </Field>
              <Field label="N° cuenta bancaria (opcional)">
                <input
                  className={`${inputClass} font-mono`}
                  value={reconAccountNo}
                  onChange={(e) => setReconAccountNo(e.target.value)}
                  placeholder="191-2345678-0-90"
                />
              </Field>
              <div className="text-xs text-[#64748B]">
                Tolerancia de cruce: <span className="font-mono text-[#0F172A]">±0.02</span> en importe y{' '}
                <span className="font-mono text-[#0F172A]">±3 días</span> en fecha contra el libro 010200.
              </div>
            </div>
          </div>

          {!reconResult ? (
            <EmptyState
              title="Sube tu extracto bancario para conciliar"
              description="Acepta archivos .xlsx, .csv o .txt exportados de BCP, BBVA, Interbank o Scotiabank (columnas Fecha, Descripción y Monto o Cargo/Abono)."
              action={
                <button type="button" onClick={() => fileRef.current?.click()} className={btnPrimary}>
                  <Upload className="w-4 h-4" />
                  Seleccionar extracto
                </button>
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
                  <div className="text-xs text-[#64748B]">Conciliados</div>
                  <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-emerald-700">
                    {reconResult.matchedCount}
                  </div>
                </div>
                <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
                  <div className="text-xs text-[#64748B]">Solo en extracto</div>
                  <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-amber-700">
                    {reconResult.unmatchedBankCount}
                  </div>
                </div>
                <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
                  <div className="text-xs text-[#64748B]">Solo en libros (010200)</div>
                  <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-[#0F172A]">
                    {reconResult.unmatchedBookCount}
                  </div>
                </div>
                <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
                  <div className="text-xs text-[#64748B]">Diferencia neta</div>
                  <div className={`mt-1 font-mono tabular-nums text-xl font-semibold ${Math.abs(reconResult.difference) <= 0.02 ? 'text-emerald-700' : 'text-red-700'}`}>
                    {formatPen(reconResult.difference)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="text-xs text-[#64748B]">
                  Extracto: <span className="font-medium text-[#0F172A]">{statementName}</span> · Neto extracto:{' '}
                  <span className="font-mono text-[#0F172A]">{formatPen(reconResult.statementNet)}</span> · Neto libros:{' '}
                  <span className="font-mono text-[#0F172A]">{formatPen(reconResult.bookNet)}</span>
                </div>
                <button
                  type="button"
                  onClick={handleMarkAllMatched}
                  disabled={busy || isPeriodLocked || reconResult.matchedCount === 0}
                  className={btnPrimary}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Marcar coincidentes como conciliados
                </button>
              </div>

              <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                <div className="px-4 py-3 border-b border-[#E2E6EC] text-xs font-semibold text-[#334155]">
                  Detalle del extracto bancario ({reconResult.matches.length})
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                      <th className="py-2.5 px-4">Fecha</th>
                      <th className="py-2.5 px-4">Descripción extracto</th>
                      <th className="py-2.5 px-4 text-right">Importe</th>
                      <th className="py-2.5 px-4">Estado</th>
                      <th className="py-2.5 px-4 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {reconResult.matches.map((m, i) => (
                      <tr key={i} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">{m.statementRow.date}</td>
                        <td className="py-2.5 px-4 max-w-[280px] truncate">{m.statementRow.description}</td>
                        <td className={`py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap ${m.statementRow.amount >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                          {m.statementRow.amount.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                          {m.status === 'MATCHED' ? (
                            <span className="text-emerald-700 font-medium">
                              Coincide ({m.matchedMovement?.correlative} · {m.dateDiffDays}d)
                            </span>
                          ) : (
                            <span className="text-amber-700 font-medium">Sin registro en libros</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {m.status === 'UNMATCHED_BANK' ? (
                            <button
                              type="button"
                              disabled={busy || isPeriodLocked}
                              onClick={() => handleRegisterBankRow(m.statementRow)}
                              className="text-xs font-medium text-[#144587] hover:underline cursor-pointer disabled:opacity-50"
                            >
                              Registrar en Bancos
                            </button>
                          ) : m.matchedMovement?.reconciled ? (
                            <span className="text-xs text-[#64748B]">Conciliado</span>
                          ) : (
                            <span className="text-xs text-[#94A3B8]">Pendiente marcar</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {reconResult.unmatchedBookMovements.length > 0 && (
                <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
                  <div className="px-4 py-3 border-b border-[#E2E6EC] text-xs font-semibold text-[#334155]">
                    Movimientos en libros sin cruce en extracto ({reconResult.unmatchedBookMovements.length})
                  </div>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                        <th className="py-2.5 px-4">Correlativo</th>
                        <th className="py-2.5 px-4">Fecha</th>
                        <th className="py-2.5 px-4">Descripción</th>
                        <th className="py-2.5 px-4 text-right">Neto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {reconResult.unmatchedBookMovements.map((bm) => (
                        <tr key={bm.id} className="hover:bg-[#F8FAFC]">
                          <td className="py-2.5 px-4 font-mono text-xs text-[#64748B]">{bm.correlative}</td>
                          <td className="py-2.5 px-4 font-mono text-xs">{bm.operationDate}</td>
                          <td className="py-2.5 px-4 max-w-[280px] truncate">{bm.description}</td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                            {(bm.inflow - bm.outflow).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
