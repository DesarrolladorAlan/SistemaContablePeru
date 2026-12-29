import * as XLSX from 'xlsx';
import {
  InventoryItem,
  InventoryMovement,
  KardexItemSummary,
  KardexLine,
  RmtInventoryObligation,
  RmtUitBracket,
  Taxpayer,
} from '../types';

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10000) / 10000;
}

function round6(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 1000000) / 1000000;
}

/**
 * Determina la obligatoriedad de los libros de inventarios para el Régimen MYPE Tributario (RMT)
 * conforme al Art. 65° del TUO LIR, R.S. 234-2006/SUNAT y R.S. 286-2009/SUNAT.
 */
export function getRmtInventoryObligations(
  bracket: RmtUitBracket = '500_A_1500'
): RmtInventoryObligation[] {
  const over300 = bracket !== 'HASTA_300';
  const over500 = bracket === '500_A_1500' || bracket === 'MAS_1500';
  const over1500 = bracket === 'MAS_1500';

  return [
    {
      bookKey: 'INV_BAL_31',
      bookCode: '030100',
      formatLabel: 'Formato 3.1',
      title: 'Estado de Situación Financiera',
      required: over300,
      reason: over300
        ? 'Obligatorio RMT > 300 UIT (derivado del Libro Diario, cuentas 1–5).'
        : 'Opcional hasta 300 UIT (se deriva automáticamente si hay asientos).',
    },
    {
      bookKey: 'INV_BAL_37',
      bookCode: '030700',
      formatLabel: 'Formato 3.7',
      title: 'Detalle del Saldo de la Cuenta 20 y 21',
      required: over300,
      reason: over300
        ? 'Obligatorio RMT > 300 UIT (derivado del cierre del Kardex).'
        : 'Opcional hasta 300 UIT (disponible desde el catálogo de existencias).',
    },
    {
      bookKey: 'INV_BAL_317',
      bookCode: '031700',
      formatLabel: 'Formato 3.17',
      title: 'Balance de Comprobación',
      required: over300,
      reason: over300
        ? 'Obligatorio RMT > 300 UIT (derivado de sumas y saldos del Diario).'
        : 'Opcional hasta 300 UIT (útil para conciliación contable y EE.FF.).',
    },
    {
      bookKey: 'INV_FISICO',
      bookCode: '120100',
      formatLabel: 'Formato 12.1',
      title: 'Inventario Permanente en Unidades Físicas',
      required: over500,
      reason: over500
        ? 'Obligatorio para ingresos brutos anuales de 500 a 1,500 UIT (y > 1,500 UIT).'
        : 'Opcional para ≤ 500 UIT; recomendado para control de almacén.',
    },
    {
      bookKey: 'INV_VALORIZADO',
      bookCode: '130100',
      formatLabel: 'Formato 13.1',
      title: 'Inventario Permanente Valorizado',
      required: over1500,
      reason: over1500
        ? 'Obligatorio para ingresos brutos anuales > 1,500 UIT (método Promedio Ponderado).'
        : 'Opcional hasta 1,500 UIT (calculado automáticamente con Promedio Ponderado).',
    },
  ];
}

/**
 * Construye el Kardex físico (12.1) y valorizado por Promedio Ponderado móvil (13.1)
 * para todos los ítems del catálogo hasta el período indicado (`YYYYMM`).
 */
export function buildKardex(
  items: InventoryItem[],
  movements: InventoryMovement[],
  period: string
): KardexItemSummary[] {
  const byItem = new Map<string, InventoryMovement[]>();
  for (const m of movements) {
    if (m.period > period) continue;
    const arr = byItem.get(m.itemId) || [];
    arr.push(m);
    byItem.set(m.itemId, arr);
  }

  const summaries: KardexItemSummary[] = [];

  for (const item of items) {
    const itemMovs = (byItem.get(item.id) || []).slice().sort((a, b) => {
      if (a.movementDate !== b.movementDate) {
        return a.movementDate.localeCompare(b.movementDate);
      }
      // Saldo inicial y entradas antes que salidas en el mismo día
      if (a.operationType === '16' && b.operationType !== '16') return -1;
      if (b.operationType === '16' && a.operationType !== '16') return 1;
      if (a.direction !== b.direction) return a.direction === 'ENTRADA' ? -1 : 1;
      return a.id.localeCompare(b.id);
    });

    let qty = round4(item.openingQty || 0);
    let total = round2(qty * (item.openingUnitCost || 0));
    let avgCost = qty > 0 ? round6(total / qty) : round6(item.openingUnitCost || 0);

    let openingQty = qty;
    let openingUnitCost = avgCost;
    let openingTotal = total;
    let capturedOpeningForPeriod = false;

    let periodInQty = 0;
    let periodInTotal = 0;
    let periodOutQty = 0;
    let periodOutTotal = 0;
    let hasNegativeStock = false;

    const allLinesUpToPeriod: KardexLine[] = [];
    const lines: KardexLine[] = [];

    for (const m of itemMovs) {
      if (!capturedOpeningForPeriod && m.period === period) {
        openingQty = qty;
        openingUnitCost = avgCost;
        openingTotal = total;
        capturedOpeningForPeriod = true;
      }

      const movQty = round4(Math.max(0, m.quantity || 0));
      let inQty = 0;
      let inUnitCost = 0;
      let inTotal = 0;
      let outQty = 0;
      let outUnitCost = 0;
      let outTotal = 0;

      if (m.direction === 'ENTRADA') {
        inQty = movQty;
        inUnitCost = m.unitCost > 0 ? round6(m.unitCost) : avgCost;
        inTotal = m.totalCost > 0 ? round2(m.totalCost) : round2(inQty * inUnitCost);
        qty = round4(qty + inQty);
        total = round2(total + inTotal);
        avgCost = qty > 0 ? round6(total / qty) : inUnitCost;
      } else {
        outQty = movQty;
        // Para salidas (venta, merma, consumo), si no hay costo explícito se aplica costo promedio móvil
        outUnitCost = m.unitCost > 0 && m.operationType === '06' ? round6(m.unitCost) : avgCost;
        outTotal = round2(outQty * outUnitCost);
        qty = round4(qty - outQty);
        total = qty <= 0 ? 0 : round2(Math.max(0, total - outTotal));
        if (qty > 0) {
          avgCost = round6(total / qty);
        }
      }

      const neg = qty < -0.0001;
      if (neg) hasNegativeStock = true;

      const line: KardexLine = {
        movementId: m.id,
        period: m.period,
        movementDate: m.movementDate,
        operationType: m.operationType,
        direction: m.direction,
        docType: m.docType,
        series: m.series,
        number: m.number,
        inQty,
        inUnitCost,
        inTotal,
        outQty,
        outUnitCost,
        outTotal,
        balanceQty: qty,
        balanceUnitCost: avgCost,
        balanceTotal: total,
        negativeStock: neg,
        notes: m.notes,
      };

      allLinesUpToPeriod.push(line);
      if (m.period === period) {
        lines.push(line);
        periodInQty = round4(periodInQty + inQty);
        periodInTotal = round2(periodInTotal + inTotal);
        periodOutQty = round4(periodOutQty + outQty);
        periodOutTotal = round2(periodOutTotal + outTotal);
      }
    }

    if (!capturedOpeningForPeriod) {
      openingQty = qty;
      openingUnitCost = avgCost;
      openingTotal = total;
    }

    summaries.push({
      item,
      openingQty,
      openingUnitCost,
      openingTotal,
      periodInQty,
      periodInTotal,
      periodOutQty,
      periodOutTotal,
      closingQty: qty,
      closingUnitCost: avgCost,
      closingTotal: total,
      hasNegativeStock,
      lines,
      allLinesUpToPeriod,
    });
  }

  return summaries.sort((a, b) => a.item.code.localeCompare(b.item.code));
}

/**
 * Exporta el Kardex físico y valorizado completo del período a Excel (.xlsx).
 */
export function exportKardexToExcel(
  summaries: KardexItemSummary[],
  taxpayer: Taxpayer,
  period: string
): void {
  const wb = XLSX.utils.book_new();

  const summaryRows: Array<Array<string | number>> = [
    [`RESUMEN DE EXISTENCIAS (FORMATO 3.7) — ${taxpayer.businessName} (RUC ${taxpayer.ruc}) — Período ${period}`],
    [],
    [
      'Código',
      'Descripción',
      'Tipo (T5)',
      'Unid. (T6)',
      'Cuenta PCGE',
      'Saldo Inicial Cant.',
      'Entradas Cant.',
      'Salidas Cant.',
      'Saldo Final Cant.',
      'Costo Prom. Unit.',
      'Valor Total (PEN)',
    ],
    ...summaries.map((s) => [
      s.item.code,
      s.item.description,
      s.item.existenceType,
      s.item.unitCode,
      s.item.accountCode,
      s.openingQty,
      s.periodInQty,
      s.periodOutQty,
      s.closingQty,
      round4(s.closingUnitCost),
      round2(s.closingTotal),
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Resumen 3.7');

  const detailRows: Array<Array<string | number>> = [
    [`KARDEX VALORIZADO (FORMATO 13.1 · PROMEDIO PONDERADO) — ${period}`],
    [],
    [
      'Código',
      'Descripción',
      'Fecha',
      'Op. (T12)',
      'TD',
      'Serie',
      'Número',
      'Ent. Cant.',
      'Ent. C.U.',
      'Ent. Total',
      'Sal. Cant.',
      'Sal. C.U.',
      'Sal. Total',
      'Saldo Cant.',
      'Saldo C.U.',
      'Saldo Total',
    ],
  ];
  for (const s of summaries) {
    for (const l of s.lines) {
      detailRows.push([
        s.item.code,
        s.item.description,
        l.movementDate,
        l.operationType,
        l.docType,
        l.series,
        l.number,
        l.inQty,
        round4(l.inUnitCost),
        l.inTotal,
        l.outQty,
        round4(l.outUnitCost),
        l.outTotal,
        l.balanceQty,
        round4(l.balanceUnitCost),
        l.balanceTotal,
      ]);
    }
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detailRows), 'Kardex 13.1');

  XLSX.writeFile(wb, `Kardex_RMT_${taxpayer.ruc}_${period}.xlsx`);
}
