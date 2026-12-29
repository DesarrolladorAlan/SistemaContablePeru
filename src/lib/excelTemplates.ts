import * as XLSX from 'xlsx';

export interface ColumnSpec {
  key: string;
  header: string;
  required: boolean;
  example: string;
  note: string;
}

export interface BookTemplateSpec {
  bookId: string;
  fileName: string;
  sheetName: string;
  title: string;
  description: string;
  columns: ColumnSpec[];
}

export const BOOK_TEMPLATES: Record<string, BookTemplateSpec> = {
  accounts: {
    bookId: 'accounts',
    fileName: 'Formato_Importacion_PCGE.xlsx',
    sheetName: 'PlanContable',
    title: 'Plan Contable General Empresarial (PCGE)',
    description: 'Carga masiva de cuentas contables aisladas por RUC.',
    columns: [
      { key: 'code', header: 'codigo_cuenta', required: true, example: '63111', note: 'Solo dígitos (2 a 12 caracteres)' },
      { key: 'name', header: 'denominacion', required: true, example: 'Transporte de carga nacional', note: 'Máximo 160 caracteres' },
      { key: 'accountType', header: 'tipo_cuenta', required: true, example: 'GASTO', note: 'ACTIVO | PASIVO | PATRIMONIO | GASTO | INGRESO | ORDEN' },
      { key: 'acceptsMovement', header: 'permite_movimiento', required: false, example: 'SI', note: 'SI (por defecto) o NO (cuenta título)' },
    ],
  },
  sales: {
    bookId: 'sales',
    fileName: 'Formato_Importacion_Ventas_RVIE.xlsx',
    sheetName: 'Ventas',
    title: 'Registro de Ventas e Ingresos (RVIE / 140100)',
    description: 'IGV (18%) y Total se calculan automáticamente si se dejan vacíos o en 0.',
    columns: [
      { key: 'issueDate', header: 'fecha_emision', required: true, example: '2026-12-15', note: 'Formato YYYY-MM-DD o DD/MM/YYYY' },
      { key: 'docType', header: 'tipo_comprobante', required: true, example: '01', note: '01 Factura | 03 Boleta | 07 NC | 08 ND' },
      { key: 'series', header: 'serie', required: true, example: 'F001', note: 'Máx 20 caracteres' },
      { key: 'number', header: 'numero', required: true, example: '00001250', note: 'Correlativo del comprobante' },
      { key: 'customerDocType', header: 'tipo_doc_cliente', required: true, example: '6', note: '6 RUC | 1 DNI | 4 CE | 7 Pasaporte | 0 Otros' },
      { key: 'customerDocNumber', header: 'num_doc_cliente', required: true, example: '20100047218', note: 'Número de documento del cliente' },
      { key: 'customerName', header: 'razon_social_cliente', required: true, example: 'EMPRESA EJEMPLO S.A.C.', note: 'Nombre o razón social' },
      { key: 'taxBase', header: 'base_imponible', required: true, example: '1000.00', note: 'Monto gravado sin IGV' },
      { key: 'exemptAmount', header: 'exonerado_inafecto', required: false, example: '0.00', note: 'Opcional (por defecto 0.00)' },
      { key: 'currency', header: 'moneda', required: false, example: 'PEN', note: 'PEN (por defecto) o USD' },
      { key: 'exchangeRate', header: 'tipo_cambio', required: false, example: '1.000', note: 'Por defecto 1.000' },
      { key: 'status', header: 'estado', required: false, example: '1', note: '1 Corriente | 2 Anulado | 8 Omitido | 9 Modificado' },
      { key: 'refDocType', header: 'ref_tipo_comp', required: false, example: '', note: 'Solo para NC (07) / ND (08)' },
      { key: 'refSeries', header: 'ref_serie', required: false, example: '', note: 'Serie del doc. modificado' },
      { key: 'refNumber', header: 'ref_numero', required: false, example: '', note: 'Número del doc. modificado' },
      { key: 'igvAffectation', header: 'afectacion_igv', required: false, example: 'GRAVADO', note: 'GRAVADO | EXONERADO | INAFECTO | EXPORTACION | NO_GRAVADO' },
      { key: 'paymentCondition', header: 'condicion_pago', required: false, example: 'CREDITO', note: 'CREDITO (12x) o CONTADO (10x)' },
      { key: 'dueDate', header: 'fecha_vencimiento', required: false, example: '', note: 'Opcional YYYY-MM-DD' },
      { key: 'paymentMethod', header: 'medio_pago_t1', required: false, example: '003', note: 'Tabla 1 SUNAT (solo si CONTADO)' },
      { key: 'cashBankAccount', header: 'cuenta_caja_banco', required: false, example: '1041', note: '1011 Caja / 1041 Banco' },
      { key: 'revenueAccountCode', header: 'cuenta_ingreso_pcge', required: false, example: '70121', note: 'Cuenta 70x/75x PCGE para Libro Diario' },
      { key: 'glosa', header: 'glosa', required: false, example: '', note: 'Opcional; se autogenera si queda vacío' },
    ],
  },
  purchases: {
    bookId: 'purchases',
    fileName: 'Formato_Importacion_Compras_RCE.xlsx',
    sheetName: 'Compras',
    title: 'Registro de Compras (RCE / 080100)',
    description: 'IGV (18%), Total y verificación automática contra Padrón SSCO se calculan al importar.',
    columns: [
      { key: 'issueDate', header: 'fecha_emision', required: true, example: '2026-12-10', note: 'Formato YYYY-MM-DD o DD/MM/YYYY' },
      { key: 'docType', header: 'tipo_comprobante', required: true, example: '01', note: '01 Factura | 03 Boleta | 07 NC | 08 ND | 12 Ticket | 14 Servicios' },
      { key: 'series', header: 'serie', required: true, example: 'E001', note: 'Serie del proveedor' },
      { key: 'number', header: 'numero', required: true, example: '00004512', note: 'Número del comprobante' },
      { key: 'supplierRuc', header: 'ruc_proveedor', required: true, example: '20100047218', note: 'Se valida Módulo 11 y Padrón SSCO' },
      { key: 'supplierName', header: 'razon_social_proveedor', required: true, example: 'PROVEEDOR ANDINO S.A.C.', note: 'Nombre o razón social' },
      { key: 'taxBase', header: 'base_imponible', required: true, example: '500.00', note: 'IGV (18%) y Total se calculan solos' },
      { key: 'nonTaxable', header: 'no_gravado', required: false, example: '0.00', note: 'Opcional (por defecto 0.00)' },
      { key: 'currency', header: 'moneda', required: false, example: 'PEN', note: 'PEN o USD' },
      { key: 'exchangeRate', header: 'tipo_cambio', required: false, example: '1.000', note: 'Obligatorio ≠ 1 si moneda ≠ PEN' },
      { key: 'status', header: 'estado', required: false, example: '1', note: '1 Corriente | 6 <=12m | 7 Sin CF | 8 Omitido | 9 Modificado' },
      { key: 'igvAffectation', header: 'afectacion_igv', required: false, example: 'GRAVADO', note: 'GRAVADO | EXONERADO | INAFECTO | EXPORTACION | NO_GRAVADO' },
      { key: 'paymentCondition', header: 'condicion_pago', required: false, example: 'CREDITO', note: 'CREDITO (42x) o CONTADO (10x)' },
      { key: 'paymentMethod', header: 'medio_pago_t1', required: false, example: '003', note: 'Tabla 1 SUNAT (001, 003, 008, 009)' },
      { key: 'cashBankAccount', header: 'cuenta_caja_banco', required: false, example: '1041', note: '1011 Caja / 1041 Bancos' },
      { key: 'expenseAccountCode', header: 'cuenta_gasto_pcge', required: false, example: '6011', note: 'Cuenta 60x/63x PCGE para Libro Diario' },
      { key: 'detractionCode', header: 'codigo_detraccion', required: false, example: '', note: 'Opcional SPOT (ej. 022, 037)' },
      { key: 'detractionAmount', header: 'monto_detraccion', required: false, example: '0.00', note: 'Opcional monto S/' },
      { key: 'glosa', header: 'glosa', required: false, example: '', note: 'Opcional; se autogenera si queda vacío' },
    ],
  },
  nondom: {
    bookId: 'nondom',
    fileName: 'Formato_Importacion_No_Domiciliados_Anexo9.xlsx',
    sheetName: 'NoDomiciliados',
    title: 'Registro de Compras – No Domiciliados (Anexo 9)',
    description: 'El Total se calcula automáticamente sumando base imponible + IGV no domiciliado.',
    columns: [
      { key: 'issueDate', header: 'fecha_emision', required: true, example: '2026-12-18', note: 'Formato YYYY-MM-DD o DD/MM/YYYY' },
      { key: 'docType', header: 'tipo_documento', required: true, example: '91', note: '91 Comprobante | 97 NC | 98 ND' },
      { key: 'series', header: 'serie', required: false, example: 'INV', note: 'Opcional' },
      { key: 'docNumber', header: 'numero_documento', required: true, example: '2026-0091', note: 'Número del comprobante del exterior' },
      { key: 'countryCode', header: 'codigo_pais_t35', required: true, example: '9249', note: 'Tabla 35 SUNAT (9249 EE.UU., 9245 España...)' },
      { key: 'vendorName', header: 'razon_social', required: true, example: 'CLOUD SERVICES INC.', note: 'Nombre del proveedor del exterior' },
      { key: 'foreignAddress', header: 'domicilio_extranjero', required: false, example: 'Seattle, WA, USA', note: 'Opcional' },
      { key: 'taxId', header: 'tax_id', required: true, example: 'US-91-1646860', note: 'Identificación fiscal extranjera' },
      { key: 'taxBase', header: 'base_imponible', required: true, example: '1000.00', note: 'Valor adquisición en moneda de origen' },
      { key: 'igv', header: 'igv', required: false, example: '180.00', note: 'IGV utilización servicios (si aplica)' },
      { key: 'currency', header: 'moneda', required: false, example: 'USD', note: 'USD | EUR | GBP | PEN' },
      { key: 'exchangeRate', header: 'tipo_cambio', required: false, example: '3.750', note: 'Tipo cambio SUNAT' },
      { key: 'treatyCode', header: 'convenio_cdi_t25', required: false, example: '00', note: 'Tabla 25 SUNAT (00 Ninguno)' },
      { key: 'incomeType', header: 'tipo_renta_t31', required: false, example: '12', note: 'Tabla 31 SUNAT (12 Servicios digitales)' },
      { key: 'serviceMode', header: 'modalidad_servicio', required: false, example: '3', note: '1 Perú | 2 Mixto | 3 Extranjero' },
      { key: 'art76Lir', header: 'art76_lir', required: false, example: 'SI', note: 'SI o NO' },
    ],
  },
  journal: {
    bookId: 'journal',
    fileName: 'Formato_Importacion_Libro_Diario.xlsx',
    sheetName: 'Diario',
    title: 'Libro Diario (PLE 050100 / 050200)',
    description: 'El sistema verifica automáticamente la partida doble (Total Debe = Total Haber) y alimenta el Libro Mayor.',
    columns: [
      { key: 'entryCode', header: 'codigo_asiento', required: true, example: 'ASI-202612-001', note: 'Agrupa las líneas de un mismo asiento' },
      { key: 'operationDate', header: 'fecha_operacion', required: true, example: '2026-12-20', note: 'Formato YYYY-MM-DD o DD/MM/YYYY' },
      { key: 'accountCode', header: 'codigo_cuenta', required: true, example: '1212', note: 'Código PCGE' },
      { key: 'accountName', header: 'descripcion_cuenta', required: false, example: 'Emitidas en cartera', note: 'Si existe en PCGE, se autocompleta' },
      { key: 'description', header: 'glosa', required: true, example: 'Provisión de factura F001-0001250', note: 'Descripción del asiento' },
      { key: 'debit', header: 'debe', required: true, example: '1180.00', note: 'Numérico >= 0' },
      { key: 'credit', header: 'haber', required: true, example: '0.00', note: 'Numérico >= 0' },
      { key: 'status', header: 'estado', required: false, example: '1', note: '1 Corriente | 8 Omitido | 9 Modificado' },
    ],
  },
  cashbank: {
    bookId: 'cashbank',
    fileName: 'Formato_Importacion_Caja_Bancos.xlsx',
    sheetName: 'CajaBancos',
    title: 'Libro de Caja y Bancos (PLE 010100 / 010200)',
    description: 'El saldo acumulado se calcula automáticamente al ordenar los movimientos por fecha.',
    columns: [
      { key: 'operationDate', header: 'fecha_operacion', required: true, example: '2026-12-15', note: 'Formato YYYY-MM-DD o DD/MM/YYYY' },
      { key: 'bookKind', header: 'tipo_libro', required: true, example: '010200', note: '010100 (Caja) o 010200 (Bancos)' },
      { key: 'accountCode', header: 'codigo_cuenta', required: true, example: '1041', note: '1011 Caja / 1041 Cta. cte.' },
      { key: 'description', header: 'descripcion', required: true, example: 'Cobranza factura F001-1250', note: 'Glosa del movimiento' },
      { key: 'inflow', header: 'ingreso', required: true, example: '1180.00', note: 'Numérico >= 0' },
      { key: 'outflow', header: 'egreso', required: true, example: '0.00', note: 'Numérico >= 0' },
      { key: 'bankEntityCode', header: 'entidad_financiera_t3', required: false, example: '02', note: 'Solo Bancos (02 BCP, 03 IBK, 11 BBVA...)' },
      { key: 'bankAccountNumber', header: 'cuenta_bancaria', required: false, example: '191-2345678-0-90', note: 'Solo Bancos' },
      { key: 'paymentMethod', header: 'medio_pago_t1', required: false, example: '003', note: 'Tabla 1 SUNAT (001, 003, 008...)' },
    ],
  },
  ssco: {
    bookId: 'ssco',
    fileName: 'Formato_Importacion_Padron_SSCO.xlsx',
    sheetName: 'PadronSSCO',
    title: 'Padrón SSCO (D.L. 1532 · El Peruano)',
    description: 'Lista local de Sujetos Sin Capacidad Operativa verificada antes de registrar compras.',
    columns: [
      { key: 'ruc', header: 'ruc', required: true, example: '20500000001', note: '11 dígitos numéricos' },
      { key: 'businessName', header: 'razon_social', required: true, example: 'PROVEEDOR OBSERVADO S.A.C.', note: 'Nombre publicado en El Peruano' },
      { key: 'resolutionNumber', header: 'numero_resolucion', required: true, example: 'Res. 023-014-0001234', note: 'Número de resolución SUNAT' },
      { key: 'publicationDate', header: 'fecha_publicacion', required: true, example: '2026-12-01', note: 'Formato YYYY-MM-DD' },
      { key: 'actionPolicy', header: 'politica_accion', required: false, example: 'BLOQUEAR', note: 'BLOQUEAR o ADVERTIR' },
    ],
  },
  inventoryItems: {
    bookId: 'inventoryItems',
    fileName: 'Formato_Importacion_Catalogo_Existencias.xlsx',
    sheetName: 'Existencias',
    title: 'Catálogo de Existencias (Kardex 12.1 / 13.1 / Formato 3.7)',
    description: 'Maestro de productos y mercaderías por RUC. Stock inicial y costo inicial alimentan el Kardex valorizado.',
    columns: [
      { key: 'code', header: 'codigo_existencia', required: true, example: 'MERC-001', note: 'Código interno único (máx 24 caracteres)' },
      { key: 'description', header: 'descripcion', required: true, example: 'Laptop Corporativa 14"', note: 'Máx 120 caracteres' },
      { key: 'existenceType', header: 'tipo_existencia_t5', required: true, example: '01', note: 'Tabla 5 SUNAT: 01 Mercaderías | 02 Prod. Term. | 03 Mat. Prima | 04 Envases | 05 Suministros' },
      { key: 'unitCode', header: 'unidad_t6', required: true, example: '07', note: 'Tabla 6 SUNAT: 07 Unid | 01 Kg | 06 Lt | 12 Mt | 15 Caja | 99 Otros' },
      { key: 'accountCode', header: 'cuenta_pcge', required: false, example: '20111', note: 'Cuenta PCGE Elemento 2 (por defecto 20111)' },
      { key: 'openingQty', header: 'cantidad_inicial', required: false, example: '10', note: 'Stock de apertura >= 0' },
      { key: 'openingUnitCost', header: 'costo_unitario_inicial', required: false, example: '2150.00', note: 'Costo unitario S/ >= 0' },
      { key: 'valuationMethod', header: 'metodo_valuacion', required: false, example: 'PROMEDIO', note: 'PROMEDIO (por defecto) o PEPS' },
    ],
  },
  inventoryMovements: {
    bookId: 'inventoryMovements',
    fileName: 'Formato_Importacion_Movimientos_Kardex.xlsx',
    sheetName: 'MovimientosKardex',
    title: 'Movimientos de Kardex (Formatos 12.1 y 13.1)',
    description: 'El costo total y el costo promedio móvil se calculan automáticamente al procesar las entradas y salidas.',
    columns: [
      { key: 'movementDate', header: 'fecha_movimiento', required: true, example: '2026-12-12', note: 'YYYY-MM-DD o DD/MM/YYYY' },
      { key: 'itemCode', header: 'codigo_existencia', required: true, example: 'MERC-001', note: 'Debe existir en el Catálogo de Existencias' },
      { key: 'operationType', header: 'tipo_operacion_t12', required: true, example: '02', note: 'Tabla 12: 02 Compra | 01 Venta | 16 Saldo Inicial | 05 Dev. Recibida | 06 Dev. Entregada' },
      { key: 'direction', header: 'movimiento', required: true, example: 'ENTRADA', note: 'ENTRADA o SALIDA' },
      { key: 'docType', header: 'tipo_comprobante', required: false, example: '01', note: '01 Factura | 03 Boleta | 09 Guía | 00 Otros' },
      { key: 'series', header: 'serie', required: false, example: 'F001', note: 'Serie del documento' },
      { key: 'number', header: 'numero', required: false, example: '00001234', note: 'Número del documento' },
      { key: 'quantity', header: 'cantidad', required: true, example: '5', note: 'Cantidad > 0' },
      { key: 'unitCost', header: 'costo_unitario', required: false, example: '2200.00', note: 'Para SALIDA por venta se usa costo promedio móvil si se deja en 0' },
      { key: 'notes', header: 'observacion', required: false, example: 'Ingreso almacén central', note: 'Opcional' },
    ],
  },
};

/**
 * Descarga una plantilla real de Excel (.xlsx) con hoja de Datos (fila de ejemplo)
 * e hoja de Instrucciones con reglas de validación y campos autocalculados.
 */
export function downloadExcelTemplate(spec: BookTemplateSpec): void {
  const wb = XLSX.utils.book_new();

  const headers = spec.columns.map((c) => c.header);
  const exampleRow = spec.columns.map((c) => c.example);
  const wsData = XLSX.utils.aoa_to_sheet([headers, exampleRow]);
  wsData['!cols'] = spec.columns.map((c) => ({ wch: Math.max(c.header.length, c.example.length, 16) + 2 }));
  XLSX.utils.book_append_sheet(wb, wsData, spec.sheetName);

  const infoRows = [
    ['Libro / Catálogo', spec.title],
    ['Nota de cálculo automático', spec.description],
    [''],
    ['Columna', 'Obligatorio', 'Ejemplo', 'Descripción / Valores permitidos'],
    ...spec.columns.map((c) => [c.header, c.required ? 'SÍ' : 'NO', c.example, c.note]),
  ];
  const wsInfo = XLSX.utils.aoa_to_sheet(infoRows);
  wsInfo['!cols'] = [{ wch: 24 }, { wch: 12 }, { wch: 24 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsInfo, 'Instrucciones');

  XLSX.writeFile(wb, spec.fileName);
}

/**
 * Normaliza fechas provenientes de Excel (número serial, DD/MM/YYYY o YYYY-MM-DD)
 * a formato ISO YYYY-MM-DD.
 */
export function normalizeImportedDate(raw: unknown): string {
  if (raw == null || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s;
}

/**
 * Lee un archivo Excel (.xlsx/.xls) o archivo plano (.csv/.txt con coma, `;`, tab o `|`)
 * y devuelve un arreglo de filas clave-valor con encabezados en minúsculas.
 */
export async function parseTabularFile(
  file: File,
  fallbackHeaders: string[]
): Promise<Array<Record<string, string>>> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    if (!firstSheet) return [];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, { header: 1, defval: '' });
    if (matrix.length === 0) return [];
    const headers = matrix[0].map((h) => String(h || '').trim().toLowerCase());
    return matrix
      .slice(1)
      .filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''))
      .map((row) => {
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
          if (h) obj[h] = String(row[i] ?? '').trim();
        });
        return obj;
      });
  }

  // Archivo plano (.csv, .txt)
  const text = await file.text();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const first = lines[0];
  const delimiter = first.includes('|')
    ? '|'
    : first.includes(';')
      ? ';'
      : first.includes('\t')
        ? '\t'
        : ',';

  const firstCols = first.split(delimiter).map((c) => c.trim().toLowerCase());
  const looksLikeHeader = firstCols.some((c) => fallbackHeaders.includes(c));
  const headers = looksLikeHeader ? firstCols : fallbackHeaders;
  const dataLines = looksLikeHeader ? lines.slice(1) : lines;

  return dataLines.map((line) => {
    const cols = line.split(delimiter).map((c) => c.trim());
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? '';
    });
    return obj;
  });
}

export function toNumber(value: string | undefined, fallback = 0): number {
  if (!value) return fallback;
  const cleaned = value.replace(/[^\d.\-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}
