import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileText, ShieldAlert } from 'lucide-react';
import {
  BookKey,
  CashBankMovement,
  ExportLog,
  InventoryItem,
  InventoryMovement,
  JournalEntry,
  NonResidentPurchase,
  PurchaseDoc,
  SaleDoc,
  Taxpayer,
} from '../types';
import { requestServerConstancia } from '../lib/apiClient';
import { createExportLog } from '../lib/firestoreRepo';
import {
  generateCashBankTxt,
  generateInventoryBalanceSheetTxt,
  generateInventoryDetail20Txt,
  generateJournalTxt,
  generateLedgerTxt,
  generateNonResidentTxt,
  generatePhysicalInventoryTxt,
  generatePurchasesTxt,
  generateSalesTxt,
  generateTrialBalance317Txt,
  generateValuedInventoryTxt,
  saveTxtFileWithPicker,
} from '../lib/sunatTxtEngine';
import { computeSha256Hex, isPeriodInSire } from '../lib/validators';
import {
  btnPrimary,
  btnSecondary,
  PageHeader,
  StatusNotice,
} from '../components/UiPrimitives';

const BOOKS: Array<{ key: BookKey; label: string; hint: string }> = [
  { key: 'RVIE', label: 'Registro de Ventas e Ingresos', hint: 'RVIE (SIRE) / 140100 (PLE)' },
  { key: 'RCE', label: 'Registro de Compras', hint: 'RCE (SIRE) / 080100 (PLE)' },
  { key: 'NO_DOM', label: 'Compras – No Domiciliados', hint: 'Anexo 9 · 080500 (SIRE)' },
  { key: 'DIARIO', label: 'Libro Diario', hint: '050100 (5.1) / 050200 (5.3)' },
  { key: 'MAYOR', label: 'Libro Mayor', hint: '060100 (6.1)' },
  { key: 'CAJA', label: 'Caja y Bancos — Efectivo', hint: '010100 (1.1)' },
  { key: 'BANCOS', label: 'Caja y Bancos — Bancos', hint: '010200 (1.2)' },
  { key: 'INV_BAL_31', label: 'Inv. y Balances — Sit. Financiera', hint: '030100 (3.1 · RMT > 300 UIT)' },
  { key: 'INV_BAL_37', label: 'Inv. y Balances — Cta. 20 / 21', hint: '030700 (3.7 · RMT > 300 UIT)' },
  { key: 'INV_BAL_317', label: 'Inv. y Balances — Bal. Comprob.', hint: '031700 (3.17 · RMT > 300 UIT)' },
  { key: 'INV_FISICO', label: 'Inv. Permanente Unidades Físicas', hint: '120100 (12.1 · 500–1,500 UIT)' },
  { key: 'INV_VALORIZADO', label: 'Inv. Permanente Valorizado', hint: '130100 (13.1 · > 1,500 UIT)' },
];

export function ExportTxtView({
  taxpayer,
  period,
  sales,
  purchases,
  nonResident,
  journal,
  cashBank,
  inventoryItems = [],
  inventoryMovements = [],
  exportLogs,
  onRefresh,
}: {
  taxpayer: Taxpayer;
  period: string;
  sales: SaleDoc[];
  purchases: PurchaseDoc[];
  nonResident: NonResidentPurchase[];
  journal: JournalEntry[];
  cashBank: CashBankMovement[];
  inventoryItems?: InventoryItem[];
  inventoryMovements?: InventoryMovement[];
  exportLogs: ExportLog[];
  onRefresh: () => Promise<void>;
}) {
  const [selectedBook, setSelectedBook] = useState<BookKey>('RVIE');
  const [salesPurchasesMode, setSalesPurchasesMode] = useState<'AUTO' | 'PLE_LEGACY' | 'SIRE'>('AUTO');
  const [journalOverride, setJournalOverride] = useState<'DEFAULT' | '050100' | '050200'>('DEFAULT');
  const [encoding, setEncoding] = useState<'UTF-8' | 'ASCII'>('UTF-8');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const inSire = isPeriodInSire(taxpayer.sireEnabled, taxpayer.sireStartDate, period);

  const result = useMemo(() => {
    switch (selectedBook) {
      case 'RVIE':
        return generateSalesTxt({ taxpayer, period, sales, requestedMode: salesPurchasesMode });
      case 'RCE':
        return generatePurchasesTxt({ taxpayer, period, purchases, requestedMode: salesPurchasesMode });
      case 'NO_DOM':
        return generateNonResidentTxt({ taxpayer, period, items: nonResident });
      case 'DIARIO':
        return generateJournalTxt({
          taxpayer,
          period,
          entries: journal,
          formatOverride: journalOverride === 'DEFAULT' ? undefined : journalOverride,
        });
      case 'MAYOR':
        return generateLedgerTxt({ taxpayer, period, entries: journal });
      case 'CAJA':
        return generateCashBankTxt({ taxpayer, period, movements: cashBank, kind: '010100' });
      case 'BANCOS':
        return generateCashBankTxt({ taxpayer, period, movements: cashBank, kind: '010200' });
      case 'INV_BAL_31':
        return generateInventoryBalanceSheetTxt({ taxpayer, period, entries: journal });
      case 'INV_BAL_37':
        return generateInventoryDetail20Txt({
          taxpayer,
          period,
          items: inventoryItems,
          movements: inventoryMovements,
        });
      case 'INV_BAL_317':
        return generateTrialBalance317Txt({ taxpayer, period, entries: journal });
      case 'INV_FISICO':
        return generatePhysicalInventoryTxt({
          taxpayer,
          period,
          items: inventoryItems,
          movements: inventoryMovements,
        });
      case 'INV_VALORIZADO':
        return generateValuedInventoryTxt({
          taxpayer,
          period,
          items: inventoryItems,
          movements: inventoryMovements,
        });
    }
  }, [
    selectedBook,
    taxpayer,
    period,
    sales,
    purchases,
    nonResident,
    journal,
    cashBank,
    inventoryItems,
    inventoryMovements,
    salesPurchasesMode,
    journalOverride,
  ]);

  const canExport = !result.blockedBySireRule && result.validationErrors.length === 0;

  async function handleExport() {
    if (!canExport) return;
    setError('');
    setNotice('');
    try {
      const saveRes = await saveTxtFileWithPicker(result.fileName, result.content, encoding);
      if (saveRes.cancelled) {
        return;
      }

      setBusy(true);
      let checksum = '';
      try {
        const srv = await requestServerConstancia({
          fileName: saveRes.fileName,
          content: result.content,
          encoding,
        });
        checksum = srv.checksum;
      } catch {
        checksum = await computeSha256Hex(result.content);
      }

      await createExportLog(taxpayer.id, {
        period,
        bookCode: result.bookCode,
        regime: result.regime,
        fileName: saveRes.fileName,
        rowCount: result.rowCount,
        encoding,
        checksum,
      });
      await onRefresh();
      setNotice(
        saveRes.method === 'picker'
          ? `Archivo ${saveRes.fileName} guardado en la carpeta elegida (${result.rowCount} filas) · Constancia SHA-256 registrada.`
          : `Tu navegador o vista embebida no permitió abrir el selector de carpeta; ${saveRes.fileName} se descargó en Descargas (${result.rowCount} filas) · Constancia SHA-256 registrada.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error generando exportación TXT.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Exportación TXT (PLE y SIRE)"
        description={`Validación previa de campos, nomenclatura exacta de 33 caracteres y constancia SHA-256 · RUC ${taxpayer.ruc} · Período ${period}.`}
        actions={
          <button
            type="button"
            onClick={handleExport}
            disabled={busy || !canExport}
            className={btnPrimary}
          >
            <Download className="w-4 h-4" />
            Guardar TXT...
          </button>
        }
      />

      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-medium text-[#64748B] px-1 mb-2">Libros disponibles</div>
          {BOOKS.map((b) => {
            const active = b.key === selectedBook;
            return (
              <button
                key={b.key}
                type="button"
                onClick={() => setSelectedBook(b.key)}
                className={`w-full text-left px-4 py-3 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-white border-[#144587] text-[#0F172A]'
                    : 'bg-white border-[#E2E6EC] text-[#334155] hover:border-[#CBD5E1]'
                }`}
              >
                <div className="text-sm font-semibold">{b.label}</div>
                <div className="text-xs font-mono text-[#64748B] mt-0.5">{b.hint}</div>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-8 space-y-5">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <div className="text-xs text-[#64748B]">Libro seleccionado · {result.regime}</div>
                <h2 className="font-display text-lg font-semibold text-[#0F172A]">
                  {result.bookLabel}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Codificación de archivo"
                  className="h-9 px-3 rounded-md border border-[#CBD5E1] text-xs font-mono bg-white"
                  value={encoding}
                  onChange={(e) => setEncoding(e.target.value as 'UTF-8' | 'ASCII')}
                >
                  <option value="UTF-8">UTF-8</option>
                  <option value="ASCII">ASCII</option>
                </select>
              </div>
            </div>

            {(selectedBook === 'RVIE' || selectedBook === 'RCE') && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9]">
                <span className="text-xs text-[#64748B] mr-1">Modo de generación:</span>
                {([
                  ['AUTO', `Automático (${inSire ? 'SIRE' : 'PLE'})`],
                  ['SIRE', 'SIRE (140400/080400)'],
                  ['PLE_LEGACY', 'PLE histórico (140100/080100)'],
                ] as const).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSalesPurchasesMode(m)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      salesPurchasesMode === m
                        ? 'bg-[#144587] text-white border-[#144587]'
                        : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {selectedBook === 'DIARIO' && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9]">
                <span className="text-xs text-[#64748B] mr-1">Formato Diario:</span>
                {([
                  ['DEFAULT', `Predeterminado del RUC (${taxpayer.journalFormat})`],
                  ['050100', '5.1 General (050100)'],
                  ['050200', '5.3 Simplificado (050200)'],
                ] as const).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setJournalOverride(m)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      journalOverride === m
                        ? 'bg-[#144587] text-white border-[#144587]'
                        : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="bg-[#F8FAFC] border border-[#E2E6EC] rounded-md p-4">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs font-medium text-[#64748B]">
                  Nomenclatura reglamentaria SUNAT
                </span>
                <span className={`text-xs font-mono font-semibold ${result.baseNameLength === 33 ? 'text-emerald-700' : 'text-red-700'}`}>
                  {result.baseNameLength} / 33 caracteres base
                </span>
              </div>
              <div className="font-mono text-sm font-semibold text-[#0F172A] break-all">
                {result.fileName}
              </div>
              <div className="mt-2 text-[11px] font-mono text-[#64748B] flex flex-wrap gap-x-3 gap-y-1">
                <span>LE (2)</span>
                <span>RUC:{taxpayer.ruc} (11)</span>
                <span>AAAAMM:{period} (6)</span>
                <span>00 (2)</span>
                <span>Libro:{result.bookCode} (6)</span>
                <span>00 (2)</span>
                <span>Op/Cont/Mon/PLE (4)</span>
              </div>
            </div>

            {result.validationErrors.length > 0 && (
              <StatusNotice
                tone="error"
                title={result.blockedBySireRule ? 'Duplicidad PLE / SIRE bloqueada' : 'Errores de validación previa'}
              >
                <ul className="list-disc pl-4 space-y-1">
                  {result.validationErrors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </StatusNotice>
            )}

            {result.validationWarnings.length > 0 && (
              <StatusNotice tone="warning" title="Advertencias tributarias">
                <ul className="list-disc pl-4 space-y-1">
                  {result.validationWarnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </StatusNotice>
            )}

            {canExport && (
              <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium">
                <CheckCircle2 className="w-4 h-4" />
                Validación conforme · {result.rowCount} {result.rowCount === 1 ? 'registro listo' : 'registros listos'} para exportar (separador palote |, sin CR/LF/TAB internos).
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-[#64748B]">Vista previa del archivo TXT</span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(result.content)}
                  disabled={!result.content}
                  className={btnSecondary}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Copiar TXT
                </button>
              </div>
              <pre className="bg-[#0F172A] text-slate-100 rounded-md p-4 text-xs font-mono overflow-x-auto max-h-72 leading-relaxed">
                {result.blockedBySireRule
                  ? 'Exportación bloqueada por regla anti-duplicidad SIRE (R.S. 112-2021/SUNAT).'
                  : result.content || '(Archivo vacío — se generará constancia sin información: indicador contenido = 0)'}
              </pre>
            </div>
          </div>

          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <h3 className="font-display text-sm font-semibold text-[#0F172A] mb-3">
              Constancias de exportación recientes
            </h3>
            {exportLogs.length === 0 ? (
              <p className="text-xs text-[#64748B]">Aún no se han generado descargas TXT para este RUC.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E6EC] text-left font-medium text-[#64748B]">
                      <th className="py-2 pr-3">Archivo</th>
                      <th className="py-2 pr-3">Régimen</th>
                      <th className="py-2 pr-3 text-right">Filas</th>
                      <th className="py-2 pr-3">Codif.</th>
                      <th className="py-2">SHA-256</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {exportLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-3 font-mono text-[#0F172A] whitespace-nowrap">{log.fileName}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">{log.regime} · {log.bookCode}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums text-right">{log.rowCount}</td>
                        <td className="py-2 pr-3 font-mono">{log.encoding}</td>
                        <td className="py-2 font-mono text-[#64748B] truncate max-w-[160px]">{log.checksum}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {result.blockedBySireRule && (
        <div className="mt-4 flex items-center gap-2 text-xs text-red-700">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          Cambia el modo de generación a Automático o SIRE para exportar este período sin duplicidad.
        </div>
      )}
    </div>
  );
}
