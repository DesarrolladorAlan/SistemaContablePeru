import React, { useMemo, useState } from 'react';
import { GitBranch, Lock, Plus, Sparkles, Trash2, X } from 'lucide-react';
import {
  Account,
  CostCenter,
  EntryTemplate,
  JournalEntry,
  Taxpayer,
} from '../types';
import {
  createJournalEntry,
  deleteJournalEntry,
  upsertDerivedJournalEntries,
} from '../lib/firestoreRepo';
import { formatMoneyDisplay } from '../lib/validators';
import { BookImportToolbar } from '../components/BookImportToolbar';
import { normalizeImportedDate, toNumber } from '../lib/excelTemplates';
import {
  buildTemplateJournalLines,
  generateAmarresEntries,
  nextOriginEntryCode,
} from '../lib/siscontEngine';
import { SUNAT_ORIGINS } from '../lib/sunatCatalogs';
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

export function JournalView({
  taxpayer,
  period,
  accounts,
  entries,
  entryTemplates = [],
  costCenters = [],
  isPeriodLocked = false,
  onRefresh,
}: {
  taxpayer: Taxpayer;
  period: string;
  accounts: Account[];
  entries: JournalEntry[];
  entryTemplates?: EntryTemplate[];
  costCenters?: CostCenter[];
  isPeriodLocked?: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [showForm, setShowForm] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [originFilter, setOriginFilter] = useState<string>('ALL');

  const [originCode, setOriginCode] = useState<string>('05');
  const [entryCode, setEntryCode] = useState(() => nextOriginEntryCode('05', period, entries));
  const [operationDate, setOperationDate] = useState(`${period.slice(0, 4)}-${period.slice(4, 6)}-20`);
  const [accountCode, setAccountCode] = useState('');
  const [accountName, setAccountName] = useState('');
  const [description, setDescription] = useState('');
  const [costCenter, setCostCenter] = useState('');
  const [debit, setDebit] = useState('0');
  const [credit, setCredit] = useState('0');
  const [status, setStatus] = useState<JournalEntry['status']>('1');

  // Asiento Tipo ("Mago") modal state
  const [tplId, setTplId] = useState('');
  const [tplDate, setTplDate] = useState(`${period.slice(0, 4)}-${period.slice(4, 6)}-20`);
  const [tplAmount, setTplAmount] = useState('');
  const [tplGlosa, setTplGlosa] = useState('');
  const [tplCostCenter, setTplCostCenter] = useState('');
  const [tplIncludeDest, setTplIncludeDest] = useState(true);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const periodEntries = useMemo(
    () =>
      entries
        .filter((e) => e.period === period)
        .sort((a, b) => a.entryCode.localeCompare(b.entryCode) || a.lineNumber.localeCompare(b.lineNumber)),
    [entries, period]
  );

  const visibleEntries = useMemo(
    () =>
      originFilter === 'ALL'
        ? periodEntries
        : periodEntries.filter((e) => (e.originCode || '') === originFilter),
    [periodEntries, originFilter]
  );

  const totals = useMemo(
    () =>
      periodEntries.reduce(
        (acc, e) => ({ debit: acc.debit + e.debit, credit: acc.credit + e.credit }),
        { debit: 0, credit: 0 }
      ),
    [periodEntries]
  );

  const diff = Number((totals.debit - totals.credit).toFixed(2));
  const balanced = Math.abs(diff) <= 0.01;

  function openNewLineForm() {
    setError('');
    setNotice('');
    setEntryCode(nextOriginEntryCode(originCode, period, entries));
    setOperationDate(`${period.slice(0, 4)}-${period.slice(4, 6)}-20`);
    setShowForm(true);
  }

  async function handleGenerateAmarres() {
    if (isPeriodLocked) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const derived = generateAmarresEntries(period, entries, accounts);
      if (derived.length === 0) {
        setNotice(
          'No se encontraron asientos de gasto/compra con cuentas que tengan amarres (destinos PCGE) configurados en el Plan Contable.'
        );
        return;
      }
      const existingIds = new Set(entries.map((x) => x.id));
      const { created, updated } = await upsertDerivedJournalEntries(taxpayer.id, derived, existingIds);
      await onRefresh();
      setNotice(`Amarres automáticos procesados: ${created} líneas creadas y ${updated} actualizadas (Origen 08).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron generar los amarres automáticos.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (isPeriodLocked) return;
    setError('');
    setNotice('');
    const tpl = entryTemplates.find((t) => t.id === tplId);
    const total = Number(tplAmount);
    if (!tpl) {
      setError('Selecciona una plantilla de asiento tipo.');
      return;
    }
    if (!Number.isFinite(total) || total <= 0) {
      setError('Ingresa un importe total mayor a cero.');
      return;
    }
    setBusy(true);
    try {
      const voucherCode = nextOriginEntryCode(tpl.originCode, period, entries);
      const lines = buildTemplateJournalLines({
        template: tpl,
        totalAmount: total,
        operationDate: tplDate,
        period,
        entryCode: voucherCode,
        glosa: tplGlosa,
        accounts,
        costCenter: tplCostCenter || undefined,
        includeDestination: tplIncludeDest,
      });
      if (lines.length === 0) {
        setError('No se pudieron construir líneas balanceadas para esta plantilla.');
        return;
      }
      for (const line of lines) {
        await createJournalEntry(taxpayer.id, line);
      }
      await onRefresh();
      setShowTemplateModal(false);
      setTplAmount('');
      setTplGlosa('');
      setNotice(`Voucher ${voucherCode} (${lines.length} líneas) registrado desde "${tpl.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar el asiento tipo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (isPeriodLocked) return;
    setError('');
    setNotice('');
    const d = Number(debit) || 0;
    const c = Number(credit) || 0;
    if (d <= 0 && c <= 0) {
      setError('Ingresa un importe mayor a cero en Debe o Haber.');
      return;
    }
    const existingLines = periodEntries.filter((x) => x.entryCode === entryCode.trim());
    const nextLine = String(existingLines.length + 1).padStart(3, '0');
    setBusy(true);
    try {
      await createJournalEntry(taxpayer.id, {
        period,
        entryCode: entryCode.trim(),
        lineNumber: nextLine,
        accountCode: accountCode.trim(),
        accountName: accountName.trim(),
        operationDate,
        description: description.trim(),
        debit: d,
        credit: c,
        currency: taxpayer.currency,
        status,
        originCode,
        sourceType: 'MANUAL',
        ...(costCenter.trim() ? { costCenter: costCenter.trim() } : {}),
      });
      await onRefresh();
      setDebit('0');
      setCredit('0');
      setShowForm(false);
      setNotice(`Línea ${nextLine} agregada al asiento ${entryCode.trim()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar la línea contable.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportRows(rows: Array<Record<string, string>>) {
    if (isPeriodLocked) {
      return { imported: 0, skipped: rows.length, note: 'El período se encuentra cerrado.' };
    }
    let imported = 0;
    let skipped = 0;
    let sumD = 0;
    let sumC = 0;
    const accMap = new Map(accounts.map((a) => [a.code, a.name]));
    const lineCounters = new Map<string, number>();

    for (const r of rows) {
      const codeAsi = (r.codigo_asiento || `05-${period}-IMP`).trim();
      const opDate = normalizeImportedDate(r.fecha_operacion);
      const accCode = (r.codigo_cuenta || '').replace(/\D/g, '').slice(0, 12);
      const glosa = (r.glosa || '').trim();
      const d = toNumber(r.debe, 0);
      const c = toNumber(r.haber, 0);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(opDate) || accCode.length < 2 || !glosa || (d <= 0 && c <= 0)) {
        skipped++;
        continue;
      }
      const nextNum = (lineCounters.get(codeAsi) ?? periodEntries.filter((x) => x.entryCode === codeAsi).length) + 1;
      lineCounters.set(codeAsi, nextNum);
      sumD += d;
      sumC += c;
      const st = (r.estado || '1').slice(0, 1);
      await createJournalEntry(taxpayer.id, {
        period,
        entryCode: codeAsi,
        lineNumber: String(nextNum).padStart(3, '0'),
        accountCode: accCode,
        accountName: (r.descripcion_cuenta || accMap.get(accCode) || `Cuenta ${accCode}`).slice(0, 160),
        operationDate: opDate,
        description: glosa.slice(0, 200),
        debit: d,
        credit: c,
        currency: taxpayer.currency,
        status: (['1', '8', '9'].includes(st) ? st : '1') as JournalEntry['status'],
        originCode: '05',
        sourceType: 'MANUAL',
      });
      imported++;
    }
    await onRefresh();
    const balNote =
      Math.abs(sumD - sumC) <= 0.01
        ? 'Partida doble cuadrada (Debe = Haber).'
        : `Atención: diferencia de ${Math.abs(sumD - sumC).toFixed(2)} entre Debe y Haber.`;
    return { imported, skipped, note: balNote };
  }

  return (
    <div>
      <PageHeader
        title="Libro Diario y Subdiarios"
        description={
          taxpayer.journalFormat === '050200'
            ? `Formato 5.3 Simplificado (PLE 050200 · RMT hasta 300 UIT) · Período ${period}.`
            : `Formato 5.1 General (PLE 050100) · Orígenes 01–09 · Período ${period}.`
        }
        actions={
          <>
            <button
              type="button"
              onClick={handleGenerateAmarres}
              disabled={busy || isPeriodLocked}
              className={btnSecondary}
              title="Generar asientos de destino (PCGE 20/61, 94/95/79) según el Plan Contable"
            >
              <GitBranch className="w-4 h-4" />
              Generar amarres
            </button>
            {entryTemplates.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setNotice('');
                  setTplId((prev) => prev || entryTemplates[0].id);
                  setTplDate(`${period.slice(0, 4)}-${period.slice(4, 6)}-20`);
                  setShowTemplateModal(true);
                }}
                disabled={busy || isPeriodLocked}
                className={btnSecondary}
              >
                <Sparkles className="w-4 h-4" />
                Asiento tipo
              </button>
            )}
            <button
              type="button"
              onClick={() => (showForm ? setShowForm(false) : openNewLineForm())}
              disabled={isPeriodLocked}
              className={btnPrimary}
            >
              <Plus className="w-4 h-4" />
              Nueva línea
            </button>
          </>
        }
      />

      {isPeriodLocked && (
        <div className="mb-4">
          <StatusNotice tone="warning" title="Período cerrado">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              El período {period} está bloqueado desde Hoja de Trabajo. Reábrelo si necesitas modificar asientos.
            </span>
          </StatusNotice>
        </div>
      )}

      {!isPeriodLocked && (
        <div className="mb-5">
          <BookImportToolbar bookId="journal" onImportRows={handleImportRows} />
        </div>
      )}

      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Total Debe</div>
          <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-[#0F172A]">
            {formatMoneyDisplay(totals.debit, taxpayer.currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Total Haber</div>
          <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-[#0F172A]">
            {formatMoneyDisplay(totals.credit, taxpayer.currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Partida doble</div>
          <div className={`mt-1 text-xl font-semibold ${balanced ? 'text-emerald-700' : 'text-red-700'}`}>
            {balanced ? 'Cuadrado' : `Descuadre: ${formatMoneyDisplay(Math.abs(diff), taxpayer.currency)}`}
          </div>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleAdd} className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Field label="Origen / Subdiario" required>
              <select
                className={inputClass}
                value={originCode}
                onChange={(e) => {
                  const v = e.target.value;
                  setOriginCode(v);
                  setEntryCode(nextOriginEntryCode(v, period, entries));
                }}
              >
                {SUNAT_ORIGINS.map((o) => (
                  <option key={o.code} value={o.code}>{o.code} · {o.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Voucher / Asiento" required>
              <input className={`${inputClass} font-mono`} value={entryCode} onChange={(e) => setEntryCode(e.target.value)} required />
            </Field>
            <Field label="Fecha operación" required>
              <input type="date" className={inputClass} value={operationDate} onChange={(e) => setOperationDate(e.target.value)} required />
            </Field>
            <Field label="Cuenta PCGE" required>
              {accounts.length > 0 ? (
                <select
                  className={inputClass}
                  value={accountCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setAccountCode(code);
                    const found = accounts.find((a) => a.code === code);
                    if (found) setAccountName(found.name);
                  }}
                  required
                >
                  <option value="">Seleccionar cuenta...</option>
                  {[...accounts].sort((a, b) => a.code.localeCompare(b.code)).map((a) => (
                    <option key={a.id} value={a.code}>{a.code} · {a.name}</option>
                  ))}
                </select>
              ) : (
                <input className={`${inputClass} font-mono`} value={accountCode} onChange={(e) => setAccountCode(e.target.value.replace(/\D/g, ''))} placeholder="1212" required />
              )}
            </Field>
            <Field label="Descripción cuenta" required>
              <input className={inputClass} value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="Emitidas en cartera" required />
            </Field>
            <Field label="Glosa / descripción" required>
              <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Por la provisión de venta F001-124" required />
            </Field>
            <Field label="Centro de costos">
              <input
                list="journal-cc-list"
                className={`${inputClass} font-mono`}
                value={costCenter}
                onChange={(e) => setCostCenter(e.target.value.slice(0, 20))}
                placeholder="100 · ADM (opcional)"
              />
              <datalist id="journal-cc-list">
                {costCenters.filter((cc) => cc.active).map((cc) => (
                  <option key={cc.id} value={cc.code}>{cc.name}</option>
                ))}
              </datalist>
            </Field>
            <Field label="Estado operación">
              <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as JournalEntry['status'])}>
                <option value="1">1 · Período corriente</option>
                <option value="8">8 · Período anterior omitido</option>
                <option value="9">9 · Período anterior modificado</option>
              </select>
            </Field>
            <Field label="Debe">
              <input type="number" step="0.01" min="0" className={`${inputClass} font-mono tabular-nums`} value={debit} onChange={(e) => setDebit(e.target.value)} />
            </Field>
            <Field label="Haber">
              <input type="number" step="0.01" min="0" className={`${inputClass} font-mono tabular-nums`} value={credit} onChange={(e) => setCredit(e.target.value)} />
            </Field>
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>Guardar línea</button>
            <button type="button" onClick={() => setShowForm(false)} className={btnSecondary}>Cancelar</button>
          </div>
        </form>
      )}

      {periodEntries.length > 0 && (
        <div className="mb-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-[#64748B]">Filtrar origen:</label>
            <select
              className="h-8 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-xs text-[#0F172A] focus:outline-none focus:border-[#144587]"
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value)}
            >
              <option value="ALL">Todos ({periodEntries.length} líneas)</option>
              {SUNAT_ORIGINS.map((o) => {
                const count = periodEntries.filter((e) => (e.originCode || '') === o.code).length;
                if (count === 0) return null;
                return (
                  <option key={o.code} value={o.code}>
                    {o.code} · {o.label} ({count})
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      )}

      {visibleEntries.length === 0 ? (
        <EmptyState
          title="Sin asientos contables en este período"
          description={`Registra movimientos del período ${period} o derívalos desde Generador Libros para alimentar el Libro Mayor (060100) y la Hoja de Trabajo.`}
          action={
            <button type="button" onClick={openNewLineForm} disabled={isPeriodLocked} className={btnPrimary}>
              Registrar asiento
            </button>
          }
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-4">Orig.</th>
                <th className="py-3 px-4">Asiento / Lín.</th>
                <th className="py-3 px-4">Fecha</th>
                <th className="py-3 px-4">Cuenta PCGE</th>
                <th className="py-3 px-4">Glosa</th>
                <th className="py-3 px-4">C.C.</th>
                <th className="py-3 px-4 text-right">Debe</th>
                <th className="py-3 px-4 text-right">Haber</th>
                <th className="py-3 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {visibleEntries.map((row) => (
                <tr key={row.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-4 font-mono text-xs text-[#64748B] whitespace-nowrap">
                    {row.originCode || '—'}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">{row.entryCode}-{row.lineNumber}</td>
                  <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">{row.operationDate}</td>
                  <td className="py-2.5 px-4 min-w-[180px]">
                    <div className="font-mono text-xs font-medium text-[#0F172A]">{row.accountCode}</div>
                    <div className="text-xs text-[#64748B] truncate max-w-[220px]">{row.accountName}</div>
                  </td>
                  <td className="py-2.5 px-4 text-[#334155] max-w-[260px] truncate">{row.description}</td>
                  <td className="py-2.5 px-4 font-mono text-xs text-[#64748B] whitespace-nowrap">{row.costCenter || '—'}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">{row.debit.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">{row.credit.toFixed(2)}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      disabled={isPeriodLocked}
                      onClick={async () => {
                        await deleteJournalEntry(taxpayer.id, row.id);
                        await onRefresh();
                      }}
                      className={btnDangerGhost}
                      aria-label="Eliminar línea"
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

      {showTemplateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white border border-[#E2E6EC] rounded-lg max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#0F172A]">Asiento Tipo (&ldquo;Mago&rdquo;)</h3>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleApplyTemplate} className="space-y-4">
              <Field label="Plantilla" required>
                <select
                  className={inputClass}
                  value={tplId}
                  onChange={(e) => {
                    setTplId(e.target.value);
                    const found = entryTemplates.find((t) => t.id === e.target.value);
                    if (found) {
                      setTplGlosa(found.defaultGlosa);
                      setTplCostCenter(found.defaultCostCenter || '');
                    }
                  }}
                >
                  {entryTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.debitAccount} → {t.creditAccount})
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Fecha operación" required>
                  <input type="date" className={inputClass} value={tplDate} onChange={(e) => setTplDate(e.target.value)} required />
                </Field>
                <Field label="Importe total (PEN)" required>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className={`${inputClass} font-mono tabular-nums`}
                    value={tplAmount}
                    onChange={(e) => setTplAmount(e.target.value)}
                    placeholder="1180.00"
                    required
                  />
                </Field>
              </div>
              <Field label="Glosa">
                <input
                  className={inputClass}
                  value={tplGlosa}
                  onChange={(e) => setTplGlosa(e.target.value)}
                  placeholder="Descripción del asiento..."
                />
              </Field>
              <Field label="Centro de costos (opcional)">
                <input
                  list="tpl-cc-list"
                  className={`${inputClass} font-mono`}
                  value={tplCostCenter}
                  onChange={(e) => setTplCostCenter(e.target.value)}
                  placeholder="100"
                />
                <datalist id="tpl-cc-list">
                  {costCenters.filter((cc) => cc.active).map((cc) => (
                    <option key={cc.id} value={cc.code}>{cc.name}</option>
                  ))}
                </datalist>
              </Field>
              <label className="flex items-center gap-2 text-sm text-[#334155]">
                <input
                  type="checkbox"
                  checked={tplIncludeDest}
                  onChange={(e) => setTplIncludeDest(e.target.checked)}
                />
                Incluir asiento de destino (amarre) automático si la plantilla lo define
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowTemplateModal(false)} className={btnSecondary}>Cancelar</button>
                <button type="submit" disabled={busy} className={btnPrimary}>Generar asiento</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
