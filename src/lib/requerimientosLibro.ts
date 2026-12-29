/**
 * Catálogo maestro `requerimientos_libro` y motor de chequeo de suficiencia
 * previa a la derivación y generación de los libros electrónicos SUNAT (PLE / SIRE).
 *
 * Base legal principal:
 * - R.S. 286-2009/SUNAT y modificatorias (Estructura PLE: 010100, 010200, 050100, 050200, 060100, 080100, 140100)
 * - R.S. 112-2021/SUNAT (SIRE RVIE 140400) y R.S. 040-2022/SUNAT (SIRE RCE 080400 y No Domiciliados Anexo 9 / 080500)
 * - D.L. 1532 (Sujetos Sin Capacidad Operativa - SSCO)
 * - Art. 76 LIR (Retención IR a no domiciliados)
 */

import {
  Account,
  BookKey,
  BookSufficiencyReport,
  CashBankMovement,
  InventoryItem,
  InventoryMovement,
  JournalEntry,
  NonResidentPurchase,
  PurchaseDoc,
  RequerimientoLibro,
  SaleDoc,
  SufficiencyCheckResult,
  SufficiencyIssue,
  Taxpayer,
} from '../types';
import { buildKardex } from './inventoryEngine';
import { isValidIsoDate, isValidRuc } from './validators';

export const BOOK_DISPLAY_LABELS: Record<BookKey, string> = {
  RVIE: 'Ventas e Ingresos (RVIE / 140100)',
  RCE: 'Compras (RCE / 080100)',
  NO_DOM: 'Compras No Domiciliados (Anexo 9 / 080500)',
  DIARIO: 'Libro Diario (050100 / 050200)',
  MAYOR: 'Libro Mayor (060100)',
  CAJA: 'Caja y Bancos — Efectivo (010100)',
  BANCOS: 'Caja y Bancos — Bancos (010200)',
  INV_BAL_31: 'Inv. y Balances — Sit. Fin. (030100)',
  INV_BAL_37: 'Inv. y Balances — Cta. 20/21 (030700)',
  INV_BAL_317: 'Inv. y Balances — Bal. Compr. (031700)',
  INV_FISICO: 'Inv. Perm. Unidades Físicas (120100)',
  INV_VALORIZADO: 'Inv. Perm. Valorizado (130100)',
};

export const REQUERIMIENTOS_LIBRO: RequerimientoLibro[] = [
  // ---- RVIE / 140100 (Ventas) ----
  {
    id: 'rvie-periodo',
    libro: 'RVIE',
    campo_sunat: 'Período tributario (AAAAMM)',
    campo_modelo: 'period',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Directo del período del comprobante de venta (formato AAAAMM00 en PLE).',
    norma_sunat: 'R.S. 286-2009 / R.S. 112-2021',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-car',
    libro: 'RVIE',
    campo_sunat: 'CAR / Correlativo CUO',
    campo_modelo: 'correlative',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'RUC emisor + tipo comprobante + serie(4) + número(10) para SIRE; correlativo propio en PLE.',
    norma_sunat: 'R.S. 112-2021 Anexo 2',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-fecha',
    libro: 'RVIE',
    campo_sunat: 'Fecha de emisión',
    campo_modelo: 'issueDate',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Directo de issueDate (convertido a DD/MM/AAAA).',
    norma_sunat: 'R.S. 286-2009 Anexo 2',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-tipo',
    libro: 'RVIE',
    campo_sunat: 'Tipo de comprobante SUNAT (Tabla 10)',
    campo_modelo: 'docType',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Códigos 01, 03, 07, 08.',
    norma_sunat: 'Tabla 10 SUNAT',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-cliente',
    libro: 'RVIE',
    campo_sunat: 'Tipo y N° documento del cliente',
    campo_modelo: 'customerDocNumber',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Directo de customerDocType + customerDocNumber (Tabla 2 SUNAT).',
    norma_sunat: 'Tabla 2 SUNAT',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-montos',
    libro: 'RVIE',
    campo_sunat: 'Base imponible, IGV y total',
    campo_modelo: 'taxBase / igv / total',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'Validación: taxBase + igv + exemptAmount = total (±0.02).',
    norma_sunat: 'R.S. 112-2021 Anexo 2',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-tc',
    libro: 'RVIE',
    campo_sunat: 'Tipo de cambio (si moneda ≠ PEN)',
    campo_modelo: 'exchangeRate',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Obligatorio > 0 si currency ≠ PEN; 1.000 para PEN.',
    norma_sunat: 'Art. 34 Reglamento IGV',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-afectacion',
    libro: 'RVIE',
    campo_sunat: 'Tipo de afectación IGV',
    campo_modelo: 'igvAffectation',
    obligatorio: false,
    fuente_actual: 'aprendizaje',
    regla_derivacion: 'Si no se indica: GRAVADO cuando igv > 0; EXONERADO si exemptAmount > 0; NO_GRAVADO en otro caso.',
    norma_sunat: 'R.S. 112-2021 Anexo 2',
    destino_formulario: 'sales',
  },
  {
    id: 'rvie-condicion',
    libro: 'RVIE',
    campo_sunat: 'Condición de pago (contado/crédito)',
    campo_modelo: 'paymentCondition',
    obligatorio: false,
    fuente_actual: 'aprendizaje',
    regla_derivacion: 'Default CREDITO (cuenta 1212); si es CONTADO genera cobro automático en Caja/Bancos.',
    norma_sunat: 'PCGE / R.S. 286-2009',
    destino_formulario: 'sales',
  },

  // ---- RCE / 080100 (Compras) ----
  {
    id: 'rce-fecha',
    libro: 'RCE',
    campo_sunat: 'Fecha de emisión',
    campo_modelo: 'issueDate',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Directo de issueDate (DD/MM/AAAA).',
    norma_sunat: 'R.S. 286-2009 / R.S. 040-2022',
    destino_formulario: 'purchases',
  },
  {
    id: 'rce-tipo',
    libro: 'RCE',
    campo_sunat: 'Tipo de comprobante SUNAT (01, 03, 07, 08, 12, 14)',
    campo_modelo: 'docType',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Directo del catálogo Tabla 10 SUNAT.',
    norma_sunat: 'Tabla 10 SUNAT',
    destino_formulario: 'purchases',
  },
  {
    id: 'rce-proveedor',
    libro: 'RCE',
    campo_sunat: 'RUC / documento del proveedor y razón social',
    campo_modelo: 'supplierRuc / supplierName',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Verificación de RUC módulo 11 y cruce con padrón SSCO (D.L. 1532).',
    norma_sunat: 'D.L. 1532 / R.S. 040-2022',
    destino_formulario: 'purchases',
  },
  {
    id: 'rce-tc',
    libro: 'RCE',
    campo_sunat: 'Tipo de cambio (si moneda ≠ PEN)',
    campo_modelo: 'exchangeRate',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Obligatorio > 0 si currency ≠ PEN para conversión a moneda funcional.',
    norma_sunat: 'Art. 34 Reglamento IGV',
    destino_formulario: 'purchases',
  },
  {
    id: 'rce-afectacion',
    libro: 'RCE',
    campo_sunat: 'Tipo de afectación IGV',
    campo_modelo: 'igvAffectation',
    obligatorio: false,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Determina columna gravada/no gravada y crédito fiscal 1673. Default: GRAVADO si igv > 0.',
    norma_sunat: 'R.S. 040-2022 Anexo 8',
    destino_formulario: 'purchases',
  },
  {
    id: 'rce-detraccion',
    libro: 'RCE',
    campo_sunat: 'Detracción SPOT (código, monto, cuenta BN)',
    campo_modelo: 'detractionCode / detractionAmount / detractionBnAccount',
    obligatorio: false,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Si hasDetraction = true, requiere código SPOT y monto > 0; separa el pago BN en Diario y Bancos.',
    norma_sunat: 'D.L. 940 (SPOT)',
    destino_formulario: 'purchases',
  },
  {
    id: 'rce-percret',
    libro: 'RCE',
    campo_sunat: 'Percepción / Retención IGV (tipo, código, monto)',
    campo_modelo: 'percRetType / percRetAmount',
    obligatorio: false,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Si hasPerceptionRetention = true, exige tipo distinto de NINGUNO y monto > 0.',
    norma_sunat: 'R.S. 037-2002 / R.S. 058-2006',
    destino_formulario: 'purchases',
  },
  {
    id: 'rce-estado',
    libro: 'RCE',
    campo_sunat: 'Estado de anotación SUNAT (0/1/6/7/8/9)',
    campo_modelo: 'status',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: '1 = corriente, 6/7 = anterior, 8 = omitido, 9 = modificado.',
    norma_sunat: 'R.S. 286-2009 Anexo 2',
    destino_formulario: 'purchases',
  },

  // ---- NO_DOM (Anexo 9 / 080500) ----
  {
    id: 'nd-taxid',
    libro: 'NO_DOM',
    campo_sunat: 'N° identificación proveedor no domiciliado',
    campo_modelo: 'foreignTaxId / taxId',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Se lee de Compras marcadas isNonResident=true o del módulo No Domiciliados.',
    norma_sunat: 'R.S. 040-2022 Anexo 9',
    destino_formulario: 'purchases',
  },
  {
    id: 'nd-pais',
    libro: 'NO_DOM',
    campo_sunat: 'País de residencia (Tabla 35 — 4 dígitos)',
    campo_modelo: 'countryCode',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Código numérico de 4 dígitos según Tabla 35 SUNAT.',
    norma_sunat: 'Tabla 35 SUNAT',
    destino_formulario: 'purchases',
  },
  {
    id: 'nd-domicilio',
    libro: 'NO_DOM',
    campo_sunat: 'Domicilio en el extranjero',
    campo_modelo: 'foreignAddress',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Dirección fiscal del sujeto no domiciliado.',
    norma_sunat: 'R.S. 040-2022 Anexo 9',
    destino_formulario: 'purchases',
  },
  {
    id: 'nd-convenio',
    libro: 'NO_DOM',
    campo_sunat: 'Convenio doble imposición (S/N + Tabla 25)',
    campo_modelo: 'treatyApplied / treatyCode',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'S/N obligatorio; si es S se especifica código de Tabla 25.',
    norma_sunat: 'Tabla 25 SUNAT',
    destino_formulario: 'purchases',
  },
  {
    id: 'nd-renta',
    libro: 'NO_DOM',
    campo_sunat: 'Tipo de renta (Tabla 31)',
    campo_modelo: 'incomeType',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Clasificación de renta fuente peruana según Tabla 31.',
    norma_sunat: 'Tabla 31 SUNAT',
    destino_formulario: 'purchases',
  },
  {
    id: 'nd-modalidad',
    libro: 'NO_DOM',
    campo_sunat: 'Modalidad de servicio (1/2/3)',
    campo_modelo: 'serviceMode',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: '1 = íntegramente en Perú, 2 = mixto, 3 = extranjero.',
    norma_sunat: 'R.S. 040-2022 Anexo 9',
    destino_formulario: 'purchases',
  },
  {
    id: 'nd-art76',
    libro: 'NO_DOM',
    campo_sunat: 'Aplicación Art. 76 LIR (S/N)',
    campo_modelo: 'art76Lir',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Indica si aplica retención de renta a no domiciliados.',
    norma_sunat: 'Art. 76 TUO LIR',
    destino_formulario: 'purchases',
  },
  {
    id: 'nd-tc',
    libro: 'NO_DOM',
    campo_sunat: 'Tipo de cambio (si moneda ≠ PEN)',
    campo_modelo: 'exchangeRate',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Obligatorio > 0 para conversión a PEN.',
    norma_sunat: 'R.S. 040-2022 Anexo 9',
    destino_formulario: 'purchases',
  },

  // ---- DIARIO (050100 / 050200) ----
  {
    id: 'dia-cuenta-gasto',
    libro: 'DIARIO',
    campo_sunat: 'Cuenta PCGE de gasto/compra (60x/63x)',
    campo_modelo: 'expenseAccountCode',
    obligatorio: false,
    fuente_actual: 'aprendizaje',
    regla_derivacion: 'Si no se indica: 6361 para docType 14 (servicios públicos), 6323 para no domiciliados, 6011 para demás compras.',
    norma_sunat: 'PCGE 2020 / R.S. 286-2009',
    destino_formulario: 'purchases',
  },
  {
    id: 'dia-condicion',
    libro: 'DIARIO',
    campo_sunat: 'Condición de pago (10x vs 12x/42x)',
    campo_modelo: 'paymentCondition',
    obligatorio: false,
    fuente_actual: 'aprendizaje',
    regla_derivacion: 'Define contrapartida inmediata (1011/1041) en CONTADO o cuenta por cobrar/pagar (1212/4212) en CREDITO.',
    norma_sunat: 'R.S. 286-2009 Formato 5.1/5.3',
    destino_formulario: 'purchases',
  },
  {
    id: 'dia-glosa',
    libro: 'DIARIO',
    campo_sunat: 'Glosa o descripción de operación',
    campo_modelo: 'glosa',
    obligatorio: false,
    fuente_actual: 'calculo',
    regla_derivacion: 'Auto-generada: "{VTA/CMP} {serie}-{numero} {razonSocial}".',
    norma_sunat: 'R.S. 286-2009 Formato 5.1',
    destino_formulario: 'purchases',
  },
  {
    id: 'dia-partida-doble',
    libro: 'DIARIO',
    campo_sunat: 'Cuadre de partida doble (Debe = Haber)',
    campo_modelo: 'debit / credit',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'Σ Debe PEN = Σ Haber PEN con tolerancia máxima ±0.01.',
    norma_sunat: 'Principio Contable / PCGE',
    destino_formulario: 'pcge',
  },

  // ---- MAYOR (060100) ----
  {
    id: 'may-diario',
    libro: 'MAYOR',
    campo_sunat: 'Saldos iniciales + movimientos del Diario',
    campo_modelo: 'opening / period / closing',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'Se deriva 100% del Libro Diario: saldo inicial (períodos < P) + movimientos período P = saldo final.',
    norma_sunat: 'R.S. 286-2009 Formato 6.1',
    destino_formulario: 'pcge',
  },

  // ---- CAJA (010100) ----
  {
    id: 'caj-cuenta',
    libro: 'CAJA',
    campo_sunat: 'Cuenta 101x de efectivo',
    campo_modelo: 'cashBankAccount',
    obligatorio: false,
    fuente_actual: 'aprendizaje',
    regla_derivacion: 'Default 1011 (Caja) cuando el medio de pago es efectivo (008/009).',
    norma_sunat: 'R.S. 286-2009 Formato 1.1',
    destino_formulario: 'purchases',
  },
  {
    id: 'caj-medio',
    libro: 'CAJA',
    campo_sunat: 'Medio de pago SUNAT (Tabla 1)',
    campo_modelo: 'paymentMethod',
    obligatorio: false,
    fuente_actual: 'aprendizaje',
    regla_derivacion: 'Default 008 (Efectivo sin obligación) para Caja; 003 (Transferencia) para Bancos.',
    norma_sunat: 'Tabla 1 SUNAT / Ley 28194',
    destino_formulario: 'purchases',
  },

  // ---- BANCOS (010200) ----
  {
    id: 'ban-entidad',
    libro: 'BANCOS',
    campo_sunat: 'Entidad financiera (Tabla 3) y N° de cuenta',
    campo_modelo: 'bankEntityCode / bankAccountNumber',
    obligatorio: false,
    fuente_actual: 'comprobante',
    regla_derivacion: 'En pagos bancarios (CONTADO ≠ efectivo) se recomienda indicar banco (Tabla 3) y cuenta.',
    norma_sunat: 'R.S. 286-2009 Formato 1.2',
    destino_formulario: 'purchases',
  },
  {
    id: 'ban-medio',
    libro: 'BANCOS',
    campo_sunat: 'Medio de pago bancario (Tabla 1)',
    campo_modelo: 'paymentMethod',
    obligatorio: false,
    fuente_actual: 'aprendizaje',
    regla_derivacion: 'Default 003 (Transferencia de fondos) si no se especifica.',
    norma_sunat: 'Tabla 1 SUNAT / Formato 1.2',
    destino_formulario: 'purchases',
  },
  // ---- Inventarios y Balances (RMT > 300 UIT) & Kardex (500–1500 / >1500 UIT) ----
  {
    id: 'inv31-saldos',
    libro: 'INV_BAL_31',
    campo_sunat: 'Saldos de cuentas Elementos 1–5 (PCGE)',
    campo_modelo: 'journalEntries',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'Derivado de los saldos acumulados del Libro Diario (Formato 3.1).',
    norma_sunat: 'Art. 65° LIR / Formato 3.1',
    destino_formulario: 'pcge',
  },
  {
    id: 'inv37-kardex',
    libro: 'INV_BAL_37',
    campo_sunat: 'Detalle de existencias Cta. 20 / 21 (cantidad y costo)',
    campo_modelo: 'inventoryItems',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'Derivado del saldo de cierre del Kardex (catálogo + movimientos).',
    norma_sunat: 'Art. 65° LIR / Formato 3.7',
    destino_formulario: 'pcge',
  },
  {
    id: 'inv317-bal',
    libro: 'INV_BAL_317',
    campo_sunat: 'Sumas y saldos acumulados por cuenta PCGE',
    campo_modelo: 'journalEntries',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'Derivado directamente del Libro Mayor / Diario (Formato 3.17).',
    norma_sunat: 'R.S. 234-2006 / Formato 3.17',
    destino_formulario: 'pcge',
  },
  {
    id: 'inv12-unidades',
    libro: 'INV_FISICO',
    campo_sunat: 'Tipo de existencia (T5), Unidad (T6) y Tipo de operación (T12)',
    campo_modelo: 'existenceType / unitCode / operationType',
    obligatorio: true,
    fuente_actual: 'comprobante',
    regla_derivacion: 'Obligatorio RMT de 500 a 1,500 UIT (Formato 12.1).',
    norma_sunat: 'R.S. 234-2006 / Formato 12.1',
    destino_formulario: 'pcge',
  },
  {
    id: 'inv13-valorizado',
    libro: 'INV_VALORIZADO',
    campo_sunat: 'Costo unitario de entrada y método de valuación (Promedio Ponderado)',
    campo_modelo: 'unitCost / valuationMethod',
    obligatorio: true,
    fuente_actual: 'calculo',
    regla_derivacion: 'Obligatorio RMT > 1,500 UIT. Salidas valorizadas a costo promedio móvil.',
    norma_sunat: 'R.S. 234-2006 / Formato 13.1',
    destino_formulario: 'pcge',
  },
];

export interface SufficiencyCheckParams {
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
}

function emptyReport(book: BookKey): BookSufficiencyReport {
  return {
    book,
    label: BOOK_DISPLAY_LABELS[book],
    obligatorioTotal: 0,
    completos: 0,
    bloqueantes: [],
    derivados: [],
    ready: true,
  };
}

/**
 * Ejecuta el análisis de suficiencia de datos por libro antes de generar TXT.
 * No inventa valores obligatorios: los faltantes obligatorios bloquean la generación
 * y referencian el comprobante exacto que debe completarse.
 */
export function chequearSuficiencia(
  params: SufficiencyCheckParams
): SufficiencyCheckResult {
  const { taxpayer, period } = params;
  const sales = params.sales.filter((s) => s.period === period);
  const purchases = params.purchases.filter((p) => p.period === period);
  const ndPurchases = purchases.filter((p) => p.isNonResident === true);
  const nonResident = params.nonResident.filter((n) => n.period === period);
  const journal = params.journal.filter((j) => j.period === period);

  const books: Record<BookKey, BookSufficiencyReport> = {
    RVIE: emptyReport('RVIE'),
    RCE: emptyReport('RCE'),
    NO_DOM: emptyReport('NO_DOM'),
    DIARIO: emptyReport('DIARIO'),
    MAYOR: emptyReport('MAYOR'),
    CAJA: emptyReport('CAJA'),
    BANCOS: emptyReport('BANCOS'),
    INV_BAL_31: emptyReport('INV_BAL_31'),
    INV_BAL_37: emptyReport('INV_BAL_37'),
    INV_BAL_317: emptyReport('INV_BAL_317'),
    INV_FISICO: emptyReport('INV_FISICO'),
    INV_VALORIZADO: emptyReport('INV_VALORIZADO'),
  };

  // Base mandatory rule counts from catalog
  for (const req of REQUERIMIENTOS_LIBRO) {
    if (req.obligatorio) {
      books[req.libro].obligatorioTotal += 1;
    }
  }

  const pushIssue = (issue: SufficiencyIssue) => {
    const rep = books[issue.book];
    if (issue.status === 'BLOQUEANTE') {
      rep.bloqueantes.push(issue);
      rep.ready = false;
    } else {
      rep.derivados.push(issue);
    }
  };

  // Validación del contribuyente (RUC válido)
  if (!isValidRuc(taxpayer.ruc)) {
    pushIssue({
      book: 'RVIE',
      campoSunat: 'RUC del contribuyente',
      campoModelo: 'taxpayer.ruc',
      obligatorio: true,
      status: 'BLOQUEANTE',
      message: `El RUC activo (${taxpayer.ruc}) no cumple el algoritmo Módulo 11 de SUNAT.`,
      sourceCollection: 'taxpayers',
      sourceDocId: taxpayer.id,
      sourceLabel: taxpayer.businessName,
      normaSunat: 'R.S. 286-2009',
    });
  }

  // ---- Revisión de VENTAS (RVIE / Diario / Caja-Bancos) ----
  for (const s of sales) {
    const docLabel = `${s.docType} ${s.series}-${s.number}`;
    if (!isValidIsoDate(s.issueDate)) {
      pushIssue({
        book: 'RVIE',
        campoSunat: 'Fecha de emisión',
        campoModelo: 'issueDate',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Venta ${docLabel}: fecha de emisión inválida o faltante.`,
        sourceCollection: 'sales',
        sourceDocId: s.id,
        sourceLabel: docLabel,
        normaSunat: 'R.S. 112-2021 Anexo 2',
      });
    }
    if (!s.customerDocNumber?.trim()) {
      pushIssue({
        book: 'RVIE',
        campoSunat: 'N° documento cliente',
        campoModelo: 'customerDocNumber',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Venta ${docLabel}: falta número de documento del cliente.`,
        sourceCollection: 'sales',
        sourceDocId: s.id,
        sourceLabel: docLabel,
        normaSunat: 'Tabla 2 SUNAT',
      });
    }
    if (s.currency !== 'PEN' && (!s.exchangeRate || s.exchangeRate <= 0 || s.exchangeRate === 1)) {
      pushIssue({
        book: 'RVIE',
        campoSunat: 'Tipo de cambio (moneda extranjera)',
        campoModelo: 'exchangeRate',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Venta ${docLabel} en ${s.currency}: debe indicar un tipo de cambio válido (distinto de 1.000).`,
        sourceCollection: 'sales',
        sourceDocId: s.id,
        sourceLabel: docLabel,
        normaSunat: 'Art. 34 Reglamento IGV',
      });
    }
    if (!s.igvAffectation) {
      const def = s.igv > 0 ? 'GRAVADO' : s.exemptAmount > 0 ? 'EXONERADO' : 'NO_GRAVADO';
      pushIssue({
        book: 'RVIE',
        campoSunat: 'Tipo de afectación IGV',
        campoModelo: 'igvAffectation',
        obligatorio: false,
        status: 'DERIVADO',
        message: `Venta ${docLabel}: se derivará afectación como ${def}.`,
        sourceCollection: 'sales',
        sourceDocId: s.id,
        sourceLabel: docLabel,
        derivedDefault: def,
        normaSunat: 'R.S. 112-2021 Anexo 2',
      });
    }
    if (!s.paymentCondition) {
      pushIssue({
        book: 'DIARIO',
        campoSunat: 'Condición de pago',
        campoModelo: 'paymentCondition',
        obligatorio: false,
        status: 'DERIVADO',
        message: `Venta ${docLabel}: sin condición de pago; se asume CREDITO (cuenta 1212).`,
        sourceCollection: 'sales',
        sourceDocId: s.id,
        sourceLabel: docLabel,
        derivedDefault: 'CREDITO',
        normaSunat: 'PCGE / Formato 5.1',
      });
    }
    if (s.paymentCondition === 'CONTADO' && !s.paymentMethod) {
      pushIssue({
        book: 'BANCOS',
        campoSunat: 'Medio de pago',
        campoModelo: 'paymentMethod',
        obligatorio: false,
        status: 'DERIVADO',
        message: `Venta ${docLabel} al contado: se asume 003 (Transferencia) / cuenta 1041.`,
        sourceCollection: 'sales',
        sourceDocId: s.id,
        sourceLabel: docLabel,
        derivedDefault: '003',
        normaSunat: 'Tabla 1 SUNAT',
      });
    }
    if (!s.glosa?.trim()) {
      pushIssue({
        book: 'DIARIO',
        campoSunat: 'Glosa',
        campoModelo: 'glosa',
        obligatorio: false,
        status: 'DERIVADO',
        message: `Venta ${docLabel}: glosa generada automáticamente.`,
        sourceCollection: 'sales',
        sourceDocId: s.id,
        sourceLabel: docLabel,
        derivedDefault: `VTA ${docLabel} ${s.customerName}`,
        normaSunat: 'Formato 5.1',
      });
    }
  }

  // ---- Revisión de COMPRAS (RCE / NoDom / Diario / Caja / Bancos) ----
  for (const p of purchases) {
    const docLabel = `${p.docType} ${p.series}-${p.number}`;
    if (!isValidIsoDate(p.issueDate)) {
      pushIssue({
        book: 'RCE',
        campoSunat: 'Fecha de emisión',
        campoModelo: 'issueDate',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Compra ${docLabel}: fecha de emisión inválida o faltante.`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        normaSunat: 'R.S. 040-2022 Anexo 8',
      });
    }
    if (!p.supplierRuc?.trim() || !p.supplierName?.trim()) {
      pushIssue({
        book: 'RCE',
        campoSunat: 'Proveedor (RUC y razón social)',
        campoModelo: 'supplierRuc / supplierName',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Compra ${docLabel}: falta RUC o razón social del proveedor.`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        normaSunat: 'R.S. 040-2022 Anexo 8',
      });
    }
    if (p.currency !== 'PEN' && (!p.exchangeRate || p.exchangeRate <= 0 || p.exchangeRate === 1)) {
      pushIssue({
        book: p.isNonResident ? 'NO_DOM' : 'RCE',
        campoSunat: 'Tipo de cambio (moneda extranjera)',
        campoModelo: 'exchangeRate',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Compra ${docLabel} en ${p.currency}: ingrese un tipo de cambio válido (≠ 1.000).`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        normaSunat: 'Art. 34 Reglamento IGV',
      });
    }
    if (p.hasDetraction && (!p.detractionCode || !p.detractionAmount || p.detractionAmount <= 0)) {
      pushIssue({
        book: 'RCE',
        campoSunat: 'Datos de detracción SPOT',
        campoModelo: 'detractionCode / detractionAmount',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Compra ${docLabel}: marcó detracción pero falta código SPOT o monto > 0.`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        normaSunat: 'D.L. 940 (SPOT)',
      });
    }
    if (
      p.hasPerceptionRetention &&
      (!p.percRetType || p.percRetType === 'NINGUNO' || !p.percRetAmount || p.percRetAmount <= 0)
    ) {
      pushIssue({
        book: 'RCE',
        campoSunat: 'Percepción / Retención IGV',
        campoModelo: 'percRetType / percRetAmount',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Compra ${docLabel}: marcó percepción/retención pero falta el tipo o monto > 0.`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        normaSunat: 'R.S. 037-2002 / R.S. 058-2006',
      });
    }

    // Campos derivados opcionales en compras
    if (!p.igvAffectation) {
      const def = p.igv > 0 ? 'GRAVADO' : 'NO_GRAVADO';
      pushIssue({
        book: 'RCE',
        campoSunat: 'Tipo de afectación IGV',
        campoModelo: 'igvAffectation',
        obligatorio: false,
        status: 'DERIVADO',
        message: `Compra ${docLabel}: afectación derivada como ${def}.`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        derivedDefault: def,
        normaSunat: 'R.S. 040-2022 Anexo 8',
      });
    }
    if (!p.paymentCondition) {
      pushIssue({
        book: 'DIARIO',
        campoSunat: 'Condición de pago',
        campoModelo: 'paymentCondition',
        obligatorio: false,
        status: 'DERIVADO',
        message: `Compra ${docLabel}: se asume CREDITO (cuenta 4212).`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        derivedDefault: 'CREDITO',
        normaSunat: 'PCGE / Formato 5.1',
      });
    }
    if (!p.expenseAccountCode) {
      const accDef = p.isNonResident ? '6323' : p.docType === '14' ? '6361' : '6011';
      pushIssue({
        book: 'DIARIO',
        campoSunat: 'Cuenta PCGE de gasto/compra',
        campoModelo: 'expenseAccountCode',
        obligatorio: false,
        status: 'DERIVADO',
        message: `Compra ${docLabel}: se imputará a la cuenta PCGE ${accDef}.`,
        sourceCollection: 'purchases',
        sourceDocId: p.id,
        sourceLabel: docLabel,
        derivedDefault: accDef,
        normaSunat: 'PCGE 2020',
      });
    }
    if (p.paymentCondition === 'CONTADO') {
      const isCash = p.paymentMethod === '008' || p.paymentMethod === '009';
      if (!p.paymentMethod) {
        pushIssue({
          book: isCash ? 'CAJA' : 'BANCOS',
          campoSunat: 'Medio de pago',
          campoModelo: 'paymentMethod',
          obligatorio: false,
          status: 'DERIVADO',
          message: `Compra ${docLabel} al contado: medio de pago derivado 003 (Transferencia).`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          derivedDefault: '003',
          normaSunat: 'Tabla 1 SUNAT',
        });
      }
      if (!p.cashBankAccount) {
        const defAcc = isCash ? '1011' : '1041';
        pushIssue({
          book: isCash ? 'CAJA' : 'BANCOS',
          campoSunat: 'Cuenta 10x de caja/banco',
          campoModelo: 'cashBankAccount',
          obligatorio: false,
          status: 'DERIVADO',
          message: `Compra ${docLabel}: cuenta 10x derivada como ${defAcc}.`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          derivedDefault: defAcc,
          normaSunat: isCash ? 'Formato 1.1' : 'Formato 1.2',
        });
      }
      if (!isCash && !p.bankEntityCode) {
        pushIssue({
          book: 'BANCOS',
          campoSunat: 'Entidad financiera (Tabla 3)',
          campoModelo: 'bankEntityCode',
          obligatorio: false,
          status: 'DERIVADO',
          message: `Compra ${docLabel}: banco derivado 02 (BCP) al no especificarse entidad.`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          derivedDefault: '02',
          normaSunat: 'Tabla 3 SUNAT',
        });
      }
    }

    // ---- Reglas estrictas Anexo 9 cuando la compra es No Domiciliado ----
    if (p.isNonResident) {
      if (!p.foreignTaxId?.trim()) {
        pushIssue({
          book: 'NO_DOM',
          campoSunat: 'N° identificación fiscal extranjero',
          campoModelo: 'foreignTaxId',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Compra no domiciliado ${docLabel}: falta ID fiscal del proveedor.`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          normaSunat: 'R.S. 040-2022 Anexo 9',
        });
      }
      if (!p.countryCode || p.countryCode.length !== 4) {
        pushIssue({
          book: 'NO_DOM',
          campoSunat: 'País de residencia (Tabla 35)',
          campoModelo: 'countryCode',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Compra no domiciliado ${docLabel}: seleccione código de país (4 dígitos, Tabla 35).`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          normaSunat: 'Tabla 35 SUNAT',
        });
      }
      if (!p.foreignAddress?.trim()) {
        pushIssue({
          book: 'NO_DOM',
          campoSunat: 'Domicilio en el extranjero',
          campoModelo: 'foreignAddress',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Compra no domiciliado ${docLabel}: falta domicilio del proveedor en el extranjero.`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          normaSunat: 'R.S. 040-2022 Anexo 9',
        });
      }
      if (!p.treatyApplied) {
        pushIssue({
          book: 'NO_DOM',
          campoSunat: 'Convenio doble imposición (S/N)',
          campoModelo: 'treatyApplied',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Compra no domiciliado ${docLabel}: indique si aplica convenio de doble imposición (S/N).`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          normaSunat: 'Tabla 25 SUNAT',
        });
      }
      if (!p.incomeType) {
        pushIssue({
          book: 'NO_DOM',
          campoSunat: 'Tipo de renta (Tabla 31)',
          campoModelo: 'incomeType',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Compra no domiciliado ${docLabel}: falta tipo de renta (Tabla 31).`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          normaSunat: 'Tabla 31 SUNAT',
        });
      }
      if (!p.serviceMode) {
        pushIssue({
          book: 'NO_DOM',
          campoSunat: 'Modalidad de servicio (1/2/3)',
          campoModelo: 'serviceMode',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Compra no domiciliado ${docLabel}: indique modalidad de servicio.`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          normaSunat: 'R.S. 040-2022 Anexo 9',
        });
      }
      if (!p.art76Lir) {
        pushIssue({
          book: 'NO_DOM',
          campoSunat: 'Aplicación Art. 76 LIR (S/N)',
          campoModelo: 'art76Lir',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Compra no domiciliado ${docLabel}: indique si aplica Art. 76 LIR (S/N).`,
          sourceCollection: 'purchases',
          sourceDocId: p.id,
          sourceLabel: docLabel,
          normaSunat: 'Art. 76 TUO LIR',
        });
      }
    }
  }

  // ---- Revisión de registros dedicados de NO DOMICILIADOS ----
  for (const n of nonResident) {
    const docLabel = `${n.docType} ${n.series || ''}-${n.docNumber}`;
    if (!n.countryCode || n.countryCode.length !== 4) {
      pushIssue({
        book: 'NO_DOM',
        campoSunat: 'País de residencia (Tabla 35)',
        campoModelo: 'countryCode',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `No domiciliado ${docLabel}: código de país debe tener 4 dígitos.`,
        sourceCollection: 'nondom',
        sourceDocId: n.id,
        sourceLabel: docLabel,
        normaSunat: 'Tabla 35 SUNAT',
      });
    }
    if (!n.taxId?.trim()) {
      pushIssue({
        book: 'NO_DOM',
        campoSunat: 'N° identificación fiscal',
        campoModelo: 'taxId',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `No domiciliado ${docLabel}: falta ID fiscal del proveedor.`,
        sourceCollection: 'nondom',
        sourceDocId: n.id,
        sourceLabel: docLabel,
        normaSunat: 'R.S. 040-2022 Anexo 9',
      });
    }
    if (!n.foreignAddress?.trim()) {
      pushIssue({
        book: 'NO_DOM',
        campoSunat: 'Domicilio en el extranjero',
        campoModelo: 'foreignAddress',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `No domiciliado ${docLabel}: falta dirección extranjera.`,
        sourceCollection: 'nondom',
        sourceDocId: n.id,
        sourceLabel: docLabel,
        normaSunat: 'R.S. 040-2022 Anexo 9',
      });
    }
  }

  // ---- Revisión de cuadre en asientos manuales ya existentes ----
  if (journal.length > 0) {
    const manualDebit = journal
      .filter((j) => !j.derivedAuto)
      .reduce((acc, j) => acc + j.debit, 0);
    const manualCredit = journal
      .filter((j) => !j.derivedAuto)
      .reduce((acc, j) => acc + j.credit, 0);
    if (Math.abs(manualDebit - manualCredit) > 0.01) {
      pushIssue({
        book: 'DIARIO',
        campoSunat: 'Cuadre de partida doble (asientos manuales)',
        campoModelo: 'debit / credit',
        obligatorio: true,
        status: 'BLOQUEANTE',
        message: `Los asientos manuales del período no cuadran: Debe (${manualDebit.toFixed(2)}) ≠ Haber (${manualCredit.toFixed(2)}).`,
        normaSunat: 'Principio Contable / Formato 5.1',
      });
    }
  }

  // ---- Revisión de inventarios RMT (stock negativo / catálogo) ----
  const invItems = params.inventoryItems || [];
  const invMovs = params.inventoryMovements || [];
  if (invItems.length > 0) {
    const kardex = buildKardex(invItems, invMovs, period);
    for (const s of kardex) {
      if (s.hasNegativeStock) {
        pushIssue({
          book: 'INV_VALORIZADO',
          campoSunat: 'Saldo físico no negativo',
          campoModelo: 'quantity',
          obligatorio: true,
          status: 'BLOQUEANTE',
          message: `Existencia ${s.item.code} (${s.item.description}) presenta saldo negativo en Kardex (${s.closingQty.toFixed(2)}).`,
          normaSunat: 'R.S. 234-2006 / Formatos 12.1 y 13.1',
        });
      }
    }
  }

  // Calcular completitud por libro
  const keys = Object.keys(books) as BookKey[];
  let totalBlockers = 0;
  let totalDerived = 0;

  for (const k of keys) {
    const rep = books[k];
    const distinctMissingFields = new Set(rep.bloqueantes.map((b) => b.campoModelo)).size;
    rep.completos = Math.max(0, rep.obligatorioTotal - distinctMissingFields);
    rep.ready = rep.bloqueantes.length === 0;
    totalBlockers += rep.bloqueantes.length;
    totalDerived += rep.derivados.length;
  }

  // Nota informativa si no hay no domiciliados
  if (ndPurchases.length === 0 && nonResident.length === 0) {
    books.NO_DOM.ready = true;
  }

  return {
    ruc: taxpayer.ruc,
    period,
    checkedAt: new Date().toISOString(),
    overallReady: totalBlockers === 0,
    totalBlockers,
    totalDerived,
    books,
  };
}
