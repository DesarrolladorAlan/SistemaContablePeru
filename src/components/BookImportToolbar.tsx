import React, { useRef, useState } from 'react';
import { Download, HelpCircle, Upload, X } from 'lucide-react';
import {
  BOOK_TEMPLATES,
  downloadExcelTemplate,
  parseTabularFile,
} from '../lib/excelTemplates';
import { btnPrimary, btnSecondary, StatusNotice } from './UiPrimitives';

export interface ParsedImportPreview {
  validCount: number;
  warnings: string[];
  summaryText: string;
}

export function BookImportToolbar({
  bookId,
  onImportRows,
}: {
  bookId: keyof typeof BOOK_TEMPLATES;
  onImportRows: (rows: Array<Record<string, string>>) => Promise<{ imported: number; skipped: number; note?: string }>;
}) {
  const spec = BOOK_TEMPLATES[bookId];
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [pendingRows, setPendingRows] = useState<Array<Record<string, string>> | null>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    try {
      const headers = spec.columns.map((c) => c.header.toLowerCase());
      const rows = await parseTabularFile(file, headers);
      if (rows.length === 0) {
        setError('El archivo no contiene filas válidas para importar.');
        return;
      }
      setFileName(file.name);
      setPendingRows(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo seleccionado.');
    } finally {
      e.target.value = '';
    }
  }

  async function handleConfirm() {
    if (!pendingRows) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await onImportRows(pendingRows);
      setNotice(
        `Importación completada: ${result.imported} fila(s) registrada(s)${result.skipped > 0 ? `, ${result.skipped} omitida(s)` : ''}.${result.note ? ` ${result.note}` : ''}`
      );
      setPendingRows(null);
      setFileName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error durante la importación.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setShowHelp((v) => !v)}
          className={btnSecondary}
          title="Ver estructura y descargar formato Excel"
        >
          <HelpCircle className="w-4 h-4" />
          Formato Excel
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className={btnSecondary}
        >
          <Upload className="w-4 h-4" />
          Importar Excel / TXT
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv,.txt"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>

      {showHelp && (
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4 space-y-3 text-xs">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-display text-sm font-semibold text-[#0F172A]">
                Ayuda de importación — {spec.title}
              </div>
              <p className="text-[#64748B] mt-0.5">{spec.description}</p>
            </div>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              aria-label="Cerrar ayuda"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E2E6EC] text-left text-[#64748B]">
                  <th className="py-1.5 pr-3">Columna</th>
                  <th className="py-1.5 pr-3">Requerido</th>
                  <th className="py-1.5 pr-3">Ejemplo</th>
                  <th className="py-1.5">Regla</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {spec.columns.map((c) => (
                  <tr key={c.key}>
                    <td className="py-1.5 pr-3 font-mono text-[#0F172A]">{c.header}</td>
                    <td className="py-1.5 pr-3">{c.required ? 'Sí' : 'No'}</td>
                    <td className="py-1.5 pr-3 font-mono text-[#64748B]">{c.example}</td>
                    <td className="py-1.5 text-[#334155]">{c.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => downloadExcelTemplate(spec)}
              className={btnPrimary}
            >
              <Download className="w-4 h-4" />
              Descargar plantilla Excel (.xlsx)
            </button>
            <span className="text-[#64748B]">
              También acepta archivos planos .CSV o .TXT (separador `,`, `;`, tabulación o `|`).
            </span>
          </div>
        </div>
      )}

      {error && <StatusNotice tone="error">{error}</StatusNotice>}
      {notice && <StatusNotice tone="success">{notice}</StatusNotice>}

      {pendingRows && (
        <div className="bg-white border border-[#144587]/40 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm font-semibold text-[#0F172A]">
              Vista previa de importación: {fileName} ({pendingRows.length} filas)
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={handleConfirm} disabled={busy} className={btnPrimary}>
                {busy ? 'Importando...' : 'Confirmar importación'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingRows(null);
                  setFileName('');
                }}
                className={btnSecondary}
              >
                Cancelar
              </button>
            </div>
          </div>
          <div className="overflow-x-auto max-h-48">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E2E6EC] text-left text-[#64748B]">
                  {spec.columns.slice(0, 7).map((c) => (
                    <th key={c.key} className="py-1.5 pr-3 whitespace-nowrap font-mono">{c.header}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {pendingRows.slice(0, 6).map((row, idx) => (
                  <tr key={idx}>
                    {spec.columns.slice(0, 7).map((c) => (
                      <td key={c.key} className="py-1.5 pr-3 font-mono text-[#0F172A] whitespace-nowrap max-w-[180px] truncate">
                        {row[c.header.toLowerCase()] || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pendingRows.length > 6 && (
            <div className="text-xs text-[#64748B]">
              Mostrando 6 de {pendingRows.length} filas detectadas.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
