export type TaxRegime = 'RG' | 'RMT' | 'RER' | 'NRUS';
export type JournalFormat = '050100' | '050200';
export type CurrencyCode = 'PEN' | 'USD';
export type BookKey =
  | 'RVIE'
  | 'RCE'
  | 'NO_DOM'
  | 'DIARIO'
  | 'MAYOR'
  | 'CAJA'
  | 'BANCOS'
  | 'INV_BAL_31'
  | 'INV_BAL_37'
  | 'INV_BAL_317'
  | 'INV_FISICO'
  | 'INV_VALORIZADO';

export type RmtUitBracket = 'HASTA_300' | '300_A_500' | '500_A_1500' | 'MAS_1500';

export interface Taxpayer {
  id: string;
  ownerId: string;
  ruc: string;
  businessName: string;
  taxRegime: TaxRegime;
  rmtAnnualUitBracket?: RmtUitBracket;
  sireEnabled: boolean;
  sireStartDate: string; // YYYY-MM-DD or ''
  journalFormat: JournalFormat;
  currency: CurrencyCode;
  solConfigured: boolean;
  solUserEnc?: string;
  solPassEnc?: string;
  solSecUserEnc?: string;
  solSecPassEnc?: string;
  solActiveMode?: 'PRINCIPAL' | 'SECUNDARIO';
  clientIdEnc?: string;
  clientSecretEnc?: string;
  sunatAppName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Account {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  element: string;
  accountType: 'ACTIVO' | 'PASIVO' | 'PATRIMONIO' | 'GASTO' | 'INGRESO' | 'ORDEN';
  acceptsMovement: boolean;
  // Amarres automáticos (Destino PCGE estilo SISCONT)
  destDebitAccount?: string;
  destCreditAccount?: string;
  destDebitAccount2?: string;
  destPercent1?: number;
  destPercent2?: number;
  createdAt?: unknown;
}

export type IgvAffectation =
  | 'GRAVADO'
  | 'EXONERADO'
  | 'INAFECTO'
  | 'EXPORTACION'
  | 'NO_GRAVADO';
export type PaymentCondition = 'CONTADO' | 'CREDITO';
export type PercRetType = 'NINGUNO' | 'PERCEPCION' | 'RETENCION';
export type EntrySourceType =
  | 'VENTA'
  | 'COMPRA'
  | 'NO_DOM'
  | 'MANUAL'
  | 'DESTINO'
  | 'DIF_CAMBIO'
  | 'CIERRE'
  | 'COBRO_PAGO'
  | 'PLANTILLA';
export type SufficiencySource = 'comprobante' | 'calculo' | 'aprendizaje' | 'faltante';

export interface SaleDoc {
  id: string;
  ownerId: string;
  period: string; // YYYYMM
  correlative: string;
  issueDate: string; // YYYY-MM-DD
  dueDate?: string;
  docType: '01' | '03' | '07' | '08';
  series: string;
  number: string;
  customerDocType: '0' | '1' | '4' | '6' | '7';
  customerDocNumber: string;
  customerName: string;
  taxBase: number;
  igv: number;
  exemptAmount: number;
  total: number;
  currency: CurrencyCode;
  exchangeRate: number;
  status: '1' | '2' | '8' | '9';
  refDocType?: string;
  refSeries?: string;
  refNumber?: string;
  // Campos adicionales para derivación de Diario, Mayor y Caja y Bancos
  igvAffectation?: IgvAffectation;
  paymentCondition?: PaymentCondition;
  paymentDate?: string;
  paymentMethod?: string; // Tabla 1 SUNAT
  cashBankAccount?: string; // Cuenta 10x PCGE
  bankEntityCode?: string; // Tabla 3 SUNAT
  bankAccountNumber?: string;
  costCenter?: string;
  revenueAccountCode?: string; // Cuenta 70x/75x PCGE sugerida para Libro Diario
  glosa?: string;
  cdrAccepted?: boolean;
  paidAmount?: number;
  createdAt?: unknown;
}

export interface PurchaseDoc {
  id: string;
  ownerId: string;
  period: string;
  correlative: string;
  issueDate: string;
  dueDate?: string;
  docType: '01' | '03' | '07' | '08' | '12' | '14';
  series: string;
  number: string;
  supplierDocType: '6' | '1' | '4' | '7' | '0';
  supplierRuc: string;
  supplierName: string;
  taxBase: number;
  igv: number;
  nonTaxable: number;
  total: number;
  currency: CurrencyCode;
  exchangeRate: number;
  status: '0' | '1' | '6' | '7' | '8' | '9';
  sscoFlagged: boolean;
  creditFiscalValid: boolean;
  sscoNote?: string;
  includedInRce: boolean;
  // Tarea 1: Campos faltantes añadidos para derivación completa de los 6 libros SUNAT
  igvAffectation?: IgvAffectation;
  paymentCondition?: PaymentCondition;
  paymentDate?: string;
  paymentMethod?: string; // Tabla 1 SUNAT
  cashBankAccount?: string; // Cuenta 10x PCGE específica
  bankEntityCode?: string; // Tabla 3 SUNAT (para 010200 Bancos)
  bankAccountNumber?: string;
  hasDetraction?: boolean;
  detractionCode?: string; // Anexo SPOT
  detractionAmount?: number;
  detractionBnAccount?: string;
  hasPerceptionRetention?: boolean;
  percRetType?: PercRetType;
  percRetCode?: string;
  percRetAmount?: number;
  costCenter?: string;
  expenseAccountCode?: string; // Cuenta 60x/63x PCGE sugerida
  glosa?: string;
  // Campos Anexo 9 (No Domiciliados) — obligatorios solo cuando isNonResident === true
  isNonResident?: boolean;
  foreignTaxId?: string;
  countryCode?: string; // Tabla 35 SUNAT (4 dígitos)
  foreignAddress?: string;
  treatyApplied?: 'S' | 'N';
  treatyCode?: string; // Tabla 25 SUNAT
  exemptionCode?: string;
  incomeType?: string; // Tabla 31 SUNAT
  serviceMode?: '1' | '2' | '3';
  art76Lir?: 'S' | 'N';
  paidAmount?: number;
  createdAt?: unknown;
}

export interface NonResidentPurchase {
  id: string;
  ownerId: string;
  period: string;
  correlative: string;
  docType: string;
  series?: string;
  docNumber: string;
  issueDate: string;
  countryCode: string;
  vendorName: string;
  foreignAddress?: string;
  taxId: string;
  taxBase: number;
  igv: number;
  total: number;
  currency: 'USD' | 'EUR' | 'PEN' | 'GBP';
  exchangeRate: number;
  treatyCode: string;
  exemptionCode: string;
  incomeType: string;
  serviceMode: string;
  art76Lir: boolean;
  status: '0' | '8' | '9';
  createdAt?: unknown;
}

export interface JournalEntry {
  id: string;
  ownerId: string;
  period: string;
  entryCode: string;
  lineNumber: string;
  accountCode: string;
  accountName: string;
  operationDate: string;
  description: string;
  debit: number;
  credit: number;
  currency: CurrencyCode;
  status: '1' | '8' | '9';
  // Trazabilidad e idempotencia
  sourceType?: EntrySourceType;
  sourceId?: string;
  sourceField?: string;
  costCenter?: string;
  originCode?: string; // Subdiario / Origen SISCONT ('01'..'09')
  derivedAuto?: boolean;
  createdAt?: unknown;
}

export interface CashBankMovement {
  id: string;
  ownerId: string;
  period: string;
  correlative: string;
  operationDate: string;
  bookKind: '010100' | '010200';
  accountCode: string;
  bankEntityCode?: string;
  bankAccountNumber?: string;
  paymentMethod?: string;
  description: string;
  inflow: number;
  outflow: number;
  currency: CurrencyCode;
  status: '1' | '8' | '9';
  // Trazabilidad e idempotencia
  sourceType?: 'VENTA' | 'COMPRA' | 'MANUAL' | 'COBRO_PAGO' | 'CONCILIACION';
  sourceId?: string;
  reconciled?: boolean;
  derivedAuto?: boolean;
  createdAt?: unknown;
}

export interface SunatProposalItem {
  id: string;
  ownerId: string;
  period: string;
  car?: string;
  issueDate: string;
  docType: string;
  series: string;
  number: string;
  supplierRuc: string;
  supplierName: string;
  taxBase: number;
  igv: number;
  total: number;
  currency: CurrencyCode;
  decision: 'INCLUIR' | 'EXCLUIR' | 'PENDIENTE';
  source: 'API_SUNAT' | 'IMPORTACION_CSV';
  createdAt?: unknown;
}

export interface SunatLog {
  id: string;
  ownerId: string;
  endpoint: string;
  period?: string;
  statusCode: number;
  outcome: 'OK' | 'ERROR' | 'REINTENTO';
  attemptCount: number;
  message: string;
  createdAt?: unknown;
}

export interface ExportLog {
  id: string;
  ownerId: string;
  period: string;
  bookCode: string;
  regime: 'PLE' | 'SIRE';
  fileName: string;
  rowCount: number;
  encoding: 'UTF-8' | 'ASCII';
  checksum: string;
  version?: number;
  batchId?: string;
  reconciliationOk?: boolean;
  createdAt?: unknown;
}

export interface SscoEntry {
  id: string;
  ownerId: string;
  ruc: string;
  businessName: string;
  resolutionNumber: string;
  publicationDate: string;
  actionPolicy: 'BLOQUEAR' | 'ADVERTIR';
  source?: string;
  createdAt?: unknown;
}

export interface LedgerRow {
  accountCode: string;
  accountName: string;
  openingDebit: number;
  openingCredit: number;
  periodDebit: number;
  periodCredit: number;
  closingDebit: number;
  closingCredit: number;
}

// ---- Tarea 1: Tabla requerimientos_libro y Chequeo de Suficiencia ----
export interface RequerimientoLibro {
  id: string;
  libro: BookKey;
  campo_sunat: string;
  campo_modelo: string;
  obligatorio: boolean;
  fuente_actual: SufficiencySource;
  regla_derivacion: string;
  norma_sunat: string;
  destino_formulario?: 'purchases' | 'sales' | 'nondom' | 'pcge' | 'taxpayers';
}

export interface SufficiencyIssue {
  book: BookKey;
  campoSunat: string;
  campoModelo: string;
  obligatorio: boolean;
  status: 'BLOQUEANTE' | 'DERIVADO';
  message: string;
  sourceCollection?: 'sales' | 'purchases' | 'nondom' | 'accounts' | 'taxpayers';
  sourceDocId?: string;
  sourceLabel?: string;
  derivedDefault?: string;
  normaSunat: string;
}

export interface BookSufficiencyReport {
  book: BookKey;
  label: string;
  obligatorioTotal: number;
  completos: number;
  bloqueantes: SufficiencyIssue[];
  derivados: SufficiencyIssue[];
  ready: boolean;
}

export interface SufficiencyCheckResult {
  ruc: string;
  period: string;
  checkedAt: string;
  overallReady: boolean;
  totalBlockers: number;
  totalDerived: number;
  books: Record<BookKey, BookSufficiencyReport>;
}

// ---- Tarea 2: Conciliación e Integración del Orquestador ----
export interface ReconciliationLine {
  concept: string;
  bookRef: string;
  registerTotal: number;
  journalTotal: number;
  difference: number;
  ok: boolean;
  note?: string;
}

export interface ReconciliationResult {
  ok: boolean;
  tolerance: number;
  lines: ReconciliationLine[];
}

export interface OrchestratorStepResult {
  step: number;
  key: string;
  title: string;
  status: 'OK' | 'WARN' | 'BLOCKED' | 'SKIPPED';
  detail: string;
  metrics?: string[];
}

export interface GeneratedBookArtifact {
  book: BookKey;
  bookCode: string;
  regime: 'PLE' | 'SIRE';
  fileName: string;
  content: string;
  rowCount: number;
  checksum: string;
  version: number;
  errors: string[];
  warnings: string[];
  blockedBySireAntiDup?: boolean;
}

export interface OrchestratorRunResult {
  batchId: string;
  ruc: string;
  period: string;
  startedAt: string;
  completed: boolean;
  blockedReason?: string;
  steps: OrchestratorStepResult[];
  sufficiency: SufficiencyCheckResult;
  derivedJournalEntries: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'>[];
  derivedJournalIds: string[];
  derivedCashBankMovements: Omit<CashBankMovement, 'id' | 'ownerId' | 'createdAt'>[];
  derivedCashBankIds: string[];
  reconciliation: ReconciliationResult;
  artifacts: GeneratedBookArtifact[];
  doubleEntryOk: boolean;
  totalDebit: number;
  totalCredit: number;
  ledgerBalanceOk: boolean;
  cashBankBalanceOk: boolean;
  overdraftWarnings: string[];
}

// ---- Capacidades SISCONT ----
export interface OriginDef {
  code: string;
  label: string;
  description: string;
}

export interface CostCenter {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  active: boolean;
  createdAt?: unknown;
}

export interface ExchangeRate {
  id: string;
  ownerId: string;
  date: string; // YYYY-MM-DD
  buyRate: number;
  sellRate: number;
  source: string;
  createdAt?: unknown;
}

export type TemplateTaxMode = 'NONE' | 'IGV_18' | 'RET_4TA_8';

export interface EntryTemplate {
  id: string;
  ownerId: string;
  name: string;
  originCode: string;
  defaultGlosa: string;
  taxMode: TemplateTaxMode;
  debitAccount: string;
  creditAccount: string;
  taxAccount?: string;
  destDebitAccount?: string;
  destCreditAccount?: string;
  defaultCostCenter?: string;
  createdAt?: unknown;
}

export interface LockedPeriod {
  id: string;
  ownerId: string;
  period: string; // YYYYMM
  locked: boolean;
  note?: string;
  lockedAt?: unknown;
  createdAt?: unknown;
}

export interface WorkSheetRow {
  accountCode: string;
  accountName: string;
  element: string;
  sumDebit: number;
  sumCredit: number;
  balDebit: number;
  balCredit: number;
  asset: number;
  liabilityEquity: number;
  natLoss: number;
  natGain: number;
  funLoss: number;
  funGain: number;
}

export interface FinancialStatementLine {
  label: string;
  amount: number;
  isTotal?: boolean;
}

export interface FinancialStatementData {
  period: string;
  rows: WorkSheetRow[];
  totals: {
    sumDebit: number;
    sumCredit: number;
    balDebit: number;
    balCredit: number;
    asset: number;
    liabilityEquity: number;
    natLoss: number;
    natGain: number;
    funLoss: number;
    funGain: number;
  };
  resultBalance: number;
  resultNature: number;
  resultFunction: number;
  balanceSheetAssets: FinancialStatementLine[];
  balanceSheetLiabilitiesEquity: FinancialStatementLine[];
  incomeNature: FinancialStatementLine[];
  incomeFunction: FinancialStatementLine[];
  byCostCenter: Array<{ costCenter: string; debit: number; credit: number; net: number }>;
}

export interface OpenDocItem {
  kind: 'CXC' | 'CXP';
  docId: string;
  period: string;
  issueDate: string;
  dueDate: string;
  docType: string;
  series: string;
  number: string;
  partyDoc: string;
  partyName: string;
  currency: CurrencyCode;
  exchangeRate: number;
  originalTotal: number;
  paidAmount: number;
  pendingAmount: number;
  bookValuePen: number;
  closingRate: number;
  revaluedPen: number;
  fxDiffPen: number; // positivo = ganancia, negativo = pérdida
  daysOverdue: number;
  settled: boolean;
}

export interface BankStatementRow {
  rowIndex: number;
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // + ingreso, - egreso
  inflow: number;
  outflow: number;
  reference?: string;
}

export interface BankReconciliationMatch {
  statementRow: BankStatementRow;
  matchedMovementId?: string;
  matchedMovement?: CashBankMovement;
  status: 'MATCHED' | 'UNMATCHED_BANK';
  dateDiffDays?: number;
}

export interface BankReconciliationResult {
  matches: BankReconciliationMatch[];
  unmatchedBookMovements: CashBankMovement[];
  matchedCount: number;
  unmatchedBankCount: number;
  unmatchedBookCount: number;
  statementNet: number;
  bookNet: number;
  difference: number;
}

// ---- Libros de Inventarios y Balances / Kardex (RMT) ----
export type ExistenceTypeCode = '01' | '02' | '03' | '04' | '05';
export type ValuationMethod = 'PROMEDIO' | 'PEPS';
export type InventoryDirection = 'ENTRADA' | 'SALIDA';

export interface InventoryItem {
  id: string;
  ownerId: string;
  code: string;
  description: string;
  existenceType: ExistenceTypeCode;
  unitCode: string; // SUNAT Tabla 6 (07 Unidades, 01 Kg, etc.)
  accountCode: string; // PCGE (20111, 2111, 2411, etc.)
  catalogCode: '1' | '9'; // Tabla 13 (1 UNSPSC, 9 Otros)
  valuationMethod: ValuationMethod;
  openingQty: number;
  openingUnitCost: number;
  active: boolean;
  createdAt?: unknown;
}

export interface InventoryMovement {
  id: string;
  ownerId: string;
  period: string; // YYYYMM
  itemId: string;
  itemCode: string;
  itemName: string;
  movementDate: string; // YYYY-MM-DD
  operationType: string; // SUNAT Tabla 12 (01 Venta, 02 Compra, 16 Saldo Inicial, etc.)
  direction: InventoryDirection;
  docType: string; // 01, 03, 09, 00
  series: string;
  number: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  notes?: string;
  createdAt?: unknown;
}

export interface KardexLine {
  movementId: string;
  period: string;
  movementDate: string;
  operationType: string;
  direction: InventoryDirection;
  docType: string;
  series: string;
  number: string;
  inQty: number;
  inUnitCost: number;
  inTotal: number;
  outQty: number;
  outUnitCost: number;
  outTotal: number;
  balanceQty: number;
  balanceUnitCost: number;
  balanceTotal: number;
  negativeStock: boolean;
  notes?: string;
}

export interface KardexItemSummary {
  item: InventoryItem;
  openingQty: number;
  openingUnitCost: number;
  openingTotal: number;
  periodInQty: number;
  periodInTotal: number;
  periodOutQty: number;
  periodOutTotal: number;
  closingQty: number;
  closingUnitCost: number;
  closingTotal: number;
  hasNegativeStock: boolean;
  lines: KardexLine[];
  allLinesUpToPeriod: KardexLine[];
}

export interface RmtInventoryObligation {
  bookKey: BookKey;
  bookCode: string;
  formatLabel: string;
  title: string;
  required: boolean;
  reason: string;
}


