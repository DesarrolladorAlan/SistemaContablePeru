import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, Coins, X } from 'lucide-react';
import {
  EmptyState,
  Field,
  PageHeader,
  StatusNotice,
  btnPrimary,
  btnSecondary,
  inputClass,
} from '../components/UiPrimitives';
import {
  createCashBank,
  createJournalEntry,
  updatePurchase,
  updateSale,
  upsertDerivedJournalEntries,
} from '../lib/firestoreRepo';
import {
  computeOpenDocuments,
  findAccountName,
  formatPen,
  generateFxAdjustmentEntries,
  getClosingRatesForPeriod,
  nextOriginEntryCode,
  periodLastDate,
  roundAmount2,
} from '../lib/siscontEngine';
import { BANK_ENTITIES_TABLE_3, PAYMENT_METHODS_TABLE_1 } from '../lib/sunatCatalogs';
import {
  Account,
  ExchangeRate,
  JournalEntry,
  OpenDocItem,
  PurchaseDoc,
  SaleDoc,
  Taxpayer,
} from '../types';

interface Props {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  exchangeRates: ExchangeRate[];
  isPeriodLocked: boolean;
  onRefresh: () => Promise<void>;
}

export function ReceivablesPayablesView({
  taxpayer,
  period,
  sales,
  purchases,
  accounts,
  journalEntries,
  exchangeRates,
  isPeriodLocked,
  onRefresh,
}: Props) {
  const [tab, setTab] = useState<'CXC' | 'CXP'>('CXC');
  const [showSettled, setShowSettled] = useState(false);
  const [busyFx, setBusyFx] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warning'; text: string } | null>(null);

  const closingRates = useMemo(
    () => getClosingRatesForPeriod(exchangeRates, period),
    [exchangeRates, period]
  );

  const [manualBuy, setManualBuy] = useState('');
  const [manualSell, setManualSell] = useState('');

  const activeBuyRate = Number(manualBuy) > 0 ? Number(manualBuy) : closingRates?.buyRate || 1;
  const activeSellRate = Number(manualSell) > 0 ? Number(manualSell) : closingRates?.sellRate || 1;

  const allDocs = useMemo(
    () =>
      computeOpenDocuments({
        sales,
        purchases,
        period,
        closingBuyRate: activeBuyRate,
        closingSellRate: activeSellRate,
      }),
    [sales, purchases, period, activeBuyRate, activeSellRate]
  );

  const filtered = useMemo(
    () => allDocs.filter((d) => d.kind === tab && (showSettled || !d.settled)),
    [allDocs, tab, showSettled]
  );

  const totals = useMemo(() => {
    const scope = allDocs.filter((d) => d.kind === tab && !d.settled);
    return {
      count: scope.length,
      penValue: roundAmount2(scope.reduce((a, d) => a + d.bookValuePen, 0)),
      usdCount: scope.filter((d) => d.currency === 'USD').length,
      fxNet: roundAmount2(scope.reduce((a, d) => a + d.fxDiffPen, 0)),
    };
  }, [allDocs, tab]);

  // Modal de cobro/pago
  const [selectedDoc, setSelectedDoc] = useState<OpenDocItem | null>(null);
  const [payDate, setPayDate] = useState(() => periodLastDate(period));
  const [payAmount, setPayAmount] = useState('');
  const [payRate, setPayRate] = useState('');
  const [payAccount, setPayAccount] = useState('1041');
  const [payMethod, setPayMethod] = useState('003');
  const [bankCode, setBankCode] = useState('02');
  const [busyPay, setBusyPay] = useState(false);

  const openSettleModal = (item: OpenDocItem) => {
    setSelectedDoc(item);
    setPayDate(periodLastDate(period));
    setPayAmount(item.pendingAmount.toFixed(2));
    setPayRate(
      item.currency === 'USD'
        ? (item.kind === 'CXC' ? activeBuyRate : activeSellRate).toFixed(3)
        : '1.000'
    );
    setPayAccount('1041');
    setPayMethod('003');
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc || isPeriodLocked) return;
    const amt = roundAmount2(Number(payAmount));
    if (!(amt > 0 && amt <= selectedDoc.pendingAmount + 0.01)) {
      setNotice({ tone: 'error', text: 'El monto debe ser mayor a 0 y no exceder el saldo pendiente.' });
      return;
    }
    const effectiveRate = selectedDoc.currency === 'USD' ? Number(payRate) || 1 : 1;
    if (!(effectiveRate > 0)) {
      setNotice({ tone: 'error', text: 'Ingresa un tipo de cambio válido mayor a 0.' });
      return;
    }

    setBusyPay(true);
    setNotice(null);
    try {
      const cashPen = roundAmount2(amt * effectiveRate);
      const bookPen = roundAmount2(amt * selectedDoc.exchangeRate);
      const fxDiff =
        selectedDoc.currency === 'USD'
          ? selectedDoc.kind === 'CXC'
            ? roundAmount2(cashPen - bookPen) // si entra más soles -> ganancia
            : roundAmount2(bookPen - cashPen) // si pago menos soles -> ganancia
          : 0;

      const isCash = payMethod === '008' || payMethod === '009' || payAccount.startsWith('101');
      const bookKind: '010100' | '010200' = isCash ? '010100' : '010200';
      const originCode = isCash ? '04' : '03';
      const entryCode = nextOriginEntryCode(originCode, period, journalEntries);
      const label = `${selectedDoc.kind === 'CXC' ? 'Cobro' : 'Pago'} ${selectedDoc.series}-${selectedDoc.number} ${selectedDoc.partyName}`.slice(0, 195);

      // 1. Movimiento en Caja y Bancos
      await createCashBank(taxpayer.id, {
        period,
        correlative: `CP-${selectedDoc.series}-${selectedDoc.number}`.slice(0, 40),
        operationDate: payDate,
        bookKind,
        accountCode: payAccount,
        bankEntityCode: bookKind === '010200' ? bankCode : undefined,
        paymentMethod: payMethod,
        description: label,
        inflow: selectedDoc.kind === 'CXC' ? cashPen : 0,
        outflow: selectedDoc.kind === 'CXP' ? cashPen : 0,
        currency: 'PEN',
        status: '1',
        sourceType: 'COBRO_PAGO',
        sourceId: selectedDoc.docId,
        reconciled: false,
      });

      // 2. Asiento contable de cancelación (+ diferencia de cambio realizada 6761 / 7761)
      let lineNo = 1;
      const pushLine = (
        accountCode: string,
        fallbackName: string,
        debit: number,
        credit: number,
        desc: string
      ) =>
        createJournalEntry(taxpayer.id, {
          period,
          entryCode,
          lineNumber: String(lineNo++).padStart(3, '0'),
          accountCode,
          accountName: findAccountName(accounts, accountCode, fallbackName),
          operationDate: payDate,
          description: desc.slice(0, 195),
          debit: roundAmount2(debit),
          credit: roundAmount2(credit),
          currency: 'PEN',
          status: '1',
          sourceType: 'COBRO_PAGO',
          sourceId: selectedDoc.docId,
          originCode,
        });

      if (selectedDoc.kind === 'CXC') {
        await pushLine(payAccount, isCash ? 'Caja' : 'Bancos', cashPen, 0, label);
        await pushLine('1212', 'Emitidas por cobrar', 0, bookPen, label);
        if (fxDiff > 0.01) {
          await pushLine('7761', 'Diferencia en cambio - Ganancia', 0, fxDiff, `Dif. cambio cobro ${selectedDoc.series}-${selectedDoc.number}`);
        } else if (fxDiff < -0.01) {
          await pushLine('6761', 'Diferencia en cambio - Pérdida', Math.abs(fxDiff), 0, `Dif. cambio cobro ${selectedDoc.series}-${selectedDoc.number}`);
        }
      } else {
        await pushLine('4212', 'Emitidas por pagar', bookPen, 0, label);
        await pushLine(payAccount, isCash ? 'Caja' : 'Bancos', 0, cashPen, label);
        if (fxDiff > 0.01) {
          await pushLine('7761', 'Diferencia en cambio - Ganancia', 0, fxDiff, `Dif. cambio pago ${selectedDoc.series}-${selectedDoc.number}`);
        } else if (fxDiff < -0.01) {
          await pushLine('6761', 'Diferencia en cambio - Pérdida', Math.abs(fxDiff), 0, `Dif. cambio pago ${selectedDoc.series}-${selectedDoc.number}`);
        }
      }

      // 3. Actualizar saldo pagado en la venta/compra origen
      const newPaid = roundAmount2(Math.min(selectedDoc.originalTotal, selectedDoc.paidAmount + amt));
      if (selectedDoc.kind === 'CXC') {
        await updateSale(taxpayer.id, selectedDoc.docId, {
          paidAmount: newPaid,
          paymentDate: payDate,
        });
      } else {
        await updatePurchase(taxpayer.id, selectedDoc.docId, {
          paidAmount: newPaid,
          paymentDate: payDate,
        });
      }

      await onRefresh();
      setSelectedDoc(null);
      setNotice({
        tone: 'success',
        text: `${selectedDoc.kind === 'CXC' ? 'Cobro' : 'Pago'} registrado con voucher ${entryCode}${
          Math.abs(fxDiff) >= 0.01
            ? ` (incluye dif. de cambio ${fxDiff > 0 ? 'ganancia 7761' : 'pérdida 6761'} de ${formatPen(Math.abs(fxDiff))}).`
            : '.'
        }`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Error al registrar la cancelación.',
      });
    } finally {
      setBusyPay(false);
    }
  };

  const handleRunFxAdjustment = async () => {
    if (isPeriodLocked) return;
    if (!closingRates && !(Number(manualBuy) > 0 && Number(manualSell) > 0)) {
      setNotice({
        tone: 'warning',
        text: 'Primero registra el tipo de cambio de cierre en Tablas SISCONT o ingresa Compra/Venta manual arriba.',
      });
      return;
    }
    setBusyFx(true);
    setNotice(null);
    try {
      const fxEntries = generateFxAdjustmentEntries(period, allDocs, accounts);
      if (fxEntries.length === 0) {
        setNotice({
          tone: 'warning',
          text: 'No hay documentos pendientes en USD con diferencia de cambio para ajustar en este período.',
        });
        return;
      }
      const existingIds = new Set(journalEntries.map((j) => j.id));
      const { created, updated } = await upsertDerivedJournalEntries(
        taxpayer.id,
        fxEntries,
        existingIds
      );
      await onRefresh();
      setNotice({
        tone: 'success',
        text: `Ajuste mensual por diferencia de cambio (Origen 07) procesado: ${created} líneas nuevas y ${updated} actualizadas.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No se pudo generar el ajuste por diferencia de cambio.',
      });
    } finally {
      setBusyFx(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Cuenta Corriente (CxC / CxP) y Diferencia de Cambio"
        description="Control de facturas al crédito pendientes, registro de cobros/pagos con cancelación en Diario y Caja/Bancos, y ajuste mensual USD (6761 / 7761)."
        actions={
          <button
            type="button"
            className={btnPrimary}
            onClick={handleRunFxAdjustment}
            disabled={busyFx || isPeriodLocked}
          >
            <ArrowLeftRight className="w-4 h-4" />
            {busyFx ? 'Calculando...' : 'Ajuste Dif. Cambio USD'}
          </button>
        }
      />

      {isPeriodLocked && (
        <div className="mb-4">
          <StatusNotice tone="warning">
            El período {period} está cerrado. No se pueden registrar cobros/pagos ni generar ajustes por diferencia de cambio.
          </StatusNotice>
        </div>
      )}

      {notice && (
        <div className="mb-4">
          <StatusNotice tone={notice.tone}>{notice.text}</StatusNotice>
        </div>
      )}

      {/* Tipo de cambio de cierre para revaluación USD */}
      <div className="bg-white border border-[#E2E6EC] rounded-lg p-4 mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="text-sm text-[#334155]">
          <div className="font-semibold text-[#0F172A] flex items-center gap-2">
            <Coins className="w-4 h-4 text-[#144587]" />
            Tipo de cambio de cierre SUNAT (al {periodLastDate(period)})
          </div>
          <p className="text-xs text-[#64748B] mt-0.5">
            {closingRates
              ? `Última tasa registrada (${closingRates.date}): Compra ${closingRates.buyRate.toFixed(3)} · Venta ${closingRates.sellRate.toFixed(3)}`
              : 'Sin tipo de cambio en tabla para este período. Puedes sincronizarlo en Tablas SISCONT o ingresar valores manuales.'}
          </p>
        </div>
        <div className="flex items-end gap-2">
          <div className="w-28">
            <Field label="T/C Compra">
              <input
                type="number"
                step="0.001"
                className={`${inputClass} font-mono`}
                placeholder={closingRates ? closingRates.buyRate.toFixed(3) : '3.500'}
                value={manualBuy}
                onChange={(e) => setManualBuy(e.target.value)}
              />
            </Field>
          </div>
          <div className="w-28">
            <Field label="T/C Venta">
              <input
                type="number"
                step="0.001"
                className={`${inputClass} font-mono`}
                placeholder={closingRates ? closingRates.sellRate.toFixed(3) : '3.520'}
                value={manualSell}
                onChange={(e) => setManualSell(e.target.value)}
              />
            </Field>
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">
            {tab === 'CXC' ? 'Saldo pendiente por cobrar (12)' : 'Saldo pendiente por pagar (42)'}
          </div>
          <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-[#0F172A]">
            {formatPen(totals.penValue)}
          </div>
          <div className="text-xs text-[#64748B] mt-0.5">{totals.count} documentos abiertos</div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Documentos abiertos en USD</div>
          <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-[#0F172A]">
            {totals.usdCount}
          </div>
          <div className="text-xs text-[#64748B] mt-0.5">Sujetos a revaluación mensual</div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Dif. cambio proyectada (PEN)</div>
          <div
            className={`mt-1 font-mono tabular-nums text-lg font-semibold ${
              totals.fxNet > 0 ? 'text-emerald-700' : totals.fxNet < 0 ? 'text-red-700' : 'text-[#0F172A]'
            }`}
          >
            {formatPen(totals.fxNet)}
          </div>
          <div className="text-xs text-[#64748B] mt-0.5">
            {totals.fxNet >= 0 ? 'Ganancia (7761)' : 'Pérdida (6761)'}
          </div>
        </div>
      </div>

      {/* Pestañas y filtro */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E6EC] mb-4">
        <div className="flex">
          <button
            type="button"
            onClick={() => setTab('CXC')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px cursor-pointer ${
              tab === 'CXC'
                ? 'border-[#144587] text-[#144587]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            Por Cobrar (CxC · 12)
          </button>
          <button
            type="button"
            onClick={() => setTab('CXP')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px cursor-pointer ${
              tab === 'CXP'
                ? 'border-[#144587] text-[#144587]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            Por Pagar (CxP · 42)
          </button>
        </div>
        <label className="flex items-center gap-2 text-xs text-[#334155] pb-2 cursor-pointer">
          <input
            type="checkbox"
            checked={showSettled}
            onChange={(e) => setShowSettled(e.target.checked)}
          />
          Mostrar cancelados
        </label>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title={`Sin documentos ${tab === 'CXC' ? 'por cobrar' : 'por pagar'} ${showSettled ? '' : 'pendientes'}`}
          description="Las ventas y compras al crédito aparecen automáticamente en esta cuenta corriente para su cancelación y ajuste por tipo de cambio."
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F7F8FA] border-b border-[#E2E6EC] text-[#334155]">
              <tr>
                <th className="text-left px-3 py-2.5 font-semibold">Comprobante</th>
                <th className="text-left px-3 py-2.5 font-semibold">{tab === 'CXC' ? 'Cliente' : 'Proveedor'}</th>
                <th className="text-left px-3 py-2.5 font-semibold">Vence</th>
                <th className="text-right px-3 py-2.5 font-semibold">Total Orig.</th>
                <th className="text-right px-3 py-2.5 font-semibold">Saldo Pend.</th>
                <th className="text-right px-3 py-2.5 font-semibold">Valor Libros (PEN)</th>
                <th className="text-right px-3 py-2.5 font-semibold">Dif. Cambio</th>
                <th className="text-right px-3 py-2.5 font-semibold">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F6]">
              {filtered.map((item) => (
                <tr key={`${item.kind}-${item.docId}`} className="hover:bg-[#F7F8FA]">
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="font-mono font-semibold text-[#144587]">
                      {item.docType} {item.series}-{item.number}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {item.issueDate} · {item.currency} · TC {item.exchangeRate.toFixed(3)}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 max-w-[210px]">
                    <div className="truncate font-medium text-[#0F172A]">{item.partyName}</div>
                    <div className="text-[11px] font-mono text-[#64748B]">{item.partyDoc}</div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="font-mono">{item.dueDate}</div>
                    {item.daysOverdue > 0 && (
                      <div className="text-[11px] text-red-700 font-medium">
                        Vencido {item.daysOverdue} d
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {item.currency} {item.originalTotal.toFixed(2)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                    {item.currency} {item.pendingAmount.toFixed(2)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatPen(item.bookValuePen)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                      item.fxDiffPen > 0.01
                        ? 'text-emerald-700'
                        : item.fxDiffPen < -0.01
                        ? 'text-red-700'
                        : 'text-[#94A3B8]'
                    }`}
                  >
                    {item.currency === 'USD' && Math.abs(item.fxDiffPen) >= 0.01
                      ? formatPen(item.fxDiffPen)
                      : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {item.settled ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Cancelado
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={btnSecondary}
                        disabled={isPeriodLocked}
                        onClick={() => openSettleModal(item)}
                      >
                        {tab === 'CXC' ? 'Registrar cobro' : 'Registrar pago'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal de cobro / pago */}
      {selectedDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E6EC] rounded-lg max-w-lg w-full shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F172A]">
                  {selectedDoc.kind === 'CXC' ? 'Registrar cobro de cliente' : 'Registrar pago a proveedor'}
                </h2>
                <p className="text-xs text-[#64748B] font-mono mt-0.5">
                  {selectedDoc.series}-{selectedDoc.number} · {selectedDoc.partyName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDoc(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmPayment} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Fecha de cancelación" required>
                  <input
                    type="date"
                    className={inputClass}
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    required
                  />
                </Field>
                <Field label={`Monto (${selectedDoc.currency})`} required hint={`Pendiente: ${selectedDoc.pendingAmount.toFixed(2)}`}>
                  <input
                    type="number"
                    step="0.01"
                    className={`${inputClass} font-mono`}
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Tipo de cambio" required={selectedDoc.currency === 'USD'}>
                  <input
                    type="number"
                    step="0.001"
                    className={`${inputClass} font-mono`}
                    value={payRate}
                    disabled={selectedDoc.currency === 'PEN'}
                    onChange={(e) => setPayRate(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Cuenta 10x (Caja/Banco)" required>
                  <input
                    type="text"
                    className={`${inputClass} font-mono`}
                    value={payAccount}
                    onChange={(e) => setPayAccount(e.target.value)}
                    list="cash-acc-options"
                    required
                  />
                  <datalist id="cash-acc-options">
                    {accounts
                      .filter((a) => a.code.startsWith('10'))
                      .map((a) => (
                        <option key={a.id} value={a.code}>
                          {a.name}
                        </option>
                      ))}
                  </datalist>
                </Field>
                <Field label="Medio de pago (Tabla 1)">
                  <select
                    className={inputClass}
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                  >
                    {PAYMENT_METHODS_TABLE_1.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Entidad bancaria (Tabla 3)">
                  <select
                    className={inputClass}
                    value={bankCode}
                    onChange={(e) => setBankCode(e.target.value)}
                  >
                    {BANK_ENTITIES_TABLE_3.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="bg-[#F7F8FA] border border-[#E2E6EC] rounded-md p-3 text-xs text-[#334155]">
                Se registrará el movimiento en <strong>Caja y Bancos</strong>, el asiento de cancelación en el{' '}
                <strong>Libro Diario</strong> y, si la factura está en USD, la diferencia de cambio realizada en{' '}
                <span className="font-mono">6761 / 7761</span>.
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" className={btnSecondary} onClick={() => setSelectedDoc(null)}>
                  Cancelar
                </button>
                <button type="submit" className={btnPrimary} disabled={busyPay}>
                  {busyPay ? 'Guardando...' : 'Confirmar y contabilizar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
