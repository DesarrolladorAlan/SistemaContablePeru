import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Package,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ExistenceTypeCode,
  InventoryDirection,
  InventoryItem,
  InventoryMovement,
  JournalEntry,
  RmtUitBracket,
  Taxpayer,
  ValuationMethod,
} from '../types';
import {
  createExportLog,
  createInventoryItem,
  createInventoryMovement,
  createInventoryMovementsBatch,
  deleteInventoryItem,
  deleteInventoryMovement,
  updateInventoryItem,
  updateTaxpayer,
  upsertInventoryItemsBatch,
} from '../lib/firestoreRepo';
import {
  BOOK_TEMPLATES,
  downloadExcelTemplate,
  normalizeImportedDate,
  parseTabularFile,
  toNumber,
} from '../lib/excelTemplates';
import {
  buildKardex,
  exportKardexToExcel,
  getRmtInventoryObligations,
} from '../lib/inventoryEngine';
import {
  EXISTENCE_TYPES_TABLE_5,
  INVENTORY_DOC_TYPES,
  KARDEX_OP_TYPES_TABLE_12,
  RMT_UIT_BRACKETS,
  UNIT_CODES_TABLE_6,
} from '../lib/sunatCatalogs';
import {
  GeneratedTxtResult,
  generateInventoryBalanceSheetTxt,
  generateInventoryDetail20Txt,
  generatePhysicalInventoryTxt,
  generateTrialBalance317Txt,
  generateValuedInventoryTxt,
  saveTxtFileWithPicker,
} from '../lib/sunatTxtEngine';
import { requestServerConstancia } from '../lib/apiClient';
import { computeSha256Hex } from '../lib/validators';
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

type InventoryTab = 'obligations' | 'items' | 'movements' | 'kardex' | 'balances';

function formatPen(n: number): string {
  return `S/ ${(Number.isFinite(n) ? n : 0).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function InventoryView({
  taxpayer,
  period,
  items,
  movements,
  journalEntries,
  isPeriodLocked,
  onRefresh,
  onRefreshGlobal,
}: {
  taxpayer: Taxpayer;
  period: string;
  items: InventoryItem[];
  movements: InventoryMovement[];
  journalEntries: JournalEntry[];
  isPeriodLocked: boolean;
  onRefresh: () => Promise<void>;
  onRefreshGlobal: () => Promise<void>;
}) {
  const [tab, setTab] = useState<InventoryTab>('obligations');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [selectedKardexItemId, setSelectedKardexItemId] = useState<string>('ALL');

  const itemsFileRef = useRef<HTMLInputElement>(null);
  const movsFileRef = useRef<HTMLInputElement>(null);

  // Bracket RMT (persistido opcionalmente en Taxpayer)
  const bracket: RmtUitBracket = taxpayer.rmtAnnualUitBracket || '500_A_1500';
  const obligations = useMemo(() => getRmtInventoryObligations(bracket), [bracket]);

  // Kardex calculado
  const kardexSummaries = useMemo(
    () => buildKardex(items, movements, period),
    [items, movements, period]
  );

  const periodMovements = useMemo(
    () =>
      movements
        .filter((m) => m.period === period)
        .sort((a, b) => b.movementDate.localeCompare(a.movementDate)),
    [movements, period]
  );

  // Resultados TXT precalculados para todos los libros de inventario
  const generatedMap = useMemo(() => {
    return {
      INV_BAL_31: generateInventoryBalanceSheetTxt({
        taxpayer,
        period,
        entries: journalEntries,
      }),
      INV_BAL_37: generateInventoryDetail20Txt({
        taxpayer,
        period,
        items,
        movements,
      }),
      INV_BAL_317: generateTrialBalance317Txt({
        taxpayer,
        period,
        entries: journalEntries,
      }),
      INV_FISICO: generatePhysicalInventoryTxt({
        taxpayer,
        period,
        items,
        movements,
      }),
      INV_VALORIZADO: generateValuedInventoryTxt({
        taxpayer,
        period,
        items,
        movements,
      }),
    } as Record<
      'INV_BAL_31' | 'INV_BAL_37' | 'INV_BAL_317' | 'INV_FISICO' | 'INV_VALORIZADO',
      GeneratedTxtResult
    >;
  }, [taxpayer, period, journalEntries, items, movements]);

  const inventoryTotals = useMemo(() => {
    const totalValue = kardexSummaries.reduce((acc, s) => acc + s.closingTotal, 0);
    const totalUnits = kardexSummaries.reduce((acc, s) => acc + s.closingQty, 0);
    const negativeCount = kardexSummaries.filter((s) => s.hasNegativeStock).length;
    return { totalValue, totalUnits, negativeCount };
  }, [kardexSummaries]);

  // ---- Form Catálogo de Existencias ----
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemCode, setItemCode] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [itemType, setItemType] = useState<ExistenceTypeCode>('01');
  const [itemUnit, setItemUnit] = useState('07');
  const [itemAccount, setItemAccount] = useState('20111');
  const [itemMethod, setItemMethod] = useState<ValuationMethod>('PROMEDIO');
  const [itemOpeningQty, setItemOpeningQty] = useState('0');
  const [itemOpeningCost, setItemOpeningCost] = useState('0');

  // ---- Form Movimiento Kardex ----
  const [movItemId, setMovItemId] = useState('');
  const [movDate, setMovDate] = useState(`${period.slice(0, 4)}-${period.slice(4, 6)}-15`);
  const [movOpType, setMovOpType] = useState('02');
  const [movDirection, setMovDirection] = useState<InventoryDirection>('ENTRADA');
  const [movDocType, setMovDocType] = useState('01');
  const [movSeries, setMovSeries] = useState('F001');
  const [movNumber, setMovNumber] = useState('');
  const [movQty, setMovQty] = useState('');
  const [movUnitCost, setMovUnitCost] = useState('');
  const [movNotes, setMovNotes] = useState('');

  async function handleSaveBracket(next: RmtUitBracket) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await updateTaxpayer(taxpayer.id, { rmtAnnualUitBracket: next });
      await onRefreshGlobal();
      const label = RMT_UIT_BRACKETS.find((b) => b.code === next)?.label || next;
      setNotice(`Tramo de ingresos RMT actualizado a "${label}" para el RUC ${taxpayer.ruc}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el tramo RMT.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportTxt(res: GeneratedTxtResult) {
    setError('');
    setNotice('');
    if (res.validationErrors.length > 0) {
      setError(res.validationErrors.join(' '));
      return;
    }
    try {
      const saveRes = await saveTxtFileWithPicker(res.fileName, res.content, 'UTF-8');
      if (saveRes.cancelled) return;
      setBusy(true);
      let checksum = '';
      try {
        const srv = await requestServerConstancia({
          fileName: saveRes.fileName,
          content: res.content,
          encoding: 'UTF-8',
        });
        checksum = srv.checksum;
      } catch {
        checksum = await computeSha256Hex(res.content);
      }
      await createExportLog(taxpayer.id, {
        period,
        bookCode: res.bookCode,
        regime: 'PLE',
        fileName: saveRes.fileName,
        rowCount: res.rowCount,
        encoding: 'UTF-8',
        checksum,
      });
      await onRefresh();
      setNotice(
        saveRes.method === 'picker'
          ? `Archivo ${saveRes.fileName} guardado en tu PC (${res.rowCount} fila(s)) · Constancia SHA-256 registrada.`
          : `Archivo ${saveRes.fileName} descargado (${res.rowCount} fila(s)) · Constancia SHA-256 registrada.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al exportar archivo TXT.');
    } finally {
      setBusy(false);
    }
  }

  function resetItemForm() {
    setEditingItemId(null);
    setItemCode('');
    setItemDesc('');
    setItemType('01');
    setItemUnit('07');
    setItemAccount('20111');
    setItemMethod('PROMEDIO');
    setItemOpeningQty('0');
    setItemOpeningCost('0');
  }

  function startEditItem(it: InventoryItem) {
    setEditingItemId(it.id);
    setItemCode(it.code);
    setItemDesc(it.description);
    setItemType(it.existenceType);
    setItemUnit(it.unitCode);
    setItemAccount(it.accountCode);
    setItemMethod(it.valuationMethod);
    setItemOpeningQty(String(it.openingQty));
    setItemOpeningCost(String(it.openingUnitCost));
    setTab('items');
  }

  async function handleSaveItem(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    const code = itemCode.trim().toUpperCase().slice(0, 24);
    const description = itemDesc.trim().slice(0, 120);
    if (!code || description.length < 2) {
      setError('Ingresa código y descripción válida (mín. 2 caracteres).');
      return;
    }
    const openingQty = Math.max(0, Number(itemOpeningQty) || 0);
    const openingUnitCost = Math.max(0, Number(itemOpeningCost) || 0);
    const accountCode = /^\d{2,12}$/.test(itemAccount.trim()) ? itemAccount.trim() : '20111';

    setBusy(true);
    try {
      const payload = {
        code,
        description,
        existenceType: itemType,
        unitCode: itemUnit,
        accountCode,
        catalogCode: '9' as const,
        valuationMethod: itemMethod,
        openingQty,
        openingUnitCost,
        active: true,
      };
      if (editingItemId) {
        await updateInventoryItem(taxpayer.id, editingItemId, payload);
        setNotice(`Existencia ${code} actualizada.`);
      } else {
        await createInventoryItem(taxpayer.id, payload);
        setNotice(`Existencia ${code} registrada en el catálogo.`);
      }
      resetItemForm();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando existencia.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteItem(it: InventoryItem) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await deleteInventoryItem(taxpayer.id, it.id);
      setNotice(`Existencia ${it.code} eliminada.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error eliminando existencia.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportItems(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const rows = await parseTabularFile(file, [
        'codigo_existencia',
        'descripcion',
        'tipo_existencia_t5',
        'unidad_t6',
        'cuenta_pcge',
        'cantidad_inicial',
        'costo_unitario_inicial',
        'metodo_valuacion',
      ]);
      const parsed: Array<Omit<InventoryItem, 'id' | 'ownerId' | 'createdAt'>> = [];
      for (const r of rows) {
        const code = (r.codigo_existencia || r.codigo || '').trim().toUpperCase().slice(0, 24);
        const description = (r.descripcion || r.nombre || '').trim().slice(0, 120);
        if (!code || description.length < 2) continue;
        const rawT5 = (r.tipo_existencia_t5 || '01').padStart(2, '0').slice(0, 2);
        const existenceType: ExistenceTypeCode = ['01', '02', '03', '04', '05'].includes(rawT5)
          ? (rawT5 as ExistenceTypeCode)
          : '01';
        const unitCode = (r.unidad_t6 || '07').padStart(2, '0').slice(0, 4);
        const acc = (r.cuenta_pcge || '20111').replace(/\D/g, '');
        const accountCode = acc.length >= 2 ? acc.slice(0, 12) : '20111';
        const methodRaw = (r.metodo_valuacion || 'PROMEDIO').toUpperCase();
        parsed.push({
          code,
          description,
          existenceType,
          unitCode,
          accountCode,
          catalogCode: '9',
          valuationMethod: methodRaw === 'PEPS' ? 'PEPS' : 'PROMEDIO',
          openingQty: Math.max(0, toNumber(r.cantidad_inicial, 0)),
          openingUnitCost: Math.max(0, toNumber(r.costo_unitario_inicial, 0)),
          active: true,
        });
      }
      if (parsed.length === 0) {
        setError('El archivo no contiene filas válidas de existencias.');
        return;
      }
      const res = await upsertInventoryItemsBatch(taxpayer.id, parsed, items);
      await onRefresh();
      setNotice(`Catálogo importado: ${res.created} nueva(s), ${res.updated} actualizada(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo de existencias.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMovement(e: React.FormEvent) {
    e.preventDefault();
    if (isPeriodLocked) {
      setError(`El período ${period} está cerrado.`);
      return;
    }
    setError('');
    setNotice('');
    const targetItem = items.find((i) => i.id === movItemId) || items[0];
    if (!targetItem) {
      setError('Primero registra al menos una existencia en el Catálogo.');
      return;
    }
    const qty = Number(movQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError('La cantidad debe ser mayor a 0.');
      return;
    }
    const unitCost = Math.max(0, Number(movUnitCost) || 0);
    const totalCost = Math.round(qty * unitCost * 100) / 100;
    const movPeriod = movDate.slice(0, 7).replace('-', '');

    setBusy(true);
    try {
      await createInventoryMovement(taxpayer.id, {
        period: /^\d{6}$/.test(movPeriod) ? movPeriod : period,
        itemId: targetItem.id,
        itemCode: targetItem.code,
        itemName: targetItem.description,
        movementDate: movDate,
        operationType: movOpType,
        direction: movDirection,
        docType: movDocType,
        series: movSeries.trim().slice(0, 20),
        number: movNumber.trim().slice(0, 20),
        quantity: qty,
        unitCost,
        totalCost,
        notes: movNotes.trim().slice(0, 200) || undefined,
      });
      setMovQty('');
      setMovUnitCost('');
      setMovNumber('');
      setMovNotes('');
      await onRefresh();
      setNotice(`Movimiento de Kardex registrado para ${targetItem.code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando movimiento de Kardex.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportMovements(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (isPeriodLocked) {
      setError(`El período ${period} está cerrado.`);
      return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const rows = await parseTabularFile(file, [
        'fecha_movimiento',
        'codigo_existencia',
        'tipo_operacion_t12',
        'movimiento',
        'tipo_comprobante',
        'serie',
        'numero',
        'cantidad',
        'costo_unitario',
        'observacion',
      ]);
      const byCode = new Map(items.map((i) => [i.code.toUpperCase(), i]));
      const toInsert: Array<Omit<InventoryMovement, 'id' | 'ownerId' | 'createdAt'>> = [];
      let skippedUnknown = 0;

      for (const r of rows) {
        const code = (r.codigo_existencia || r.codigo || '').trim().toUpperCase();
        const item = byCode.get(code);
        if (!item) {
          skippedUnknown++;
          continue;
        }
        const movementDate = normalizeImportedDate(r.fecha_movimiento || r.fecha);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(movementDate)) continue;
        const quantity = toNumber(r.cantidad, 0);
        if (quantity <= 0) continue;
        const dirRaw = (r.movimiento || '').toUpperCase();
        const opRaw = (r.tipo_operacion_t12 || '02').padStart(2, '0').slice(0, 2);
        const direction: InventoryDirection =
          dirRaw === 'SALIDA' || (!dirRaw && (opRaw === '01' || opRaw === '06'))
            ? 'SALIDA'
            : 'ENTRADA';
        const unitCost = Math.max(0, toNumber(r.costo_unitario, 0));
        toInsert.push({
          period: movementDate.slice(0, 7).replace('-', ''),
          itemId: item.id,
          itemCode: item.code,
          itemName: item.description,
          movementDate,
          operationType: opRaw,
          direction,
          docType: (r.tipo_comprobante || '01').padStart(2, '0').slice(0, 2),
          series: (r.serie || '0000').trim().slice(0, 20),
          number: (r.numero || '0').trim().slice(0, 20),
          quantity,
          unitCost,
          totalCost: Math.round(quantity * unitCost * 100) / 100,
          notes: (r.observacion || '').trim().slice(0, 200) || undefined,
        });
      }

      if (toInsert.length === 0) {
        setError(
          skippedUnknown > 0
            ? `No se encontraron códigos de existencia coincidentes en el catálogo (${skippedUnknown} fila(s) omitida(s)).`
            : 'El archivo no contiene movimientos válidos.'
        );
        return;
      }
      const created = await createInventoryMovementsBatch(taxpayer.id, toInsert);
      await onRefresh();
      setNotice(
        `Importados ${created} movimiento(s) de Kardex.${
          skippedUnknown > 0 ? ` (${skippedUnknown} omitido(s) por código no registrado.)` : ''
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error importando movimientos de Kardex.');
    } finally {
      setBusy(false);
    }
  }

  const displayedKardex = useMemo(() => {
    if (selectedKardexItemId === 'ALL') return kardexSummaries;
    return kardexSummaries.filter((s) => s.item.id === selectedKardexItemId);
  }, [kardexSummaries, selectedKardexItemId]);

  const balanceSheetPreview = generatedMap.INV_BAL_31;
  const detail20Preview = generatedMap.INV_BAL_37;
  const trialBalancePreview = generatedMap.INV_BAL_317;

  return (
    <div>
      <PageHeader
        title="Inventarios y Balances / Kardex (RMT)"
        description={`Libros obligatorios para Régimen MYPE Tributario según ingresos anuales en UIT · RUC ${taxpayer.ruc} · Período ${period}.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => exportKardexToExcel(kardexSummaries, taxpayer, period)}
              disabled={kardexSummaries.length === 0}
              className={btnSecondary}
            >
              <FileSpreadsheet className="w-4 h-4" />
              Exportar Kardex Excel
            </button>
          </div>
        }
      />

      {isPeriodLocked && (
        <div className="mb-4">
          <StatusNotice tone="warning" title="Período cerrado">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              El período {period} está bloqueado para nuevos movimientos de Kardex.
            </span>
          </StatusNotice>
        </div>
      )}
      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      {/* Summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 mb-6">
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Existencias en catálogo</div>
          <div className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums mt-1">
            {items.length}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Movimientos del período</div>
          <div className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums mt-1">
            {periodMovements.length}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Valor inventario cierre</div>
          <div className="font-mono text-xl font-bold text-[#0F172A] tabular-nums mt-1">
            {formatPen(inventoryTotals.totalValue)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Alertas stock negativo</div>
          <div
            className={`font-mono text-2xl font-bold tabular-nums mt-1 ${
              inventoryTotals.negativeCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {inventoryTotals.negativeCount}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[#E2E6EC] mb-6">
        {([
          ['obligations', 'Obligaciones RMT'],
          ['items', `Catálogo (${items.length})`],
          ['movements', `Movimientos (${periodMovements.length})`],
          ['kardex', 'Kardex 12.1 / 13.1'],
          ['balances', 'Inventarios y Balances (3.1 / 3.7 / 3.17)'],
        ] as Array<[InventoryTab, string]>).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              tab === key
                ? 'border-[#144587] text-[#144587]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: OBLIGACIONES RMT */}
      {tab === 'obligations' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Tramo de ingresos brutos anuales (RMT · Art. 65° TUO LIR)
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Selecciona el rango en UIT de este RUC para determinar los libros de inventarios obligatorios.
                </p>
              </div>
              <span className="text-xs font-mono text-[#475569]">
                Régimen actual: {taxpayer.taxRegime}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {RMT_UIT_BRACKETS.map((b) => {
                const active = bracket === b.code;
                return (
                  <button
                    key={b.code}
                    type="button"
                    disabled={busy}
                    onClick={() => handleSaveBracket(b.code)}
                    className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'border-[#144587] bg-[#F8FAFC] ring-1 ring-[#144587]'
                        : 'border-[#E2E6EC] bg-white hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="text-sm font-semibold text-[#0F172A]">{b.label}</div>
                    <p className="text-xs text-[#64748B] mt-1 leading-relaxed">{b.summary}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <tr>
                  <th className="py-3 px-4">Libro / Formato SUNAT</th>
                  <th className="py-3 px-4">Código PLE</th>
                  <th className="py-3 px-4">Exigibilidad RMT</th>
                  <th className="py-3 px-4 text-right">Filas</th>
                  <th className="py-3 px-4 text-right">Exportación TXT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {obligations.map((ob) => {
                  const res =
                    generatedMap[
                      ob.bookKey as
                        | 'INV_BAL_31'
                        | 'INV_BAL_37'
                        | 'INV_BAL_317'
                        | 'INV_FISICO'
                        | 'INV_VALORIZADO'
                    ];
                  const hasErrors = res.validationErrors.length > 0;
                  return (
                    <tr key={ob.bookKey}>
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#0F172A]">
                          {ob.formatLabel} · {ob.title}
                        </div>
                        <div className="text-xs text-[#64748B] mt-0.5">{ob.reason}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#334155]">{ob.bookCode}</td>
                      <td className="py-3 px-4 text-xs">
                        {ob.required ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#144587]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Obligatorio
                          </span>
                        ) : (
                          <span className="text-[#64748B]">Opcional</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-[#0F172A]">
                        {res.rowCount}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={busy || hasErrors}
                          onClick={() => handleExportTxt(res)}
                          className={btnSecondary}
                          title={hasErrors ? res.validationErrors.join(' ') : res.fileName}
                        >
                          <Download className="w-3.5 h-3.5" />
                          Guardar TXT...
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: CATÁLOGO DE EXISTENCIAS */}
      {tab === 'items' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                {editingItemId ? 'Editar existencia' : 'Nueva existencia'}
              </h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => downloadExcelTemplate(BOOK_TEMPLATES.inventoryItems)}
                  className={btnSecondary}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Formato Excel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => itemsFileRef.current?.click()}
                  className={btnSecondary}
                >
                  <Upload className="w-4 h-4" />
                  Importar Excel
                </button>
                <input
                  ref={itemsFileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.txt"
                  className="hidden"
                  onChange={handleImportItems}
                />
              </div>
            </div>

            <form onSubmit={handleSaveItem} className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <Field label="Código existencia" required>
                <input
                  className={`${inputClass} font-mono`}
                  value={itemCode}
                  onChange={(e) => setItemCode(e.target.value)}
                  placeholder="MERC-001"
                  maxLength={24}
                  required
                />
              </Field>
              <div className="md:col-span-2">
                <Field label="Descripción" required>
                  <input
                    className={inputClass}
                    value={itemDesc}
                    onChange={(e) => setItemDesc(e.target.value)}
                    placeholder="Laptop corporativa 14 pulgadas"
                    maxLength={120}
                    required
                  />
                </Field>
              </div>
              <Field label="Tipo existencia (T5)" required>
                <select
                  className={inputClass}
                  value={itemType}
                  onChange={(e) => {
                    const code = e.target.value as ExistenceTypeCode;
                    setItemType(code);
                    const def = EXISTENCE_TYPES_TABLE_5.find((x) => x.code === code);
                    if (def && !editingItemId) setItemAccount(def.defaultAccount);
                  }}
                >
                  {EXISTENCE_TYPES_TABLE_5.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Unidad medida (T6)" required>
                <select
                  className={inputClass}
                  value={itemUnit}
                  onChange={(e) => setItemUnit(e.target.value)}
                >
                  {UNIT_CODES_TABLE_6.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Cuenta PCGE" required hint="Ej. 20111 Mercaderías">
                <input
                  className={`${inputClass} font-mono`}
                  value={itemAccount}
                  onChange={(e) => setItemAccount(e.target.value)}
                  placeholder="20111"
                />
              </Field>
              <Field label="Método de valuación">
                <select
                  className={inputClass}
                  value={itemMethod}
                  onChange={(e) => setItemMethod(e.target.value as ValuationMethod)}
                >
                  <option value="PROMEDIO">Promedio Ponderado Móvil</option>
                  <option value="PEPS">PEPS (Primeras Entradas)</option>
                </select>
              </Field>
              <Field label="Stock inicial (cantidad)">
                <input
                  type="number"
                  step="any"
                  min="0"
                  className={`${inputClass} font-mono text-right`}
                  value={itemOpeningQty}
                  onChange={(e) => setItemOpeningQty(e.target.value)}
                />
              </Field>
              <Field label="Costo unit. inicial (S/)">
                <input
                  type="number"
                  step="any"
                  min="0"
                  className={`${inputClass} font-mono text-right`}
                  value={itemOpeningCost}
                  onChange={(e) => setItemOpeningCost(e.target.value)}
                />
              </Field>
              <div className="md:col-span-3 flex items-end gap-2">
                <button type="submit" disabled={busy} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  {editingItemId ? 'Guardar cambios' : 'Agregar existencia'}
                </button>
                {editingItemId && (
                  <button type="button" onClick={resetItemForm} className={btnSecondary}>
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </div>

          {items.length === 0 ? (
            <EmptyState
              title="Sin existencias registradas"
              description="Agrega productos o importa tu plantilla Excel para generar los Formatos 3.7, 12.1 y 13.1."
            />
          ) : (
            <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                  <tr>
                    <th className="py-3 px-4">Código</th>
                    <th className="py-3 px-4">Descripción</th>
                    <th className="py-3 px-4">T5</th>
                    <th className="py-3 px-4">Unid.</th>
                    <th className="py-3 px-4">Cuenta</th>
                    <th className="py-3 px-4 text-right">Stock Ini.</th>
                    <th className="py-3 px-4 text-right">C.U. Ini.</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {items.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-[#0F172A]">
                        {it.code}
                      </td>
                      <td className="py-2.5 px-4 text-[#0F172A]">{it.description}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-[#475569]">{it.existenceType}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-[#475569]">{it.unitCode}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-[#475569]">{it.accountCode}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums">
                        {it.openingQty.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums">
                        {formatPen(it.openingUnitCost)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => startEditItem(it)}
                          className="inline-flex items-center justify-center h-8 w-8 rounded-md text-[#64748B] hover:text-[#144587] hover:bg-slate-100 cursor-pointer"
                          title="Editar"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteItem(it)}
                          className={btnDangerGhost}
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

      {/* TAB 3: MOVIMIENTOS DE KARDEX */}
      {tab === 'movements' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Registrar movimiento de Kardex
              </h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => downloadExcelTemplate(BOOK_TEMPLATES.inventoryMovements)}
                  className={btnSecondary}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Formato Excel
                </button>
                <button
                  type="button"
                  disabled={busy || isPeriodLocked || items.length === 0}
                  onClick={() => movsFileRef.current?.click()}
                  className={btnSecondary}
                >
                  <Upload className="w-4 h-4" />
                  Importar Excel
                </button>
                <input
                  ref={movsFileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.txt"
                  className="hidden"
                  onChange={handleImportMovements}
                />
              </div>
            </div>

            {items.length === 0 ? (
              <StatusNotice tone="info">
                Primero crea al menos un producto en la pestaña <strong>Catálogo</strong> para poder registrar entradas o salidas.
              </StatusNotice>
            ) : (
              <form onSubmit={handleAddMovement} className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="md:col-span-2">
                  <Field label="Existencia" required>
                    <select
                      className={inputClass}
                      value={movItemId || items[0]?.id || ''}
                      onChange={(e) => setMovItemId(e.target.value)}
                    >
                      {items.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.code} · {it.description}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field label="Fecha movimiento" required>
                  <input
                    type="date"
                    className={inputClass}
                    value={movDate}
                    onChange={(e) => setMovDate(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Tipo operación (T12)" required>
                  <select
                    className={inputClass}
                    value={movOpType}
                    onChange={(e) => {
                      const code = e.target.value;
                      setMovOpType(code);
                      const def = KARDEX_OP_TYPES_TABLE_12.find((o) => o.code === code);
                      if (def) setMovDirection(def.direction);
                    }}
                  >
                    {KARDEX_OP_TYPES_TABLE_12.map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Sentido" required>
                  <select
                    className={inputClass}
                    value={movDirection}
                    onChange={(e) => setMovDirection(e.target.value as InventoryDirection)}
                  >
                    <option value="ENTRADA">ENTRADA (+)</option>
                    <option value="SALIDA">SALIDA (-)</option>
                  </select>
                </Field>
                <Field label="Tipo comprobante">
                  <select
                    className={inputClass}
                    value={movDocType}
                    onChange={(e) => setMovDocType(e.target.value)}
                  >
                    {INVENTORY_DOC_TYPES.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Serie">
                  <input
                    className={`${inputClass} font-mono`}
                    value={movSeries}
                    onChange={(e) => setMovSeries(e.target.value)}
                    placeholder="F001"
                  />
                </Field>
                <Field label="Número">
                  <input
                    className={`${inputClass} font-mono`}
                    value={movNumber}
                    onChange={(e) => setMovNumber(e.target.value)}
                    placeholder="00001234"
                  />
                </Field>
                <Field label="Cantidad" required>
                  <input
                    type="number"
                    step="any"
                    min="0.0001"
                    className={`${inputClass} font-mono text-right`}
                    value={movQty}
                    onChange={(e) => setMovQty(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Costo unitario (S/)" hint="En salidas usa costo promedio móvil si queda en 0">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className={`${inputClass} font-mono text-right`}
                    value={movUnitCost}
                    onChange={(e) => setMovUnitCost(e.target.value)}
                  />
                </Field>
                <div className="md:col-span-2 flex items-end gap-2">
                  <Field label="Observación">
                    <input
                      className={inputClass}
                      value={movNotes}
                      onChange={(e) => setMovNotes(e.target.value)}
                      placeholder="Detalle opcional"
                    />
                  </Field>
                  <button
                    type="submit"
                    disabled={busy || isPeriodLocked}
                    className={btnPrimary}
                  >
                    <Plus className="w-4 h-4" />
                    Registrar
                  </button>
                </div>
              </form>
            )}
          </div>

          {periodMovements.length === 0 ? (
            <EmptyState
              title={`Sin movimientos en ${period}`}
              description="Registra entradas/salidas o importa tu Excel de movimientos para alimentar el Kardex 12.1 y 13.1."
            />
          ) : (
            <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                  <tr>
                    <th className="py-3 px-4">Fecha</th>
                    <th className="py-3 px-4">Existencia</th>
                    <th className="py-3 px-4">Op. (T12)</th>
                    <th className="py-3 px-4">Documento</th>
                    <th className="py-3 px-4 text-right">Cantidad</th>
                    <th className="py-3 px-4 text-right">C.U.</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {periodMovements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4 font-mono text-xs">{m.movementDate}</td>
                      <td className="py-2.5 px-4">
                        <span className="font-mono text-xs font-semibold text-[#0F172A] mr-1.5">
                          {m.itemCode}
                        </span>
                        <span className="text-xs text-[#475569]">{m.itemName}</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs">
                        {m.operationType} ·{' '}
                        <span className={m.direction === 'ENTRADA' ? 'text-emerald-700' : 'text-amber-700'}>
                          {m.direction}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-[#475569]">
                        {m.docType} {m.series}-{m.number}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums">
                        {m.quantity.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums">
                        {formatPen(m.unitCost)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums">
                        {formatPen(m.totalCost)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          disabled={busy || isPeriodLocked}
                          onClick={async () => {
                            await deleteInventoryMovement(taxpayer.id, m.id);
                            await onRefresh();
                          }}
                          className={btnDangerGhost}
                          title="Eliminar movimiento"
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

      {/* TAB 4: KARDEX 12.1 / 13.1 */}
      {tab === 'kardex' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E2E6EC] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-3">
              <Package className="w-4 h-4 text-[#144587]" />
              <select
                aria-label="Filtrar existencia en Kardex"
                className="h-9 px-3 rounded-md border border-[#CBD5E1] text-sm bg-white"
                value={selectedKardexItemId}
                onChange={(e) => setSelectedKardexItemId(e.target.value)}
              >
                <option value="ALL">Todas las existencias ({items.length})</option>
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.code} · {it.description}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy || generatedMap.INV_FISICO.validationErrors.length > 0}
                onClick={() => handleExportTxt(generatedMap.INV_FISICO)}
                className={btnSecondary}
              >
                <Download className="w-4 h-4" />
                TXT 12.1 Físico
              </button>
              <button
                type="button"
                disabled={busy || generatedMap.INV_VALORIZADO.validationErrors.length > 0}
                onClick={() => handleExportTxt(generatedMap.INV_VALORIZADO)}
                className={btnPrimary}
              >
                <Download className="w-4 h-4" />
                TXT 13.1 Valorizado
              </button>
            </div>
          </div>

          {displayedKardex.length === 0 ? (
            <EmptyState
              title="Sin existencias para calcular Kardex"
              description="Registra tus productos en Catálogo y sus entradas/salidas en Movimientos."
            />
          ) : (
            displayedKardex.map((s) => (
              <div
                key={s.item.id}
                className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden"
              >
                <div className="px-5 py-3.5 bg-[#F8FAFC] border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-semibold text-[#144587] mr-2">
                      {s.item.code}
                    </span>
                    <span className="font-semibold text-[#0F172A]">{s.item.description}</span>
                    <span className="ml-2 text-xs text-[#64748B]">
                      Cta. {s.item.accountCode} · T5:{s.item.existenceType} · T6:{s.item.unitCode}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                    {s.hasNegativeStock && (
                      <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Stock negativo
                      </span>
                    )}
                    <span>Saldo: {s.closingQty.toFixed(2)}</span>
                    <span>C.P.: {s.closingUnitCost.toFixed(4)}</span>
                    <span className="font-bold text-[#0F172A]">{formatPen(s.closingTotal)}</span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="border-b border-[#E2E6EC] text-[#64748B]">
                      <tr>
                        <th className="py-2 px-3 text-left">Fecha</th>
                        <th className="py-2 px-3 text-left">Op. / Doc</th>
                        <th className="py-2 px-3 text-right">Ent. Cant.</th>
                        <th className="py-2 px-3 text-right">Ent. Total</th>
                        <th className="py-2 px-3 text-right">Sal. Cant.</th>
                        <th className="py-2 px-3 text-right">Sal. Total</th>
                        <th className="py-2 px-3 text-right">Saldo Cant.</th>
                        <th className="py-2 px-3 text-right">Costo Prom.</th>
                        <th className="py-2 px-3 text-right">Saldo Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                      <tr className="bg-slate-50/60 text-[#475569]">
                        <td className="py-2 px-3">Saldo inicial</td>
                        <td className="py-2 px-3">Apertura {period}</td>
                        <td className="py-2 px-3 text-right">—</td>
                        <td className="py-2 px-3 text-right">—</td>
                        <td className="py-2 px-3 text-right">—</td>
                        <td className="py-2 px-3 text-right">—</td>
                        <td className="py-2 px-3 text-right">{s.openingQty.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">{s.openingUnitCost.toFixed(4)}</td>
                        <td className="py-2 px-3 text-right">{formatPen(s.openingTotal)}</td>
                      </tr>
                      {s.lines.map((l) => (
                        <tr key={l.movementId} className={l.negativeStock ? 'bg-red-50/60 text-red-900' : ''}>
                          <td className="py-2 px-3">{l.movementDate}</td>
                          <td className="py-2 px-3">
                            T12:{l.operationType} · {l.docType} {l.series}-{l.number}
                          </td>
                          <td className="py-2 px-3 text-right">{l.inQty > 0 ? l.inQty.toFixed(2) : '—'}</td>
                          <td className="py-2 px-3 text-right">{l.inTotal > 0 ? formatPen(l.inTotal) : '—'}</td>
                          <td className="py-2 px-3 text-right">{l.outQty > 0 ? l.outQty.toFixed(2) : '—'}</td>
                          <td className="py-2 px-3 text-right">{l.outTotal > 0 ? formatPen(l.outTotal) : '—'}</td>
                          <td className="py-2 px-3 text-right font-semibold">{l.balanceQty.toFixed(2)}</td>
                          <td className="py-2 px-3 text-right">{l.balanceUnitCost.toFixed(4)}</td>
                          <td className="py-2 px-3 text-right font-semibold">{formatPen(l.balanceTotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 5: INVENTARIOS Y BALANCES (3.1 / 3.7 / 3.17) */}
      {tab === 'balances' && (
        <div className="space-y-6">
          {[balanceSheetPreview, detail20Preview, trialBalancePreview].map((res) => (
            <div key={res.bookCode} className="bg-white border border-[#E2E6EC] rounded-lg p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-[#0F172A]">
                    {res.bookLabel}
                  </h3>
                  <div className="text-xs font-mono text-[#64748B] mt-0.5">
                    {res.fileName} · {res.rowCount} fila(s) · {res.baseNameLength}/33 chars
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || res.validationErrors.length > 0}
                  onClick={() => handleExportTxt(res)}
                  className={btnPrimary}
                >
                  <Download className="w-4 h-4" />
                  Guardar TXT...
                </button>
              </div>
              {res.validationErrors.length > 0 && (
                <div className="mb-3">
                  <StatusNotice tone="error">{res.validationErrors.join(' ')}</StatusNotice>
                </div>
              )}
              {res.validationWarnings.length > 0 && (
                <div className="mb-3">
                  <StatusNotice tone="warning">{res.validationWarnings.join(' ')}</StatusNotice>
                </div>
              )}
              <pre className="bg-[#0F172A] text-slate-100 rounded-md p-4 text-xs font-mono overflow-x-auto max-h-56 leading-relaxed">
                {res.content || '(Sin registros para este período — constancia vacía con indicador contenido = 0)'}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
