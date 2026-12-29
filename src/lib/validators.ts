/**
 * Utilidades de validación y saneamiento SUNAT (R.S. 286-2009/SUNAT)
 */

/**
 * Valida un RUC peruano de 11 dígitos mediante el algoritmo Módulo 11 de SUNAT.
 */
export function isValidRuc(ruc: string): boolean {
  const clean = ruc.trim();
  if (!/^(10|15|17|20)[0-9]{9}$/.test(clean)) return false;
  const factors = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(clean[i]) * factors[i];
  }
  const remainder = 11 - (sum % 11);
  const checkDigit = remainder === 10 ? 0 : remainder === 11 ? 1 : remainder;
  return checkDigit === Number(clean[10]);
}

/**
 * Sanea cualquier campo de texto para exportación TXT SUNAT:
 * elimina saltos de línea (CR/LF), tabulaciones y palotes `|` internos.
 */
export function sanitizeSunatField(value: string | undefined | null, maxLen = 200): string {
  if (!value) return '';
  return String(value)
    .replace(/[\r\n\t|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Convierte fecha ISO YYYY-MM-DD a formato SUNAT DD/MM/YYYY.
 */
export function toSunatDate(isoDate: string | undefined | null): string {
  if (!isoDate) return '';
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate.trim());
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function isValidIsoDate(isoDate: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(isoDate)) return false;
  const d = new Date(`${isoDate}T00:00:00Z`);
  return !Number.isNaN(d.getTime());
}

/**
 * Formatea montos numéricos a 2 decimales con punto decimal (estándar SUNAT).
 */
export function fmtAmount(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toFixed(2);
}

/**
 * Formatea tipo de cambio a 3 decimales (estándar SUNAT).
 */
export function fmtExchangeRate(value: number): string {
  const num = Number.isFinite(value) && value > 0 ? value : 1;
  return num.toFixed(3);
}

/**
 * Formatea moneda para visualización en pantalla (ej. S/ 1,250.00).
 */
export function formatMoneyDisplay(value: number, currency: string = 'PEN'): string {
  const symbol = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : 'S/';
  const formatted = new Intl.NumberFormat('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
  return `${symbol} ${formatted}`;
}

/**
 * Verifica si el período AAAAMM corresponde a una etapa donde el contribuyente
 * ya se encuentra obligado al SIRE (para evitar emisión duplicada de 080100/140100).
 */
export function isPeriodInSire(
  sireEnabled: boolean,
  sireStartDate: string,
  period: string
): boolean {
  if (!sireEnabled) return false;
  if (!sireStartDate || sireStartDate.length < 7) return true;
  const startYm = sireStartDate.slice(0, 7).replace('-', '');
  return period >= startYm;
}

/**
 * Construye el nombre reglamentario de exactamente 33 caracteres (sin extensión .TXT):
 * LE + RUC(11) + AAAA(4) + MM(2) + 00 + CODIGO(6) + 00 + OP(1) + CONT(1) + MON(1) + PLE(1)
 * Ejemplo: LE2012345678920260100050100001111.TXT
 */
export function buildSunatFileName(params: {
  ruc: string;
  period: string;
  bookCode: string; // 6 dígitos: 140100, 140400, 080100, 080400, 080500, 050100, 050200, 060100, 010100, 010200
  hasContent: boolean;
  currency: 'PEN' | 'USD';
  opportunityCode?: string; // 2 dígitos, por defecto '00'
  operationIndicator?: '0' | '1' | '2'; // 1 = Empresa operativa
}): { baseName: string; fullName: string; isValid: boolean; errors: string[] } {
  const year = params.period.slice(0, 4);
  const month = params.period.slice(4, 6);
  const opCode = (params.opportunityCode || '00').padStart(2, '0').slice(0, 2);
  const operInd = params.operationIndicator || '1';
  const contentInd = params.hasContent ? '1' : '0';
  const currInd = params.currency === 'USD' ? '2' : '1';
  const pleInd = '1';

  const baseName = `LE${params.ruc}${year}${month}00${params.bookCode}${opCode}${operInd}${contentInd}${currInd}${pleInd}`;
  const errors: string[] = [];

  if (baseName.length !== 33) {
    errors.push(`La nomenclatura base tiene ${baseName.length} caracteres (debe tener exactamente 33).`);
  }
  if (!/^LE[0-9]{11}[0-9]{4}[0-9]{2}00[0-9]{6}[0-9]{2}[0-2][0-1][1-2]1$/.test(baseName)) {
    errors.push('El nombre del archivo no cumple el patrón oficial SUNAT.');
  }

  return {
    baseName,
    fullName: `${baseName}.TXT`,
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Calcula hash SHA-256 en navegador como constancia de integridad.
 */
export async function computeSha256Hex(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getPeriodLabel(period: string): string {
  const months = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  ];
  const y = period.slice(0, 4);
  const m = Number(period.slice(4, 6));
  return `${months[m - 1] || period.slice(4, 6)} ${y}`;
}
