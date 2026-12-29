import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Lock, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import {
  Account,
  CostCenter,
  CurrencyCode,
  ExchangeRate,
  IgvAffectation,
  PaymentCondition,
  SaleDoc,
  Taxpayer,
} from '../types';
import { lookupExchangeRateForDate } from '../lib/siscontEngine';
import {
  buildSunatAuthPayload,
  checkSunatTicketStatus,
  downloadSunatTicketArchive,
  fetchSunatRvieProposal,
  hasSunatCredentials,
  lookupIdentityDocument,
  triggerBase64Download,
} from '../lib/apiClient';
import { createSale, createSunatLog, deleteSale, updateSale } from '../lib/firestoreRepo';
import {
  BANK_ENTITIES_TABLE_3,
  DOC_TYPES_VENTAS,
  IDENTITY_DOC_TYPES,
  IGV_AFFECTATIONS,
  PAYMENT_CONDITIONS,
  PAYMENT_METHODS_TABLE_1,
  PCGE_SALE_PRESETS,
} from '../lib/sunatCatalogs';
import { buildDuplicateKey, buildSaleSerialKey } from '../lib/sireParser';
import { formatMoneyDisplay, isPeriodInSire, isValidRuc } from '../lib/validators';
import { BookImportToolbar } from '../components/BookImportToolbar';
import { JournalPreviewBox, JournalPreviewLine } from '../components/JournalPreviewBox';
import { normalizeImportedDate, toNumber } from '../lib/excelTemplates';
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

export function SalesView({
  taxpayer,
  period,
  sales,
  accounts = [],
  exchangeRates = [],
  costCenters = [],
  isPeriodLocked = false,
  focusDocId,
  onClearFocus,
  onRefresh,
}: {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  accounts?: Account[];
  exchangeRates?: ExchangeRate[];
  costCenters?: CostCenter[];
  isPeriodLocked?: boolean;
  focusDocId?: string | null;
  onClearFocus?: () => void;
  onRefresh: () => Promise<void>;
}) {
  const inSire = isPeriodInSire(taxpayer.sireEnabled, taxpayer.sireStartDate, period);
  const [showForm, setShowForm] = useState(false);
  const [showExtraFields, setShowExtraFields] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [issueDate, setIssueDate] = useState(`${period.slice(0, 4)}-${period.slice(4, 6)}-15`);
  const [dueDate, setDueDate] = useState('');
  const [docType, setDocType] = useState<SaleDoc['docType']>('01');
  const [series, setSeries] = useState('F001');
  const [number, setNumber] = useState('');
  const [customerDocType, setCustomerDocType] = useState<SaleDoc['customerDocType']>('6');
  const [customerDocNumber, setCustomerDocNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [taxBase, setTaxBase] = useState('0');
  const [exemptAmount, setExemptAmount] = useState('0');
  const [currency, setCurrency] = useState<CurrencyCode>(taxpayer.currency);
  const [exchangeRate, setExchangeRate] = useState('1.000');
  const [status, setStatus] = useState<SaleDoc['status']>('1');
  const [refDocType, setRefDocType] = useState('');
  const [refSeries, setRefSeries] = useState('');
  const [refNumber, setRefNumber] = useState('');

  // Campos de derivación contable (Diario / Caja y Bancos)
  const [igvAffectation, setIgvAffectation] = useState<IgvAffectation>('GRAVADO');
  const [paymentCondition, setPaymentCondition] = useState<PaymentCondition>('CREDITO');
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('003');
  const [cashBankAccount, setCashBankAccount] = useState('1041');
  const [bankEntityCode, setBankEntityCode] = useState('02');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [revenueAccountCode, setRevenueAccountCode] = useState('70121');
  const [manualAccountTouched, setManualAccountTouched] = useState(false);
  const [manualPayCondTouched, setManualPayCondTouched] = useState(false);
  const [suggestedAccountHint, setSuggestedAccountHint] = useState('');
  const [costCenter, setCostCenter] = useState('');
  const [glosa, setGlosa] = useState('');
  const [cdrAccepted, setCdrAccepted] = useState(true);

  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [sunatBusy, setSunatBusy] = useState(false);
  const [rvieTicket, setRvieTicket] = useState<string>('');
  const [rvieTicketStatus, setRvieTicketStatus] = useState<{
    codEstadoProceso?: string;
    desEstadoProceso?: string;
    codProceso?: string;
    files?: Array<{ nomArchivoReporte?: string; codTipoArchivoReporte?: string | null }>;
  } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Auto-sugerir Tipo de Cambio SUNAT (compra para ventas) al cambiar moneda/fecha en comprobantes nuevos
  useEffect(() => {
    if (editingId) return;
    if (currency === 'PEN') {
      setExchangeRate('1.000');
      return;
    }
    const found = lookupExchangeRateForDate(exchangeRates, issueDate);
    if (found && found.buyRate > 0) {
      setExchangeRate(found.buyRate.toFixed(3));
    }
  }, [currency, issueDate, exchangeRates, editingId]);

  const periodSales = useMemo(
    () => sales.filter((s) => s.period === period).sort((a, b) => a.correlative.localeCompare(b.correlative)),
    [sales, period]
  );

  const accountOptions = useMemo(() => {
    const byCode = new Map<string, string>();
    for (const a of accounts) {
      if (a.acceptsMovement && a.code.startsWith('7')) {
        byCode.set(a.code, a.name);
      }
    }
    for (const preset of PCGE_SALE_PRESETS) {
      if (!byCode.has(preset.code)) byCode.set(preset.code, preset.name);
    }
    return Array.from(byCode.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [accounts]);

  const resolveAccountName = (code: string, fallback: string) =>
    accounts.find((a) => a.code === code)?.name ||
    PCGE_SALE_PRESETS.find((p) => p.code === code)?.name ||
    fallback;

  function applyCustomerHistory(docNum: string) {
    if (editingId || docNum.trim().length < 8) return;
    const latest = sales
      .filter((s) => s.customerDocNumber === docNum.trim())
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.correlative.localeCompare(a.correlative))[0];
    if (!latest) return;
    if (!manualAccountTouched && latest.revenueAccountCode) {
      setRevenueAccountCode(latest.revenueAccountCode);
      setSuggestedAccountHint(`Sugerida por historial del cliente (${latest.revenueAccountCode})`);
    }
    if (!manualPayCondTouched && latest.paymentCondition) {
      setPaymentCondition(latest.paymentCondition);
      if (latest.paymentCondition === 'CONTADO') {
        if (latest.paymentMethod) setPaymentMethod(latest.paymentMethod);
        if (latest.cashBankAccount) setCashBankAccount(latest.cashBankAccount);
      }
    }
    if (!costCenter && latest.costCenter) setCostCenter(latest.costCenter);
  }

  function resetForm() {
    setEditingId(null);
    setIssueDate(`${period.slice(0, 4)}-${period.slice(4, 6)}-15`);
    setDueDate('');
    setDocType('01');
    setSeries('F001');
    setNumber('');
    setCustomerDocType('6');
    setCustomerDocNumber('');
    setCustomerName('');
    setTaxBase('0');
    setExemptAmount('0');
    setCurrency(taxpayer.currency);
    setExchangeRate('1.000');
    setStatus('1');
    setRefDocType('');
    setRefSeries('');
    setRefNumber('');
    setIgvAffectation('GRAVADO');
    setPaymentCondition('CREDITO');
    setPaymentDate('');
    setPaymentMethod('003');
    setCashBankAccount('1041');
    setBankEntityCode('02');
    setBankAccountNumber('');
    setRevenueAccountCode('70121');
    setManualAccountTouched(false);
    setManualPayCondTouched(false);
    setSuggestedAccountHint('');
    setCostCenter('');
    setGlosa('');
    setCdrAccepted(true);
  }

  function startEdit(s: SaleDoc) {
    setError('');
    setNotice('');
    setEditingId(s.id);
    setIssueDate(s.issueDate);
    setDueDate(s.dueDate || '');
    setDocType(s.docType);
    setSeries(s.series);
    setNumber(s.number);
    setCustomerDocType(s.customerDocType);
    setCustomerDocNumber(s.customerDocNumber);
    setCustomerName(s.customerName);
    setTaxBase(String(s.taxBase));
    setExemptAmount(String(s.exemptAmount));
    setCurrency(s.currency);
    setExchangeRate(String(s.exchangeRate || 1));
    setStatus(s.status);
    setRefDocType(s.refDocType || '');
    setRefSeries(s.refSeries || '');
    setRefNumber(s.refNumber || '');
    setIgvAffectation(s.igvAffectation || (s.igv > 0 ? 'GRAVADO' : s.exemptAmount > 0 ? 'EXONERADO' : 'NO_GRAVADO'));
    setPaymentCondition(s.paymentCondition || 'CREDITO');
    setPaymentDate(s.paymentDate || '');
    setPaymentMethod(s.paymentMethod || '003');
    setCashBankAccount(s.cashBankAccount || '1041');
    setBankEntityCode(s.bankEntityCode || '02');
    setBankAccountNumber(s.bankAccountNumber || '');
    setRevenueAccountCode(
      s.revenueAccountCode || (s.igvAffectation === 'EXONERADO' || s.igvAffectation === 'INAFECTO' ? '70321' : '70121')
    );
    setManualAccountTouched(true);
    setManualPayCondTouched(true);
    setSuggestedAccountHint('');
    setCostCenter(s.costCenter || '');
    setGlosa(s.glosa || '');
    setCdrAccepted(s.cdrAccepted ?? true);
    setShowForm(true);
    setShowExtraFields(true);
  }

  useEffect(() => {
    if (!focusDocId) return;
    const found = sales.find((s) => s.id === focusDocId);
    if (found) {
      startEdit(found);
      setNotice(`Editando venta ${found.series}-${found.number} para completar campos exigidos por SUNAT.`);
    }
    onClearFocus?.();
  }, [focusDocId, sales]);

  const totals = useMemo(
    () =>
      periodSales.reduce(
        (acc, s) => ({
          base: acc.base + s.taxBase,
          igv: acc.igv + s.igv,
          total: acc.total + s.total,
        }),
        { base: 0, igv: 0, total: 0 }
      ),
    [periodSales]
  );

  const parsedBase = Number(taxBase) || 0;
  const parsedExempt = Number(exemptAmount) || 0;
  const calcIgv = igvAffectation === 'GRAVADO' ? Number((parsedBase * 0.18).toFixed(2)) : 0;
  const calcTotal = Number((parsedBase + calcIgv + parsedExempt).toFixed(2));
  const parsedTc = Number(exchangeRate) || 1;

  const previewLines = useMemo<JournalPreviewLine[]>(() => {
    const tc = currency === 'PEN' ? 1 : parsedTc > 0 ? parsedTc : 1;
    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const basePen = round2((parsedBase + parsedExempt) * tc);
    const igvPen = round2(calcIgv * tc);
    const totalPen = round2(basePen + igvPen);
    if (totalPen <= 0) return [];

    const isCreditNote = docType === '07';
    const isContado = paymentCondition === 'CONTADO';
    const isCash = paymentMethod === '008' || paymentMethod === '009';
    const debitAcc = isContado ? cashBankAccount.trim() || (isCash ? '1011' : '1041') : '1212';
    const revAcc =
      revenueAccountCode.trim() ||
      (igvAffectation === 'EXONERADO' || igvAffectation === 'INAFECTO' ? '70321' : '70121');

    const lines: JournalPreviewLine[] = [
      {
        accountCode: debitAcc,
        accountName: resolveAccountName(debitAcc, isContado ? (isCash ? 'Caja' : 'Bancos') : 'Facturas por cobrar'),
        debit: isCreditNote ? 0 : totalPen,
        credit: isCreditNote ? totalPen : 0,
      },
    ];
    if (igvPen > 0) {
      lines.push({
        accountCode: '40111',
        accountName: resolveAccountName('40111', 'IGV - Cuenta propia'),
        debit: isCreditNote ? igvPen : 0,
        credit: isCreditNote ? 0 : igvPen,
      });
    }
    if (basePen > 0) {
      lines.push({
        accountCode: revAcc,
        accountName: resolveAccountName(revAcc, 'Ingresos por venta / servicio'),
        debit: isCreditNote ? basePen : 0,
        credit: isCreditNote ? 0 : basePen,
      });
    }
    return lines;
  }, [
    currency,
    parsedTc,
    parsedBase,
    parsedExempt,
    calcIgv,
    docType,
    paymentCondition,
    paymentMethod,
    cashBankAccount,
    revenueAccountCode,
    igvAffectation,
    accounts,
  ]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (docType === '01' && customerDocType === '6' && !isValidRuc(customerDocNumber)) {
      setError('Para facturas con RUC, el número debe superar la validación Módulo 11 de SUNAT.');
      return;
    }
    if ((docType === '07' || docType === '08') && (!refSeries || !refNumber)) {
      setError('Las notas de crédito/débito requieren serie y número del comprobante de referencia.');
      return;
    }
    if (currency !== 'PEN' && (parsedTc <= 0 || parsedTc === 1)) {
      setError(`Para moneda extranjera (${currency}) ingresa un tipo de cambio válido distinto de 1.000.`);
      return;
    }

    const normalizedSeries = series.trim().toUpperCase();
    const normalizedNumber = number.trim();
    const partyKey = buildDuplicateKey(customerDocNumber, docType, normalizedSeries, normalizedNumber);
    const serialKey = buildSaleSerialKey(docType, normalizedSeries, normalizedNumber);
    const duplicate = sales.find(
      (s) =>
        s.id !== editingId &&
        (buildDuplicateKey(s.customerDocNumber, s.docType, s.series, s.number) === partyKey ||
          buildSaleSerialKey(s.docType, s.series, s.number) === serialKey)
    );
    if (duplicate) {
      setError(
        `Comprobante duplicado: ya existe ${duplicate.docType} ${duplicate.series}-${duplicate.number} (${duplicate.customerName}) en el período ${duplicate.period}.`
      );
      return;
    }

    const payload: Omit<SaleDoc, 'id' | 'ownerId' | 'createdAt'> = {
      period,
      correlative: editingId
        ? sales.find((x) => x.id === editingId)?.correlative || `V-${period}-0001`
        : `V-${period}-${String(periodSales.length + 1).padStart(4, '0')}`,
      issueDate,
      ...(dueDate ? { dueDate } : {}),
      docType,
      series: series.trim().toUpperCase(),
      number: number.trim(),
      customerDocType,
      customerDocNumber: customerDocNumber.trim(),
      customerName: customerName.trim(),
      taxBase: parsedBase,
      igv: calcIgv,
      exemptAmount: parsedExempt,
      total: calcTotal,
      currency,
      exchangeRate: currency === 'PEN' ? 1 : parsedTc,
      status,
      ...(refDocType ? { refDocType, refSeries, refNumber } : {}),
      igvAffectation,
      paymentCondition,
      ...(paymentDate ? { paymentDate } : {}),
      ...(paymentCondition === 'CONTADO'
        ? {
            paymentMethod,
            cashBankAccount,
            ...(paymentMethod !== '008' && paymentMethod !== '009'
              ? {
                  bankEntityCode,
                  ...(bankAccountNumber.trim() ? { bankAccountNumber: bankAccountNumber.trim() } : {}),
                }
              : {}),
          }
        : {}),
      ...(costCenter.trim() ? { costCenter: costCenter.trim() } : {}),
      ...(revenueAccountCode.trim() ? { revenueAccountCode: revenueAccountCode.trim() } : {}),
      ...(glosa.trim() ? { glosa: glosa.trim() } : {}),
      cdrAccepted,
    };

    setBusy(true);
    try {
      if (editingId) {
        await updateSale(taxpayer.id, editingId, payload);
        setNotice(`Venta ${payload.series}-${payload.number} actualizada correctamente.`);
      } else {
        await createSale(taxpayer.id, payload);
        setNotice(`Venta ${payload.series}-${payload.number} registrada correctamente.`);
      }
      await onRefresh();
      resetForm();
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la venta.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLookupCustomer() {
    setError('');
    setNotice('');
    const num = customerDocNumber.trim();
    const tipo = customerDocType === '6' ? 'ruc' : customerDocType === '1' ? 'dni' : customerDocType === '4' ? 'ce' : null;
    if (!tipo) {
      setError('La consulta automática está disponible para RUC (6), DNI (1) o Carnet de Extranjería (4).');
      return;
    }
    if (!num) {
      setError('Ingresa el número de documento antes de consultar.');
      return;
    }
    setLookupBusy(true);
    try {
      const res = await lookupIdentityDocument(tipo, num);
      if (!res.ok) {
        setError(res.error || 'No se encontraron datos.');
      } else {
        setCustomerName(res.displayName || customerName);
        setNotice(`Documento verificado (${tipo.toUpperCase()}): ${res.displayName}`);
      }
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleFetchFromSunat() {
    setError('');
    setNotice('');
    if (!hasSunatCredentials(taxpayer)) {
      setError('Configura y cifra tu Usuario y Clave SOL Principal, junto con el ID y Clave de API SUNAT, en la sección Contribuyentes para traer las ventas desde SUNAT (RVIE).');
      return;
    }
    setSunatBusy(true);
    try {
      const res = await fetchSunatRvieProposal({
        ...buildSunatAuthPayload(taxpayer),
        period,
        codTipoArchivo: '0',
      });
      await createSunatLog(taxpayer.id, {
        endpoint: res.data?.endpoint || `rvie/propuesta/${period}/exportapropuesta`,
        period,
        statusCode: res.data?.statusCode || res.status,
        outcome: res.ok ? 'OK' : 'ERROR',
        attemptCount: res.data?.attempts || 1,
        message: res.ok
          ? res.data.numTicket
            ? `Ticket ${res.data.numTicket} solicitado para Ventas RVIE.`
            : `Ventas RVIE obtenidas de SUNAT (${res.data.registros?.length || 0} comprobantes).`
          : (res.data?.error || 'Error SUNAT RVIE').slice(0, 380),
      });
      if (!res.ok) {
        setError(res.data?.error || 'SUNAT no devolvió el Registro de Ventas (RVIE).');
        return;
      }
      if (res.data.numTicket) {
        setRvieTicket(String(res.data.numTicket));
        setRvieTicketStatus(null);
        setNotice(
          `SUNAT generó el ticket ${res.data.numTicket} para exportar tus ventas RVIE (${period}). Haz clic en "Consultar ticket" para descargar el archivo cuando esté en estado 06 (Terminado) y luego impórtalo con la barra Excel / TXT.`
        );
        return;
      }
      const rawRegs: Array<Record<string, unknown>> = Array.isArray(res.data.registros) ? res.data.registros : [];
      const existingParty = new Set(
        sales.map((s) => buildDuplicateKey(s.customerDocNumber, s.docType, s.series, s.number))
      );
      const existingSerial = new Set(
        sales.map((s) => buildSaleSerialKey(s.docType, s.series, s.number))
      );
      let seq = periodSales.length;
      let imported = 0;
      let skipped = 0;
      for (const reg of rawRegs) {
        const regType = String(reg.codTipoCDP || '01').padStart(2, '0').slice(0, 2) as SaleDoc['docType'];
        const regSeries = String(reg.numSerieCDP || 'F001').trim().toUpperCase();
        const regNum = String(reg.numCDP || seq + 1).trim();
        const regDocNum = String(reg.numDocIdentidad || '0').trim();
        const pKey = buildDuplicateKey(regDocNum, regType, regSeries, regNum);
        const sKey = buildSaleSerialKey(regType, regSeries, regNum);
        if (existingParty.has(pKey) || existingSerial.has(sKey)) {
          skipped++;
          continue;
        }
        existingParty.add(pKey);
        existingSerial.add(sKey);
        seq++;
        const base = Number(reg.mtoBIGravada ?? reg.baseImponible ?? 0) || 0;
        const igvVal = Number(reg.mtoIGV ?? reg.igv ?? (base * 0.18).toFixed(2)) || 0;
        const exonerado = Number(reg.mtoExonerado ?? 0) || 0;
        const totalVal = Number(reg.mtoTotalCP ?? reg.total ?? (base + igvVal + exonerado).toFixed(2)) || 0;
        const rawDate = String(reg.fecEmision || `${period.slice(0, 4)}-${period.slice(4, 6)}-01`);
        await createSale(taxpayer.id, {
          period,
          correlative: `V-${period}-${String(seq).padStart(4, '0')}`,
          issueDate: normalizeImportedDate(rawDate),
          docType: regType,
          series: regSeries,
          number: regNum,
          customerDocType: String(reg.codTipoDocIdentidad || '6').slice(0, 1) as SaleDoc['customerDocType'],
          customerDocNumber: regDocNum,
          customerName: String(reg.nomRazonSocialCliente || 'CLIENTE SUNAT').slice(0, 150),
          taxBase: base,
          igv: igvVal,
          exemptAmount: exonerado,
          total: totalVal,
          currency: String(reg.codMoneda || 'PEN') === 'USD' ? 'USD' : 'PEN',
          exchangeRate: Number(reg.mtoTipoCambio || 1) || 1,
          status: '1',
          igvAffectation: igvVal > 0 ? 'GRAVADO' : exonerado > 0 ? 'EXONERADO' : 'NO_GRAVADO',
        });
        imported++;
      }
      await onRefresh();
      setNotice(
        `Sincronización SUNAT RVIE completada: ${imported} comprobante(s) de ventas importado(s)${
          skipped > 0 ? ` · ${skipped} duplicado(s) omitido(s)` : ''
        }.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error conectando con SUNAT RVIE.');
    } finally {
      setSunatBusy(false);
    }
  }

  async function handleCheckRvieTicket() {
    if (!rvieTicket || !hasSunatCredentials(taxpayer)) return;
    setError('');
    setNotice('');
    setSunatBusy(true);
    try {
      const res = await checkSunatTicketStatus({
        ...buildSunatAuthPayload(taxpayer),
        period,
        codLibro: '140000',
        numTicket: rvieTicket,
      });
      if (!res.ok) {
        setError(res.data?.error || 'No se pudo consultar el estado del ticket RVIE.');
        return;
      }
      const first = Array.isArray(res.data.registros) ? res.data.registros[0] : null;
      if (!first) {
        setNotice(`El ticket ${rvieTicket} aún no registra resultados en SUNAT.`);
        return;
      }
      setRvieTicketStatus({
        codEstadoProceso: first.codEstadoProceso,
        desEstadoProceso: first.desEstadoProceso,
        codProceso: first.codProceso,
        files: Array.isArray(first.archivoReporte) ? first.archivoReporte : [],
      });
      setNotice(`Ticket ${rvieTicket} · Estado ${first.codEstadoProceso || '—'} (${first.desEstadoProceso || 'En proceso'}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error consultando estado del ticket RVIE.');
    } finally {
      setSunatBusy(false);
    }
  }

  async function handleDownloadRvieFile(file: { nomArchivoReporte?: string; codTipoArchivoReporte?: string | null }) {
    if (!file.nomArchivoReporte || !hasSunatCredentials(taxpayer)) return;
    setError('');
    setSunatBusy(true);
    try {
      const res = await downloadSunatTicketArchive({
        ...buildSunatAuthPayload(taxpayer),
        codLibro: '140000',
        nomArchivoReporte: file.nomArchivoReporte,
        codTipoArchivoReporte: file.codTipoArchivoReporte ?? null,
        period,
        codProceso: rvieTicketStatus?.codProceso,
        numTicket: rvieTicket,
      });
      if (!res.ok) {
        setError(res.data?.error || 'SUNAT no permitió descargar el archivo RVIE.');
        return;
      }
      triggerBase64Download(res.data.base64, res.data.fileName, res.data.contentType || 'application/zip');
      setNotice(`Archivo RVIE descargado: ${res.data.fileName}. Descomprímelo e impórtalo con "Importar Excel / TXT".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error descargando archivo RVIE.');
    } finally {
      setSunatBusy(false);
    }
  }

  async function handleImportRows(rows: Array<Record<string, string>>) {
    let imported = 0;
    let skipped = 0;
    let seq = periodSales.length;
    const validDocs = new Set(['01', '03', '07', '08']);
    const validIds = new Set(['0', '1', '4', '6', '7']);
    const validAfec = new Set(['GRAVADO', 'EXONERADO', 'INAFECTO', 'EXPORTACION', 'NO_GRAVADO']);
    const existingParty = new Set(
      sales.map((s) => buildDuplicateKey(s.customerDocNumber, s.docType, s.series, s.number))
    );
    const existingSerial = new Set(
      sales.map((s) => buildSaleSerialKey(s.docType, s.series, s.number))
    );
    for (const r of rows) {
      const fDate = normalizeImportedDate(r.fecha_emision);
      const ser = (r.serie || '').trim().toUpperCase();
      const num = (r.numero || '').trim();
      const docNum = (r.num_doc_cliente || '').trim();
      const name = (r.razon_social_cliente || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fDate) || !ser || !num || !docNum || !name) {
        skipped++;
        continue;
      }
      const dType = (r.tipo_comprobante || '01').padStart(2, '0').slice(0, 2);
      const pKey = buildDuplicateKey(docNum, dType, ser, num);
      const sKey = buildSaleSerialKey(dType, ser, num);
      if (existingParty.has(pKey) || existingSerial.has(sKey)) {
        skipped++;
        continue;
      }
      existingParty.add(pKey);
      existingSerial.add(sKey);
      seq++;
      const cIdType = (r.tipo_doc_cliente || '6').slice(0, 1);
      const afecRaw = (r.afectacion_igv || 'GRAVADO').toUpperCase();
      const afec = (validAfec.has(afecRaw) ? afecRaw : 'GRAVADO') as IgvAffectation;
      const base = toNumber(r.base_imponible, 0);
      const exempt = toNumber(r.exonerado_inafecto, 0);
      const igvVal = afec === 'GRAVADO' ? Number((base * 0.18).toFixed(2)) : 0;
      const totalVal = Number((base + igvVal + exempt).toFixed(2));
      const st = (r.estado || '1').slice(0, 1);
      const due = r.fecha_vencimiento ? normalizeImportedDate(r.fecha_vencimiento) : '';
      const payCond = (r.condicion_pago || 'CREDITO').toUpperCase() === 'CONTADO' ? 'CONTADO' : 'CREDITO';
      await createSale(taxpayer.id, {
        period,
        correlative: `V-${period}-${String(seq).padStart(4, '0')}`,
        issueDate: fDate,
        ...(/^\d{4}-\d{2}-\d{2}$/.test(due) ? { dueDate: due } : {}),
        docType: (validDocs.has(dType) ? dType : '01') as SaleDoc['docType'],
        series: ser,
        number: num,
        customerDocType: (validIds.has(cIdType) ? cIdType : '6') as SaleDoc['customerDocType'],
        customerDocNumber: docNum,
        customerName: name.slice(0, 150),
        taxBase: base,
        igv: igvVal,
        exemptAmount: exempt,
        total: totalVal,
        currency: (r.moneda || 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN',
        exchangeRate: toNumber(r.tipo_cambio, 1) || 1,
        status: (['1', '2', '8', '9'].includes(st) ? st : '1') as SaleDoc['status'],
        ...(r.ref_tipo_comp ? { refDocType: r.ref_tipo_comp.slice(0, 2), refSeries: r.ref_serie || '', refNumber: r.ref_numero || '' } : {}),
        igvAffectation: afec,
        paymentCondition: payCond,
        ...(r.medio_pago_t1 ? { paymentMethod: r.medio_pago_t1.trim().slice(0, 3) } : {}),
        ...(r.cuenta_caja_banco ? { cashBankAccount: r.cuenta_caja_banco.trim().slice(0, 12) } : {}),
        ...(r.cuenta_ingreso_pcge ? { revenueAccountCode: r.cuenta_ingreso_pcge.trim().slice(0, 12) } : {}),
        ...(r.glosa ? { glosa: r.glosa.trim().slice(0, 200) } : {}),
      });
      imported++;
    }
    await onRefresh();
    return { imported, skipped, note: 'IGV (18%) y Total calculados automáticamente.' };
  }

  return (
    <div>
      <PageHeader
        title="Registro de Ventas e Ingresos"
        description={
          inSire
            ? `Modo SIRE activo · RVIE (140400) para período ${period}. El código PLE histórico 140100 está bloqueado.`
            : `Modo PLE histórico · Formato 14.1 (140100) para período ${period}.`
        }
        actions={
          <>
            <button type="button" onClick={handleFetchFromSunat} disabled={sunatBusy || isPeriodLocked} className={btnSecondary}>
              <RefreshCw className={`w-4 h-4 ${sunatBusy ? 'animate-spin' : ''}`} />
              {sunatBusy ? 'Consultando...' : 'Traer de SUNAT'}
            </button>
            <button
              type="button"
              disabled={isPeriodLocked}
              onClick={() => {
                if (showForm && editingId) {
                  resetForm();
                  setShowForm(false);
                } else {
                  resetForm();
                  setShowForm((v) => !v);
                }
              }}
              className={btnPrimary}
            >
              <Plus className="w-4 h-4" />
              Registrar venta
            </button>
          </>
        }
      />

      {isPeriodLocked && (
        <div className="mb-4">
          <StatusNotice tone="warning" title="Período cerrado">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              El período {period} está bloqueado desde Hoja de Trabajo. Reábrelo para registrar o modificar ventas.
            </span>
          </StatusNotice>
        </div>
      )}

      <div className="mb-5">
        <BookImportToolbar bookId="sales" onImportRows={handleImportRows} />
      </div>

      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      {rvieTicket && (
        <div className="mb-5 bg-white border border-[#E2E6EC] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#334155]">
            <span className="font-medium text-[#0F172A]">Ticket SUNAT RVIE:</span>{' '}
            <span className="font-mono text-[#144587]">{rvieTicket}</span>
            {rvieTicketStatus?.codEstadoProceso && (
              <span className="ml-2">
                · Estado {rvieTicketStatus.codEstadoProceso} ({rvieTicketStatus.desEstadoProceso || 'Consultado'})
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleCheckRvieTicket} disabled={sunatBusy} className={btnSecondary}>
              <RefreshCw className={`w-3.5 h-3.5 ${sunatBusy ? 'animate-spin' : ''}`} />
              Consultar ticket
            </button>
            {rvieTicketStatus?.files?.map((f, idx) => (
              <button
                key={`${f.nomArchivoReporte || idx}`}
                type="button"
                onClick={() => handleDownloadRvieFile(f)}
                disabled={sunatBusy}
                className={btnPrimary}
              >
                Descargar {f.nomArchivoReporte || 'archivo'}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Base imponible gravada</div>
          <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-[#0F172A]">
            {formatMoneyDisplay(totals.base, taxpayer.currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">IGV débito fiscal (18%)</div>
          <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-[#0F172A]">
            {formatMoneyDisplay(totals.igv, taxpayer.currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Total comprobantes ({periodSales.length})</div>
          <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-[#144587]">
            {formatMoneyDisplay(totals.total, taxpayer.currency)}
          </div>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            {editingId ? 'Editar comprobante de venta' : 'Nuevo comprobante de venta'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Field label="Fecha emisión" required>
              <input type="date" className={inputClass} value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
            </Field>
            <Field label="Tipo comprobante" required>
              <select
                className={inputClass}
                value={docType}
                onChange={(e) => {
                  const v = e.target.value as SaleDoc['docType'];
                  setDocType(v);
                  if (v === '03') setSeries('B001');
                  else if (v === '01') setSeries('F001');
                }}
              >
                {DOC_TYPES_VENTAS.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
              </select>
            </Field>
            <Field label="Serie" required>
              <input className={`${inputClass} font-mono uppercase`} value={series} onChange={(e) => setSeries(e.target.value)} required />
            </Field>
            <Field label="Número" required>
              <input className={`${inputClass} font-mono tabular-nums`} value={number} onChange={(e) => setNumber(e.target.value)} placeholder="00001245" required />
            </Field>
            <Field label="Tipo doc. cliente">
              <select className={inputClass} value={customerDocType} onChange={(e) => setCustomerDocType(e.target.value as SaleDoc['customerDocType'])}>
                {IDENTITY_DOC_TYPES.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
              </select>
            </Field>
            <Field label="N° doc. cliente" required>
              <div className="flex gap-2">
                <input
                  className={`${inputClass} font-mono tabular-nums`}
                  value={customerDocNumber}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomerDocNumber(val);
                    if (val.trim().length >= 8) applyCustomerHistory(val);
                  }}
                  placeholder="20100047218"
                  required
                />
                <button
                  type="button"
                  onClick={handleLookupCustomer}
                  disabled={lookupBusy}
                  className={btnSecondary}
                  title="Consultar DNI / RUC / CE en api.json.pe"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              </div>
            </Field>
            <Field label="Razón social / nombre" required>
              <input className={inputClass} value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
            </Field>
            <Field label="Estado operación SUNAT">
              <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as SaleDoc['status'])}>
                <option value="1">1 · Período corriente</option>
                <option value="2">2 · Anulado</option>
                <option value="8">8 · Período anterior omitido</option>
                <option value="9">9 · Período anterior modificado</option>
              </select>
            </Field>
            <Field label="Afectación IGV">
              <select
                className={inputClass}
                value={igvAffectation}
                onChange={(e) => {
                  const v = e.target.value as IgvAffectation;
                  setIgvAffectation(v);
                  if (!editingId && !manualAccountTouched && !suggestedAccountHint) {
                    setRevenueAccountCode(v === 'EXONERADO' || v === 'INAFECTO' ? '70321' : '70121');
                  }
                }}
              >
                {IGV_AFFECTATIONS.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
              </select>
            </Field>
            <Field label="Base imponible" required>
              <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={taxBase} onChange={(e) => setTaxBase(e.target.value)} required />
            </Field>
            <Field label="Exonerado / Inafecto">
              <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={exemptAmount} onChange={(e) => setExemptAmount(e.target.value)} />
            </Field>
            <Field label="Moneda">
              <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)}>
                <option value="PEN">PEN</option>
                <option value="USD">USD</option>
              </select>
            </Field>
            <Field label="Tipo de cambio" required={currency !== 'PEN'} hint={currency !== 'PEN' ? 'Obligatorio ≠ 1.000' : '1.000 en PEN'}>
              <input type="number" step="0.001" className={`${inputClass} font-mono tabular-nums`} value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} />
            </Field>
            <Field
              label="Cuenta contable PCGE (Diario)"
              required
              hint={
                suggestedAccountHint ||
                (revenueAccountCode
                  ? resolveAccountName(revenueAccountCode, 'Cuenta personalizada PCGE')
                  : 'Ej. 70121 mercaderías, 7041 servicios')
              }
            >
              <input
                list="pcge-ventas-list"
                className={`${inputClass} font-mono`}
                value={revenueAccountCode}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, '').slice(0, 12);
                  setRevenueAccountCode(val);
                  setManualAccountTouched(true);
                  setSuggestedAccountHint('');
                }}
                placeholder="70121"
                required
              />
              <datalist id="pcge-ventas-list">
                {accountOptions.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name}
                  </option>
                ))}
              </datalist>
            </Field>
            <Field label="Condición de cobro">
              <select
                className={inputClass}
                value={paymentCondition}
                onChange={(e) => {
                  setPaymentCondition(e.target.value as PaymentCondition);
                  setManualPayCondTouched(true);
                }}
              >
                {PAYMENT_CONDITIONS.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            </Field>
            {paymentCondition === 'CONTADO' && (
              <>
                <Field label="Medio de pago (Tabla 1)">
                  <select
                    className={inputClass}
                    value={paymentMethod}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPaymentMethod(v);
                      setCashBankAccount(v === '008' || v === '009' ? '1011' : '1041');
                    }}
                  >
                    {PAYMENT_METHODS_TABLE_1.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                  </select>
                </Field>
                <Field label="Cuenta 10x Caja/Banco">
                  <input
                    className={`${inputClass} font-mono`}
                    value={cashBankAccount}
                    onChange={(e) => setCashBankAccount(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    placeholder="1011 / 1041"
                  />
                </Field>
              </>
            )}
          </div>

          {(docType === '07' || docType === '08') && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-[#E2E6EC]">
              <Field label="Tipo comp. modificado" required>
                <select className={inputClass} value={refDocType} onChange={(e) => setRefDocType(e.target.value)}>
                  <option value="">Seleccionar...</option>
                  <option value="01">01 · Factura</option>
                  <option value="03">03 · Boleta</option>
                </select>
              </Field>
              <Field label="Serie modificada" required>
                <input className={`${inputClass} font-mono uppercase`} value={refSeries} onChange={(e) => setRefSeries(e.target.value)} />
              </Field>
              <Field label="Número modificado" required>
                <input className={`${inputClass} font-mono tabular-nums`} value={refNumber} onChange={(e) => setRefNumber(e.target.value)} />
              </Field>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowExtraFields((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#144587] hover:underline cursor-pointer"
          >
            {showExtraFields ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            Opciones avanzadas (vencimiento, centro de costo, glosa, CDR)
          </button>

          {showExtraFields && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-[#E2E6EC]">
              <Field label="Fecha vencimiento">
                <input type="date" className={inputClass} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
              <Field label="Centro de costo">
                <input
                  list="sales-cc-list"
                  className={inputClass}
                  value={costCenter}
                  onChange={(e) => setCostCenter(e.target.value)}
                  placeholder="COMERCIAL"
                />
                <datalist id="sales-cc-list">
                  {costCenters.filter((cc) => cc.active).map((cc) => (
                    <option key={cc.id} value={cc.code}>{cc.name}</option>
                  ))}
                </datalist>
              </Field>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155] cursor-pointer">
                  <input type="checkbox" checked={cdrAccepted} onChange={(e) => setCdrAccepted(e.target.checked)} />
                  CDR aceptado por SUNAT
                </label>
              </div>
              {paymentCondition === 'CONTADO' && (
                <>
                  <Field label="Fecha de cobro">
                    <input type="date" className={inputClass} value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
                  </Field>
                  {paymentMethod !== '008' && paymentMethod !== '009' && (
                    <>
                      <Field label="Entidad bancaria (Tabla 3)">
                        <select className={inputClass} value={bankEntityCode} onChange={(e) => setBankEntityCode(e.target.value)}>
                          {BANK_ENTITIES_TABLE_3.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
                        </select>
                      </Field>
                      <Field label="N° cuenta bancaria">
                        <input className={`${inputClass} font-mono`} value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} />
                      </Field>
                    </>
                  )}
                </>
              )}
              <div className="md:col-span-2">
                <Field label="Glosa para Libro Diario">
                  <input className={inputClass} value={glosa} onChange={(e) => setGlosa(e.target.value)} placeholder="Opcional; se genera automáticamente si queda vacía" />
                </Field>
              </div>
            </div>
          )}

          <div className="text-xs text-[#64748B] font-mono tabular-nums">
            IGV calculado: {formatMoneyDisplay(calcIgv, currency)} · Total: {formatMoneyDisplay(calcTotal, currency)}
            {currency !== 'PEN' && parsedTc > 0 && ` · Equivalente PEN: S/ ${(calcTotal * parsedTc).toFixed(2)}`}
          </div>
          <JournalPreviewBox lines={previewLines} />
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>
              {editingId ? 'Actualizar comprobante' : 'Guardar comprobante'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className={btnSecondary}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {periodSales.length === 0 ? (
        <EmptyState
          title="Sin ventas en este período"
          description={`Registra facturas, boletas o notas del período ${period} para alimentar el RVIE (${inSire ? '140400' : '140100'}).`}
          action={<button type="button" onClick={() => setShowForm(true)} className={btnPrimary}>Registrar primera venta</button>}
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-4">Correlativo</th>
                <th className="py-3 px-4">Fecha</th>
                <th className="py-3 px-4">Comprobante</th>
                <th className="py-3 px-4">Cliente</th>
                <th className="py-3 px-4 text-right">Base</th>
                <th className="py-3 px-4 text-right">IGV</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4">Est.</th>
                <th className="py-3 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {periodSales.map((s) => (
                <tr key={s.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-[#64748B] whitespace-nowrap">{s.correlative}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-xs whitespace-nowrap">{s.issueDate}</td>
                  <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap text-[#0F172A]">{s.docType} · {s.series}-{s.number}</td>
                  <td className="py-2.5 px-4 min-w-[200px]">
                    <div className="text-[#0F172A] font-medium truncate max-w-[260px]">{s.customerName}</div>
                    <div className="font-mono text-xs text-[#64748B]">
                      {s.customerDocNumber}
                      {` · Cta ${s.revenueAccountCode || (s.igvAffectation === 'EXONERADO' || s.igvAffectation === 'INAFECTO' ? '70321' : '70121')}`}
                      {s.paymentCondition === 'CONTADO' && ' · CONT'}
                    </div>
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">{s.taxBase.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">{s.igv.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right font-medium whitespace-nowrap text-[#0F172A]">{s.currency} {s.total.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono text-xs text-[#64748B]">{s.status}</td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => startEdit(s)}
                      className="inline-flex items-center justify-center p-1.5 text-[#64748B] hover:text-[#144587] transition-colors cursor-pointer"
                      aria-label="Editar venta"
                      title="Editar venta y campos derivados"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteSale(taxpayer.id, s.id);
                        await onRefresh();
                      }}
                      className={btnDangerGhost}
                      aria-label="Eliminar venta"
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
    </div>
  );
}
