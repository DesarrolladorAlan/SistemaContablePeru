import { Account, CostCenter, EntryTemplate, OriginDef } from '../types';

export const TAX_REGIMES = [
  { code: 'RG', label: 'Régimen General', note: 'Sin límite de ingresos · Diario 5.1 o 5.3' },
  { code: 'RMT', label: 'Régimen MYPE Tributario', note: 'Hasta 300 UIT: Diario Simplificado 5.3 (050200)' },
  { code: 'RER', label: 'Régimen Especial de Renta', note: 'Solo RVIE y RCE' },
  { code: 'NRUS', label: 'Nuevo RUS', note: 'Sin libros electrónicos' },
] as const;

export const DOC_TYPES_VENTAS = [
  { code: '01', label: '01 · Factura' },
  { code: '03', label: '03 · Boleta de Venta' },
  { code: '07', label: '07 · Nota de Crédito' },
  { code: '08', label: '08 · Nota de Débito' },
] as const;

export const DOC_TYPES_COMPRAS = [
  { code: '01', label: '01 · Factura' },
  { code: '03', label: '03 · Boleta de Venta' },
  { code: '07', label: '07 · Nota de Crédito' },
  { code: '08', label: '08 · Nota de Débito' },
  { code: '12', label: '12 · Ticket de Máquina Registradora' },
  { code: '14', label: '14 · Recibo por Servicios Públicos' },
] as const;

export const DOC_TYPES_NO_DOM = [
  { code: '91', label: '91 · Comprobante de No Domiciliado' },
  { code: '97', label: '97 · Nota de Crédito - No Domiciliado' },
  { code: '98', label: '98 · Nota de Débito - No Domiciliado' },
] as const;

export const IDENTITY_DOC_TYPES = [
  { code: '6', label: '6 · RUC' },
  { code: '1', label: '1 · DNI' },
  { code: '4', label: '4 · Carnet de Extranjería' },
  { code: '7', label: '7 · Pasaporte' },
  { code: '0', label: '0 · Otros / Sin documento' },
] as const;

export const COUNTRIES_TABLE_35 = [
  { code: '9249', label: '9249 · Estados Unidos' },
  { code: '9245', label: '9245 · España' },
  { code: '9169', label: '9169 · Chile' },
  { code: '9149', label: '9149 · Brasil' },
  { code: '9196', label: '9196 · Colombia' },
  { code: '9586', label: '9586 · México' },
  { code: '9145', label: '9145 · Argentina' },
  { code: '9628', label: '9628 · Reino Unido' },
  { code: '9215', label: '9215 · China' },
  { code: '9023', label: '9023 · Alemania' },
  { code: '9140', label: '9140 · Canadá' },
  { code: '9810', label: '9810 · Suiza' },
] as const;

export const TREATY_TABLE_25 = [
  { code: '00', label: '00 · Ninguno' },
  { code: '01', label: '01 · Canadá' },
  { code: '02', label: '02 · Chile' },
  { code: '03', label: '03 · CAN (Colombia, Ecuador, Bolivia)' },
  { code: '04', label: '04 · Brasil' },
  { code: '05', label: '05 · México' },
  { code: '06', label: '06 · Corea del Sur' },
  { code: '07', label: '07 · Suiza' },
  { code: '08', label: '08 · Portugal' },
  { code: '09', label: '09 · Japón' },
] as const;

export const INCOME_TYPES_TABLE_31 = [
  { code: '00', label: '00 · Bienes' },
  { code: '01', label: '01 · Arrendamiento de predios' },
  { code: '03', label: '03 · Regalías' },
  { code: '07', label: '07 · Asistencia técnica' },
  { code: '12', label: '12 · Servicios digitales' },
  { code: '15', label: '15 · Intereses' },
  { code: '20', label: '20 · Otros servicios' },
] as const;

export const SERVICE_MODES = [
  { code: '1', label: '1 · Servicio prestado íntegramente en el Perú' },
  { code: '2', label: '2 · Servicio prestado parte en Perú y parte en extranjero' },
  { code: '3', label: '3 · Servicio prestado exclusivamente en el extranjero' },
] as const;

export const BANK_ENTITIES_TABLE_3 = [
  { code: '02', label: '02 · Banco de Crédito del Perú (BCP)' },
  { code: '03', label: '03 · Interbank' },
  { code: '09', label: '09 · Scotiabank Perú' },
  { code: '11', label: '11 · BBVA Perú' },
  { code: '18', label: '18 · Banco de la Nación' },
  { code: '38', label: '38 · BanBif' },
  { code: '99', label: '99 · Otros' },
] as const;

export const PAYMENT_METHODS_TABLE_1 = [
  { code: '001', label: '001 · Depósito en cuenta' },
  { code: '003', label: '003 · Transferencia de fondos' },
  { code: '005', label: '005 · Tarjeta de débito' },
  { code: '006', label: '006 · Tarjeta de crédito' },
  { code: '008', label: '008 · Efectivo sin obligación de medio de pago' },
  { code: '009', label: '009 · Efectivo (otros casos)' },
] as const;

export const OPERATION_STATUS_LABELS: Record<string, string> = {
  '0': '0 · Sin efecto / No domiciliado',
  '1': '1 · Período corriente',
  '2': '2 · Anulado',
  '6': '6 · Período anterior (crédito fiscal ≤ 12 meses)',
  '7': '7 · Período anterior (sin crédito fiscal)',
  '8': '8 · Período anterior omitido',
  '9': '9 · Período anterior modificado',
};

export const PCGE_STARTER_TEMPLATE: Array<
  Pick<
    Account,
    | 'code'
    | 'name'
    | 'element'
    | 'accountType'
    | 'acceptsMovement'
    | 'destDebitAccount'
    | 'destCreditAccount'
    | 'destDebitAccount2'
    | 'destPercent1'
    | 'destPercent2'
  >
> = [
  { code: '1011', name: 'Caja', element: '1', accountType: 'ACTIVO', acceptsMovement: true },
  { code: '1041', name: 'Cuentas corrientes operativas', element: '1', accountType: 'ACTIVO', acceptsMovement: true },
  { code: '1212', name: 'Emitidas en cartera - Facturas y boletas', element: '1', accountType: 'ACTIVO', acceptsMovement: true },
  { code: '1673', name: 'IGV por acreditar en compras', element: '1', accountType: 'ACTIVO', acceptsMovement: true },
  { code: '20111', name: 'Mercaderías manufacturadas - Costo', element: '2', accountType: 'ACTIVO', acceptsMovement: true },
  { code: '3952', name: 'Depreciación acumulada - Propiedad, planta y equipo', element: '3', accountType: 'ACTIVO', acceptsMovement: true },
  { code: '40111', name: 'IGV - Cuenta propia', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '40171', name: 'Renta de tercera categoría', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '40172', name: 'Renta de cuarta categoría por pagar', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '4031', name: 'ESSALUD por pagar', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '407', name: 'Administradoras de fondos de pensiones (AFP)', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '4111', name: 'Remuneraciones - Sueldos y salarios por pagar', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '4212', name: 'Emitidas - Facturas por pagar', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '4699', name: 'Otras cuentas por pagar diversas', element: '4', accountType: 'PASIVO', acceptsMovement: true },
  { code: '5011', name: 'Capital social - Acciones', element: '5', accountType: 'PATRIMONIO', acceptsMovement: true },
  { code: '5911', name: 'Utilidades acumuladas', element: '5', accountType: 'PATRIMONIO', acceptsMovement: true },
  {
    code: '6011',
    name: 'Mercaderías',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '20111',
    destCreditAccount: '6111',
    destPercent1: 100,
  },
  { code: '6111', name: 'Variación de inventarios - Mercaderías', element: '6', accountType: 'GASTO', acceptsMovement: true },
  {
    code: '6211',
    name: 'Sueldos y salarios',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destPercent1: 100,
  },
  {
    code: '6271',
    name: 'Régimen de prestaciones de salud (ESSALUD)',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destPercent1: 100,
  },
  {
    code: '6321',
    name: 'Honorarios y asesoría - 4ta categoría',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destPercent1: 100,
  },
  {
    code: '6323',
    name: 'Asesoría contable y auditoría',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destPercent1: 100,
  },
  {
    code: '6352',
    name: 'Alquileres de edificaciones',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destPercent1: 100,
  },
  {
    code: '6361',
    name: 'Energía eléctrica',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destDebitAccount2: '951',
    destPercent1: 60,
    destPercent2: 40,
  },
  {
    code: '6391',
    name: 'Gastos bancarios',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destPercent1: 100,
  },
  { code: '6761', name: 'Diferencia en cambio - Pérdida', element: '6', accountType: 'GASTO', acceptsMovement: true },
  {
    code: '6841',
    name: 'Depreciación de propiedad, planta y equipo',
    element: '6',
    accountType: 'GASTO',
    acceptsMovement: true,
    destDebitAccount: '941',
    destCreditAccount: '791',
    destPercent1: 100,
  },
  { code: '70121', name: 'Venta de mercaderías - Terceros', element: '7', accountType: 'INGRESO', acceptsMovement: true },
  { code: '70321', name: 'Prestación de servicios - Terceros', element: '7', accountType: 'INGRESO', acceptsMovement: true },
  { code: '7761', name: 'Diferencia en cambio - Ganancia', element: '7', accountType: 'INGRESO', acceptsMovement: true },
  { code: '791', name: 'Cargas imputables a cuentas de costos y gastos', element: '7', accountType: 'INGRESO', acceptsMovement: true },
  { code: '941', name: 'Gastos administrativos', element: '9', accountType: 'GASTO', acceptsMovement: true },
  { code: '951', name: 'Gastos de ventas', element: '9', accountType: 'GASTO', acceptsMovement: true },
];

export const IGV_AFFECTATIONS = [
  { code: 'GRAVADO', label: 'Gravado (op. gravada con IGV 18%)' },
  { code: 'EXONERADO', label: 'Exonerado (Apéndice I/II TUO IGV)' },
  { code: 'INAFECTO', label: 'Inafecto (fuera del ámbito IGV)' },
  { code: 'EXPORTACION', label: 'Exportación (tasa 0%)' },
  { code: 'NO_GRAVADO', label: 'No gravado / Sin crédito fiscal' },
] as const;

export const PAYMENT_CONDITIONS = [
  { code: 'CREDITO', label: 'Crédito (cuenta 12x / 42x)' },
  { code: 'CONTADO', label: 'Contado (movimiento directo 10x)' },
] as const;

export const PERC_RET_TYPES = [
  { code: 'NINGUNO', label: 'Ninguno' },
  { code: 'PERCEPCION', label: 'Percepción del IGV' },
  { code: 'RETENCION', label: 'Retención del IGV' },
] as const;

export const DETRACTION_CODES = [
  { code: '012', label: '012 · Intermediación laboral y tercerización (12%)' },
  { code: '014', label: '014 · Carnes y despojos comestibles (4%)' },
  { code: '019', label: '019 · Arrendamiento de bienes (10%)' },
  { code: '020', label: '020 · Mantenimiento y reparación de bienes muebles (12%)' },
  { code: '022', label: '022 · Otros servicios empresariales (12%)' },
  { code: '025', label: '025 · Fabricación de bienes por encargo (10%)' },
  { code: '027', label: '027 · Servicio de transporte de carga (4%)' },
  { code: '030', label: '030 · Contratos de construcción (4%)' },
  { code: '037', label: '037 · Demás servicios gravados con el IGV (12%)' },
] as const;

export const PCGE_PURCHASE_PRESETS: Array<{ code: string; name: string }> = [
  { code: '6011', name: 'Mercaderías' },
  { code: '6021', name: 'Materias primas' },
  { code: '6031', name: 'Materiales auxiliares' },
  { code: '6032', name: 'Suministros' },
  { code: '6311', name: 'Transporte, correos y gastos de viaje' },
  { code: '6322', name: 'Asesoría legal y tributaria' },
  { code: '6323', name: 'Auditoría, contable y servicios no domiciliados' },
  { code: '6329', name: 'Otros servicios prestados por terceros' },
  { code: '6343', name: 'Mantenimiento y reparaciones' },
  { code: '6361', name: 'Energía eléctrica' },
  { code: '6363', name: 'Agua' },
  { code: '6364', name: 'Teléfono e internet' },
  { code: '6371', name: 'Publicidad' },
  { code: '6391', name: 'Gastos bancarios' },
  { code: '656', name: 'Suministros diversos' },
  { code: '659', name: 'Otros gastos de gestión' },
  { code: '3311', name: 'Terrenos (activo fijo)' },
  { code: '3341', name: 'Unidades de transporte (activo fijo)' },
  { code: '3351', name: 'Muebles y enseres (activo fijo)' },
  { code: '3361', name: 'Equipos diversos / cómputo (activo fijo)' },
  { code: '3431', name: 'Programas de computadora / software (intangible)' },
];

export const PCGE_SALE_PRESETS: Array<{ code: string; name: string }> = [
  { code: '70121', name: 'Venta de mercaderías - Terceros' },
  { code: '70221', name: 'Productos terminados - Terceros' },
  { code: '70321', name: 'Servicios / Ingresos exonerados o inafectos' },
  { code: '7041', name: 'Prestación de servicios - Terceros' },
  { code: '7042', name: 'Prestación de servicios - Relacionadas' },
  { code: '7599', name: 'Otros ingresos de gestión' },
];

// ---- Catálogos SISCONT ----
export const SUNAT_ORIGINS: OriginDef[] = [
  { code: '01', label: '01 · Compras', description: 'Subdiario de Registro de Compras (RCE)' },
  { code: '02', label: '02 · Ventas', description: 'Subdiario de Registro de Ventas (RVIE)' },
  { code: '03', label: '03 · Bancos', description: 'Movimientos bancarios, transferencias y conciliación' },
  { code: '04', label: '04 · Caja', description: 'Ingresos y egresos en efectivo' },
  { code: '05', label: '05 · Diario', description: 'Provisiones varias, planillas y asientos manuales' },
  { code: '06', label: '06 · Apertura / Cierre', description: 'Asiento de apertura y cierre de ejercicio' },
  { code: '07', label: '07 · Diferencia de Cambio', description: 'Ajuste por tipo de cambio en moneda extranjera' },
  { code: '08', label: '08 · Amarres / Destinos', description: 'Asientos automáticos de destino (20/61, 94/95/79)' },
  { code: '09', label: '09 · No Domiciliados', description: 'Operaciones con proveedores no domiciliados (Anexo 9)' },
];

export const STARTER_COST_CENTERS: Array<Pick<CostCenter, 'code' | 'name' | 'active'>> = [
  { code: 'ADM', name: 'Administración General', active: true },
  { code: 'VTA', name: 'Comercial y Ventas', active: true },
  { code: 'OPE', name: 'Operaciones y Producción', active: true },
  { code: 'PROY', name: 'Proyectos Específicos', active: true },
];

export const STARTER_ENTRY_TEMPLATES: Array<
  Omit<EntryTemplate, 'id' | 'ownerId' | 'createdAt'>
> = [
  {
    name: 'Planilla mensual de sueldos',
    originCode: '05',
    defaultGlosa: 'Provisión planilla mensual de sueldos y salarios',
    taxMode: 'NONE',
    debitAccount: '6211',
    creditAccount: '4111',
    destDebitAccount: '941',
    destCreditAccount: '791',
    defaultCostCenter: 'ADM',
  },
  {
    name: 'Alquiler de oficina con IGV',
    originCode: '01',
    defaultGlosa: 'Provisión alquiler mensual de local',
    taxMode: 'IGV_18',
    debitAccount: '6352',
    creditAccount: '4212',
    taxAccount: '1673',
    destDebitAccount: '941',
    destCreditAccount: '791',
    defaultCostCenter: 'ADM',
  },
  {
    name: 'Servicios básicos (Luz / Agua)',
    originCode: '01',
    defaultGlosa: 'Provisión recibo de servicios básicos',
    taxMode: 'IGV_18',
    debitAccount: '6361',
    creditAccount: '4212',
    taxAccount: '1673',
    destDebitAccount: '941',
    destCreditAccount: '791',
    defaultCostCenter: 'ADM',
  },
  {
    name: 'Recibo por honorarios (Ret. 8%)',
    originCode: '05',
    defaultGlosa: 'Provisión recibo por honorarios 4ta categoría',
    taxMode: 'RET_4TA_8',
    debitAccount: '6321',
    creditAccount: '4212',
    taxAccount: '40172',
    destDebitAccount: '941',
    destCreditAccount: '791',
    defaultCostCenter: 'ADM',
  },
  {
    name: 'Depreciación mensual',
    originCode: '05',
    defaultGlosa: 'Provisión depreciación mensual del activo fijo',
    taxMode: 'NONE',
    debitAccount: '6841',
    creditAccount: '3952',
    destDebitAccount: '941',
    destCreditAccount: '791',
    defaultCostCenter: 'OPE',
  },
  {
    name: 'Gastos y comisiones bancarias',
    originCode: '03',
    defaultGlosa: 'Comisiones y mantenimiento de cuenta bancaria',
    taxMode: 'NONE',
    debitAccount: '6391',
    creditAccount: '1041',
    destDebitAccount: '941',
    destCreditAccount: '791',
    defaultCostCenter: 'ADM',
  },
];

// ---- Catálogos SUNAT Inventarios y Kardex (RMT) ----
export const RMT_UIT_BRACKETS = [
  {
    code: 'HASTA_300',
    label: 'Hasta 300 UIT',
    summary: 'RVIE, RCE y Diario Simplificado (050200). Libros de Inventarios opcionales.',
  },
  {
    code: '300_A_500',
    label: 'Más de 300 hasta 500 UIT',
    summary: 'Agrega Diario (050100), Mayor (060100) e Inventarios y Balances (3.1, 3.7, 3.17).',
  },
  {
    code: '500_A_1500',
    label: '500 hasta 1,500 UIT',
    summary: 'Agrega Inventario Permanente en Unidades Físicas (Formato 12.1 · 120100).',
  },
  {
    code: 'MAS_1500',
    label: 'Más de 1,500 UIT',
    summary: 'Contabilidad completa: agrega Inventario Permanente Valorizado (Formato 13.1 · 130100).',
  },
] as const;

export const EXISTENCE_TYPES_TABLE_5 = [
  { code: '01', label: '01 · Mercaderías', defaultAccount: '20111' },
  { code: '02', label: '02 · Productos terminados', defaultAccount: '2111' },
  { code: '03', label: '03 · Materias primas y auxiliares', defaultAccount: '2411' },
  { code: '04', label: '04 · Envases y embalajes', defaultAccount: '2611' },
  { code: '05', label: '05 · Suministros diversos', defaultAccount: '2521' },
] as const;

export const UNIT_CODES_TABLE_6 = [
  { code: '07', label: '07 · Unidades' },
  { code: '01', label: '01 · Kilogramos' },
  { code: '04', label: '04 · Libras' },
  { code: '06', label: '06 · Litros' },
  { code: '08', label: '08 · Galones' },
  { code: '12', label: '12 · Metros' },
  { code: '15', label: '15 · Cajas' },
  { code: '99', label: '99 · Otros' },
] as const;

export const KARDEX_OP_TYPES_TABLE_12 = [
  { code: '02', label: '02 · Compra', direction: 'ENTRADA' as const },
  { code: '01', label: '01 · Venta', direction: 'SALIDA' as const },
  { code: '16', label: '16 · Saldo inicial', direction: 'ENTRADA' as const },
  { code: '05', label: '05 · Devolución recibida (cliente)', direction: 'ENTRADA' as const },
  { code: '06', label: '06 · Devolución entregada (proveedor)', direction: 'SALIDA' as const },
  { code: '11', label: '11 · Transferencia entre almacenes', direction: 'ENTRADA' as const },
  { code: '99', label: '99 · Otros (ajuste / merma / sobrante)', direction: 'SALIDA' as const },
] as const;

export const INVENTORY_DOC_TYPES = [
  { code: '01', label: '01 · Factura' },
  { code: '03', label: '03 · Boleta de Venta' },
  { code: '09', label: '09 · Guía de Remisión Remitente' },
  { code: '07', label: '07 · Nota de Crédito' },
  { code: '08', label: '08 · Nota de Débito' },
  { code: '00', label: '00 · Otros / Sin comprobante' },
] as const;


