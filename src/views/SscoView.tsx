import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { SscoEntry } from '../types';
import {
  lookupIdentityDocument,
  SUNAT_SSCO_URL,
  syncSscoFromSunat,
} from '../lib/apiClient';
import {
  createSscoEntry,
  deleteSscoEntry,
  upsertSscoEntries,
} from '../lib/firestoreRepo';
import { isValidRuc } from '../lib/validators';
import { BookImportToolbar } from '../components/BookImportToolbar';
import { normalizeImportedDate } from '../lib/excelTemplates';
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

const PAGE_SIZE = 100;

function normKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function pickRowValue(
  row: Record<string, string>,
  matcher: (normalizedKey: string) => boolean
): string {
  for (const [k, v] of Object.entries(row)) {
    if (matcher(normKey(k)) && String(v ?? '').trim() !== '') {
      return String(v).trim();
    }
  }
  return '';
}

function formatSunatLastModified(header: string | null): string {
  if (!header) return '';
  const d = new Date(header);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function SscoView({
  entries,
  onRefresh,
}: {
  entries: SscoEntry[];
  onRefresh: () => Promise<void>;
}) {
  const [lookupRuc, setLookupRuc] = useState('');
  const [tableFilter, setTableFilter] = useState('');
  const [page, setPage] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [ruc, setRuc] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [resolutionNumber, setResolutionNumber] = useState('');
  const [publicationDate, setPublicationDate] = useState(new Date().toISOString().slice(0, 10));
  const [actionPolicy, setActionPolicy] = useState<SscoEntry['actionPolicy']>('BLOQUEAR');
  const [syncPolicy, setSyncPolicy] = useState<SscoEntry['actionPolicy']>('BLOQUEAR');
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const lastUpdate = useMemo(() => {
    if (entries.length === 0) return 'Sin cargas aún';
    let latest = entries[0].publicationDate;
    for (const e of entries) {
      if (e.publicationDate > latest) latest = e.publicationDate;
    }
    return latest;
  }, [entries]);

  const lookupMatch = useMemo(() => {
    const clean = lookupRuc.trim();
    if (clean.length !== 11) return null;
    return entries.find((e) => e.ruc === clean) || false;
  }, [lookupRuc, entries]);

  const filteredEntries = useMemo(() => {
    const q = normKey(tableFilter);
    const base = [...entries].sort(
      (a, b) =>
        b.publicationDate.localeCompare(a.publicationDate) || a.ruc.localeCompare(b.ruc)
    );
    if (!q) return base;
    return base.filter(
      (e) =>
        e.ruc.includes(q) ||
        normKey(e.businessName).includes(q) ||
        normKey(e.resolutionNumber).includes(q)
    );
  }, [entries, tableFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageSlice = useMemo(
    () => filteredEntries.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [filteredEntries, safePage]
  );

  async function handleSyncSunat() {
    setError('');
    setNotice('');
    setSyncBusy(true);
    try {
      const result = await syncSscoFromSunat();
      const upsert = await upsertSscoEntries(
        result.entries.map((item) => ({
          ...item,
          actionPolicy: syncPolicy,
          source: 'SUNAT sujesincapacidadOperativa.xlsx',
        })),
        entries
      );
      await onRefresh();
      setPage(0);
      const fileDate = formatSunatLastModified(result.lastModified);
      setNotice(
        `Padrón SUNAT sincronizado${fileDate ? ` (actualizado el ${fileDate})` : ''}: ${result.totalParsed.toLocaleString('es-PE')} RUCs leídos · ${upsert.created.toLocaleString('es-PE')} nuevos · ${upsert.updated.toLocaleString('es-PE')} actualizados · ${upsert.unchanged.toLocaleString('es-PE')} sin cambios.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo descargar el padrón SSCO desde SUNAT. Usa el enlace oficial e impórtalo manualmente.'
      );
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!isValidRuc(ruc)) {
      setError('RUC inválido según dígito verificador Módulo 11 de SUNAT.');
      return;
    }
    if (entries.some((x) => x.ruc === ruc.trim())) {
      setError('Este RUC ya se encuentra registrado en el padrón SSCO.');
      return;
    }
    setBusy(true);
    try {
      await createSscoEntry({
        ruc: ruc.trim(),
        businessName: businessName.trim(),
        resolutionNumber: resolutionNumber.trim(),
        publicationDate,
        actionPolicy,
        source: 'Diario Oficial El Peruano',
      });
      await onRefresh();
      setRuc('');
      setBusinessName('');
      setResolutionNumber('');
      setShowForm(false);
      setNotice('Proveedor agregado al padrón local SSCO.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar el proveedor.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLookupRuc() {
    setError('');
    setNotice('');
    if (!isValidRuc(ruc)) {
      setError('Ingresa un RUC válido de 11 dígitos antes de consultar.');
      return;
    }
    setLookupBusy(true);
    try {
      const res = await lookupIdentityDocument('ruc', ruc);
      if (!res.ok) setError(res.error || 'No se pudo consultar el RUC.');
      else {
        setBusinessName(res.displayName || businessName);
        setNotice(`SUNAT: ${res.displayName}`);
      }
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleImportRows(rows: Array<Record<string, string>>) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const prepared: Array<{
      ruc: string;
      businessName: string;
      resolutionNumber: string;
      publicationDate: string;
      actionPolicy: SscoEntry['actionPolicy'];
      source: string;
    }> = [];
    let skipped = 0;

    for (const r of rows) {
      const rawRuc = pickRowValue(
        r,
        (k) => k === 'ruc' || (k.includes('ruc') && !k.includes('representante') && !k.includes('documento'))
      );
      const rucVal = rawRuc.replace(/\D/g, '');
      const nameVal = pickRowValue(
        r,
        (k) =>
          k === 'razon_social' ||
          k.includes('razon social') ||
          ((k.includes('denominacion') || k.includes('nombre')) && !k.includes('representante'))
      );
      if (!/^[0-9]{11}$/.test(rucVal) || nameVal.length < 2) {
        skipped++;
        continue;
      }

      const resVal =
        pickRowValue(
          r,
          (k) =>
            k === 'numero_resolucion' ||
            (k.includes('resolucion') && !k.includes('fecha')) ||
            k.includes('acto')
        ) || 'Res. SUNAT El Peruano';

      const rawDate =
        pickRowValue(r, (k) => k === 'fecha_publicacion' || k.includes('publicacion')) ||
        pickRowValue(r, (k) => k.includes('firme')) ||
        pickRowValue(r, (k) => k.includes('fecha'));
      const numericDate = /^\d+(\.\d+)?$/.test(rawDate) ? Number(rawDate) : rawDate;
      const pubDate = normalizeImportedDate(numericDate);
      const finalDate = pubDate && pubDate.length === 10 ? pubDate : todayIso;

      const rawPolicy = pickRowValue(r, (k) => k.includes('politica')).toUpperCase();
      const policy: SscoEntry['actionPolicy'] =
        rawPolicy === 'ADVERTIR' ? 'ADVERTIR' : rawPolicy === 'BLOQUEAR' ? 'BLOQUEAR' : syncPolicy;

      prepared.push({
        ruc: rucVal,
        businessName: nameVal.slice(0, 200),
        resolutionNumber: resVal.slice(0, 80),
        publicationDate: finalDate,
        actionPolicy: policy,
        source: 'Importación Excel/TXT',
      });
    }

    const res = await upsertSscoEntries(prepared, entries);
    await onRefresh();
    setPage(0);
    return {
      imported: res.created + res.updated,
      skipped,
      note: `${res.created} nuevos · ${res.updated} actualizados · ${res.unchanged} sin cambios.`,
    };
  }

  return (
    <div>
      <PageHeader
        title="Padrón SSCO (D.L. 1532 · El Peruano)"
        description={`Última publicación registrada: ${lastUpdate} · Total RUCs vigilados: ${entries.length.toLocaleString('es-PE')}. Se consulta automáticamente antes de registrar cualquier compra.`}
        actions={
          <button type="button" onClick={() => setShowForm((v) => !v)} className={btnSecondary}>
            <Plus className="w-4 h-4" />
            Agregar RUC manual
          </button>
        }
      />

      <div className="mb-5 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[#0F172A]">
              Sincronización oficial desde SUNAT
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              Descarga y actualiza directamente el Excel oficial de Sujetos Sin Capacidad Operativa (
              <span className="font-mono">sujesincapacidadOperativa.xlsx</span>).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className={`${inputClass} w-auto text-xs`}
              value={syncPolicy}
              onChange={(e) => setSyncPolicy(e.target.value as SscoEntry['actionPolicy'])}
              aria-label="Política para registros sincronizados"
              disabled={syncBusy}
            >
              <option value="BLOQUEAR">Política: BLOQUEAR</option>
              <option value="ADVERTIR">Política: ADVERTIR</option>
            </select>
            <button
              type="button"
              onClick={handleSyncSunat}
              disabled={syncBusy}
              className={btnPrimary}
            >
              <RefreshCw className={`w-4 h-4 ${syncBusy ? 'animate-spin' : ''}`} />
              {syncBusy ? 'Sincronizando con SUNAT...' : 'Sincronizar desde SUNAT'}
            </button>
            <a
              href={SUNAT_SSCO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={btnSecondary}
            >
              <ExternalLink className="w-4 h-4" />
              Descargar Excel oficial
            </a>
          </div>
        </div>
        <div className="pt-3 border-t border-[#F1F5F9]">
          <BookImportToolbar bookId="ssco" onImportRows={handleImportRows} />
        </div>
      </div>

      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      <div className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5">
        <div className="text-sm font-semibold text-[#0F172A] mb-2">Consulta rápida de proveedor</div>
        <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
          <div className="relative w-full sm:max-w-xs">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-2.5" />
            <input
              className={`${inputClass} pl-9 font-mono tabular-nums`}
              placeholder="Ingresa RUC de 11 dígitos"
              value={lookupRuc}
              onChange={(e) => setLookupRuc(e.target.value.replace(/\D/g, '').slice(0, 11))}
            />
          </div>
          {lookupMatch && (
            <span className="text-sm font-medium text-red-700">
              Encontrado en padrón SSCO ({lookupMatch.actionPolicy}): {lookupMatch.businessName} · {lookupMatch.resolutionNumber}
            </span>
          )}
          {lookupMatch === false && (
            <span className="text-sm text-emerald-700">
              No figura en el padrón local SSCO actual ({entries.length.toLocaleString('es-PE')} RUCs revisados).
            </span>
          )}
        </div>
        <p className="mt-2 text-xs text-[#64748B]">
          Acepta tanto el Excel oficial de SUNAT (<span className="font-mono">sujesincapacidadOperativa.xlsx</span>) como la plantilla de LibrosPE o archivos CSV/TXT.
        </p>
      </div>

      {showForm && (
        <form onSubmit={handleAdd} className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="RUC" required>
              <div className="flex gap-2">
                <input className={`${inputClass} font-mono tabular-nums`} value={ruc} onChange={(e) => setRuc(e.target.value.replace(/\D/g, '').slice(0, 11))} required />
                <button type="button" onClick={handleLookupRuc} disabled={lookupBusy} className={btnSecondary} title="Consultar RUC en api.json.pe">
                  <Search className="w-3.5 h-3.5" />
                </button>
              </div>
            </Field>
            <Field label="Razón social" required>
              <input className={inputClass} value={businessName} onChange={(e) => setBusinessName(e.target.value)} required />
            </Field>
            <Field label="N° resolución (El Peruano)" required>
              <input className={inputClass} value={resolutionNumber} onChange={(e) => setResolutionNumber(e.target.value)} placeholder="Res. Intendencia 023-014-0001234" required />
            </Field>
            <Field label="Fecha publicación" required>
              <input type="date" className={inputClass} value={publicationDate} onChange={(e) => setPublicationDate(e.target.value)} required />
            </Field>
            <Field label="Política al registrar compra">
              <select className={inputClass} value={actionPolicy} onChange={(e) => setActionPolicy(e.target.value as SscoEntry['actionPolicy'])}>
                <option value="BLOQUEAR">BLOQUEAR registro</option>
                <option value="ADVERTIR">ADVERTIR (no válido para crédito fiscal)</option>
              </select>
            </Field>
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>Guardar en padrón</button>
            <button type="button" onClick={() => setShowForm(false)} className={btnSecondary}>Cancelar</button>
          </div>
        </form>
      )}

      {entries.length === 0 ? (
        <EmptyState
          title="Padrón SSCO vacío"
          description="Sincroniza directamente desde SUNAT o carga el Excel oficial para proteger tu crédito fiscal del IGV."
          action={
            <button type="button" onClick={handleSyncSunat} disabled={syncBusy} className={btnPrimary}>
              <RefreshCw className={`w-4 h-4 ${syncBusy ? 'animate-spin' : ''}`} />
              Sincronizar desde SUNAT
            </button>
          }
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="p-3 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:max-w-sm">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-2.5" />
              <input
                className={`${inputClass} pl-9 text-xs`}
                placeholder="Filtrar por RUC, razón social o resolución..."
                value={tableFilter}
                onChange={(e) => {
                  setTableFilter(e.target.value);
                  setPage(0);
                }}
              />
            </div>
            <div className="flex items-center gap-3 text-xs text-[#64748B]">
              <span className="font-mono tabular-nums">
                {filteredEntries.length === 0
                  ? '0 resultados'
                  : `${(safePage * PAGE_SIZE + 1).toLocaleString('es-PE')}–${Math.min(
                      (safePage + 1) * PAGE_SIZE,
                      filteredEntries.length
                    ).toLocaleString('es-PE')} de ${filteredEntries.length.toLocaleString('es-PE')}`}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="p-1 rounded border border-[#E2E6EC] hover:bg-[#F8FAFC] disabled:opacity-40 cursor-pointer"
                    aria-label="Página anterior"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    className="p-1 rounded border border-[#E2E6EC] hover:bg-[#F8FAFC] disabled:opacity-40 cursor-pointer"
                    aria-label="Página siguiente"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-4">RUC</th>
                  <th className="py-3 px-4">Razón social</th>
                  <th className="py-3 px-4">Resolución</th>
                  <th className="py-3 px-4">Publicación</th>
                  <th className="py-3 px-4">Política</th>
                  <th className="py-3 px-4 text-right">Eliminar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {pageSlice.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-2.5 px-4 font-mono tabular-nums font-medium text-[#0F172A]">{item.ruc}</td>
                    <td className="py-2.5 px-4">{item.businessName}</td>
                    <td className="py-2.5 px-4 text-xs text-[#334155]">{item.resolutionNumber}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-[#64748B] whitespace-nowrap">{item.publicationDate}</td>
                    <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                      <span className={item.actionPolicy === 'BLOQUEAR' ? 'text-red-700' : 'text-amber-700'}>
                        {item.actionPolicy === 'BLOQUEAR' ? 'Bloquear' : 'Advertir sin CF'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteSscoEntry(item.id);
                          await onRefresh();
                        }}
                        className={btnDangerGhost}
                        aria-label="Eliminar del padrón"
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
  );
}
