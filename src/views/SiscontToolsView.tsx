import React, { useMemo, useState } from 'react';
import { Calendar, Download, Play, Plus, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  EmptyState,
  Field,
  PageHeader,
  StatusNotice,
  btnDangerGhost,
  btnPrimary,
  btnSecondary,
  inputClass,
} from '../components/UiPrimitives';
import { fetchSunatExchangeRate, fetchSunatExchangeRatesMonth } from '../lib/apiClient';
import {
  createCostCenter,
  createEntryTemplate,
  createJournalEntry,
  deleteCostCenter,
  deleteEntryTemplate,
  deleteExchangeRate,
  loadStarterCostCenters,
  loadStarterEntryTemplates,
  updateCostCenter,
  upsertExchangeRate,
  upsertExchangeRatesBatch,
} from '../lib/firestoreRepo';
import {
  buildTemplateJournalLines,
  nextOriginEntryCode,
  periodLastDate,
} from '../lib/siscontEngine';
import { SUNAT_ORIGINS } from '../lib/sunatCatalogs';
import {
  Account,
  CostCenter,
  EntryTemplate,
  ExchangeRate,
  JournalEntry,
  Taxpayer,
  TemplateTaxMode,
} from '../types';

interface Props {
  taxpayer: Taxpayer;
  period: string;
  accounts: Account[];
  journalEntries: JournalEntry[];
  exchangeRates: ExchangeRate[];
  costCenters: CostCenter[];
  entryTemplates: EntryTemplate[];
  isPeriodLocked: boolean;
  onRefresh: () => Promise<void>;
  onRefreshGlobal: () => Promise<void>;
}

type ToolTab = 'tc' | 'cc' | 'mago';

export function SiscontToolsView({
  taxpayer,
  period,
  accounts,
  journalEntries,
  exchangeRates,
  costCenters,
  entryTemplates,
  isPeriodLocked,
  onRefresh,
  onRefreshGlobal,
}: Props) {
  const [tab, setTab] = useState<ToolTab>('tc');
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // ---- Tab 1: Tipo de Cambio SUNAT ----
  const defaultMonth = useMemo(() => {
    if (/^\d{6}$/.test(period)) return `${period.slice(0, 4)}-${period.slice(4, 6)}`;
    return new Date().toISOString().slice(0, 7);
  }, [period]);
  const [tcDate, setTcDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [tcMonth, setTcMonth] = useState(defaultMonth);
  const [tcFilterMonth, setTcFilterMonth] = useState(false);
  const [tcBuy, setTcBuy] = useState('');
  const [tcSell, setTcSell] = useState('');
  const [busyTc, setBusyTc] = useState(false);

  const visibleExchangeRates = useMemo(() => {
    if (!tcFilterMonth || !/^\d{4}-\d{2}$/.test(tcMonth)) return exchangeRates;
    return exchangeRates.filter((r) => r.date.startsWith(`${tcMonth}-`));
  }, [exchangeRates, tcFilterMonth, tcMonth]);

  const buildExistingRatesMap = () => {
    const existingDates = new Set<string>();
    const existingRates = new Map<string, { buyRate: number; sellRate: number; source: string }>();
    for (const r of exchangeRates) {
      existingDates.add(r.date);
      existingRates.set(r.date, { buyRate: r.buyRate, sellRate: r.sellRate, source: r.source });
    }
    return { existingDates, existingRates };
  };

  const handleSyncToday = async (date?: string) => {
    setBusyTc(true);
    setNotice(null);
    try {
      const res = await fetchSunatExchangeRate(date);
      await upsertExchangeRate({
        date: res.date,
        buyRate: res.buyRate,
        sellRate: res.sellRate,
        source: res.source,
        alreadyExists: exchangeRates.some((r) => r.date === res.date),
      });
      await onRefreshGlobal();
      setTcDate(res.date);
      setTcMonth(res.date.slice(0, 7));
      setTcBuy(res.buyRate.toFixed(3));
      setTcSell(res.sellRate.toFixed(3));
      const fallbackNote =
        date && res.exactMatch === false
          ? ` (SUNAT no publicó tasa para ${date}; se usó el último publicado: ${res.date})`
          : '';
      setNotice({
        tone: 'success',
        text: `T/C SUNAT actualizado (${res.date}): Compra ${res.buyRate.toFixed(3)} · Venta ${res.sellRate.toFixed(3)}${fallbackNote}.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No se pudo consultar el tipo de cambio SUNAT.',
      });
    } finally {
      setBusyTc(false);
    }
  };

  const handleSyncMonth = async () => {
    const m = tcMonth.match(/^(\d{4})-(\d{2})$/);
    if (!m) {
      setNotice({ tone: 'error', text: 'Selecciona un mes válido (YYYY-MM).' });
      return;
    }
    const year = Number(m[1]);
    const month = Number(m[2]);
    setBusyTc(true);
    setNotice(null);
    try {
      const res = await fetchSunatExchangeRatesMonth(year, month);
      const { existingDates, existingRates } = buildExistingRatesMap();
      const saved = await upsertExchangeRatesBatch(
        res.rates.map((r) => ({
          date: r.date,
          buyRate: r.buyRate,
          sellRate: r.sellRate,
          source: r.source,
        })),
        existingDates,
        existingRates
      );
      await onRefreshGlobal();
      setTcFilterMonth(true);
      const last = res.rates[res.rates.length - 1];
      if (last) {
        setTcDate(last.date);
        setTcBuy(last.buyRate.toFixed(3));
        setTcSell(last.sellRate.toFixed(3));
      }
      setNotice({
        tone: 'success',
        text: `Mes ${tcMonth} sincronizado desde SUNAT (${res.count} días): ${saved.created} nuevos, ${saved.updated} actualizados, ${saved.skipped} sin cambios.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No se pudo traer el tipo de cambio mensual de SUNAT.',
      });
    } finally {
      setBusyTc(false);
    }
  };

  const handleSaveManualTc = async (e: React.FormEvent) => {
    e.preventDefault();
    const buy = Number(tcBuy);
    const sell = Number(tcSell);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tcDate) || !(buy > 0 && sell > 0)) {
      setNotice({ tone: 'error', text: 'Ingresa una fecha válida y valores de compra/venta mayores a 0.' });
      return;
    }
    setBusyTc(true);
    setNotice(null);
    try {
      await upsertExchangeRate({
        date: tcDate,
        buyRate: buy,
        sellRate: sell,
        source: 'Manual',
        alreadyExists: exchangeRates.some((r) => r.date === tcDate),
      });
      await onRefreshGlobal();
      setNotice({ tone: 'success', text: `Tipo de cambio guardado para ${tcDate}.` });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Error guardando tipo de cambio.' });
    } finally {
      setBusyTc(false);
    }
  };

  const handleDownloadTcTemplate = () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Fecha', 'Compra', 'Venta'],
      ['2026-12-01', 3.485, 3.498],
      ['2026-12-02', 3.489, 3.497],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'TipoCambio');
    XLSX.writeFile(wb, 'Formato_TipoCambio_SUNAT.xlsx');
  };

  const handleImportTcFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyTc(true);
    setNotice(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const parsed: Array<{ date: string; buyRate: number; sellRate: number; source: string }> = [];
      for (const r of rows) {
        const keys = Object.keys(r);
        const fKey = keys.find((k) => k.toLowerCase().includes('fecha') || k.toLowerCase().includes('date'));
        const bKey = keys.find((k) => k.toLowerCase().includes('compra') || k.toLowerCase().includes('buy'));
        const sKey = keys.find((k) => k.toLowerCase().includes('venta') || k.toLowerCase().includes('sell'));
        if (!fKey || !bKey || !sKey) continue;
        const rawDate = r[fKey];
        let dateStr = '';
        if (typeof rawDate === 'number' && rawDate > 25000 && rawDate < 80000) {
          const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(rawDate) * 86_400_000);
          dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        } else {
          const s = String(rawDate).trim();
          const mIso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
          const mDmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
          if (mIso) dateStr = `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
          else if (mDmy) dateStr = `${mDmy[3]}-${mDmy[2].padStart(2, '0')}-${mDmy[1].padStart(2, '0')}`;
        }
        const buyRate = Number(String(r[bKey]).replace(',', '.'));
        const sellRate = Number(String(r[sKey]).replace(',', '.'));
        if (dateStr && buyRate > 0 && sellRate > 0) {
          parsed.push({ date: dateStr, buyRate, sellRate, source: `Excel (${file.name.slice(0, 30)})` });
        }
      }
      if (parsed.length === 0) {
        setNotice({ tone: 'warning', text: 'No se encontraron filas válidas (columnas Fecha, Compra, Venta).' });
        return;
      }
      const { existingDates, existingRates } = buildExistingRatesMap();
      const res = await upsertExchangeRatesBatch(parsed, existingDates, existingRates);
      await onRefreshGlobal();
      setNotice({
        tone: 'success',
        text: `Importación completada: ${res.created} nuevas, ${res.updated} actualizadas, ${res.skipped} sin cambios.`,
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Error al importar el archivo.' });
    } finally {
      setBusyTc(false);
    }
  };

  // ---- Tab 2: Centros de Costos ----
  const [ccCode, setCcCode] = useState('');
  const [ccName, setCcName] = useState('');
  const [busyCc, setBusyCc] = useState(false);

  const handleAddCc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ccCode.trim().length < 2 || ccName.trim().length < 2) return;
    setBusyCc(true);
    setNotice(null);
    try {
      await createCostCenter(taxpayer.id, {
        code: ccCode.trim().toUpperCase().slice(0, 12),
        name: ccName.trim().slice(0, 80),
        active: true,
      });
      setCcCode('');
      setCcName('');
      await onRefresh();
      setNotice({ tone: 'success', text: 'Centro de costos creado.' });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Error creando centro de costos.' });
    } finally {
      setBusyCc(false);
    }
  };

  const handleLoadStarterCc = async () => {
    setBusyCc(true);
    setNotice(null);
    try {
      const added = await loadStarterCostCenters(taxpayer.id);
      await onRefresh();
      setNotice({
        tone: 'success',
        text: added > 0 ? `Se cargaron ${added} centros de costos base (ADM, VTA, OPE, PROY).` : 'Los centros de costos base ya están cargados.',
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Error cargando centros base.' });
    } finally {
      setBusyCc(false);
    }
  };

  // ---- Tab 3: Asientos Tipo ("Mago") ----
  const [tplName, setTplName] = useState('');
  const [tplOrigin, setTplOrigin] = useState('05');
  const [tplGlosa, setTplGlosa] = useState('');
  const [tplTaxMode, setTplTaxMode] = useState<TemplateTaxMode>('NONE');
  const [tplDebit, setTplDebit] = useState('6352');
  const [tplCredit, setTplCredit] = useState('4212');
  const [tplTaxAcc, setTplTaxAcc] = useState('');
  const [tplDestDebit, setTplDestDebit] = useState('941');
  const [tplDestCredit, setTplDestCredit] = useState('791');
  const [tplCc, setTplCc] = useState('ADM');
  const [busyTpl, setBusyTpl] = useState(false);

  // Launcher inline de Asiento Tipo
  const [runTpl, setRunTpl] = useState<EntryTemplate | null>(null);
  const [runAmount, setRunAmount] = useState('');
  const [runDate, setRunDate] = useState(() => periodLastDate(period));
  const [runGlosa, setRunGlosa] = useState('');
  const [runCc, setRunCc] = useState('');
  const [runIncludeDest, setRunIncludeDest] = useState(true);

  const handleAddTpl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim() || !tplDebit.trim() || !tplCredit.trim()) return;
    setBusyTpl(true);
    setNotice(null);
    try {
      await createEntryTemplate(taxpayer.id, {
        name: tplName.trim().slice(0, 80),
        originCode: tplOrigin,
        defaultGlosa: (tplGlosa.trim() || tplName.trim()).slice(0, 160),
        taxMode: tplTaxMode,
        debitAccount: tplDebit.trim(),
        creditAccount: tplCredit.trim(),
        ...(tplTaxAcc.trim() ? { taxAccount: tplTaxAcc.trim() } : {}),
        ...(tplDestDebit.trim() ? { destDebitAccount: tplDestDebit.trim() } : {}),
        ...(tplDestCredit.trim() ? { destCreditAccount: tplDestCredit.trim() } : {}),
        ...(tplCc.trim() ? { defaultCostCenter: tplCc.trim().toUpperCase() } : {}),
      });
      setTplName('');
      setTplGlosa('');
      await onRefresh();
      setNotice({ tone: 'success', text: 'Asiento tipo creado correctamente.' });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Error creando asiento tipo.' });
    } finally {
      setBusyTpl(false);
    }
  };

  const handleLoadStarterTpl = async () => {
    setBusyTpl(true);
    setNotice(null);
    try {
      const added = await loadStarterEntryTemplates(taxpayer.id);
      await onRefresh();
      setNotice({
        tone: 'success',
        text: added > 0 ? `Se cargaron ${added} asientos tipo peruanos (Planilla, Alquiler, Servicios, 4ta, Depreciación, Gastos bancarios).` : 'Las plantillas base ya están cargadas.',
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Error cargando plantillas base.' });
    } finally {
      setBusyTpl(false);
    }
  };

  const handleExecuteTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!runTpl || isPeriodLocked) return;
    const totalAmount = Number(runAmount);
    if (!(totalAmount > 0)) {
      setNotice({ tone: 'error', text: 'Ingresa un importe total mayor a 0.' });
      return;
    }
    setBusyTpl(true);
    setNotice(null);
    try {
      const entryCode = nextOriginEntryCode(runTpl.originCode, period, journalEntries);
      const lines = buildTemplateJournalLines({
        template: runTpl,
        totalAmount,
        operationDate: runDate,
        period,
        entryCode,
        glosa: runGlosa,
        accounts,
        costCenter: runCc,
        includeDestination: runIncludeDest,
      });
      for (const line of lines) {
        await createJournalEntry(taxpayer.id, line);
      }
      await onRefresh();
      setRunTpl(null);
      setRunAmount('');
      setNotice({
        tone: 'success',
        text: `Asiento tipo "${runTpl.name}" contabilizado con voucher ${entryCode} (${lines.length} líneas en el Libro Diario).`,
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Error ejecutando el asiento tipo.' });
    } finally {
      setBusyTpl(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Tablas SISCONT"
        description="Tipo de cambio diario SUNAT en vivo, centros de costos por RUC y asientos tipo (Mago) para contabilizar operaciones recurrentes en segundos."
      />

      {notice && (
        <div className="mb-4">
          <StatusNotice tone={notice.tone}>{notice.text}</StatusNotice>
        </div>
      )}

      <div className="flex border-b border-[#E2E6EC] mb-5 overflow-x-auto">
        {(
          [
            ['tc', `Tipo de Cambio SUNAT (${exchangeRates.length})`],
            ['cc', `Centros de Costos (${costCenters.length})`],
            ['mago', `Asientos Tipo / Mago (${entryTemplates.length})`],
          ] as Array<[ToolTab, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px whitespace-nowrap cursor-pointer ${
              tab === k
                ? 'border-[#144587] text-[#144587]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'tc' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Sincronizar o registrar tipo de cambio (USD / PEN)
                </h2>
                <p className="text-xs text-[#64748B]">
                  Se usa automáticamente en comprobantes en dólares y para el ajuste mensual por diferencia de cambio.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={busyTc}
                  onClick={() => handleSyncToday()}
                >
                  <RefreshCw className={`w-4 h-4 ${busyTc ? 'animate-spin' : ''}`} />
                  Traer T/C SUNAT de hoy
                </button>
                <button type="button" className={btnSecondary} onClick={handleDownloadTcTemplate}>
                  <Download className="w-4 h-4" />
                  Formato Excel
                </button>
                <label className={btnSecondary}>
                  <Upload className="w-4 h-4" />
                  Importar Excel
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="sr-only"
                    onChange={handleImportTcFile}
                  />
                </label>
              </div>
            </div>

            <div className="mb-4 pb-4 border-b border-[#EEF2F6] flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="w-full sm:w-52">
                <Field label="Mes a sincronizar (SUNAT)">
                  <input
                    type="month"
                    className={inputClass}
                    value={tcMonth}
                    onChange={(e) => setTcMonth(e.target.value)}
                  />
                </Field>
              </div>
              <button
                type="button"
                className={btnPrimary}
                disabled={busyTc || !tcMonth}
                onClick={handleSyncMonth}
              >
                <Calendar className="w-4 h-4" />
                {busyTc ? 'Consultando SUNAT…' : 'Traer mes completo SUNAT'}
              </button>
              <span className="text-xs text-[#64748B] sm:pb-2">
                Descarga en un solo paso todos los días publicados del mes seleccionado.
              </span>
            </div>

            <form onSubmit={handleSaveManualTc} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <Field label="Fecha específica" required>
                  <input
                    type="date"
                    className={inputClass}
                    value={tcDate}
                    onChange={(e) => setTcDate(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  className={`${btnSecondary} w-full justify-center`}
                  disabled={busyTc || !tcDate}
                  onClick={() => handleSyncToday(tcDate)}
                  title="Consultar cualquier fecha en SUNAT"
                >
                  <RefreshCw className={`w-4 h-4 ${busyTc ? 'animate-spin' : ''}`} />
                  Traer fecha
                </button>
              </div>
              <div className="sm:col-span-2">
                <Field label="Compra" required>
                  <input
                    type="number"
                    step="0.001"
                    className={`${inputClass} font-mono`}
                    placeholder="3.485"
                    value={tcBuy}
                    onChange={(e) => setTcBuy(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Venta" required>
                  <input
                    type="number"
                    step="0.001"
                    className={`${inputClass} font-mono`}
                    placeholder="3.498"
                    value={tcSell}
                    onChange={(e) => setTcSell(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <div className="sm:col-span-3 flex gap-2">
                <button type="submit" className={`${btnPrimary} w-full justify-center`} disabled={busyTc}>
                  Guardar manual
                </button>
              </div>
            </form>
          </div>

          {exchangeRates.length === 0 ? (
            <EmptyState
              title="Sin tipos de cambio registrados"
              description="Pulsa «Traer mes completo SUNAT», consulta cualquier fecha o importa un Excel con Fecha, Compra y Venta."
            />
          ) : (
            <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#F7F8FA] border-b border-[#E2E6EC] text-xs text-[#334155]">
                <span>
                  Mostrando <strong>{visibleExchangeRates.length}</strong> de {exchangeRates.length} fechas
                  {tcFilterMonth && tcMonth ? ` (mes ${tcMonth})` : ''}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTcFilterMonth(false)}
                    className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                      !tcFilterMonth
                        ? 'bg-[#144587] text-white border-[#144587]'
                        : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setTcFilterMonth(true)}
                    className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                      tcFilterMonth
                        ? 'bg-[#144587] text-white border-[#144587]'
                        : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    Mes {tcMonth}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#F7F8FA] border-b border-[#E2E6EC] text-xs text-[#334155]">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold">Fecha</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Compra (CxC)</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Venta (CxP)</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Origen</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F6]">
                    {visibleExchangeRates.map((r) => (
                      <tr key={r.id} className="hover:bg-[#F7F8FA]">
                        <td className="px-4 py-2 font-mono font-semibold text-[#144587]">{r.date}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">{r.buyRate.toFixed(3)}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">{r.sellRate.toFixed(3)}</td>
                        <td className="px-4 py-2 text-xs text-[#64748B]">{r.source}</td>
                        <td className="px-4 py-2 text-right">
                          <button
                            type="button"
                            className={btnDangerGhost}
                            onClick={async () => {
                              await deleteExchangeRate(r.id);
                              await onRefreshGlobal();
                            }}
                            title="Eliminar"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'cc' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Centros de Costos de {taxpayer.businessName}
                </h2>
                <p className="text-xs text-[#64748B]">
                  Clasifica gastos e ingresos por área o proyecto para ver rentabilidad en la Hoja de Trabajo.
                </p>
              </div>
              <button
                type="button"
                className={btnSecondary}
                disabled={busyCc}
                onClick={handleLoadStarterCc}
              >
                <Sparkles className="w-4 h-4" />
                Cargar base (ADM, VTA, OPE, PROY)
              </button>
            </div>
            <form onSubmit={handleAddCc} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <Field label="Código" required>
                <input
                  type="text"
                  className={`${inputClass} font-mono uppercase`}
                  placeholder="ADM"
                  value={ccCode}
                  onChange={(e) => setCcCode(e.target.value)}
                  maxLength={12}
                  required
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Nombre del centro de costos" required>
                  <input
                    type="text"
                    className={inputClass}
                    placeholder="Administración General"
                    value={ccName}
                    onChange={(e) => setCcName(e.target.value)}
                    maxLength={80}
                    required
                  />
                </Field>
              </div>
              <button type="submit" className={btnPrimary} disabled={busyCc}>
                <Plus className="w-4 h-4" />
                Agregar
              </button>
            </form>
          </div>

          {costCenters.length === 0 ? (
            <EmptyState
              title="Sin centros de costos registrados"
              description="Carga los centros base o agrega los propios de este RUC."
            />
          ) : (
            <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#F7F8FA] border-b border-[#E2E6EC] text-xs text-[#334155]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Código</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Descripción</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Estado</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6]">
                  {costCenters.map((c) => (
                    <tr key={c.id} className="hover:bg-[#F7F8FA]">
                      <td className="px-4 py-2 font-mono font-semibold text-[#144587]">{c.code}</td>
                      <td className="px-4 py-2">{c.name}</td>
                      <td className="px-4 py-2 text-xs">
                        <button
                          type="button"
                          className="underline text-[#144587] cursor-pointer"
                          onClick={async () => {
                            await updateCostCenter(taxpayer.id, c.id, { active: !c.active });
                            await onRefresh();
                          }}
                        >
                          {c.active ? 'Activo' : 'Inactivo'}
                        </button>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          className={btnDangerGhost}
                          onClick={async () => {
                            await deleteCostCenter(taxpayer.id, c.id);
                            await onRefresh();
                          }}
                          title="Eliminar"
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
      )}

      {tab === 'mago' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Asientos Tipo («Mago» de SISCONT)
                </h2>
                <p className="text-xs text-[#64748B]">
                  Plantillas contables reutilizables con cálculo automático de IGV (18%), Retención 4ta (8%) y destino (941/791).
                </p>
              </div>
              <button
                type="button"
                className={btnSecondary}
                disabled={busyTpl}
                onClick={handleLoadStarterTpl}
              >
                <Sparkles className="w-4 h-4" />
                Cargar 6 plantillas base
              </button>
            </div>

            <form onSubmit={handleAddTpl} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="lg:col-span-2">
                <Field label="Nombre de la plantilla" required>
                  <input
                    type="text"
                    className={inputClass}
                    placeholder="Ej. Alquiler de oficina con IGV"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    maxLength={80}
                    required
                  />
                </Field>
              </div>
              <Field label="Origen / Subdiario">
                <select className={inputClass} value={tplOrigin} onChange={(e) => setTplOrigin(e.target.value)}>
                  {SUNAT_ORIGINS.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Modo tributario">
                <select
                  className={inputClass}
                  value={tplTaxMode}
                  onChange={(e) => setTplTaxMode(e.target.value as TemplateTaxMode)}
                >
                  <option value="NONE">Sin impuesto adicional</option>
                  <option value="IGV_18">Incluye IGV 18%</option>
                  <option value="RET_4TA_8">Retención 4ta (8%)</option>
                </select>
              </Field>
              <Field label="Cuenta Debe" required>
                <input
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={tplDebit}
                  onChange={(e) => setTplDebit(e.target.value)}
                  required
                />
              </Field>
              <Field label="Cuenta Haber" required>
                <input
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={tplCredit}
                  onChange={(e) => setTplCredit(e.target.value)}
                  required
                />
              </Field>
              <Field label="Cuenta impuesto (opcional)">
                <input
                  type="text"
                  className={`${inputClass} font-mono`}
                  placeholder={tplTaxMode === 'IGV_18' ? '1673' : tplTaxMode === 'RET_4TA_8' ? '40172' : ''}
                  value={tplTaxAcc}
                  onChange={(e) => setTplTaxAcc(e.target.value)}
                />
              </Field>
              <Field label="Centro de costos">
                <input
                  type="text"
                  className={`${inputClass} font-mono uppercase`}
                  placeholder="ADM"
                  value={tplCc}
                  onChange={(e) => setTplCc(e.target.value)}
                />
              </Field>
              <Field label="Destino Debe (opcional)">
                <input
                  type="text"
                  className={`${inputClass} font-mono`}
                  placeholder="941"
                  value={tplDestDebit}
                  onChange={(e) => setTplDestDebit(e.target.value)}
                />
              </Field>
              <Field label="Destino Haber (opcional)">
                <input
                  type="text"
                  className={`${inputClass} font-mono`}
                  placeholder="791"
                  value={tplDestCredit}
                  onChange={(e) => setTplDestCredit(e.target.value)}
                />
              </Field>
              <Field label="Glosa por defecto">
                <input
                  type="text"
                  className={inputClass}
                  placeholder="Provisión mensual"
                  value={tplGlosa}
                  onChange={(e) => setTplGlosa(e.target.value)}
                  maxLength={160}
                />
              </Field>
              <button type="submit" className={btnPrimary} disabled={busyTpl}>
                <Plus className="w-4 h-4" />
                Crear plantilla
              </button>
            </form>
          </div>

          {entryTemplates.length === 0 ? (
            <EmptyState
              title="Sin asientos tipo configurados"
              description="Carga las 6 plantillas base peruanas para registrar planillas, alquileres, servicios, honorarios y depreciación en un clic."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {entryTemplates.map((t) => (
                <div
                  key={t.id}
                  className="bg-white border border-[#E2E6EC] rounded-lg p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#0F172A]">{t.name}</h3>
                      <button
                        type="button"
                        className={btnDangerGhost}
                        onClick={async () => {
                          await deleteEntryTemplate(taxpayer.id, t.id);
                          await onRefresh();
                        }}
                        title="Eliminar plantilla"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-xs text-[#64748B] mt-0.5">{t.defaultGlosa}</p>
                    <div className="mt-2 text-xs font-mono text-[#334155]">
                      Origen {t.originCode} · Debe {t.debitAccount} / Haber {t.creditAccount}
                      {t.taxMode !== 'NONE' && ` · ${t.taxMode === 'IGV_18' ? 'IGV 18%' : 'Ret. 8%'}`}
                      {t.destDebitAccount && t.destCreditAccount
                        ? ` · Dest. ${t.destDebitAccount}/${t.destCreditAccount}`
                        : ''}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className={btnSecondary}
                      disabled={isPeriodLocked}
                      onClick={() => {
                        setRunTpl(t);
                        setRunDate(periodLastDate(period));
                        setRunGlosa(t.defaultGlosa);
                        setRunCc(t.defaultCostCenter || '');
                        setRunIncludeDest(Boolean(t.destDebitAccount && t.destCreditAccount));
                      }}
                    >
                      <Play className="w-3.5 h-3.5" />
                      Aplicar en Diario ({period})
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {runTpl && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
              <div className="bg-white border border-[#E2E6EC] rounded-lg max-w-md w-full shadow-xl p-5">
                <h3 className="font-display text-base font-bold text-[#0F172A]">
                  Aplicar: {runTpl.name}
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5 mb-4">
                  Generará un asiento cuadrado en el período <span className="font-mono">{period}</span> con origen {runTpl.originCode}.
                </p>
                <form onSubmit={handleExecuteTemplate} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Fecha" required>
                      <input
                        type="date"
                        className={inputClass}
                        value={runDate}
                        onChange={(e) => setRunDate(e.target.value)}
                        required
                      />
                    </Field>
                    <Field label="Importe total (PEN)" required>
                      <input
                        type="number"
                        step="0.01"
                        className={`${inputClass} font-mono`}
                        placeholder="1500.00"
                        value={runAmount}
                        onChange={(e) => setRunAmount(e.target.value)}
                        required
                      />
                    </Field>
                  </div>
                  <Field label="Glosa">
                    <input
                      type="text"
                      className={inputClass}
                      value={runGlosa}
                      onChange={(e) => setRunGlosa(e.target.value)}
                      maxLength={160}
                      required
                    />
                  </Field>
                  <Field label="Centro de costos">
                    <input
                      type="text"
                      className={`${inputClass} font-mono uppercase`}
                      value={runCc}
                      onChange={(e) => setRunCc(e.target.value)}
                      list="cc-tpl-list"
                    />
                    <datalist id="cc-tpl-list">
                      {costCenters.map((c) => (
                        <option key={c.id} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </datalist>
                  </Field>
                  {runTpl.destDebitAccount && runTpl.destCreditAccount && (
                    <label className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={runIncludeDest}
                        onChange={(e) => setRunIncludeDest(e.target.checked)}
                      />
                      Incluir asiento de destino automático ({runTpl.destDebitAccount} / {runTpl.destCreditAccount})
                    </label>
                  )}
                  <div className="flex justify-end gap-2 pt-2">
                    <button type="button" className={btnSecondary} onClick={() => setRunTpl(null)}>
                      Cancelar
                    </button>
                    <button type="submit" className={btnPrimary} disabled={busyTpl}>
                      {busyTpl ? 'Contabilizando...' : 'Contabilizar asiento'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
