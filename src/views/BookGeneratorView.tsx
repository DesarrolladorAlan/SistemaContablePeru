import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FolderDown,
  GitMerge,
  Play,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  Account,
  CashBankMovement,
  ExportLog,
  GeneratedBookArtifact,
  InventoryItem,
  InventoryMovement,
  JournalEntry,
  NonResidentPurchase,
  OrchestratorRunResult,
  PurchaseDoc,
  SaleDoc,
  SufficiencyCheckResult,
  Taxpayer,
} from '../types';
import { BOOK_DISPLAY_LABELS, chequearSuficiencia } from '../lib/requerimientosLibro';
import { derivarAsientos, GeneradorLibros } from '../lib/generadorLibros';
import {
  createExportLog,
  upsertDerivedCashBankMovements,
  upsertDerivedJournalEntries,
} from '../lib/firestoreRepo';
import { saveTxtBatchToDirectory, saveTxtFileWithPicker } from '../lib/sunatTxtEngine';
import { fmtAmount } from '../lib/validators';
import { btnPrimary, btnSecondary, PageHeader, StatusNotice } from '../components/UiPrimitives';

interface BookGeneratorViewProps {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  nonResident: NonResidentPurchase[];
  accounts: Account[];
  journal: JournalEntry[];
  cashBank: CashBankMovement[];
  inventoryItems?: InventoryItem[];
  inventoryMovements?: InventoryMovement[];
  exportLogs: ExportLog[];
  onRefresh: () => Promise<void> | void;
  onNavigateToDoc: (collection: 'sales' | 'purchases' | 'nondom', docId: string) => void;
}

const STEP_STATUS_META: Record<
  'OK' | 'WARN' | 'BLOCKED' | 'SKIPPED',
  { label: string; className: string }
> = {
  OK: { label: 'OK', className: 'text-emerald-700' },
  WARN: { label: 'Alerta', className: 'text-amber-700' },
  BLOCKED: { label: 'Bloqueado', className: 'text-red-700' },
  SKIPPED: { label: 'Omitido', className: 'text-[#64748B]' },
};

export function BookGeneratorView({
  taxpayer,
  period,
  sales,
  purchases,
  nonResident,
  accounts,
  journal,
  cashBank,
  inventoryItems = [],
  inventoryMovements = [],
  exportLogs,
  onRefresh,
  onNavigateToDoc,
}: BookGeneratorViewProps) {
  const [requestedMode, setRequestedMode] = useState<'AUTO' | 'SIRE' | 'PLE_LEGACY'>('AUTO');
  const [encoding, setEncoding] = useState<'UTF-8' | 'ASCII'>('UTF-8');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'warning' | 'error' | 'info';
    title?: string;
    message: string;
  } | null>(null);

  const [manualSufficiency, setManualSufficiency] = useState<SufficiencyCheckResult | null>(null);
  const [runResult, setRunResult] = useState<OrchestratorRunResult | null>(null);
  const [expandedDerived, setExpandedDerived] = useState<Record<string, boolean>>({});
  const [previewArtifact, setPreviewArtifact] = useState<GeneratedBookArtifact | null>(null);

  // Chequeo reactivo de suficiencia para estado inmediato
  const liveSufficiency = useMemo(
    () =>
      chequearSuficiencia({
        taxpayer,
        period,
        sales,
        purchases,
        nonResident,
        accounts,
        journal,
        cashBank,
        inventoryItems,
        inventoryMovements,
      }),
    [taxpayer, period, sales, purchases, nonResident, accounts, journal, cashBank, inventoryItems, inventoryMovements]
  );

  const sufficiency = manualSufficiency ?? liveSufficiency;

  const periodCounts = useMemo(() => {
    const s = sales.filter((x) => x.period === period).length;
    const p = purchases.filter((x) => x.period === period).length;
    const nd =
      nonResident.filter((x) => x.period === period).length +
      purchases.filter((x) => x.period === period && x.isNonResident).length;
    const j = journal.filter((x) => x.period === period).length;
    const cb = cashBank.filter((x) => x.period === period).length;
    return { s, p, nd, j, cb };
  }, [period, sales, purchases, nonResident, journal, cashBank]);

  function handleCheckSufficiency() {
    const check = chequearSuficiencia({
      taxpayer,
      period,
      sales,
      purchases,
      nonResident,
      accounts,
      journal,
      cashBank,
      inventoryItems,
      inventoryMovements,
    });
    setManualSufficiency(check);
    setFeedback({
      tone: check.overallReady ? 'success' : 'warning',
      title: check.overallReady ? 'Suficiencia verificada' : 'Faltan campos obligatorios',
      message: check.overallReady
        ? `Todos los campos obligatorios están completos. ${check.totalDerived} campo(s) opcional(es) se derivarán con reglas SUNAT/PCGE.`
        : `Se encontraron ${check.totalBlockers} bloqueante(s) en comprobantes de origen. Haz clic en cada enlace para completarlos antes de exportar.`,
    });
  }

  async function handleDeriveOnly() {
    setBusy(true);
    setFeedback(null);
    try {
      const check = chequearSuficiencia({
        taxpayer,
        period,
        sales,
        purchases,
        nonResident,
        accounts,
        journal,
        cashBank,
        inventoryItems,
        inventoryMovements,
      });
      setManualSufficiency(check);
      if (!check.overallReady) {
        setFeedback({
          tone: 'error',
          title: 'Derivación bloqueada',
          message: `Completa primero los ${check.totalBlockers} campo(s) obligatorio(s) faltante(s) para derivar asientos sin inventar datos.`,
        });
        return;
      }

      const derived = derivarAsientos({
        taxpayer,
        period,
        sales,
        purchases,
        nonResident,
        accounts,
      });

      const existingJIds = new Set(journal.map((j) => j.id));
      const existingCbIds = new Set(cashBank.map((m) => m.id));

      const [jRes, cbRes] = await Promise.all([
        upsertDerivedJournalEntries(
          taxpayer.id,
          derived.journalIds.map((id, idx) => ({ id, data: derived.journalEntries[idx] })),
          existingJIds
        ),
        upsertDerivedCashBankMovements(
          taxpayer.id,
          derived.cashBankIds.map((id, idx) => ({ id, data: derived.cashBankMovements[idx] })),
          existingCbIds
        ),
      ]);

      await onRefresh();
      setFeedback({
        tone: 'success',
        title: 'Asientos y Caja/Bancos derivados',
        message: `Diario: ${jRes.created} creada(s), ${jRes.updated} actualizada(s). Caja/Bancos: ${cbRes.created} creado(s), ${cbRes.updated} actualizado(s).`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Error al derivar asientos',
        message: err instanceof Error ? err.message : 'Ocurrió un error al persistir los asientos.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRunOrchestrator() {
    setBusy(true);
    setFeedback(null);
    try {
      const orchestrator = new GeneradorLibros();
      const result = await orchestrator.ejecutar({
        taxpayer,
        period,
        requestedMode,
        sales,
        purchases,
        nonResident,
        accounts,
        existingJournal: journal,
        existingCashBank: cashBank,
        existingExportLogs: exportLogs,
        inventoryItems,
        inventoryMovements,
      });
      setRunResult(result);
      setManualSufficiency(result.sufficiency);

      if (!result.completed) {
        setFeedback({
          tone: 'error',
          title: 'Ejecución detenida en Paso 2',
          message: result.blockedReason || 'Faltan campos obligatorios SUNAT.',
        });
        return;
      }

      // Persistir de forma idempotente los asientos y movimientos derivados
      const existingJIds = new Set(journal.map((j) => j.id));
      const existingCbIds = new Set(cashBank.map((m) => m.id));
      const [jRes, cbRes] = await Promise.all([
        upsertDerivedJournalEntries(
          taxpayer.id,
          result.derivedJournalIds.map((id, idx) => ({
            id,
            data: result.derivedJournalEntries[idx],
          })),
          existingJIds
        ),
        upsertDerivedCashBankMovements(
          taxpayer.id,
          result.derivedCashBankIds.map((id, idx) => ({
            id,
            data: result.derivedCashBankMovements[idx],
          })),
          existingCbIds
        ),
      ]);

      await onRefresh();

      const hasWarnings =
        !result.reconciliation.ok ||
        !result.doubleEntryOk ||
        !result.cashBankBalanceOk ||
        result.artifacts.some((a) => a.errors.length > 0);

      setFeedback({
        tone: hasWarnings ? 'warning' : 'success',
        title: hasWarnings
          ? `Lote ${result.batchId} generado con observaciones`
          : `Lote ${result.batchId} listo para exportar`,
        message: `10 pasos ejecutados. Diario: ${jRes.created} nuevas / ${jRes.updated} act. · Caja/Bancos: ${cbRes.created} nuevos / ${cbRes.updated} act. · ${result.artifacts.length} archivo(s) TXT preparado(s).`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Error en GeneradorLibros',
        message: err instanceof Error ? err.message : 'No se pudo completar la orquestación.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadArtifact(art: GeneratedBookArtifact) {
    if (art.blockedBySireAntiDup) {
      setFeedback({
        tone: 'warning',
        title: 'Descarga bloqueada por regla anti-duplicidad SIRE',
        message: `El archivo ${art.fileName} corresponde a un código PLE histórico bloqueado porque el contribuyente está incorporado al SIRE.`,
      });
      return;
    }
    try {
      const saveRes = await saveTxtFileWithPicker(art.fileName, art.content, encoding);
      if (saveRes.cancelled) {
        return;
      }
      await createExportLog(taxpayer.id, {
        period,
        bookCode: art.bookCode,
        regime: art.regime,
        fileName: saveRes.fileName,
        rowCount: art.rowCount,
        encoding,
        checksum: art.checksum,
        version: art.version,
        batchId: runResult?.batchId,
        reconciliationOk: runResult?.reconciliation.ok ?? true,
      });
      await onRefresh();
      setFeedback({
        tone: 'success',
        title:
          saveRes.method === 'picker'
            ? 'Archivo TXT guardado en tu PC y registrado'
            : 'Archivo TXT descargado y registrado',
        message:
          saveRes.method === 'picker'
            ? `Se guardó ${saveRes.fileName} en la carpeta elegida · Constancia v${art.version} (SHA-256 ${art.checksum}).`
            : `Tu navegador o la vista embebida no permitió abrir el selector de carpetas, así que se descargó ${saveRes.fileName} en tu carpeta de descargas · Constancia v${art.version} (SHA-256 ${art.checksum}).`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Error al guardar o registrar constancia',
        message: err instanceof Error ? err.message : 'No se pudo completar el guardado del archivo.',
      });
    }
  }

  async function handleSaveBatchToFolder() {
    if (!runResult || !runResult.completed) return;
    const validArts = runResult.artifacts.filter(
      (a) => !a.blockedBySireAntiDup && a.errors.length === 0
    );
    if (validArts.length === 0) return;

    try {
      const saveRes = await saveTxtBatchToDirectory(
        validArts.map((a) => ({ fileName: a.fileName, content: a.content })),
        encoding
      );
      if (saveRes.cancelled) return;

      setBusy(true);
      for (const art of validArts) {
        await createExportLog(taxpayer.id, {
          period,
          bookCode: art.bookCode,
          regime: art.regime,
          fileName: art.fileName,
          rowCount: art.rowCount,
          encoding,
          checksum: art.checksum,
          version: art.version,
          batchId: runResult.batchId,
          reconciliationOk: runResult.reconciliation.ok,
        });
      }
      await onRefresh();
      setFeedback({
        tone: 'success',
        title:
          saveRes.method === 'directory'
            ? `Lote guardado en "${saveRes.directoryName || 'carpeta seleccionada'}"`
            : 'Lote descargado en tu carpeta de descargas',
        message:
          saveRes.method === 'directory'
            ? `Se guardaron ${saveRes.savedCount} archivo(s) TXT y se registraron sus constancias del lote ${runResult.batchId}.`
            : `La vista embebida o navegador no permitió abrir el selector de carpeta; se descargaron ${saveRes.savedCount} archivo(s) TXT y se registraron sus constancias (${runResult.batchId}).`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Error guardando lote en carpeta',
        message: err instanceof Error ? err.message : 'No se pudieron guardar los archivos del lote.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleLogAllBatch() {
    if (!runResult || !runResult.completed) return;
    const validArts = runResult.artifacts.filter(
      (a) => !a.blockedBySireAntiDup && a.errors.length === 0
    );
    if (validArts.length === 0) return;

    setBusy(true);
    try {
      for (const art of validArts) {
        await createExportLog(taxpayer.id, {
          period,
          bookCode: art.bookCode,
          regime: art.regime,
          fileName: art.fileName,
          rowCount: art.rowCount,
          encoding,
          checksum: art.checksum,
          version: art.version,
          batchId: runResult.batchId,
          reconciliationOk: runResult.reconciliation.ok,
        });
      }
      await onRefresh();
      setFeedback({
        tone: 'success',
        title: 'Constancias del lote registradas',
        message: `Se registraron ${validArts.length} constancia(s) versionada(s) bajo el lote ${runResult.batchId}.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Error registrando constancias',
        message: err instanceof Error ? err.message : 'No se pudieron guardar las constancias.',
      });
    } finally {
      setBusy(false);
    }
  }

  const toggleDerived = (bookKey: string) =>
    setExpandedDerived((prev) => ({ ...prev, [bookKey]: !prev[bookKey] }));

  const bookOrder = Object.keys(BOOK_DISPLAY_LABELS) as Array<keyof typeof BOOK_DISPLAY_LABELS>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Generador de Libros (10 pasos)"
        description="No se digitan libros, se derivan. Verifica suficiencia contra reglas SUNAT, deriva Diario y Caja/Bancos con trazabilidad, concilia totales y emite TXT de 33 caracteres."
        actions={
          <>
            <select
              aria-label="Modo de generación"
              value={requestedMode}
              onChange={(e) => setRequestedMode(e.target.value as 'AUTO' | 'SIRE' | 'PLE_LEGACY')}
              className="h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#144587]"
            >
              <option value="AUTO">Modo: Automático (según SIRE)</option>
              <option value="SIRE">Modo: SIRE (RVIE / RCE)</option>
              <option value="PLE_LEGACY">Modo: PLE histórico (prueba bloqueo)</option>
            </select>
            <select
              aria-label="Codificación TXT"
              value={encoding}
              onChange={(e) => setEncoding(e.target.value as 'UTF-8' | 'ASCII')}
              className="h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#144587]"
            >
              <option value="UTF-8">UTF-8</option>
              <option value="ASCII">ASCII</option>
            </select>
          </>
        }
      />

      {/* Resumen operativo y botones de acción */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="text-xs text-[#334155] flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono font-semibold text-[#0F172A]">{taxpayer.ruc}</span>
            <span className="text-[#94A3B8]">·</span>
            <span>Período <span className="font-mono font-semibold text-[#0F172A]">{period}</span></span>
            <span className="text-[#94A3B8]">·</span>
            <span>Ventas: <span className="font-mono tabular-nums">{periodCounts.s}</span></span>
            <span className="text-[#94A3B8]">·</span>
            <span>Compras: <span className="font-mono tabular-nums">{periodCounts.p}</span></span>
            <span className="text-[#94A3B8]">·</span>
            <span>No Dom.: <span className="font-mono tabular-nums">{periodCounts.nd}</span></span>
            <span className="text-[#94A3B8]">·</span>
            <span>Asientos: <span className="font-mono tabular-nums">{periodCounts.j}</span></span>
            <span className="text-[#94A3B8]">·</span>
            <span>Caja/Bancos: <span className="font-mono tabular-nums">{periodCounts.cb}</span></span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCheckSufficiency}
              disabled={busy}
              className={btnSecondary}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Verificar suficiencia
            </button>
            <button
              type="button"
              onClick={handleDeriveOnly}
              disabled={busy}
              className={btnSecondary}
            >
              <GitMerge className="w-3.5 h-3.5" />
              Derivar asientos y Caja/Bancos
            </button>
            <button
              type="button"
              onClick={handleRunOrchestrator}
              disabled={busy}
              className={btnPrimary}
            >
              <Play className="w-3.5 h-3.5" />
              {busy ? 'Procesando...' : 'Ejecutar GeneradorLibros'}
            </button>
          </div>
        </div>
      </section>

      {feedback && (
        <StatusNotice tone={feedback.tone} title={feedback.title}>
          {feedback.message}
        </StatusNotice>
      )}

      {/* Paso 1: Matriz de suficiencia por libro */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              Análisis de suficiencia por libro
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Los campos obligatorios faltantes bloquean la generación. Los opcionales se derivan con la regla por defecto declarada en <span className="font-mono">requerimientos_libro</span>.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-[#334155]">
            <span className={sufficiency.overallReady ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
              {sufficiency.totalBlockers} bloqueante(s)
            </span>
            <span className="text-[#94A3B8] mx-1.5">·</span>
            <span className="text-[#64748B]">{sufficiency.totalDerived} derivado(s)</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {bookOrder.map((key) => {
            const rep = sufficiency.books[key];
            const isDerivedOpen = !!expandedDerived[key];
            return (
              <div
                key={key}
                className="bg-white border border-[#E2E6EC] rounded-lg p-4 flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] truncate">
                      {rep.label}
                    </div>
                    <div className="mt-1 text-xs text-[#64748B] font-mono tabular-nums">
                      Obligatorios: {rep.completos}/{rep.obligatorioTotal}
                      <span className="mx-1.5 text-[#CBD5E1]">·</span>
                      {rep.ready ? (
                        <span className="text-emerald-700 font-sans font-medium">Listo</span>
                      ) : (
                        <span className="text-red-700 font-sans font-medium">
                          {rep.bloqueantes.length} faltante(s)
                        </span>
                      )}
                    </div>
                  </div>
                  {rep.ready ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                </div>

                {rep.bloqueantes.length > 0 && (
                  <div className="space-y-2 border-t border-[#F1F5F9] pt-2.5">
                    {rep.bloqueantes.slice(0, 6).map((b, i) => {
                      const canJump =
                        b.sourceDocId &&
                        (b.sourceCollection === 'sales' ||
                          b.sourceCollection === 'purchases' ||
                          b.sourceCollection === 'nondom');
                      return (
                        <div key={`${b.campoModelo}-${i}`} className="text-xs leading-relaxed">
                          <div className="text-red-800">{b.message}</div>
                          <div className="text-[11px] text-[#64748B] flex items-center justify-between gap-2 mt-0.5">
                            <span className="font-mono">{b.normaSunat}</span>
                            {canJump && (
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigateToDoc(
                                    b.sourceCollection as 'sales' | 'purchases' | 'nondom',
                                    b.sourceDocId!
                                  )
                                }
                                className="inline-flex items-center gap-1 text-[#144587] hover:underline font-medium cursor-pointer shrink-0"
                              >
                                Completar
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {rep.bloqueantes.length > 6 && (
                      <div className="text-[11px] text-[#64748B]">
                        + {rep.bloqueantes.length - 6} bloqueante(s) adicional(es).
                      </div>
                    )}
                  </div>
                )}

                {rep.derivados.length > 0 && (
                  <div className="border-t border-[#F1F5F9] pt-2 mt-auto">
                    <button
                      type="button"
                      onClick={() => toggleDerived(key)}
                      className="w-full flex items-center justify-between text-xs text-[#334155] hover:text-[#0F172A] cursor-pointer"
                    >
                      <span>{rep.derivados.length} campo(s) derivado(s)</span>
                      {isDerivedOpen ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {isDerivedOpen && (
                      <ul className="mt-2 space-y-1.5 max-h-44 overflow-y-auto pr-1 text-[11px] text-[#475569]">
                        {rep.derivados.map((d, i) => (
                          <li key={`${d.campoModelo}-d-${i}`} className="leading-snug">
                            <span className="font-mono text-[#0F172A]">{d.campoModelo}</span>
                            {d.derivedDefault && (
                              <span className="text-[#64748B]"> → {d.derivedDefault}</span>
                            )}
                            <div className="text-[#64748B]">{d.sourceLabel} · {d.message}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Resultado de la ejecución de 10 pasos */}
      {runResult && (
        <>
          <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Pipeline de ejecución — 10 pasos
                </h2>
                <p className="text-xs text-[#64748B] font-mono mt-0.5">
                  Lote {runResult.batchId} · RUC {runResult.ruc} · Período {runResult.period}
                </p>
              </div>
              {runResult.completed && (
                <div className="text-xs text-[#334155] font-mono tabular-nums">
                  Debe: S/ {fmtAmount(runResult.totalDebit)}
                  <span className="text-[#CBD5E1] mx-1.5">·</span>
                  Haber: S/ {fmtAmount(runResult.totalCredit)}
                </div>
              )}
            </div>

            <div className="divide-y divide-[#F1F5F9]">
              {runResult.steps.map((s) => {
                const meta = STEP_STATUS_META[s.status];
                return (
                  <div
                    key={s.step}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4 text-xs"
                  >
                    <div className="flex items-center gap-2.5 sm:w-72 shrink-0">
                      <span className="font-mono text-[#64748B] w-5 tabular-nums">
                        {String(s.step).padStart(2, '0')}
                      </span>
                      <span className={`font-semibold w-16 shrink-0 ${meta.className}`}>
                        {meta.label}
                      </span>
                      <span className="font-medium text-[#0F172A] truncate">{s.title}</span>
                    </div>
                    <div className="min-w-0 flex-1 text-[#475569]">
                      <div>{s.detail}</div>
                      {s.metrics && s.metrics.length > 0 && (
                        <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                          {s.metrics.join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Alertas de sobregiro en Caja y Bancos */}
          {runResult.overdraftWarnings.length > 0 && (
            <StatusNotice
              tone="warning"
              title="Alertas de sobregiro en cuentas 10x (Caja y Bancos)"
            >
              <ul className="list-disc pl-4 space-y-1 text-xs mt-1">
                {runResult.overdraftWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </StatusNotice>
          )}

          {/* Conciliación Registros SUNAT vs Libro Diario */}
          {runResult.reconciliation.lines.length > 0 && (
            <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Conciliación: Registros tributarios vs Libro Diario
                </h2>
                <span
                  className={`text-xs font-medium ${
                    runResult.reconciliation.ok ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {runResult.reconciliation.ok
                    ? `Cuadrado (tolerancia ±${runResult.reconciliation.tolerance.toFixed(2)})`
                    : 'Revisar diferencias'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                      <th className="py-2 pr-4">Concepto</th>
                      <th className="py-2 pr-4">Libro</th>
                      <th className="py-2 pr-4 text-right">Total Registro</th>
                      <th className="py-2 pr-4 text-right">Total Diario</th>
                      <th className="py-2 pr-4 text-right">Diferencia</th>
                      <th className="py-2 text-right">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {runResult.reconciliation.lines.map((line) => (
                      <tr key={line.concept}>
                        <td className="py-2.5 pr-4 font-medium text-[#0F172A]">{line.concept}</td>
                        <td className="py-2.5 pr-4 font-mono text-[#64748B]">{line.bookRef}</td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                          {fmtAmount(line.registerTotal)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                          {fmtAmount(line.journalTotal)}
                        </td>
                        <td
                          className={`py-2.5 pr-4 text-right font-mono tabular-nums ${
                            line.ok ? 'text-[#334155]' : 'text-amber-700 font-semibold'
                          }`}
                        >
                          {fmtAmount(line.difference)}
                        </td>
                        <td className="py-2.5 text-right">
                          {line.ok ? (
                            <span className="text-emerald-700 font-medium">OK</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Dif
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Artefactos TXT generados */}
          {runResult.artifacts.length > 0 && (
            <section className="bg-white border border-[#E2E6EC] rounded-lg p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#0F172A]">
                    Archivos TXT generados (nomenclatura 33 caracteres)
                  </h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Separador <span className="font-mono">|</span> · Codificación {encoding} · Checksum SHA-256 · Control anti-duplicidad SIRE activo.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveBatchToFolder}
                    disabled={busy}
                    className={btnPrimary}
                  >
                    <FolderDown className="w-3.5 h-3.5" />
                    Guardar lote en carpeta...
                  </button>
                  <button
                    type="button"
                    onClick={handleLogAllBatch}
                    disabled={busy}
                    className={btnSecondary}
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Solo registrar constancias
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                      <th className="py-2 pr-4">Libro</th>
                      <th className="py-2 pr-4">Régimen</th>
                      <th className="py-2 pr-4">Nombre de archivo</th>
                      <th className="py-2 pr-4 text-right">Ver.</th>
                      <th className="py-2 pr-4 text-right">Filas</th>
                      <th className="py-2 pr-4">SHA-256</th>
                      <th className="py-2 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {runResult.artifacts.map((art) => {
                      const baseLen = art.fileName.replace(/\.TXT$/i, '').length;
                      return (
                        <tr key={art.book + art.bookCode}>
                          <td className="py-2.5 pr-4">
                            <div className="font-medium text-[#0F172A]">
                              {BOOK_DISPLAY_LABELS[art.book]}
                            </div>
                            <div className="text-[11px] font-mono text-[#64748B]">
                              {art.bookCode}
                              {art.blockedBySireAntiDup && (
                                <span className="ml-2 text-amber-700 font-sans">
                                  Bloqueado por SIRE (anti-duplicidad)
                                </span>
                              )}
                              {art.errors.length > 0 && (
                                <span className="ml-2 text-red-700 font-sans">
                                  {art.errors.length} error(es)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 pr-4 font-mono">{art.regime}</td>
                          <td className="py-2.5 pr-4">
                            <div className="font-mono text-[#0F172A]">{art.fileName}</div>
                            <div className="text-[11px] font-mono text-[#64748B]">
                              {baseLen} caracteres base
                            </div>
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                            v{art.version}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                            {art.rowCount}
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-[#64748B]">{art.checksum}</td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewArtifact(art)}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-[#CBD5E1] text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadArtifact(art)}
                                disabled={art.blockedBySireAntiDup}
                                title="Elegir dónde guardar este archivo TXT en tu PC"
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-[#144587] hover:bg-[#0F356A] text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Guardar
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {/* Modal de vista previa TXT */}
      {previewArtifact && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Vista previa ${previewArtifact.fileName}`}
        >
          <div className="bg-white border border-[#E2E6EC] rounded-lg max-w-4xl w-full max-h-[85vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-sm font-semibold text-[#0F172A] truncate">
                  {previewArtifact.fileName}
                </div>
                <div className="text-xs text-[#64748B] mt-0.5 font-mono">
                  {BOOK_DISPLAY_LABELS[previewArtifact.book]} · {previewArtifact.rowCount} fila(s) · v{previewArtifact.version} · {previewArtifact.checksum}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewArtifact(null)}
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="Cerrar vista previa"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-auto flex-1">
              {previewArtifact.errors.length > 0 && (
                <div className="mb-3">
                  <StatusNotice tone="error" title="Observaciones de validación">
                    <ul className="list-disc pl-4 text-xs space-y-0.5">
                      {previewArtifact.errors.map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </StatusNotice>
                </div>
              )}
              {previewArtifact.warnings.length > 0 && (
                <div className="mb-3">
                  <StatusNotice tone="warning" title="Advertencias">
                    <ul className="list-disc pl-4 text-xs space-y-0.5">
                      {previewArtifact.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </StatusNotice>
                </div>
              )}
              <pre className="bg-[#0F172A] text-slate-100 rounded-md p-4 text-xs font-mono overflow-x-auto leading-relaxed whitespace-pre">
                {previewArtifact.content || '(Archivo vacío — sin movimientos para el período)'}
              </pre>
            </div>
            <div className="px-5 py-3 border-t border-[#E2E6EC] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewArtifact(null)}
                className={btnSecondary}
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={previewArtifact.blockedBySireAntiDup}
                onClick={() => handleDownloadArtifact(previewArtifact)}
                className={btnPrimary}
              >
                <Download className="w-3.5 h-3.5" />
                Guardar TXT...
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
