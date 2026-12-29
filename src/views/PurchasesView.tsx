import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  Account,
  CostCenter,
  CurrencyCode,
  ExchangeRate,
  IgvAffectation,
  PaymentCondition,
  PercRetType,
  PurchaseDoc,
  SscoEntry,
  Taxpayer,
} from '../types';
import { lookupExchangeRateForDate } from '../lib/siscontEngine';
import { buildDuplicateKey } from '../lib/sireParser';
import { lookupIdentityDocument } from '../lib/apiClient';
import {
  createPurchase,
  deletePurchase,
  updatePurchase,
  updatePurchaseRceInclusion,
} from '../lib/firestoreRepo';
import {
  BANK_ENTITIES_TABLE_3,
  COUNTRIES_TABLE_35,
  DETRACTION_CODES,
  DOC_TYPES_COMPRAS,
  IGV_AFFECTATIONS,
  INCOME_TYPES_TABLE_31,
  PAYMENT_CONDITIONS,
  PAYMENT_METHODS_TABLE_1,
  PCGE_PURCHASE_PRESETS,
  PERC_RET_TYPES,
  SERVICE_MODES,
  TREATY_TABLE_25,
} from '../lib/sunatCatalogs';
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

export function PurchasesView({
  taxpayer,
  period,
  purchases,
  sscoEntries,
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
  purchases: PurchaseDoc[];
  sscoEntries: SscoEntry[];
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

  // Campos base
  const [issueDate, setIssueDate] = useState(`${period.slice(0, 4)}-${period.slice(4, 6)}-12`);
  const [dueDate, setDueDate] = useState('');
  const [docType, setDocType] = useState<PurchaseDoc['docType']>('01');
  const [series, setSeries] = useState('F001');
  const [number, setNumber] = useState('');
  const [supplierRuc, setSupplierRuc] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [taxBase, setTaxBase] = useState('0');
  const [nonTaxable, setNonTaxable] = useState('0');
  const [currency, setCurrency] = useState<CurrencyCode>(taxpayer.currency);
  const [exchangeRate, setExchangeRate] = useState('1.000');
  const [status, setStatus] = useState<PurchaseDoc['status']>('1');

  // Auto-sugerir Tipo de Cambio SUNAT (venta para compras) al cambiar moneda/fecha en comprobantes nuevos
  useEffect(() => {
    if (editingId) return;
    if (currency === 'PEN') {
      setExchangeRate('1.000');
      return;
    }
    const found = lookupExchangeRateForDate(exchangeRates, issueDate);
    if (found && found.sellRate > 0) {
      setExchangeRate(found.sellRate.toFixed(3));
    }
  }, [currency, issueDate, exchangeRates, editingId]);

  // Campos para derivación contable, Caja/Bancos, SPOT y percepción/retención
  const [igvAffectation, setIgvAffectation] = useState<IgvAffectation>('GRAVADO');
  const [paymentCondition, setPaymentCondition] = useState<PaymentCondition>('CREDITO');
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('003');
  const [cashBankAccount, setCashBankAccount] = useState('1041');
  const [bankEntityCode, setBankEntityCode] = useState('02');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [expenseAccountCode, setExpenseAccountCode] = useState('6011');
  const [manualAccountTouched, setManualAccountTouched] = useState(false);
  const [manualPayCondTouched, setManualPayCondTouched] = useState(false);
  const [suggestedAccountHint, setSuggestedAccountHint] = useState('');
  const [costCenter, setCostCenter] = useState('');
  const [glosa, setGlosa] = useState('');

  const [hasDetraction, setHasDetraction] = useState(false);
  const [detractionCode, setDetractionCode] = useState('');
  const [detractionAmount, setDetractionAmount] = useState('');
  const [detractionBnAccount, setDetractionBnAccount] = useState('');

  const [hasPerceptionRetention, setHasPerceptionRetention] = useState(false);
  const [percRetType, setPercRetType] = useState<PercRetType>('NINGUNO');
  const [percRetCode, setPercRetCode] = useState('');
  const [percRetAmount, setPercRetAmount] = useState('');

  // Campos Anexo 9 (No Domiciliados)
  const [isNonResident, setIsNonResident] = useState(false);
  const [foreignTaxId, setForeignTaxId] = useState('');
  const [countryCode, setCountryCode] = useState('9249');
  const [foreignAddress, setForeignAddress] = useState('');
  const [treatyApplied, setTreatyApplied] = useState<'S' | 'N'>('N');
  const [treatyCode, setTreatyCode] = useState('00');
  const [exemptionCode, setExemptionCode] = useState('');
  const [incomeType, setIncomeType] = useState('20');
  const [serviceMode, setServiceMode] = useState<'1' | '2' | '3'>('3');
  const [art76Lir, setArt76Lir] = useState<'S' | 'N'>('N');

  const [confirmSscoWarning, setConfirmSscoWarning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sscoBusy, setSscoBusy] = useState(false);
  const [sscoScanResult, setSscoScanResult] = useState<{
    checkedCount: number;
    padronCount: number;
    newlyFlagged: number;
    cleared: number;
    matches: Array<{
      id: string;
      docLabel: string;
      issueDate: string;
      ruc: string;
      supplierName: string;
      resolution: string;
      publicationDate: string;
      igvPen: number;
    }>;
  } | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const sscoMap = useMemo(() => {
    const map = new Map<string, SscoEntry>();
    for (const e of sscoEntries) {
      const cleanRuc = String(e.ruc || '').trim();
      if (cleanRuc) map.set(cleanRuc, e);
    }
    return map;
  }, [sscoEntries]);

  const accountOptions = useMemo(() => {
    const byCode = new Map<string, string>();
    for (const a of accounts) {
      if (a.acceptsMovement && (a.code.startsWith('6') || a.code.startsWith('33') || a.code.startsWith('34'))) {
        byCode.set(a.code, a.name);
      }
    }
    for (const preset of PCGE_PURCHASE_PRESETS) {
      if (!byCode.has(preset.code)) byCode.set(preset.code, preset.name);
    }
    return Array.from(byCode.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [accounts]);

  const resolveAccountName = (code: string, fallback: string) =>
    accounts.find((a) => a.code === code)?.name ||
    PCGE_PURCHASE_PRESETS.find((p) => p.code === code)?.name ||
    fallback;

  function applySupplierHistory(ruc: string) {
    if (editingId || ruc.length !== 11) return;
    const latest = purchases
      .filter((p) => p.supplierRuc === ruc)
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.correlative.localeCompare(a.correlative))[0];
    if (!latest) return;
    if (!manualAccountTouched && latest.expenseAccountCode) {
      setExpenseAccountCode(latest.expenseAccountCode);
      setSuggestedAccountHint(`Sugerida por historial del proveedor (${latest.expenseAccountCode})`);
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

  const matchedSsco =
    !isNonResident && supplierRuc.trim().length === 11 ? sscoMap.get(supplierRuc.trim()) : undefined;

  const periodPurchases = useMemo(
    () => purchases.filter((p) => p.period === period).sort((a, b) => a.correlative.localeCompare(b.correlative)),
    [purchases, period]
  );

  function resetForm() {
    setEditingId(null);
    setIssueDate(`${period.slice(0, 4)}-${period.slice(4, 6)}-12`);
    setDueDate('');
    setDocType('01');
    setSeries('F001');
    setNumber('');
    setSupplierRuc('');
    setSupplierName('');
    setTaxBase('0');
    setNonTaxable('0');
    setCurrency(taxpayer.currency);
    setExchangeRate('1.000');
    setStatus('1');
    setIgvAffectation('GRAVADO');
    setPaymentCondition('CREDITO');
    setPaymentDate('');
    setPaymentMethod('003');
    setCashBankAccount('1041');
    setBankEntityCode('02');
    setBankAccountNumber('');
    setExpenseAccountCode('6011');
    setManualAccountTouched(false);
    setManualPayCondTouched(false);
    setSuggestedAccountHint('');
    setCostCenter('');
    setGlosa('');
    setHasDetraction(false);
    setDetractionCode('');
    setDetractionAmount('');
    setDetractionBnAccount('');
    setHasPerceptionRetention(false);
    setPercRetType('NINGUNO');
    setPercRetCode('');
    setPercRetAmount('');
    setIsNonResident(false);
    setForeignTaxId('');
    setCountryCode('9249');
    setForeignAddress('');
    setTreatyApplied('N');
    setTreatyCode('00');
    setExemptionCode('');
    setIncomeType('20');
    setServiceMode('3');
    setArt76Lir('N');
    setConfirmSscoWarning(false);
  }

  function startEdit(p: PurchaseDoc) {
    setError('');
    setNotice('');
    setEditingId(p.id);
    setIssueDate(p.issueDate);
    setDueDate(p.dueDate || '');
    setDocType(p.docType);
    setSeries(p.series);
    setNumber(p.number);
    setSupplierRuc(p.supplierRuc);
    setSupplierName(p.supplierName);
    setTaxBase(String(p.taxBase));
    setNonTaxable(String(p.nonTaxable));
    setCurrency(p.currency);
    setExchangeRate(String(p.exchangeRate || 1));
    setStatus(p.status);
    setIgvAffectation(p.igvAffectation || (p.igv > 0 ? 'GRAVADO' : 'NO_GRAVADO'));
    setPaymentCondition(p.paymentCondition || 'CREDITO');
    setPaymentDate(p.paymentDate || '');
    setPaymentMethod(p.paymentMethod || '003');
    setCashBankAccount(p.cashBankAccount || '1041');
    setBankEntityCode(p.bankEntityCode || '02');
    setBankAccountNumber(p.bankAccountNumber || '');
    setExpenseAccountCode(p.expenseAccountCode || (p.docType === '14' ? '6361' : '6011'));
    setManualAccountTouched(true);
    setManualPayCondTouched(true);
    setSuggestedAccountHint('');
    setCostCenter(p.costCenter || '');
    setGlosa(p.glosa || '');
    setHasDetraction(Boolean(p.hasDetraction));
    setDetractionCode(p.detractionCode || '');
    setDetractionAmount(p.detractionAmount ? String(p.detractionAmount) : '');
    setDetractionBnAccount(p.detractionBnAccount || '');
    setHasPerceptionRetention(Boolean(p.hasPerceptionRetention));
    setPercRetType(p.percRetType || 'NINGUNO');
    setPercRetCode(p.percRetCode || '');
    setPercRetAmount(p.percRetAmount ? String(p.percRetAmount) : '');
    setIsNonResident(Boolean(p.isNonResident));
    setForeignTaxId(p.foreignTaxId || '');
    setCountryCode(p.countryCode || '9249');
    setForeignAddress(p.foreignAddress || '');
    setTreatyApplied(p.treatyApplied || 'N');
    setTreatyCode(p.treatyCode || '00');
    setExemptionCode(p.exemptionCode || '');
    setIncomeType(p.incomeType || '20');
    setServiceMode(p.serviceMode || '3');
    setArt76Lir(p.art76Lir || 'N');
    setConfirmSscoWarning(Boolean(p.sscoFlagged));
    setShowForm(true);
    setShowExtraFields(true);
  }

  // Abre automáticamente la compra en edición cuando se navega desde un bloqueante del chequeo de suficiencia
  useEffect(() => {
    if (!focusDocId) return;
    const found = purchases.find((p) => p.id === focusDocId);
    if (found) {
      startEdit(found);
      setNotice(`Editando compra ${found.series}-${found.number} para completar campos exigidos por SUNAT.`);
    }
    onClearFocus?.();
  }, [focusDocId, purchases]);

  const totals = useMemo(
    () =>
      periodPurchases.reduce(
        (acc, p) => ({
          creditIgv: acc.creditIgv + (p.creditFiscalValid && p.includedInRce ? p.igv : 0),
          total: acc.total + (p.includedInRce ? p.total : 0),
          sscoCount: acc.sscoCount + (p.sscoFlagged ? 1 : 0),
        }),
        { creditIgv: 0, total: 0, sscoCount: 0 }
      ),
    [periodPurchases]
  );

  const parsedBase = Number(taxBase) || 0;
  const parsedNonTax = Number(nonTaxable) || 0;
  const calcIgv = igvAffectation === 'GRAVADO' ? Number((parsedBase * 0.18).toFixed(2)) : 0;
  const calcTotal = Number((parsedBase + calcIgv + parsedNonTax).toFixed(2));
  const parsedTc = Number(exchangeRate) || 1;

  const previewLines = useMemo<JournalPreviewLine[]>(() => {
    const tc = currency === 'PEN' ? 1 : parsedTc > 0 ? parsedTc : 1;
    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const basePen = round2((parsedBase + parsedNonTax) * tc);
    const igvPen = round2(calcIgv * tc);
    const hasCredit = !matchedSsco && igvAffectation === 'GRAVADO';
    const isCreditNote = docType === '07';

    if (isNonResident) {
      const ndAcc = expenseAccountCode.trim() || '6323';
      const lines: JournalPreviewLine[] = [];
      if (basePen > 0) {
        lines.push({ accountCode: ndAcc, accountName: resolveAccountName(ndAcc, 'Servicios no domiciliados'), debit: basePen, credit: 0 });
        lines.push({ accountCode: '4699', accountName: resolveAccountName('4699', 'Otras cuentas por pagar diversas'), debit: 0, credit: basePen });
      }
      if (igvPen > 0) {
        lines.push({ accountCode: '1673', accountName: resolveAccountName('1673', 'IGV por acreditar - No dom.'), debit: igvPen, credit: 0 });
        lines.push({ accountCode: '40111', accountName: resolveAccountName('40111', 'IGV - Utilización servicios'), debit: 0, credit: igvPen });
      }
      return lines;
    }

    const expPen = hasCredit ? basePen : round2(basePen + igvPen);
    const credIgvPen = hasCredit ? igvPen : 0;
    const totalPen = round2(expPen + credIgvPen);
    if (totalPen <= 0) return [];

    const expAcc = expenseAccountCode.trim() || (docType === '14' ? '6361' : '6011');
    const isContado = paymentCondition === 'CONTADO';
    const isCash = paymentMethod === '008' || paymentMethod === '009';
    const payAcc = isContado ? cashBankAccount.trim() || (isCash ? '1011' : '1041') : '4212';
    const detPen = hasDetraction && (Number(detractionAmount) || 0) > 0
      ? Math.min(round2(Number(detractionAmount) || 0), totalPen)
      : 0;
    const netPayPen = round2(totalPen - detPen);

    const lines: JournalPreviewLine[] = [
      {
        accountCode: expAcc,
        accountName: resolveAccountName(expAcc, 'Gasto / Compra'),
        debit: isCreditNote ? 0 : expPen,
        credit: isCreditNote ? expPen : 0,
        note: !hasCredit && igvPen > 0 ? 'incl. IGV sin CF' : undefined,
      },
    ];
    if (credIgvPen > 0) {
      lines.push({
        accountCode: '1673',
        accountName: resolveAccountName('1673', 'IGV por acreditar en compras'),
        debit: isCreditNote ? 0 : credIgvPen,
        credit: isCreditNote ? credIgvPen : 0,
      });
    }
    if (netPayPen > 0) {
      lines.push({
        accountCode: payAcc,
        accountName: resolveAccountName(payAcc, isContado ? (isCash ? 'Caja' : 'Bancos') : 'Facturas por pagar'),
        debit: isCreditNote ? netPayPen : 0,
        credit: isCreditNote ? 0 : netPayPen,
        note: detPen > 0 ? 'neto sin detracción' : undefined,
      });
    }
    if (detPen > 0) {
      lines.push({
        accountCode: '4212',
        accountName: resolveAccountName('4212', 'Detracción SPOT (BN)'),
        debit: isCreditNote ? detPen : 0,
        credit: isCreditNote ? 0 : detPen,
        note: detractionCode ? `SPOT ${detractionCode}` : 'SPOT',
      });
    }
    return lines;
  }, [
    currency,
    parsedTc,
    parsedBase,
    parsedNonTax,
    calcIgv,
    matchedSsco,
    igvAffectation,
    docType,
    isNonResident,
    expenseAccountCode,
    paymentCondition,
    paymentMethod,
    cashBankAccount,
    hasDetraction,
    detractionAmount,
    detractionCode,
    accounts,
  ]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!isNonResident && !isValidRuc(supplierRuc)) {
      setError('El RUC del proveedor no supera la validación Módulo 11 de SUNAT.');
      return;
    }

    if (currency !== 'PEN' && (parsedTc <= 0 || parsedTc === 1)) {
      setError(`Para moneda extranjera (${currency}) debes ingresar un tipo de cambio válido distinto de 1.000.`);
      return;
    }

    if (hasDetraction && (!detractionCode.trim() || (Number(detractionAmount) || 0) <= 0)) {
      setError('Indicaste detracción SPOT: completa el código SPOT y un monto mayor a 0.');
      return;
    }

    if (hasPerceptionRetention && (percRetType === 'NINGUNO' || (Number(percRetAmount) || 0) <= 0)) {
      setError('Indicaste percepción/retención: elige el tipo e ingresa un monto mayor a 0.');
      return;
    }

    if (isNonResident) {
      if (!foreignTaxId.trim() || !foreignAddress.trim() || countryCode.length !== 4) {
        setError('Compra no domiciliado (Anexo 9): completa ID fiscal extranjero, país (4 dígitos) y domicilio.');
        return;
      }
    }

    if (matchedSsco?.actionPolicy === 'BLOQUEAR') {
      setError(
        `Registro bloqueado: el proveedor ${matchedSsco.ruc} (${matchedSsco.businessName}) figura en el Padrón SSCO (Res. ${matchedSsco.resolutionNumber}, El Peruano ${matchedSsco.publicationDate}). Política configurada: BLOQUEAR.`
      );
      return;
    }

    if (matchedSsco?.actionPolicy === 'ADVERTIR' && !confirmSscoWarning) {
      setError('Confirma la casilla para registrar este comprobante como "No válido para crédito fiscal".');
      return;
    }

    const resolvedSupplierRuc = isNonResident
      ? foreignTaxId.trim() || supplierRuc.trim() || 'EXTRANJERO'
      : supplierRuc.trim();
    const dupKey = buildDuplicateKey(resolvedSupplierRuc, docType, series, number);
    const duplicate = purchases.find(
      (p) =>
        p.id !== editingId &&
        buildDuplicateKey(p.supplierRuc, p.docType, p.series, p.number) === dupKey
    );
    if (duplicate) {
      setError(
        `Comprobante duplicado: ya registraste ${duplicate.docType} ${duplicate.series}-${duplicate.number} del proveedor ${duplicate.supplierName} (${duplicate.supplierRuc}) en el período ${duplicate.period}.`
      );
      return;
    }

    const payload: Omit<PurchaseDoc, 'id' | 'ownerId' | 'createdAt'> = {
      period,
      correlative:
        editingId
          ? purchases.find((x) => x.id === editingId)?.correlative || `C-${period}-0001`
          : `C-${period}-${String(periodPurchases.length + 1).padStart(4, '0')}`,
      issueDate,
      ...(dueDate ? { dueDate } : {}),
      docType,
      series: series.trim().toUpperCase(),
      number: number.trim(),
      supplierDocType: isNonResident ? '0' : '6',
      supplierRuc: isNonResident ? (foreignTaxId.trim() || supplierRuc.trim() || 'EXTRANJERO') : supplierRuc.trim(),
      supplierName: supplierName.trim(),
      taxBase: parsedBase,
      igv: calcIgv,
      nonTaxable: parsedNonTax,
      total: calcTotal,
      currency,
      exchangeRate: currency === 'PEN' ? 1 : parsedTc,
      status,
      sscoFlagged: Boolean(matchedSsco),
      creditFiscalValid: !matchedSsco && igvAffectation === 'GRAVADO',
      ...(matchedSsco
        ? { sscoNote: `SSCO Res. ${matchedSsco.resolutionNumber} (${matchedSsco.publicationDate})` }
        : {}),
      includedInRce: true,
      // Campos de derivación (Tarea 1)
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
      hasDetraction,
      ...(hasDetraction
        ? {
            detractionCode: detractionCode.trim(),
            detractionAmount: Number(detractionAmount) || 0,
            ...(detractionBnAccount.trim() ? { detractionBnAccount: detractionBnAccount.trim() } : {}),
          }
        : {}),
      hasPerceptionRetention,
      ...(hasPerceptionRetention
        ? {
            percRetType,
            ...(percRetCode.trim() ? { percRetCode: percRetCode.trim() } : {}),
            percRetAmount: Number(percRetAmount) || 0,
          }
        : {}),
      ...(costCenter.trim() ? { costCenter: costCenter.trim() } : {}),
      ...(expenseAccountCode.trim() ? { expenseAccountCode: expenseAccountCode.trim() } : {}),
      ...(glosa.trim() ? { glosa: glosa.trim() } : {}),
      isNonResident,
      ...(isNonResident
        ? {
            foreignTaxId: foreignTaxId.trim(),
            countryCode,
            foreignAddress: foreignAddress.trim(),
            treatyApplied,
            treatyCode,
            ...(exemptionCode.trim() ? { exemptionCode: exemptionCode.trim() } : {}),
            incomeType,
            serviceMode,
            art76Lir,
          }
        : {}),
    };

    setBusy(true);
    try {
      if (editingId) {
        await updatePurchase(taxpayer.id, editingId, payload);
        setNotice(`Compra ${payload.series}-${payload.number} actualizada correctamente.`);
      } else {
        await createPurchase(taxpayer.id, payload);
        setNotice(`Compra ${payload.series}-${payload.number} registrada correctamente.`);
      }
      await onRefresh();
      resetForm();
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la compra.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLookupSupplier() {
    setError('');
    setNotice('');
    if (!isValidRuc(supplierRuc)) {
      setError('Ingresa un RUC válido de 11 dígitos antes de consultar.');
      return;
    }
    setLookupBusy(true);
    try {
      const res = await lookupIdentityDocument('ruc', supplierRuc);
      if (!res.ok) setError(res.error || 'No se pudo consultar el RUC.');
      else {
        setSupplierName(res.displayName || supplierName);
        setNotice(`SUNAT: ${res.displayName}${res.estado ? ` · ${res.estado}` : ''}`);
      }
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleImportRows(rows: Array<Record<string, string>>) {
    let imported = 0;
    let skipped = 0;
    let sscoFlaggedCount = 0;
    let seq = periodPurchases.length;
    const validDocs = new Set(['01', '03', '07', '08', '12', '14']);
    const validAfec = new Set(['GRAVADO', 'EXONERADO', 'INAFECTO', 'EXPORTACION', 'NO_GRAVADO']);
    const existingKeys = new Set(
      purchases.map((p) => buildDuplicateKey(p.supplierRuc, p.docType, p.series, p.number))
    );
    for (const r of rows) {
      const fDate = normalizeImportedDate(r.fecha_emision);
      const ser = (r.serie || '').trim().toUpperCase();
      const num = (r.numero || '').trim();
      const rucVal = (r.ruc_proveedor || '').trim();
      const nameVal = (r.razon_social_proveedor || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fDate) || !ser || !num || !/^[0-9]{11}$/.test(rucVal) || !nameVal) {
        skipped++;
        continue;
      }
      const dType = (r.tipo_comprobante || '01').padStart(2, '0').slice(0, 2);
      const dupKey = buildDuplicateKey(rucVal, dType, ser, num);
      if (existingKeys.has(dupKey)) {
        skipped++;
        continue;
      }
      const ssco = sscoMap.get(rucVal);
      if (ssco?.actionPolicy === 'BLOQUEAR') {
        skipped++;
        sscoFlaggedCount++;
        continue;
      }
      existingKeys.add(dupKey);
      seq++;
      const afecRaw = (r.afectacion_igv || 'GRAVADO').toUpperCase();
      const afec = (validAfec.has(afecRaw) ? afecRaw : 'GRAVADO') as IgvAffectation;
      const base = toNumber(r.base_imponible, 0);
      const nonTax = toNumber(r.no_gravado, 0);
      const igvVal = afec === 'GRAVADO' ? Number((base * 0.18).toFixed(2)) : 0;
      const totalVal = Number((base + igvVal + nonTax).toFixed(2));
      const st = (r.estado || '1').slice(0, 1);
      const payCond = (r.condicion_pago || 'CREDITO').toUpperCase() === 'CONTADO' ? 'CONTADO' : 'CREDITO';
      const detCode = (r.codigo_detraccion || '').trim();
      const detAmt = toNumber(r.monto_detraccion, 0);
      if (ssco) sscoFlaggedCount++;
      await createPurchase(taxpayer.id, {
        period,
        correlative: `C-${period}-${String(seq).padStart(4, '0')}`,
        issueDate: fDate,
        docType: (validDocs.has(dType) ? dType : '01') as PurchaseDoc['docType'],
        series: ser,
        number: num,
        supplierDocType: '6',
        supplierRuc: rucVal,
        supplierName: nameVal.slice(0, 150),
        taxBase: base,
        igv: igvVal,
        nonTaxable: nonTax,
        total: totalVal,
        currency: (r.moneda || 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN',
        exchangeRate: toNumber(r.tipo_cambio, 1) || 1,
        status: (['0', '1', '6', '7', '8', '9'].includes(st) ? st : '1') as PurchaseDoc['status'],
        sscoFlagged: Boolean(ssco),
        creditFiscalValid: !ssco && afec === 'GRAVADO',
        ...(ssco ? { sscoNote: `SSCO Res. ${ssco.resolutionNumber} (${ssco.publicationDate})` } : {}),
        includedInRce: true,
        igvAffectation: afec,
        paymentCondition: payCond,
        ...(r.medio_pago_t1 ? { paymentMethod: r.medio_pago_t1.trim().slice(0, 3) } : {}),
        ...(r.cuenta_caja_banco ? { cashBankAccount: r.cuenta_caja_banco.trim().slice(0, 12) } : {}),
        ...(r.cuenta_gasto_pcge ? { expenseAccountCode: r.cuenta_gasto_pcge.trim().slice(0, 12) } : {}),
        ...(detCode && detAmt > 0 ? { hasDetraction: true, detractionCode: detCode, detractionAmount: detAmt } : {}),
        ...(r.glosa ? { glosa: r.glosa.trim().slice(0, 200) } : {}),
      });
      imported++;
    }
    await onRefresh();
    return {
      imported,
      skipped,
      note:
        sscoFlaggedCount > 0
          ? `IGV calculado automáticamente · ${sscoFlaggedCount} alerta(s) SSCO detectadas.`
          : 'IGV (18%) y Total calculados automáticamente.',
    };
  }

  async function handleCrossCheckSsco() {
    setError('');
    setNotice('');
    setSscoScanResult(null);

    if (sscoEntries.length === 0) {
      setError(
        'Aún no tienes registros descargados en el Padrón SSCO. Ve a la sección "Padrón SSCO" y descárgalo desde SUNAT antes de cruzar tus compras.'
      );
      return;
    }
    if (periodPurchases.length === 0) {
      setNotice(`No hay compras registradas en el período ${period} para cruzar contra el Padrón SSCO.`);
      return;
    }

    setSscoBusy(true);
    try {
      const updates: Array<() => Promise<void>> = [];
      const matches: Array<{
        id: string;
        docLabel: string;
        issueDate: string;
        ruc: string;
        supplierName: string;
        resolution: string;
        publicationDate: string;
        igvPen: number;
      }> = [];
      let newlyFlagged = 0;
      let cleared = 0;

      for (const p of periodPurchases) {
        const ruc = String(p.supplierRuc || '').trim();
        const entry = ruc ? sscoMap.get(ruc) : undefined;
        if (entry) {
          const note = `SSCO Res. ${entry.resolutionNumber} (${entry.publicationDate})`.slice(0, 240);
          const igvPen = p.currency === 'PEN' ? p.igv : Number((p.igv * (p.exchangeRate || 1)).toFixed(2));
          matches.push({
            id: p.id,
            docLabel: `${p.docType} · ${p.series}-${p.number}`,
            issueDate: p.issueDate,
            ruc,
            supplierName: p.supplierName,
            resolution: entry.resolutionNumber,
            publicationDate: entry.publicationDate,
            igvPen,
          });
          if (!p.sscoFlagged || p.creditFiscalValid || p.sscoNote !== note) {
            if (!p.sscoFlagged) newlyFlagged++;
            updates.push(() =>
              updatePurchase(taxpayer.id, p.id, {
                sscoFlagged: true,
                creditFiscalValid: false,
                sscoNote: note,
              })
            );
          }
        } else if (p.sscoFlagged) {
          cleared++;
          const restoredValid = (p.igvAffectation ?? 'GRAVADO') === 'GRAVADO';
          updates.push(() =>
            updatePurchase(taxpayer.id, p.id, {
              sscoFlagged: false,
              creditFiscalValid: restoredValid,
              sscoNote: '',
            })
          );
        }
      }

      const chunkSize = 10;
      for (let i = 0; i < updates.length; i += chunkSize) {
        await Promise.all(updates.slice(i, i + chunkSize).map((fn) => fn()));
      }
      if (updates.length > 0) {
        await onRefresh();
      }

      setSscoScanResult({
        checkedCount: periodPurchases.length,
        padronCount: sscoEntries.length,
        newlyFlagged,
        cleared,
        matches,
      });

      if (matches.length === 0) {
        setNotice(
          `Cruce completado: ninguna de las ${periodPurchases.length} compra(s) del período ${period} figura en los ${sscoEntries.length} registros del Padrón SSCO.${
            cleared > 0 ? ` Se regularizaron ${cleared} alerta(s) previa(s).` : ''
          }`
        );
      } else {
        setNotice(
          `Cruce completado: se detectaron ${matches.length} compra(s) en el Padrón SSCO (${newlyFlagged} nueva(s) marcada(s) sin crédito fiscal${
            cleared > 0 ? `, ${cleared} regularizada(s)` : ''
          }).`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar el cruce contra el Padrón SSCO.');
    } finally {
      setSscoBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Registro de Compras"
        description={
          inSire
            ? `Modo SIRE activo · RCE (080400) para período ${period}. Incluye campos para derivar Diario, Mayor, Caja/Bancos y Anexo 9.`
            : `Modo PLE histórico · Formato 8.1 (080100) para período ${period}. Incluye campos para derivación integral de libros.`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isPeriodLocked || sscoBusy || periodPurchases.length === 0}
              onClick={handleCrossCheckSsco}
              className={btnSecondary}
              title={
                sscoEntries.length > 0
                  ? `Cruzar las compras del período contra ${sscoEntries.length} RUC del Padrón SSCO`
                  : 'Descarga primero el Padrón SSCO desde la sección Padrón SSCO'
              }
            >
              {sscoBusy ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              {sscoBusy ? 'Cruzando...' : 'Cruzar vs Padrón SSCO'}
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
              Registrar compra
            </button>
          </div>
        }
      />

      {isPeriodLocked && (
        <div className="mb-4">
          <StatusNotice tone="warning" title="Período cerrado">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              El período {period} está bloqueado desde Hoja de Trabajo. Reábrelo para registrar o modificar compras.
            </span>
          </StatusNotice>
        </div>
      )}

      {!isPeriodLocked && (
        <div className="mb-5">
          <BookImportToolbar bookId="purchases" onImportRows={handleImportRows} />
        </div>
      )}

      {error && <div className="mb-4"><StatusNotice tone="error" title="Control tributario">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">IGV crédito fiscal válido</div>
          <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-emerald-700">
            {formatMoneyDisplay(totals.creditIgv, taxpayer.currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Total compras incluidas en RCE</div>
          <div className="mt-1 font-mono tabular-nums text-xl font-semibold text-[#0F172A]">
            {formatMoneyDisplay(totals.total, taxpayer.currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Alertas SSCO en el período</div>
          <div className={`mt-1 font-mono tabular-nums text-xl font-semibold ${totals.sscoCount > 0 ? 'text-red-700' : 'text-[#0F172A]'}`}>
            {totals.sscoCount}
          </div>
        </div>
      </div>

      {sscoScanResult && (
        <div
          className={`mb-6 rounded-lg border p-4 ${
            sscoScanResult.matches.length > 0
              ? 'bg-red-50/70 border-red-200'
              : 'bg-emerald-50/70 border-emerald-200'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div
                className={`text-sm font-semibold flex items-center gap-2 ${
                  sscoScanResult.matches.length > 0 ? 'text-red-800' : 'text-emerald-800'
                }`}
              >
                {sscoScanResult.matches.length > 0 ? (
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                ) : (
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                )}
                {sscoScanResult.matches.length > 0
                  ? `${sscoScanResult.matches.length} comprobante(s) con proveedor en Padrón SSCO`
                  : 'Sin proveedores en Padrón SSCO'}
              </div>
              <div className="mt-0.5 text-xs text-[#475569]">
                Revisadas {sscoScanResult.checkedCount} compra(s) del período {period} vs {sscoScanResult.padronCount} RUC del Padrón SSCO
                {sscoScanResult.newlyFlagged > 0 && ` · ${sscoScanResult.newlyFlagged} nueva(s) alerta(s)`}
                {sscoScanResult.cleared > 0 && ` · ${sscoScanResult.cleared} regularizada(s)`}
                {sscoScanResult.matches.length > 0 && (
                  <>
                    {' · IGV observado: '}
                    <span className="font-mono font-semibold text-red-800">
                      {formatMoneyDisplay(
                        sscoScanResult.matches.reduce((s, m) => s + m.igvPen, 0),
                        'PEN'
                      )}
                    </span>
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSscoScanResult(null)}
              className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              aria-label="Cerrar resultado de cruce SSCO"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {sscoScanResult.matches.length > 0 && (
            <div className="mt-3 overflow-x-auto bg-white border border-red-100 rounded-md">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-red-100 text-left text-[#64748B]">
                    <th className="py-2 px-3">Comprobante</th>
                    <th className="py-2 px-3">Proveedor (RUC)</th>
                    <th className="py-2 px-3">Resolución SSCO</th>
                    <th className="py-2 px-3 text-right">IGV observado (PEN)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-red-50">
                  {sscoScanResult.matches.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 px-3 font-mono whitespace-nowrap text-[#0F172A]">
                        {m.docLabel} <span className="text-[#64748B]">({m.issueDate})</span>
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-medium text-[#0F172A]">{m.supplierName}</span>
                        <span className="ml-2 font-mono text-[#64748B]">{m.ruc}</span>
                      </td>
                      <td className="py-2 px-3 font-mono text-red-800 whitespace-nowrap">
                        {m.resolution} ({m.publicationDate})
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right text-red-800 font-medium whitespace-nowrap">
                        {m.igvPen.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              {editingId ? 'Editar comprobante de compra' : 'Nuevo comprobante de compra'}
            </h2>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={isNonResident}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setIsNonResident(checked);
                  if (checked) {
                    setShowExtraFields(true);
                    setIgvAffectation('NO_GRAVADO');
                    if (expenseAccountCode === '6011') setExpenseAccountCode('6323');
                  }
                }}
              />
              Proveedor No Domiciliado (Anexo 9)
            </label>
          </div>

          {matchedSsco && (
            <StatusNotice
              tone={matchedSsco.actionPolicy === 'BLOQUEAR' ? 'error' : 'warning'}
              title={
                matchedSsco.actionPolicy === 'BLOQUEAR'
                  ? 'Proveedor en Padrón SSCO — Registro bloqueado'
                  : 'Proveedor en Padrón SSCO — Sin crédito fiscal'
              }
            >
              El RUC <span className="font-mono font-semibold">{matchedSsco.ruc}</span> ({matchedSsco.businessName}) figura publicado en El Peruano el {matchedSsco.publicationDate} ({matchedSsco.resolutionNumber}).
            </StatusNotice>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Field label="Fecha emisión" required>
              <input type="date" className={inputClass} value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
            </Field>
            <Field label="Tipo comprobante" required>
              <select
                className={inputClass}
                value={docType}
                onChange={(e) => {
                  const v = e.target.value as PurchaseDoc['docType'];
                  setDocType(v);
                  if (!editingId && !manualAccountTouched && !suggestedAccountHint) {
                    setExpenseAccountCode(v === '14' ? '6361' : isNonResident ? '6323' : '6011');
                  }
                }}
              >
                {DOC_TYPES_COMPRAS.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
              </select>
            </Field>
            <Field label="Serie" required>
              <input className={`${inputClass} font-mono uppercase`} value={series} onChange={(e) => setSeries(e.target.value)} required />
            </Field>
            <Field label="Número" required>
              <input className={`${inputClass} font-mono tabular-nums`} value={number} onChange={(e) => setNumber(e.target.value)} required />
            </Field>

            {!isNonResident ? (
              <Field label="RUC proveedor" required hint={`Consulta en ${sscoEntries.length} registros SSCO`}>
                <div className="flex gap-2">
                  <input
                    className={`${inputClass} font-mono tabular-nums`}
                    value={supplierRuc}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 11);
                      setSupplierRuc(val);
                      const found = sscoMap.get(val);
                      if (found && !supplierName) setSupplierName(found.businessName);
                      if (val.length === 11) applySupplierHistory(val);
                    }}
                    placeholder="20500000001"
                    required
                  />
                  <button
                    type="button"
                    onClick={handleLookupSupplier}
                    disabled={lookupBusy}
                    className={btnSecondary}
                    title="Consultar RUC proveedor en api.json.pe"
                  >
                    <Search className="w-3.5 h-3.5" />
                  </button>
                </div>
              </Field>
            ) : (
              <Field label="Tax ID / ID fiscal extranjero" required>
                <input
                  className={`${inputClass} font-mono`}
                  value={foreignTaxId}
                  onChange={(e) => setForeignTaxId(e.target.value)}
                  placeholder="US-91-1646860"
                  required
                />
              </Field>
            )}

            <Field label="Razón social proveedor" required>
              <input className={inputClass} value={supplierName} onChange={(e) => setSupplierName(e.target.value)} required />
            </Field>
            <Field label="Afectación IGV">
              <select className={inputClass} value={igvAffectation} onChange={(e) => setIgvAffectation(e.target.value as IgvAffectation)}>
                {IGV_AFFECTATIONS.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
              </select>
            </Field>
            <Field label="Base imponible / valor" required>
              <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={taxBase} onChange={(e) => setTaxBase(e.target.value)} required />
            </Field>
            <Field label="Valor no gravado">
              <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={nonTaxable} onChange={(e) => setNonTaxable(e.target.value)} />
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
            <Field label="Estado operación SUNAT">
              <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as PurchaseDoc['status'])}>
                <option value="1">1 · Período corriente</option>
                <option value="6">6 · Período anterior (≤ 12 meses)</option>
                <option value="7">7 · Período anterior (sin crédito fiscal)</option>
                <option value="8">8 · Período anterior omitido</option>
                <option value="9">9 · Período anterior modificado</option>
                <option value="0">0 · Sin efecto / No domiciliado</option>
              </select>
            </Field>

            <Field
              label="Cuenta contable PCGE (Diario)"
              required
              hint={
                suggestedAccountHint ||
                (expenseAccountCode
                  ? resolveAccountName(expenseAccountCode, 'Cuenta personalizada PCGE')
                  : 'Ej. 6011 mercaderías, 6361 luz, 3361 equipo')
              }
            >
              <input
                list="pcge-compras-list"
                className={`${inputClass} font-mono`}
                value={expenseAccountCode}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, '').slice(0, 12);
                  setExpenseAccountCode(val);
                  setManualAccountTouched(true);
                  setSuggestedAccountHint('');
                }}
                placeholder="6011"
                required
              />
              <datalist id="pcge-compras-list">
                {accountOptions.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name}
                  </option>
                ))}
              </datalist>
            </Field>

            <Field label="Condición de pago">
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

          <button
            type="button"
            onClick={() => setShowExtraFields((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#144587] hover:underline cursor-pointer"
          >
            {showExtraFields ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            Opciones avanzadas (vencimiento, centro de costo, glosa, SPOT, Anexo 9)
          </button>

          {showExtraFields && (
            <div className="space-y-4 pt-3 border-t border-[#E2E6EC]">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <Field label="Fecha vencimiento">
                  <input type="date" className={inputClass} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                </Field>
                <Field label="Centro de costo">
                  <input
                    list="purchases-cc-list"
                    className={inputClass}
                    value={costCenter}
                    onChange={(e) => setCostCenter(e.target.value)}
                    placeholder="ADMIN / VENTAS"
                  />
                  <datalist id="purchases-cc-list">
                    {costCenters.filter((cc) => cc.active).map((cc) => (
                      <option key={cc.id} value={cc.code}>{cc.name}</option>
                    ))}
                  </datalist>
                </Field>

                {paymentCondition === 'CONTADO' && (
                  <>
                    <Field label="Fecha de pago">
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
                          <input className={`${inputClass} font-mono`} value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} placeholder="191-1234567-0-99" />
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

              {/* Detracción SPOT y Percepción / Retención */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-[#F1F5F9]">
                <div className="space-y-3">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A] cursor-pointer">
                    <input type="checkbox" checked={hasDetraction} onChange={(e) => setHasDetraction(e.target.checked)} />
                    Sujeto a detracción SPOT (D.L. 940)
                  </label>
                  {hasDetraction && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <Field label="Código SPOT" required>
                        <select className={inputClass} value={detractionCode} onChange={(e) => setDetractionCode(e.target.value)}>
                          <option value="">Elegir...</option>
                          {DETRACTION_CODES.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                        </select>
                      </Field>
                      <Field label="Monto S/" required>
                        <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={detractionAmount} onChange={(e) => setDetractionAmount(e.target.value)} />
                      </Field>
                      <Field label="Cuenta BN">
                        <input className={`${inputClass} font-mono`} value={detractionBnAccount} onChange={(e) => setDetractionBnAccount(e.target.value)} placeholder="00-000-000000" />
                      </Field>
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A] cursor-pointer">
                    <input type="checkbox" checked={hasPerceptionRetention} onChange={(e) => setHasPerceptionRetention(e.target.checked)} />
                    Aplica percepción o retención IGV
                  </label>
                  {hasPerceptionRetention && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <Field label="Tipo" required>
                        <select className={inputClass} value={percRetType} onChange={(e) => setPercRetType(e.target.value as PercRetType)}>
                          {PERC_RET_TYPES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                        </select>
                      </Field>
                      <Field label="Código">
                        <input className={`${inputClass} font-mono`} value={percRetCode} onChange={(e) => setPercRetCode(e.target.value)} />
                      </Field>
                      <Field label="Monto S/" required>
                        <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={percRetAmount} onChange={(e) => setPercRetAmount(e.target.value)} />
                      </Field>
                    </div>
                  )}
                </div>
              </div>

              {/* Anexo 9 No Domiciliados */}
              {isNonResident && (
                <div className="pt-3 border-t border-[#F1F5F9] space-y-3">
                  <div className="text-xs font-semibold text-[#0F172A]">
                    Campos obligatorios Anexo 9 — Compras No Domiciliados (R.S. 040-2022/SUNAT)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <Field label="País residencia (Tabla 35)" required>
                      <select className={inputClass} value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                        {COUNTRIES_TABLE_35.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Domicilio extranjero" required>
                      <input className={inputClass} value={foreignAddress} onChange={(e) => setForeignAddress(e.target.value)} placeholder="Seattle, WA, USA" />
                    </Field>
                    <Field label="Convenio doble imposición" required>
                      <select className={inputClass} value={treatyApplied} onChange={(e) => setTreatyApplied(e.target.value as 'S' | 'N')}>
                        <option value="N">N · No aplica</option>
                        <option value="S">S · Sí aplica CDI</option>
                      </select>
                    </Field>
                    <Field label="Tabla 25 (CDI)">
                      <select className={inputClass} value={treatyCode} onChange={(e) => setTreatyCode(e.target.value)} disabled={treatyApplied === 'N'}>
                        {TREATY_TABLE_25.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Tipo de renta (Tabla 31)" required>
                      <select className={inputClass} value={incomeType} onChange={(e) => setIncomeType(e.target.value)}>
                        {INCOME_TYPES_TABLE_31.map((i) => <option key={i.code} value={i.code}>{i.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Modalidad de servicio" required>
                      <select className={inputClass} value={serviceMode} onChange={(e) => setServiceMode(e.target.value as '1' | '2' | '3')}>
                        {SERVICE_MODES.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Aplicación Art. 76 LIR" required>
                      <select className={inputClass} value={art76Lir} onChange={(e) => setArt76Lir(e.target.value as 'S' | 'N')}>
                        <option value="N">N · No aplica</option>
                        <option value="S">S · Sí aplica retención</option>
                      </select>
                    </Field>
                    <Field label="Código exoneración">
                      <input className={`${inputClass} font-mono`} value={exemptionCode} onChange={(e) => setExemptionCode(e.target.value)} />
                    </Field>
                  </div>
                </div>
              )}
            </div>
          )}

          {matchedSsco?.actionPolicy === 'ADVERTIR' && (
            <label className="flex items-center gap-2 text-sm text-amber-900">
              <input
                type="checkbox"
                checked={confirmSscoWarning}
                onChange={(e) => setConfirmSscoWarning(e.target.checked)}
              />
              Entiendo que este comprobante se registrará como no válido para crédito fiscal del IGV.
            </label>
          )}

          <div className="text-xs text-[#64748B] font-mono tabular-nums">
            IGV: {formatMoneyDisplay(calcIgv, currency)} · Total: {formatMoneyDisplay(calcTotal, currency)}
            {currency !== 'PEN' && parsedTc > 0 && ` · Equivalente PEN: S/ ${(calcTotal * parsedTc).toFixed(2)}`}
          </div>

          <JournalPreviewBox lines={previewLines} />

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy || matchedSsco?.actionPolicy === 'BLOQUEAR'}
              className={btnPrimary}
            >
              {editingId ? 'Actualizar compra' : 'Guardar compra'}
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

      {periodPurchases.length === 0 ? (
        <EmptyState
          title="Sin compras registradas en este período"
          description={`Registra comprobantes de compra del período ${period}. Cada RUC se verifica automáticamente contra tu padrón SSCO local.`}
          action={<button type="button" onClick={() => setShowForm(true)} className={btnPrimary}>Registrar primera compra</button>}
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-4">Correlativo</th>
                <th className="py-3 px-4">Comprobante</th>
                <th className="py-3 px-4">Proveedor</th>
                <th className="py-3 px-4 text-right">Base</th>
                <th className="py-3 px-4 text-right">IGV</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4">Control</th>
                <th className="py-3 px-4">RCE</th>
                <th className="py-3 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {periodPurchases.map((p) => {
                const flags = [
                  p.isNonResident ? 'ND' : null,
                  p.hasDetraction ? 'SPOT' : null,
                  p.paymentCondition === 'CONTADO' ? 'CONT' : null,
                ].filter(Boolean);
                return (
                  <tr key={p.id} className={p.sscoFlagged ? 'bg-red-50/40' : 'hover:bg-[#F8FAFC]'}>
                    <td className="py-2.5 px-4 font-mono text-xs text-[#64748B] whitespace-nowrap">{p.correlative}</td>
                    <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap text-[#0F172A]">
                      <div>{p.docType} · {p.series}-{p.number}</div>
                      <div className="text-[#64748B]">{p.issueDate}</div>
                    </td>
                    <td className="py-2.5 px-4 min-w-[200px]">
                      <div className="text-[#0F172A] font-medium truncate max-w-[240px]">{p.supplierName}</div>
                      <div className="font-mono text-xs text-[#64748B]">
                        {p.supplierRuc}
                        {` · Cta ${p.expenseAccountCode || (p.isNonResident ? '6323' : p.docType === '14' ? '6361' : '6011')}`}
                        {flags.length > 0 && ` · ${flags.join(' · ')}`}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">{p.taxBase.toFixed(2)}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">{p.igv.toFixed(2)}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right font-medium whitespace-nowrap">{p.currency} {p.total.toFixed(2)}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap text-xs">
                      {p.sscoFlagged ? (
                        <span
                          className="inline-flex items-center gap-1 text-red-700 font-medium"
                          title={p.sscoNote || 'Proveedor incluido en el Padrón SSCO'}
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Sin crédito fiscal
                        </span>
                      ) : (
                        <span className="text-emerald-700">Conforme</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={async () => {
                          await updatePurchaseRceInclusion(taxpayer.id, p.id, !p.includedInRce);
                          await onRefresh();
                        }}
                        className="text-xs font-medium text-[#144587] hover:underline cursor-pointer"
                      >
                        {p.includedInRce ? 'Incluido' : 'Excluido'}
                      </button>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => startEdit(p)}
                        className="inline-flex items-center justify-center p-1.5 text-[#64748B] hover:text-[#144587] transition-colors cursor-pointer"
                        aria-label="Editar compra"
                        title="Editar compra y campos derivados"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deletePurchase(taxpayer.id, p.id);
                          await onRefresh();
                        }}
                        className={btnDangerGhost}
                        aria-label="Eliminar compra"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {sscoEntries.length === 0 && (
        <div className="mt-4 flex items-center gap-2 text-xs text-amber-800">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Tu padrón SSCO local aún no tiene registros cargados. Importa la lista publicada en El Peruano desde la sección Padrón SSCO.
        </div>
      )}
    </div>
  );
}
