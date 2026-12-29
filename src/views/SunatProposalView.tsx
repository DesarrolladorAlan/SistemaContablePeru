import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileArchive,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PurchaseDoc,
  SaleDoc,
  SscoEntry,
  SunatLog,
  SunatProposalItem,
  Taxpayer,
} from '../types';
import {
  buildSunatAuthPayload,
  checkSunatTicketStatus,
  checkSunatToken,
  downloadSunatTicketArchive,
  fetchSunatPeriodos,
  fetchSunatRceProposal,
  fetchSunatRceSummary,
  fetchSunatRvieProposal,
  fetchSunatRvieSummary,
  hasSunatCredentials,
  parseSireZipFile,
  triggerBase64Download,
} from '../lib/apiClient';
import {
  createPurchasesBatch,
  createSalesBatch,
  createSunatLog,
  deleteSunatProposal,
  updateProposalDecision,
} from '../lib/firestoreRepo';
import {
  buildDuplicateKey,
  buildPurchasePayloadFromSire,
  buildSalePayloadFromSire,
  buildSaleSerialKey,
  deduplicateParsedDocs,
  ParsedSireDoc,
  parseSireExcelOrCsv,
  parseSireText,
  ReconciledSireRow,
  reconcileSireWithPurchases,
  reconcileSireWithSales,
  SireBook,
} from '../lib/sireParser';
import { formatMoneyDisplay, getPeriodLabel } from '../lib/validators';
import {
  btnDangerGhost,
  btnPrimary,
  btnSecondary,
  EmptyState,
  inputClass,
  PageHeader,
  StatusNotice,
} from '../components/UiPrimitives';

interface SunatTicketFile {
  nomArchivoReporte?: string;
  codTipoArchivoReporte?: string | null;
  codTipoAchivoReporte?: string | null;
}

interface SunatTicketRecord {
  numTicket?: string;
  perTributario?: string;
  perPeriodoTributario?: string;
  fecCargaImportacion?: string;
  horaCargaImportacion?: string;
  fecInicioProceso?: string;
  codProceso?: string;
  desProceso?: string;
  codEstadoProceso?: string;
  desEstadoProceso?: string;
  showReporteDescarga?: string;
  detalleTicket?: {
    fecCargaImportacion?: string;
    horaCargaImportacion?: string;
    desEstadoProceso?: string;
    cntFilasvalidada?: number;
    cntCPError?: number;
    cntCPInformados?: number;
  };
  archivoReporte?: SunatTicketFile[];
}

function getTicketStorageKey(ruc: string, book: SireBook, per: string): string {
  return `librospe:sireTickets:${ruc}:${book}:${per}`;
}

function readCachedTickets(ruc: string, book: SireBook, per: string): SunatTicketRecord[] {
  try {
    const raw = window.localStorage.getItem(getTicketStorageKey(ruc, book, per));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SunatTicketRecord[]) : [];
  } catch {
    return [];
  }
}

function writeCachedTickets(ruc: string, book: SireBook, per: string, regs: SunatTicketRecord[]) {
  try {
    window.localStorage.setItem(getTicketStorageKey(ruc, book, per), JSON.stringify(regs));
  } catch {
    // ignore storage quota errors
  }
}

function removeCachedTickets(ruc: string, book: SireBook, per: string) {
  try {
    window.localStorage.removeItem(getTicketStorageKey(ruc, book, per));
  } catch {
    // ignore
  }
}

function isTicketError(rec: SunatTicketRecord): boolean {
  const code = String(rec.codEstadoProceso || '');
  const desc = String(rec.desEstadoProceso || rec.detalleTicket?.desEstadoProceso || '').toLowerCase();
  return code === '03' || desc.includes('error') || desc.includes('rechaz');
}

function sortTicketsNewestFirst(list: SunatTicketRecord[]): SunatTicketRecord[] {
  return [...list].sort((a, b) => {
    const da = `${a.fecCargaImportacion || a.detalleTicket?.fecCargaImportacion || a.fecInicioProceso || ''} ${a.horaCargaImportacion || a.detalleTicket?.horaCargaImportacion || ''}`.trim();
    const db = `${b.fecCargaImportacion || b.detalleTicket?.fecCargaImportacion || b.fecInicioProceso || ''} ${b.horaCargaImportacion || b.detalleTicket?.horaCargaImportacion || ''}`.trim();
    if (da && db && da !== db) return db.localeCompare(da);
    return String(b.numTicket || '').localeCompare(String(a.numTicket || ''));
  });
}

function parseLogMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds || 0) / 1e6);
    }
  }
  return 0;
}

function formatLogDateTime(val: unknown): string {
  const ms = parseLogMillis(val);
  if (!ms) return '—';
  const d = new Date(ms);
  try {
    return d.toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return d.toISOString().slice(5, 16).replace('T', ' ');
  }
}

interface SunatEjercicio {
  numEjercicio?: string;
  desEstado?: string;
  lisPeriodos?: Array<{
    perTributario?: string;
    codEstado?: string;
    desEstado?: string;
  }>;
}

type PreviewFilter = 'ALL' | 'NUEVO' | 'DIFERENCIA' | 'SSCO';

function getTodayLimaIso(): string {
  return new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function getSirePeriodAvailability(per: string): {
  eligible: boolean;
  availableFromIso: string;
  availableFromDisplay: string;
} {
  if (!/^\d{6}$/.test(per)) {
    return { eligible: false, availableFromIso: '9999-12-31', availableFromDisplay: '—' };
  }
  const year = Number(per.slice(0, 4));
  const month = Number(per.slice(4, 6));
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const availableFromIso = `${nextYear}-${String(nextMonth).padStart(2, '0')}-08`;
  const availableFromDisplay = `08/${String(nextMonth).padStart(2, '0')}/${nextYear}`;
  return {
    eligible: getTodayLimaIso() >= availableFromIso,
    availableFromIso,
    availableFromDisplay,
  };
}

function buildRecentPeriods(count = 24): string[] {
  const today = getTodayLimaIso();
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  const list: string[] = [];
  for (let i = 0; i < count; i++) {
    list.push(`${year}${String(month).padStart(2, '0')}`);
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
  }
  return list;
}

function getInitialSirePeriod(globalPeriod: string): string {
  if (getSirePeriodAvailability(globalPeriod).eligible) return globalPeriod;
  const recent = buildRecentPeriods(24);
  return recent.find((p) => getSirePeriodAvailability(p).eligible) || globalPeriod;
}

export function SunatProposalView({
  taxpayer,
  period,
  sales,
  purchases,
  sscoEntries,
  proposals,
  logs,
  isPeriodLocked,
  onRefresh,
  onNavigateToBook,
}: {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  sscoEntries: SscoEntry[];
  proposals: SunatProposalItem[];
  logs: SunatLog[];
  isPeriodLocked: boolean;
  onRefresh: () => Promise<void>;
  onNavigateToBook?: (book: 'sales' | 'purchases') => void;
}) {
  const [activeBook, setActiveBook] = useState<SireBook>('RCE');
  const codLibro: '080000' | '140000' = activeBook === 'RCE' ? '080000' : '140000';
  const bookLabel = activeBook === 'RCE' ? 'Compras (RCE)' : 'Ventas (RVIE)';
  const partyLabel = activeBook === 'RCE' ? 'Proveedor' : 'Cliente';

  const hasPrimary = Boolean(taxpayer.solUserEnc && taxpayer.solPassEnc);
  const [sirePeriod, setSirePeriod] = useState<string>(() => getInitialSirePeriod(period));

  useEffect(() => {
    setJwtStatus(null);
    setAutoPolling(false);
    setAutoPollCount(0);
  }, [taxpayer.id]);

  useEffect(() => {
    setAutoPolling(false);
    setAutoPollCount(0);
  }, [activeBook, sirePeriod]);
  const [busy, setBusy] = useState(false);
  const [importingToBook, setImportingToBook] = useState(false);
  const [error, setError] = useState('');
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [lastImportBook, setLastImportBook] = useState<'sales' | 'purchases' | null>(null);

  const [jwtStatus, setJwtStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [ejerciciosByBook, setEjerciciosByBook] = useState<Record<SireBook, SunatEjercicio[]>>({
    RCE: [],
    RVIE: [],
  });
  const [ticketsByBook, setTicketsByBook] = useState<Record<SireBook, SunatTicketRecord[]>>({
    RCE: [],
    RVIE: [],
  });
  const [lastTicketByBook, setLastTicketByBook] = useState<Record<SireBook, string>>({
    RCE: '',
    RVIE: '',
  });
  const [summaryByBook, setSummaryByBook] = useState<Record<SireBook, string>>({
    RCE: '',
    RVIE: '',
  });
  const [autoPollCount, setAutoPollCount] = useState(0);
  const [autoPolling, setAutoPolling] = useState(false);

  // Parsed SIRE rows ready to review & load into sales/purchases
  const [parsedByBook, setParsedByBook] = useState<Record<SireBook, ParsedSireDoc[]>>({
    RCE: [],
    RVIE: [],
  });
  const [sourceLabelByBook, setSourceLabelByBook] = useState<Record<SireBook, string>>({
    RCE: '',
    RVIE: '',
  });
  const [selectedKeys, setSelectedKeys] = useState<Record<SireBook, Set<string>>>({
    RCE: new Set(),
    RVIE: new Set(),
  });
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('ALL');
  const [showLogs, setShowLogs] = useState(false);
  const [hideLogErrors, setHideLogErrors] = useState(false);
  const [hideTicketErrors, setHideTicketErrors] = useState(false);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [activeFileKey, setActiveFileKey] = useState<string | null>(null);
  const [autoLoadOnFinish, setAutoLoadOnFinish] = useState(true);
  const autoLoadTicketRef = useRef<string | null>(null);
  const [ticketFeedback, setTicketFeedback] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const hasEncCreds = hasSunatCredentials(taxpayer);

  // Restaura inmediatamente los últimos tickets consultados para este RUC/libro/período y consulta SUNAT en segundo plano.
  useEffect(() => {
    const cached = readCachedTickets(taxpayer.ruc, activeBook, sirePeriod);
    setTicketsByBook((prev) => ({ ...prev, [activeBook]: cached }));
    if (hasEncCreds && sireAvail.eligible) {
      void handleListTickets(undefined, true, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taxpayer.id, activeBook, sirePeriod, hasEncCreds]);

  const periodOptions = useMemo(() => {
    const set = new Set<string>(buildRecentPeriods(24));
    if (/^\d{6}$/.test(period)) set.add(period);
    for (const book of ['RCE', 'RVIE'] as const) {
      for (const ej of ejerciciosByBook[book]) {
        for (const lp of ej.lisPeriodos || []) {
          if (lp.perTributario && /^\d{6}$/.test(lp.perTributario)) {
            set.add(lp.perTributario);
          }
        }
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [period, ejerciciosByBook]);

  const sireAvail = useMemo(() => getSirePeriodAvailability(sirePeriod), [sirePeriod]);
  const isTargetPeriodLocked = isPeriodLocked && sirePeriod === period;

  const periodSales = useMemo(
    () => sales.filter((s) => s.period === sirePeriod),
    [sales, sirePeriod]
  );
  const periodPurchases = useMemo(
    () => purchases.filter((p) => p.period === sirePeriod),
    [purchases, sirePeriod]
  );
  const periodLegacyProposals = useMemo(
    () => proposals.filter((p) => p.period === sirePeriod),
    [proposals, sirePeriod]
  );

  const reconciledRows: ReconciledSireRow[] = useMemo(() => {
    const docs = parsedByBook[activeBook];
    if (docs.length === 0) return [];
    return activeBook === 'RVIE'
      ? reconcileSireWithSales(docs, sales)
      : reconcileSireWithPurchases(docs, purchases, sscoEntries);
  }, [parsedByBook, activeBook, sales, purchases, sscoEntries]);

  const stats = useMemo(() => {
    let nuevos = 0;
    let existen = 0;
    let diferencias = 0;
    let ssco = 0;
    let sumBase = 0;
    let sumIgv = 0;
    let sumTotal = 0;
    const selected = selectedKeys[activeBook];
    let selectedCount = 0;
    let selectedTotal = 0;

    for (const row of reconciledRows) {
      if (row.matchStatus === 'NUEVO') nuevos++;
      else if (row.matchStatus === 'EXISTE') existen++;
      else diferencias++;
      if (row.sscoEntry) ssco++;
      sumBase += row.doc.taxBase;
      sumIgv += row.doc.igv;
      sumTotal += row.doc.total;
      if (selected.has(row.doc.key)) {
        selectedCount++;
        selectedTotal += row.doc.total;
      }
    }

    return {
      totalRows: reconciledRows.length,
      nuevos,
      existen,
      diferencias,
      ssco,
      sumBase: Number(sumBase.toFixed(2)),
      sumIgv: Number(sumIgv.toFixed(2)),
      sumTotal: Number(sumTotal.toFixed(2)),
      selectedCount,
      selectedTotal: Number(selectedTotal.toFixed(2)),
    };
  }, [reconciledRows, selectedKeys, activeBook]);

  const filteredRows = useMemo(() => {
    if (previewFilter === 'ALL') return reconciledRows;
    if (previewFilter === 'NUEVO') return reconciledRows.filter((r) => r.matchStatus === 'NUEVO');
    if (previewFilter === 'DIFERENCIA')
      return reconciledRows.filter((r) => r.matchStatus === 'DIFERENCIA');
    return reconciledRows.filter((r) => Boolean(r.sscoEntry));
  }, [reconciledRows, previewFilter]);

  function clearFeedback() {
    setError('');
    setAuthErrorCode(null);
    setNotice('');
    setLastImportBook(null);
  }

  function handleApiFailure(errMsg: string, errorCode?: string | null) {
    setError(errMsg);
    setAuthErrorCode(errorCode || null);
    setShowLogs(true);
  }

  function requireCreds(): boolean {
    if (!hasEncCreds) {
      setError(
        'Configura tu Usuario y Clave SOL Principal, junto con Client ID y Client Secret, en Contribuyentes para conectar con la API SIRE de SUNAT.'
      );
      return false;
    }
    return true;
  }

  function loadParsedIntoPreview(book: SireBook, docs: ParsedSireDoc[], sourceLabel: string) {
    setParsedByBook((prev) => ({ ...prev, [book]: docs }));
    setSourceLabelByBook((prev) => ({ ...prev, [book]: sourceLabel }));

    const reconciled =
      book === 'RVIE'
        ? reconcileSireWithSales(docs, sales)
        : reconcileSireWithPurchases(docs, purchases, sscoEntries);

    const newKeys = new Set(reconciled.filter((r) => r.matchStatus === 'NUEVO').map((r) => r.doc.key));
    setSelectedKeys((prev) => ({ ...prev, [book]: newKeys }));
    setPreviewFilter('ALL');
  }

  function toggleRowSelection(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev[activeBook]);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...prev, [activeBook]: next };
    });
  }

  function selectAllNew() {
    const newKeys = new Set(
      reconciledRows.filter((r) => r.matchStatus === 'NUEVO').map((r) => r.doc.key)
    );
    setSelectedKeys((prev) => ({ ...prev, [activeBook]: newKeys }));
  }

  function clearSelection() {
    setSelectedKeys((prev) => ({ ...prev, [activeBook]: new Set() }));
  }

  function clearPreview() {
    setParsedByBook((prev) => ({ ...prev, [activeBook]: [] }));
    setSourceLabelByBook((prev) => ({ ...prev, [activeBook]: '' }));
    setSelectedKeys((prev) => ({ ...prev, [activeBook]: new Set() }));
  }

  async function logSunatCall(params: {
    endpoint: string;
    statusCode: number;
    ok: boolean;
    attempts: number;
    message: string;
  }) {
    await createSunatLog(taxpayer.id, {
      endpoint: params.endpoint,
      period: sirePeriod,
      statusCode: params.statusCode,
      outcome: params.ok ? 'OK' : 'ERROR',
      attemptCount: params.attempts,
      message: params.message.slice(0, 380),
    });
    await onRefresh();
  }

  function ensureSirePeriodEligible(): boolean {
    if (!sireAvail.eligible) {
      setError(
        `No puedes solicitar el período ${getPeriodLabel(sirePeriod)} (${sirePeriod}) porque aún no culmina o no llega el 8vo día del mes siguiente. Estará disponible desde el ${sireAvail.availableFromDisplay}.`
      );
      return false;
    }
    return true;
  }

  async function handleCheckToken() {
    if (!requireCreds()) return;
    setBusy(true);
    clearFeedback();
    try {
      const res = await checkSunatToken(buildSunatAuthPayload(taxpayer));
      await logSunatCall({
        endpoint: res.data?.endpoint || 'api-seguridad.sunat.gob.pe/oauth2/token',
        statusCode: res.data?.statusCode || res.status,
        ok: res.ok,
        attempts: res.data?.attempts || 1,
        message: res.data?.message || res.data?.error || 'Respuesta recibida',
      });
      if (res.ok) {
        setJwtStatus({ ok: true, message: res.data.message });
        setNotice(res.data.message);
      } else {
        setJwtStatus({ ok: false, message: res.data?.error || 'Error JWT' });
        handleApiFailure(
          res.data?.error || 'No se pudo obtener el token JWT de SUNAT.',
          res.data?.errorCode
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error consultando API SUNAT.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFetchPeriodos() {
    if (!requireCreds()) return;
    setBusy(true);
    clearFeedback();
    try {
      const res = await fetchSunatPeriodos({
        ...buildSunatAuthPayload(taxpayer),
        codLibro,
      });
      await logSunatCall({
        endpoint: res.data?.endpoint || `rvierce/padron/web/omisos/${codLibro}/periodos`,
        statusCode: res.data?.statusCode || res.status,
        ok: res.ok,
        attempts: res.data?.attempts || 1,
        message: res.ok
          ? `Períodos habilitados consultados (${bookLabel}).`
          : res.data?.error || 'Error consultando períodos',
      });
      if (!res.ok) {
        handleApiFailure(
          res.data?.error || 'No se pudieron consultar los períodos habilitados.',
          res.data?.errorCode
        );
        return;
      }
      const list = Array.isArray(res.data.ejercicios) ? res.data.ejercicios : [];
      setEjerciciosByBook((prev) => ({ ...prev, [activeBook]: list }));
      setNotice(`Períodos habilitados de ${bookLabel} actualizados (${list.length} ejercicio/s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error consultando períodos habilitados.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestProposalTicket() {
    if (!requireCreds() || !ensureSirePeriodEligible()) return;
    setBusy(true);
    clearFeedback();
    try {
      const authPayload = buildSunatAuthPayload(taxpayer);
      const res =
        activeBook === 'RCE'
          ? await fetchSunatRceProposal({ ...authPayload, period: sirePeriod, codTipoArchivo: '0' })
          : await fetchSunatRvieProposal({ ...authPayload, period: sirePeriod, codTipoArchivo: '0' });

      await logSunatCall({
        endpoint: res.data?.endpoint || `${codLibro}/propuesta/${sirePeriod}`,
        statusCode: res.data?.statusCode || res.status,
        ok: res.ok,
        attempts: res.data?.attempts || 1,
        message: res.ok
          ? res.data.numTicket
            ? `Ticket ${res.data.numTicket} generado para propuesta ${bookLabel} (${sirePeriod}).`
            : `Propuesta ${bookLabel} (${sirePeriod}) consultada.`
          : res.data?.error || 'Error SUNAT',
      });
      if (!res.ok) {
        handleApiFailure(
          res.data?.error || `No se pudo solicitar la propuesta ${bookLabel}.`,
          res.data?.errorCode
        );
        return;
      }
      if (res.data.numTicket) {
        const newTicket = String(res.data.numTicket);
        setLastTicketByBook((prev) => ({ ...prev, [activeBook]: newTicket }));
        if (autoLoadOnFinish) {
          autoLoadTicketRef.current = newTicket;
        }
        setNotice(
          autoLoadOnFinish
            ? `SUNAT generó el ticket ${newTicket} para ${bookLabel}. Se consultará y leerá automáticamente en cuanto termine (estado 06).`
            : `SUNAT generó el ticket ${newTicket} para ${bookLabel}. Consultando automáticamente su estado...`
        );
        setAutoPollCount(0);
        setAutoPolling(true);
      } else {
        setNotice(`Propuesta ${bookLabel} consultada.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión con SUNAT SIRE.');
    } finally {
      setBusy(false);
    }
  }

  async function handleListTickets(specificTicket?: string, silent = false, skipLog = false) {
    if (!requireCreds() || !ensureSirePeriodEligible()) return;
    if (!silent) {
      setBusy(true);
      clearFeedback();
    }
    setTicketsLoading(true);
    try {
      const res = await checkSunatTicketStatus({
        ...buildSunatAuthPayload(taxpayer),
        period: sirePeriod,
        codLibro,
        ...(specificTicket ? { numTicket: specificTicket } : {}),
      });
      if (!skipLog || !res.ok) {
        await logSunatCall({
          endpoint: res.data?.endpoint || 'masivo/consultaestadotickets',
          statusCode: res.data?.statusCode || res.status,
          ok: res.ok,
          attempts: res.data?.attempts || 1,
          message: res.ok
            ? `Tickets ${bookLabel} (${sirePeriod}) consultados (${res.data.registros?.length || 0}).`
            : res.data?.error || 'Error ticket',
        });
      }
      if (!res.ok) {
        setAutoPolling(false);
        if (!silent) {
          handleApiFailure(
            res.data?.error || 'No se pudo consultar el estado de los tickets en SUNAT.',
            res.data?.errorCode
          );
        }
        return;
      }
      const rawRegs = Array.isArray(res.data.registros)
        ? (res.data.registros as SunatTicketRecord[])
        : [];
      const regs = sortTicketsNewestFirst(rawRegs);
      setTicketsByBook((prev) => ({ ...prev, [activeBook]: regs }));
      writeCachedTickets(taxpayer.ruc, activeBook, sirePeriod, regs);
      const ready = regs.filter(
        (r) => r.codEstadoProceso === '06' && r.archivoReporte && r.archivoReporte.length > 0
      ).length;
      const pending = regs.some(
        (r) => r.codEstadoProceso !== '06' && r.codEstadoProceso !== '03'
      );
      if (!pending || ready > 0) {
        setAutoPolling(false);
      }
      // Auto-leer y cargar cuando el ticket recién solicitado termina (estado 06) con archivo listo
      const targetTicket = autoLoadTicketRef.current;
      if (autoLoadOnFinish && targetTicket) {
        const readyTarget = regs.find(
          (r) =>
            r.numTicket === targetTicket &&
            r.codEstadoProceso === '06' &&
            r.archivoReporte &&
            r.archivoReporte.length > 0
        );
        if (readyTarget && readyTarget.archivoReporte?.[0]?.nomArchivoReporte) {
          autoLoadTicketRef.current = null;
          setAutoPolling(false);
          void handleTicketFileAction(readyTarget, readyTarget.archivoReporte[0], 'load');
          return;
        }
      }
      if (!silent) {
        if (regs.length === 0) {
          setNotice(`No hay tickets de ${bookLabel} para el período ${sirePeriod}.`);
        } else if (ready > 0) {
          setNotice(
            `${ready} ticket(s) listo(s) para ${bookLabel} (${sirePeriod}). Pulsa "Leer y cargar" para ver los comprobantes en el Paso 3 o "Descargar ZIP" para guardarlo.`
          );
        } else {
          setNotice(
            `Se encontraron ${regs.length} ticket(s) de ${bookLabel} (${sirePeriod}). Aún en proceso en SUNAT; se revisará automáticamente o puedes pulsar "Listar tickets".`
          );
        }
      }
    } catch (err) {
      setAutoPolling(false);
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Error consultando estado de tickets.');
      }
    } finally {
      setTicketsLoading(false);
      if (!silent) {
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    if (!autoPolling) return;
    if (autoPollCount >= 6) {
      setAutoPolling(false);
      return;
    }
    const delayMs = autoPollCount === 0 ? 2500 : 5000;
    const timer = window.setTimeout(() => {
      setAutoPollCount((c) => c + 1);
      void handleListTickets(undefined, true);
    }, delayMs);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPolling, autoPollCount, activeBook, sirePeriod, taxpayer.id]);

  function handleClearTickets() {
    setAutoPolling(false);
    setAutoPollCount(0);
    setTicketsByBook((prev) => ({ ...prev, [activeBook]: [] }));
    setLastTicketByBook((prev) => ({ ...prev, [activeBook]: '' }));
    removeCachedTickets(taxpayer.ruc, activeBook, sirePeriod);
    clearFeedback();
    setNotice(`Se limpiaron los tickets mostrados para ${bookLabel} (${sirePeriod}).`);
  }

  async function handleTicketFileAction(
    rec: SunatTicketRecord,
    file: SunatTicketFile,
    mode: 'load' | 'download'
  ) {
    if (!requireCreds() || !file.nomArchivoReporte) return;
    const key = `${rec.numTicket || ''}:${file.nomArchivoReporte}:${mode}`;
    setBusy(true);
    setActiveFileKey(key);
    setTicketFeedback(null);
    clearFeedback();
    try {
      const res = await downloadSunatTicketArchive({
        ...buildSunatAuthPayload(taxpayer),
        codLibro,
        nomArchivoReporte: file.nomArchivoReporte,
        codTipoArchivoReporte:
          file.codTipoArchivoReporte ?? file.codTipoAchivoReporte ?? null,
        period: rec.perTributario || rec.perPeriodoTributario || sirePeriod,
        codProceso: rec.codProceso,
        numTicket: rec.numTicket,
      });
      await logSunatCall({
        endpoint: res.data?.endpoint || 'masivo/archivoreporte',
        statusCode: res.data?.statusCode || res.status,
        ok: res.ok,
        attempts: res.data?.attempts || 1,
        message: res.ok
          ? `Archivo ${file.nomArchivoReporte} obtenido (${res.data.byteSize} bytes).`
          : res.data?.error || 'Error descarga',
      });
      if (!res.ok) {
        const msg =
          res.data?.error || 'SUNAT no permitió descargar el archivo del ticket.';
        setTicketFeedback({ tone: 'error', text: msg });
        handleApiFailure(msg, res.data?.errorCode);
        return;
      }

      const kbLabel =
        typeof res.data.byteSize === 'number'
          ? ` (${(res.data.byteSize / 1024).toFixed(1)} KB)`
          : '';

      if (mode === 'download') {
        triggerBase64Download(
          res.data.base64,
          res.data.fileName,
          res.data.contentType || 'application/zip'
        );
        const msg = `Archivo descargado en tu equipo: ${res.data.fileName}${kbLabel}. Si el navegador bloquea la descarga dentro del visor, abre la app en una pestaña nueva o usa "Leer y cargar".`;
        setTicketFeedback({ tone: 'success', text: msg });
        setNotice(msg);
        return;
      }

      const extractedList: Array<{ name: string; byteSize: number; text?: string }> =
        Array.isArray(res.data.extractedFiles) && res.data.extractedFiles.length > 0
          ? res.data.extractedFiles
          : res.data.extractedText
            ? [{ name: res.data.extractedFileName || res.data.fileName, byteSize: res.data.byteSize || 0, text: res.data.extractedText }]
            : [];

      const textsToParse = extractedList.filter((f) => typeof f.text === 'string' && f.text.trim().length > 0);
      if (textsToParse.length > 0) {
        const merged: ParsedSireDoc[] = [];
        for (const entry of textsToParse) {
          merged.push(...parseSireText(entry.text!, activeBook, sirePeriod));
        }
        const { unique: docs, duplicatesRemoved } = deduplicateParsedDocs(merged);
        const fileNames = textsToParse.map((f) => f.name).join(', ');
        if (docs.length === 0) {
          const msg = `Se descargó y descomprimió ${fileNames}${kbLabel}, pero el archivo no contiene comprobantes para ${bookLabel} (${sirePeriod}) — SUNAT lo envió con 0 registros.`;
          setTicketFeedback({ tone: 'warning', text: msg });
          setError(msg);
          return;
        }
        loadParsedIntoPreview(
          activeBook,
          docs,
          `API SIRE (${sirePeriod}) · Ticket ${rec.numTicket || '—'} (${fileNames})`
        );
        const dupNote =
          duplicatesRemoved > 0
            ? ` Se omitieron ${duplicatesRemoved} duplicado(s) dentro del mismo archivo.`
            : '';
        const msg = `Listo: se leyeron ${docs.length} comprobante(s) únicos de ${bookLabel} (${sirePeriod})${kbLabel}.${dupNote} Revisa el Paso 3 y pulsa "Cargar ... comprobante(s)".`;
        setTicketFeedback({ tone: 'success', text: msg });
        setNotice(msg);
        window.setTimeout(() => {
          document
            .getElementById('sire-step-3')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 150);
      } else {
        triggerBase64Download(
          res.data.base64,
          res.data.fileName,
          res.data.contentType || 'application/zip'
        );
        const msg = `Se descargó ${res.data.fileName}${kbLabel}, pero no contenía un archivo TXT legible automáticamente. Puedes revisarlo o subirlo en el Paso 2B.`;
        setTicketFeedback({ tone: 'warning', text: msg });
        setNotice(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error descargando archivo del ticket.';
      setTicketFeedback({ tone: 'error', text: msg });
      setError(msg);
    } finally {
      setActiveFileKey(null);
      setBusy(false);
    }
  }

  async function handleFetchSummary() {
    if (!requireCreds() || !ensureSirePeriodEligible()) return;
    setBusy(true);
    clearFeedback();
    try {
      const authPayload = buildSunatAuthPayload(taxpayer);
      const res =
        activeBook === 'RCE'
          ? await fetchSunatRceSummary({ ...authPayload, period: sirePeriod, codTipoArchivo: '0' })
          : await fetchSunatRvieSummary({ ...authPayload, period: sirePeriod, codTipoArchivo: '0' });
      await logSunatCall({
        endpoint: res.data?.endpoint || `resumencomprobantes/${sirePeriod}`,
        statusCode: res.data?.statusCode || res.status,
        ok: res.ok,
        attempts: res.data?.attempts || 1,
        message: res.ok ? `Resumen ${bookLabel} (${sirePeriod}) obtenido.` : res.data?.error || 'Error resumen',
      });
      if (!res.ok) {
        handleApiFailure(
          res.data?.error || `No se pudo obtener el resumen ${bookLabel}.`,
          res.data?.errorCode
        );
        return;
      }
      setSummaryByBook((prev) => ({
        ...prev,
        [activeBook]: res.data.resumenText || JSON.stringify(res.data.resumen || {}, null, 2),
      }));
      setNotice(`Resumen de ${bookLabel} (${sirePeriod}) actualizado desde SUNAT.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error consultando resumen en SUNAT.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportLocalFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    clearFeedback();
    try {
      let docs: ParsedSireDoc[] = [];
      let label = file.name;

      if (/\.zip$/i.test(file.name)) {
        const res = await parseSireZipFile(file);
        const merged: ParsedSireDoc[] = [];
        for (const f of res.files) {
          merged.push(...parseSireText(f.text, activeBook, sirePeriod));
        }
        docs = merged;
        label = `${file.name} (${res.files.map((f) => f.name).join(', ')})`;
      } else {
        docs = await parseSireExcelOrCsv(file, activeBook, sirePeriod);
      }

      const { unique: dedupedDocs, duplicatesRemoved } = deduplicateParsedDocs(docs);

      if (dedupedDocs.length === 0) {
        setError(
          `No se detectaron comprobantes válidos de ${bookLabel} en "${file.name}". Verifica que sea la propuesta ${activeBook} de SUNAT o un Excel/CSV con Fecha emisión, Tipo, Serie, Número, RUC/Doc y Total.`
        );
        return;
      }

      loadParsedIntoPreview(activeBook, dedupedDocs, `Archivo local (${sirePeriod}) · ${label}`);
      const dupNote =
        duplicatesRemoved > 0
          ? ` Se omitieron ${duplicatesRemoved} duplicado(s) dentro del mismo archivo.`
          : '';
      setNotice(
        `Se leyeron ${dedupedDocs.length} comprobante(s) únicos para ${bookLabel} (${sirePeriod}).${dupNote} Revisa los resultados en el Paso 3 y pulsa "Cargar al Libro de ${activeBook === 'RCE' ? 'Compras' : 'Ventas'}".`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error leyendo el archivo seleccionado.');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  async function handleLoadSelectedToBook() {
    if (isTargetPeriodLocked) {
      setError(`El período ${sirePeriod} está cerrado. Reábrelo desde Hoja de Trabajo antes de cargar comprobantes.`);
      return;
    }
    const selectedSet = selectedKeys[activeBook];
    const selectedRows = reconciledRows.filter((r) => selectedSet.has(r.doc.key));
    if (selectedRows.length === 0) {
      setError('Selecciona al menos un comprobante para cargar al libro.');
      return;
    }

    // Validación estricta contra duplicados (en todos los períodos registrados y dentro del mismo lote)
    const existingPartyKeys = new Set<string>();
    const existingSerialKeys = new Set<string>();
    if (activeBook === 'RVIE') {
      for (const s of sales) {
        existingPartyKeys.add(buildDuplicateKey(s.customerDocNumber, s.docType, s.series, s.number));
        existingSerialKeys.add(buildSaleSerialKey(s.docType, s.series, s.number));
      }
    } else {
      for (const p of purchases) {
        existingPartyKeys.add(buildDuplicateKey(p.supplierRuc, p.docType, p.series, p.number));
      }
    }

    const seenInBatch = new Set<string>();
    const rowsToLoad: ReconciledSireRow[] = [];
    let skippedDuplicates = 0;

    for (const row of selectedRows) {
      const pKey = buildDuplicateKey(
        row.doc.partyDocNumber,
        row.doc.docType,
        row.doc.series,
        row.doc.number
      );
      const sKey = buildSaleSerialKey(row.doc.docType, row.doc.series, row.doc.number);
      const isDup =
        existingPartyKeys.has(pKey) ||
        seenInBatch.has(pKey) ||
        (activeBook === 'RVIE' && (existingSerialKeys.has(sKey) || seenInBatch.has(`S:${sKey}`)));
      if (isDup) {
        skippedDuplicates++;
        continue;
      }
      seenInBatch.add(pKey);
      if (activeBook === 'RVIE') seenInBatch.add(`S:${sKey}`);
      rowsToLoad.push(row);
    }

    if (rowsToLoad.length === 0) {
      setError(
        `No se cargó ningún comprobante: los ${skippedDuplicates} seleccionado(s) ya existen en el Registro de ${
          activeBook === 'RCE' ? 'Compras' : 'Ventas'
        } (mismo ${partyLabel.toLowerCase()}, tipo, serie y número).`
      );
      setSelectedKeys((prev) => ({ ...prev, [activeBook]: new Set() }));
      return;
    }

    setImportingToBook(true);
    clearFeedback();
    try {
      const dupText =
        skippedDuplicates > 0
          ? ` · Se omitieron ${skippedDuplicates} comprobante(s) repetido(s).`
          : '';
      if (activeBook === 'RVIE') {
        const payloads = buildSalePayloadFromSire(rowsToLoad, sirePeriod, periodSales.length);
        const saved = await createSalesBatch(taxpayer.id, payloads);
        await onRefresh();
        setLastImportBook('sales');
        setNotice(
          `Se cargaron ${saved} comprobante(s) al Libro de Ventas (${getPeriodLabel(sirePeriod)} · ${sirePeriod})${dupText}`
        );
      } else {
        const payloads = buildPurchasePayloadFromSire(rowsToLoad, sirePeriod, periodPurchases.length);
        const saved = await createPurchasesBatch(taxpayer.id, payloads);
        const flagged = payloads.filter((p) => p.sscoFlagged).length;
        await onRefresh();
        setLastImportBook('purchases');
        setNotice(
          `Se cargaron ${saved} comprobante(s) al Libro de Compras (${getPeriodLabel(sirePeriod)} · ${sirePeriod})${
            flagged > 0 ? ` · ${flagged} observado(s) en Padrón SSCO (sin crédito fiscal)` : ''
          }${dupText}`
        );
      }
      setSelectedKeys((prev) => ({ ...prev, [activeBook]: new Set() }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron guardar los comprobantes en Firestore.');
    } finally {
      setImportingToBook(false);
    }
  }

  const currentEjercicios = ejerciciosByBook[activeBook];
  const sortedTickets = useMemo(
    () => sortTicketsNewestFirst(ticketsByBook[activeBook]),
    [ticketsByBook, activeBook]
  );
  const ticketErrorCount = useMemo(
    () => sortedTickets.filter(isTicketError).length,
    [sortedTickets]
  );
  const visibleTickets = useMemo(
    () => (hideTicketErrors ? sortedTickets.filter((t) => !isTicketError(t)) : sortedTickets),
    [sortedTickets, hideTicketErrors]
  );
  const sortedLogs = useMemo(
    () =>
      [...logs].sort((a, b) => {
        const diff = parseLogMillis(b.createdAt) - parseLogMillis(a.createdAt);
        if (diff !== 0) return diff;
        return String(b.id || '').localeCompare(String(a.id || ''));
      }),
    [logs]
  );
  const logErrorCount = useMemo(
    () => sortedLogs.filter((l) => l.outcome === 'ERROR').length,
    [sortedLogs]
  );
  const visibleLogs = useMemo(
    () => (hideLogErrors ? sortedLogs.filter((l) => l.outcome !== 'ERROR') : sortedLogs),
    [sortedLogs, hideLogErrors]
  );
  const currentSummary = summaryByBook[activeBook];
  const currentSourceLabel = sourceLabelByBook[activeBook];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Propuesta SUNAT (SIRE)"
        description={`Descarga o importa la propuesta oficial de Ventas (RVIE) y Compras (RCE) para el período seleccionado (${getPeriodLabel(sirePeriod)} · ${sirePeriod}).`}
        actions={
          <div className="inline-flex items-center p-1 bg-[#EAEFF5] rounded-lg border border-[#D8E0EA]">
            <button
              type="button"
              onClick={() => {
                setActiveBook('RCE');
                setPreviewFilter('ALL');
                setLastImportBook(null);
              }}
              className={`px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                activeBook === 'RCE'
                  ? 'bg-[#144587] text-white shadow-sm'
                  : 'text-[#334155] hover:text-[#0F172A]'
              }`}
            >
              Compras · RCE (080000)
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveBook('RVIE');
                setPreviewFilter('ALL');
                setLastImportBook(null);
              }}
              className={`px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                activeBook === 'RVIE'
                  ? 'bg-[#144587] text-white shadow-sm'
                  : 'text-[#334155] hover:text-[#0F172A]'
              }`}
            >
              Ventas · RVIE (140000)
            </button>
          </div>
        }
      />

      {error && (
        <StatusNotice tone="error" title="No se pudo completar la operación">
          <div>{error}</div>
          {authErrorCode === 'access_denied' && (
            <ul className="mt-2 list-disc list-inside text-xs space-y-1 text-red-900/90">
              <li>
                Si recién creaste o activaste el API SIRE en Clave SOL, SUNAT puede demorar entre 5 y 15 minutos en habilitar el acceso.
              </li>
              <li>
                Verifica que el <strong>Usuario SOL Principal</strong> tenga activos los permisos tributarios <em>MIGE / SIRE (RCE y RVIE)</em>.
              </li>
              <li>
                Revisa que el <strong>Client ID</strong> y <strong>Client Secret</strong> correspondan al RUC <span className="font-mono">{taxpayer.ruc}</span> y no tengan espacios al inicio o final.
              </li>
              <li>
                Mientras tanto, también puedes importar el archivo ZIP/TXT descargado desde Portal SOL en el Paso 2B.
              </li>
            </ul>
          )}
        </StatusNotice>
      )}

      {notice && (
        <StatusNotice tone="success">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{notice}</span>
            {lastImportBook && onNavigateToBook && (
              <button
                type="button"
                onClick={() => onNavigateToBook(lastImportBook)}
                className="inline-flex items-center gap-1.5 text-emerald-900 font-semibold underline cursor-pointer"
              >
                Ir al Libro de {lastImportBook === 'sales' ? 'Ventas' : 'Compras'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </StatusNotice>
      )}

      {/* PASO 1: CONEXIÓN API SUNAT */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-[#144587]">
              Paso 1 · Conexión API SUNAT
            </div>
            <div className="mt-0.5 text-sm text-[#334155]">
              RUC <span className="font-mono font-semibold text-[#0F172A]">{taxpayer.ruc}</span>
              <span className="mx-2 text-[#CBD5E1]">·</span>
              {hasEncCreds && hasPrimary ? (
                <span>
                  Credencial cifrada activa: <strong className="text-[#0F172A]">Usuario SOL Principal</strong>
                </span>
              ) : (
                <span className="text-amber-700 font-medium">
                  Falta configurar Usuario y Clave SOL Principal / API SUNAT en Contribuyentes
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCheckToken}
              disabled={busy || !hasEncCreds}
              className={btnSecondary}
            >
              <ShieldCheck className="w-4 h-4" />
              Probar JWT
            </button>
            <button
              type="button"
              onClick={handleFetchPeriodos}
              disabled={busy || !hasEncCreds}
              className={btnSecondary}
            >
              <CalendarDays className="w-4 h-4" />
              Períodos {activeBook}
            </button>
          </div>
        </div>

        {jwtStatus && (
          <div
            className={`text-xs flex items-center gap-2 pt-3 border-t border-[#F1F5F9] ${
              jwtStatus.ok ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {jwtStatus.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              Última prueba (Principal): {jwtStatus.message}
            </span>
          </div>
        )}

        {currentEjercicios.length > 0 && (
          <div className="pt-3 border-t border-[#F1F5F9] space-y-2">
            <div className="text-xs font-medium text-[#64748B]">
              Períodos habilitados en SUNAT · {bookLabel}
            </div>
            {currentEjercicios.map((ej, idx) => (
              <div key={`${ej.numEjercicio || idx}`} className="text-xs text-[#334155]">
                <span className="font-mono font-semibold text-[#0F172A]">{ej.numEjercicio}</span>
                {ej.desEstado && <span className="ml-2 text-[#64748B]">· {ej.desEstado}</span>}
                {ej.lisPeriodos && ej.lisPeriodos.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#475569]">
                    {ej.lisPeriodos.map((lp, pIdx) => {
                      const per = lp.perTributario || '';
                      const avail = getSirePeriodAvailability(per);
                      return (
                        <button
                          key={`${per || pIdx}`}
                          type="button"
                          onClick={() => {
                            if (/^\d{6}$/.test(per)) {
                              setSirePeriod(per);
                              clearFeedback();
                            }
                          }}
                          title={
                            avail.eligible
                              ? `Seleccionar período ${per}`
                              : `Disponible desde ${avail.availableFromDisplay}`
                          }
                          className={`hover:underline cursor-pointer ${
                            per === sirePeriod
                              ? 'font-bold text-[#144587]'
                              : avail.eligible
                                ? 'text-[#334155]'
                                : 'text-[#94A3B8]'
                          }`}
                        >
                          {per} ({lp.desEstado || lp.codEstado}
                          {!avail.eligible ? ` · disp. ${avail.availableFromDisplay}` : ''})
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* PASO 2: OBTENER PROPUESTA */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-5 flex flex-col gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-[#144587]">
              Paso 2A · Desde API SIRE SUNAT
            </div>
            <h2 className="mt-0.5 text-base font-semibold text-[#0F172A]">
              Descargar propuesta de {bookLabel}
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Elige un período culminado (habilitado desde el <strong>día 8 del mes siguiente</strong>) y solicita el ticket. No necesitas ir a Portal SOL: apenas pase a <strong>06 · Terminado</strong>, pulsa <strong>Leer y cargar</strong> o <strong>Descargar ZIP</strong> aquí mismo.
            </p>
          </div>

          <div className="space-y-2">
            <label className="block">
              <span className="block text-xs font-medium text-[#334155] mb-1">
                Período SIRE a descargar / cargar
              </span>
              <select
                value={sirePeriod}
                onChange={(e) => {
                  setSirePeriod(e.target.value);
                  clearFeedback();
                  setLastTicketByBook((prev) => ({ ...prev, [activeBook]: '' }));
                  setTicketsByBook((prev) => ({ ...prev, [activeBook]: [] }));
                  setSummaryByBook((prev) => ({ ...prev, [activeBook]: '' }));
                }}
                className={inputClass}
              >
                {periodOptions.map((opt) => {
                  const av = getSirePeriodAvailability(opt);
                  return (
                    <option key={opt} value={opt}>
                      {getPeriodLabel(opt)} ({opt})
                      {!av.eligible ? ` — disponible desde ${av.availableFromDisplay}` : ''}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={autoLoadOnFinish}
                onChange={(e) => setAutoLoadOnFinish(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#144587]"
              />
              Leer y cargar automáticamente al Paso 3 cuando el ticket termine (estado 06)
            </label>

            {!sireAvail.eligible && (
              <StatusNotice tone="warning" title="Período aún no habilitado en SIRE">
                {getPeriodLabel(sirePeriod)} ({sirePeriod}) no puede solicitarse porque aún no culmina o no llega el 8vo día del mes siguiente. Estará disponible desde el <strong>{sireAvail.availableFromDisplay}</strong>.
              </StatusNotice>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !hasEncCreds || !sireAvail.eligible}
              onClick={handleRequestProposalTicket}
              className={btnPrimary}
            >
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              Solicitar ticket {activeBook}
            </button>
            <button
              type="button"
              disabled={busy || !hasEncCreds || !sireAvail.eligible}
              onClick={() => handleListTickets()}
              className={btnSecondary}
            >
              Listar tickets
            </button>
            <button
              type="button"
              disabled={busy || !hasEncCreds || !sireAvail.eligible}
              onClick={handleFetchSummary}
              className={btnSecondary}
            >
              Ver resumen
            </button>
            {(sortedTickets.length > 0 || Boolean(lastTicketByBook[activeBook])) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setTicketFeedback(null);
                  handleClearTickets();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                title="Limpia la lista de tickets mostrados en pantalla"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                Limpiar tickets
              </button>
            )}
          </div>

          {ticketFeedback && (
            <StatusNotice tone={ticketFeedback.tone}>
              {ticketFeedback.text}
            </StatusNotice>
          )}

          {lastTicketByBook[activeBook] && sortedTickets.length === 0 && (
            <div className="text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E6EC] rounded-md px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span>
                Último ticket solicitado:{' '}
                <span className="font-mono font-semibold text-[#0F172A]">
                  {lastTicketByBook[activeBook]}
                </span>
              </span>
              <button
                type="button"
                disabled={busy || !hasEncCreds || !sireAvail.eligible}
                onClick={() => handleListTickets(lastTicketByBook[activeBook])}
                className="text-[#144587] font-semibold hover:underline cursor-pointer disabled:opacity-50"
              >
                Consultar este ticket
              </button>
            </div>
          )}

          {autoPolling && (
            <div className="text-xs text-[#144587] bg-[#F0F4FA] border border-[#CBD5E1] rounded-md px-3 py-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                Revisando automáticamente el estado del ticket en SUNAT (intento {autoPollCount}/6)...
              </span>
              <button
                type="button"
                onClick={() => setAutoPolling(false)}
                className="font-semibold hover:underline cursor-pointer"
              >
                Detener
              </button>
            </div>
          )}

          {sortedTickets.length === 0 ? (
            <div className="border-t border-[#F1F5F9] pt-3">
              <div className="rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-3 text-xs text-[#475569]">
                {ticketsLoading ? (
                  <span className="inline-flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#144587]" />
                    Consultando tus tickets de {getPeriodLabel(sirePeriod)} ({sirePeriod}) en SUNAT...
                  </span>
                ) : (
                  <>
                    Aquí aparecerán tus tickets de{' '}
                    <strong className="text-[#0F172A]">
                      {getPeriodLabel(sirePeriod)} ({sirePeriod})
                    </strong>{' '}
                    (más recientes arriba) con su estado{' '}
                    <strong className="text-emerald-700">06 · Terminado</strong> y los botones{' '}
                    <strong className="text-[#144587]">Leer y cargar</strong> y{' '}
                    <strong>Descargar ZIP</strong>. Pulsa <strong>Listar tickets</strong> para consultar en SUNAT.
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="border-t border-[#F1F5F9] pt-3 space-y-2 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-[#64748B]">
                  Tickets de <strong className="text-[#0F172A]">{getPeriodLabel(sirePeriod)} ({sirePeriod})</strong> ordenados del más reciente al más antiguo.
                </div>
                {ticketErrorCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setHideTicketErrors((v) => !v)}
                    className={`text-[11px] font-medium px-2 py-1 rounded border cursor-pointer ${
                      hideTicketErrors
                        ? 'bg-[#144587] text-white border-[#144587]'
                        : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {hideTicketErrors
                      ? `Mostrando sin errores (${ticketErrorCount} oculto${ticketErrorCount === 1 ? '' : 's'})`
                      : `Ocultar errores (${ticketErrorCount})`}
                  </button>
                )}
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[#64748B] border-b border-[#F1F5F9]">
                    <th className="py-1.5 pr-3">Ticket / Fecha</th>
                    <th className="py-1.5 pr-3 whitespace-nowrap">Estado</th>
                    <th className="py-1.5 pr-1 text-right whitespace-nowrap">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {visibleTickets.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-3 text-center text-[#64748B]">
                        Todos los tickets de este período tienen error. Desactiva &quot;Ocultar errores&quot; para verlos.
                      </td>
                    </tr>
                  ) : (
                    visibleTickets.map((rec, idx) => {
                      const countInfo =
                        rec.detalleTicket?.cntCPInformados ??
                        rec.detalleTicket?.cntFilasvalidada;
                      const ticketDate = [
                        rec.fecCargaImportacion || rec.detalleTicket?.fecCargaImportacion || rec.fecInicioProceso,
                        rec.horaCargaImportacion || rec.detalleTicket?.horaCargaImportacion,
                      ]
                        .filter(Boolean)
                        .join(' ');
                      const isErr = isTicketError(rec);
                      return (
                        <tr key={`${rec.numTicket || idx}`}>
                          <td className="py-2 pr-3 font-mono text-[#0F172A]">
                            <div>{rec.numTicket || '—'}</div>
                            <div className="text-[11px] font-sans text-[#64748B]">
                              {rec.desProceso || rec.codProceso || 'Propuesta'}
                              {ticketDate ? ` · ${ticketDate}` : ''}
                              {typeof countInfo === 'number' ? ` · ${countInfo} reg.` : ''}
                            </div>
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            <span
                              className={
                                rec.codEstadoProceso === '06'
                                  ? 'text-emerald-700 font-medium'
                                  : isErr
                                    ? 'text-red-700 font-medium'
                                    : 'text-amber-700 font-medium'
                              }
                            >
                              {rec.codEstadoProceso || '—'} ·{' '}
                              {rec.desEstadoProceso || rec.detalleTicket?.desEstadoProceso || 'Pendiente'}
                            </span>
                          </td>
                          <td className="py-2 pr-1 text-right">
                            {rec.archivoReporte && rec.archivoReporte.length > 0 ? (
                              <div className="flex flex-col items-end gap-1.5">
                                {rec.archivoReporte.map((f, fIdx) => {
                                  const loadKey = `${rec.numTicket || ''}:${f.nomArchivoReporte}:load`;
                                  const dlKey = `${rec.numTicket || ''}:${f.nomArchivoReporte}:download`;
                                  const isLoading = activeFileKey === loadKey;
                                  const isDownloading = activeFileKey === dlKey;
                                  return (
                                    <div
                                      key={`${f.nomArchivoReporte || fIdx}`}
                                      className="inline-flex flex-wrap items-center justify-end gap-1.5"
                                    >
                                      <button
                                        type="button"
                                        disabled={busy || !f.nomArchivoReporte}
                                        onClick={() => handleTicketFileAction(rec, f, 'load')}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#144587] text-white font-semibold hover:bg-[#0F356B] whitespace-nowrap cursor-pointer disabled:opacity-50"
                                      >
                                        {isLoading && <RefreshCw className="w-3 h-3 animate-spin" />}
                                        {isLoading ? 'Leyendo...' : 'Leer y cargar'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy || !f.nomArchivoReporte}
                                        onClick={() => handleTicketFileAction(rec, f, 'download')}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                                        title={`Descargar ${f.nomArchivoReporte}`}
                                      >
                                        {isDownloading ? (
                                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Download className="w-3.5 h-3.5" />
                                        )}
                                        {isDownloading ? 'Bajando...' : 'Descargar ZIP'}
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <span className="text-[#64748B]">
                                {rec.codEstadoProceso === '06'
                                  ? 'Sin archivo adjunto'
                                  : isErr
                                    ? 'Error en SUNAT'
                                    : 'En proceso...'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {currentSummary && (
            <div className="border-t border-[#F1F5F9] pt-3">
              <div className="text-xs font-medium text-[#64748B] mb-1">
                Resumen oficial {bookLabel} ({sirePeriod})
              </div>
              <pre className="text-[11px] font-mono text-[#0F172A] bg-[#F8FAFC] border border-[#E2E6EC] rounded p-2.5 overflow-x-auto max-h-40 whitespace-pre">
                {currentSummary}
              </pre>
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E2E6EC] rounded-lg p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-[#144587]">
              Paso 2B · Desde archivo Portal SOL
            </div>
            <h2 className="mt-0.5 text-base font-semibold text-[#0F172A]">
              Importar ZIP, TXT, CSV o Excel de {bookLabel}
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Ideal mientras SUNAT termina de habilitar tu API. Acepta el archivo <span className="font-mono">.zip</span> o <span className="font-mono">.txt</span> delimitado por <span className="font-mono">|</span> descargado de Portal SOL, además de CSV o Excel.
            </p>
          </div>

          <label className="border border-dashed border-[#94A3B8] hover:border-[#144587] bg-[#F8FAFC] hover:bg-[#F1F5F9] rounded-lg p-5 flex flex-col items-center justify-center text-center gap-2 cursor-pointer transition-colors">
            <div className="inline-flex items-center gap-2 text-[#144587] font-medium text-sm">
              <FileArchive className="w-4 h-4" />
              <Upload className="w-4 h-4" />
              <span>Seleccionar archivo {activeBook} (.zip, .txt, .csv, .xlsx)</span>
            </div>
            <span className="text-xs text-[#64748B]">
              Los comprobantes se analizan y cotejan contra tu Libro de{' '}
              {activeBook === 'RCE' ? 'Compras' : 'Ventas'} antes de guardarlos.
            </span>
            <input
              type="file"
              accept=".zip,.txt,.csv,.tsv,.xlsx,.xls"
              disabled={busy}
              className="hidden"
              onChange={handleImportLocalFile}
            />
          </label>
        </div>
      </section>

      {/* PASO 3 & 4: REVISAR, COTEJAR Y CARGAR A LIBROS */}
      <section id="sire-step-3" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-[#144587]">
              Paso 3 · Revisar, cotejar y cargar a {activeBook === 'RCE' ? 'Compras' : 'Ventas'}
            </div>
            {currentSourceLabel && (
              <p className="text-xs text-[#64748B] mt-0.5">Origen: {currentSourceLabel}</p>
            )}
          </div>
          {reconciledRows.length > 0 && (
            <button type="button" onClick={clearPreview} className={btnSecondary}>
              Limpiar vista previa
            </button>
          )}
        </div>

        {reconciledRows.length === 0 ? (
          <EmptyState
            title={`Sin comprobantes cargados para ${bookLabel}`}
            description={`Solicita un ticket desde la API SIRE en el Paso 2A o sube el archivo ZIP/TXT/Excel de Portal SOL en el Paso 2B para previsualizarlos y cargarlos al Libro de ${
              activeBook === 'RCE' ? 'Compras' : 'Ventas'
            }.`}
          />
        ) : (
          <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 border-b border-[#E2E6EC] divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6EC] bg-[#F8FAFC]">
              <div className="p-3">
                <div className="text-[11px] text-[#64748B]">En propuesta</div>
                <div className="font-mono text-base font-semibold text-[#0F172A] tabular-nums">
                  {stats.totalRows}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[#64748B]">Nuevos (listos)</div>
                <div className="font-mono text-base font-semibold text-[#144587] tabular-nums">
                  {stats.nuevos}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[#64748B]">Ya registrados</div>
                <div className="font-mono text-base font-semibold text-emerald-700 tabular-nums">
                  {stats.existen}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[#64748B]">Con diferencia</div>
                <div className="font-mono text-base font-semibold text-red-700 tabular-nums">
                  {stats.diferencias}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[#64748B]">IGV total</div>
                <div className="font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                  {formatMoneyDisplay(stats.sumIgv, 'PEN')}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[#64748B]">Importe total</div>
                <div className="font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                  {formatMoneyDisplay(stats.sumTotal, 'PEN')}
                </div>
              </div>
            </div>

            {/* Filter & selection bar */}
            <div className="px-4 py-3 border-b border-[#E2E6EC] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 text-xs">
                {(
                  [
                    { id: 'ALL', label: `Todos (${stats.totalRows})` },
                    { id: 'NUEVO', label: `Nuevos (${stats.nuevos})` },
                    { id: 'DIFERENCIA', label: `Diferencias (${stats.diferencias})` },
                    ...(activeBook === 'RCE' && stats.ssco > 0
                      ? [{ id: 'SSCO', label: `Alerta SSCO (${stats.ssco})` }]
                      : []),
                  ] as Array<{ id: PreviewFilter; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPreviewFilter(tab.id)}
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                      previewFilter === tab.id
                        ? 'bg-[#144587] text-white'
                        : 'text-[#475569] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={selectAllNew}
                  className="text-[#144587] font-medium hover:underline cursor-pointer"
                >
                  Seleccionar nuevos
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  Limpiar selección
                </button>
              </div>
            </div>

            {/* Preview table */}
            <div className="overflow-x-auto max-h-[440px]">
              <table className="w-full text-sm">
                <thead className="bg-[#F8FAFC] sticky top-0 z-10 border-b border-[#E2E6EC]">
                  <tr className="text-left text-xs font-medium text-[#64748B]">
                    <th className="py-2.5 px-3 w-10"></th>
                    <th className="py-2.5 px-3">Comprobante</th>
                    <th className="py-2.5 px-3">{partyLabel}</th>
                    <th className="py-2.5 px-3 text-right">Base</th>
                    <th className="py-2.5 px-3 text-right">IGV</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3">Cotejo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {filteredRows.map((row) => {
                    const checked = selectedKeys[activeBook].has(row.doc.key);
                    return (
                      <tr
                        key={row.doc.key}
                        onClick={() => toggleRowSelection(row.doc.key)}
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <td className="py-2 px-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {}}
                            aria-label={`Seleccionar ${row.doc.series}-${row.doc.number}`}
                            className="h-4 w-4 rounded border-[#CBD5E1] text-[#144587] accent-[#144587]"
                          />
                        </td>
                        <td className="py-2 px-3 font-mono text-xs whitespace-nowrap">
                          <div className="font-medium text-[#0F172A]">
                            {row.doc.docType} · {row.doc.series}-{row.doc.number}
                          </div>
                          <div className="text-[#64748B]">{row.doc.issueDate}</div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-medium text-[#0F172A] truncate max-w-[260px]">
                            {row.doc.partyName}
                          </div>
                          <div className="font-mono text-xs text-[#64748B]">
                            {row.doc.partyDocNumber}
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono text-xs tabular-nums text-right whitespace-nowrap text-[#334155]">
                          {formatMoneyDisplay(row.doc.taxBase, row.doc.currency)}
                        </td>
                        <td className="py-2 px-3 font-mono text-xs tabular-nums text-right whitespace-nowrap text-[#334155]">
                          {formatMoneyDisplay(row.doc.igv, row.doc.currency)}
                        </td>
                        <td className="py-2 px-3 font-mono text-xs font-semibold tabular-nums text-right whitespace-nowrap text-[#0F172A]">
                          {formatMoneyDisplay(row.doc.total, row.doc.currency)}
                        </td>
                        <td className="py-2 px-3 text-xs whitespace-nowrap">
                          {row.matchStatus === 'NUEVO' && (
                            <span className="font-medium text-[#144587]">Nuevo</span>
                          )}
                          {row.matchStatus === 'EXISTE' && (
                            <span className="font-medium text-emerald-700">Ya registrado</span>
                          )}
                          {row.matchStatus === 'DIFERENCIA' && (
                            <span className="font-medium text-red-700">
                              Dif. {row.diffAmount > 0 ? '+' : ''}
                              {row.diffAmount.toFixed(2)}
                            </span>
                          )}
                          {row.sscoEntry && (
                            <div className="text-[11px] font-semibold text-amber-700">
                              Alerta SSCO (sin CF)
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* PASO 4: LOAD ACTION BAR */}
            <div className="px-4 py-3.5 border-t border-[#E2E6EC] bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs text-[#334155]">
                <span className="font-semibold text-[#0F172A]">{stats.selectedCount}</span>{' '}
                comprobante(s) seleccionado(s) · Total:{' '}
                <span className="font-mono font-semibold text-[#0F172A]">
                  {formatMoneyDisplay(stats.selectedTotal, 'PEN')}
                </span>
                {isTargetPeriodLocked && (
                  <span className="ml-2 text-red-700 font-medium">
                    · Período {sirePeriod} cerrado
                  </span>
                )}
                {!isTargetPeriodLocked && (
                  <span className="ml-2 text-[#64748B]">
                    · Destino: {getPeriodLabel(sirePeriod)} ({sirePeriod})
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={importingToBook || stats.selectedCount === 0 || isTargetPeriodLocked}
                onClick={handleLoadSelectedToBook}
                className={btnPrimary}
              >
                <CheckCircle2 className="w-4 h-4" />
                {importingToBook
                  ? 'Cargando comprobantes...'
                  : `Cargar ${stats.selectedCount} comprobante(s) al Libro de ${
                      activeBook === 'RCE' ? 'Compras' : 'Ventas'
                    } (${sirePeriod})`}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* LEGACY STORED RCE PROPOSALS (only shown if existing data present) */}
      {activeBook === 'RCE' && periodLegacyProposals.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Propuestas RCE guardadas previamente ({periodLegacyProposals.length})
          </h2>
          <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                  <th className="py-2 px-3">Comprobante</th>
                  <th className="py-2 px-3">Proveedor</th>
                  <th className="py-2 px-3 text-right">Total</th>
                  <th className="py-2 px-3">Decisión</th>
                  <th className="py-2 px-3 text-right">Eliminar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {periodLegacyProposals.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 px-3 font-mono whitespace-nowrap">
                      {item.docType} · {item.series}-{item.number} ({item.issueDate})
                    </td>
                    <td className="py-2 px-3">
                      <span className="font-medium text-[#0F172A]">{item.supplierName}</span>
                      <span className="ml-2 font-mono text-[#64748B]">{item.supplierRuc}</span>
                    </td>
                    <td className="py-2 px-3 font-mono text-right whitespace-nowrap">
                      {formatMoneyDisplay(item.total, item.currency)}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 p-0.5 bg-[#EAEFF5] rounded">
                        {(['INCLUIR', 'EXCLUIR'] as const).map((dec) => (
                          <button
                            key={dec}
                            type="button"
                            onClick={async () => {
                              await updateProposalDecision(taxpayer.id, item.id, dec);
                              await onRefresh();
                            }}
                            className={`px-2 py-0.5 rounded cursor-pointer ${
                              item.decision === dec ? 'bg-white text-[#0F172A] font-medium' : 'text-[#64748B]'
                            }`}
                          >
                            {dec === 'INCLUIR' ? 'Incluir' : 'Excluir'}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteSunatProposal(taxpayer.id, item.id);
                          await onRefresh();
                        }}
                        className={btnDangerGhost}
                        aria-label="Eliminar ítem"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* COLLAPSIBLE TECHNICAL LOG */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-[#F8FAFC]">
          <button
            type="button"
            onClick={() => setShowLogs((prev) => !prev)}
            className="flex-1 flex items-center gap-2 text-left cursor-pointer"
          >
            <span className="text-sm font-medium text-[#0F172A]">
              Bitácora técnica SUNAT ({visibleLogs.length}
              {hideLogErrors && logErrorCount > 0 ? ` de ${sortedLogs.length}` : ''})
            </span>
            {showLogs ? (
              <ChevronUp className="w-4 h-4 text-[#64748B]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#64748B]" />
            )}
          </button>
          {sortedLogs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setHideLogErrors((v) => !v);
                setShowLogs(true);
              }}
              className={`text-xs font-medium px-2.5 py-1 rounded border cursor-pointer ${
                hideLogErrors
                  ? 'bg-[#144587] text-white border-[#144587]'
                  : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F8FAFC]'
              }`}
            >
              {hideLogErrors
                ? `Ocultando errores (${logErrorCount})`
                : `Ocultar errores (${logErrorCount})`}
            </button>
          )}
        </div>
        {showLogs && (
          <div className="border-t border-[#E2E6EC] overflow-x-auto">
            {visibleLogs.length === 0 ? (
              <p className="p-4 text-xs text-[#64748B]">
                {sortedLogs.length === 0
                  ? 'Aún no se han ejecutado consultas a la API SUNAT para este RUC.'
                  : 'No hay consultas exitosas para mostrar (desactiva "Ocultando errores" para ver todo).'}
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B] bg-[#F8FAFC]">
                    <th className="py-2 px-4 whitespace-nowrap">Fecha / Hora</th>
                    <th className="py-2 px-4">Endpoint</th>
                    <th className="py-2 px-4">Período</th>
                    <th className="py-2 px-4">HTTP</th>
                    <th className="py-2 px-4">Intentos</th>
                    <th className="py-2 px-4">Resultado</th>
                    <th className="py-2 px-4">Detalle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {visibleLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-4 font-mono text-[#64748B] whitespace-nowrap">
                        {formatLogDateTime(l.createdAt)}
                      </td>
                      <td className="py-2 px-4 font-mono text-[#0F172A] whitespace-nowrap">
                        {l.endpoint.replace('https://api-sire.sunat.gob.pe/v1/contribuyente/migeigv/libros/', '.../')}
                      </td>
                      <td className="py-2 px-4 font-mono text-[#64748B]">{l.period || '—'}</td>
                      <td className="py-2 px-4 font-mono">{l.statusCode}</td>
                      <td className="py-2 px-4 font-mono">{l.attemptCount}</td>
                      <td
                        className={`py-2 px-4 font-medium ${
                          l.outcome === 'OK' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {l.outcome}
                      </td>
                      <td className="py-2 px-4 text-[#334155] max-w-[420px]">{l.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
