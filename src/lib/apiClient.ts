import { Taxpayer } from '../types';
import { auth } from './firebase';

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Debes iniciar sesión para ejecutar esta operación.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export interface SunatAuthPayload {
  ruc: string;
  solActiveMode?: 'PRINCIPAL' | 'SECUNDARIO';
  solUserEnc?: string;
  solPassEnc?: string;
  solSecUserEnc?: string;
  solSecPassEnc?: string;
  clientIdEnc: string;
  clientSecretEnc: string;
}

export function hasSunatCredentials(tp: Taxpayer): boolean {
  const hasApiKeys = Boolean(tp.clientIdEnc && tp.clientSecretEnc);
  const hasPrimary = Boolean(tp.solUserEnc && tp.solPassEnc);
  return Boolean(tp.solConfigured && hasApiKeys && hasPrimary);
}

export function buildSunatAuthPayload(tp: Taxpayer): SunatAuthPayload {
  return {
    ruc: tp.ruc,
    solActiveMode: 'PRINCIPAL',
    ...(tp.solUserEnc ? { solUserEnc: tp.solUserEnc } : {}),
    ...(tp.solPassEnc ? { solPassEnc: tp.solPassEnc } : {}),
    clientIdEnc: tp.clientIdEnc || '',
    clientSecretEnc: tp.clientSecretEnc || '',
  };
}

export async function encryptSolCredentials(input: {
  solUser?: string;
  solPass?: string;
  solSecUser?: string;
  solSecPass?: string;
  clientId?: string;
  clientSecret?: string;
}): Promise<{
  solUserEnc?: string;
  solPassEnc?: string;
  solSecUserEnc?: string;
  solSecPassEnc?: string;
  clientIdEnc?: string;
  clientSecretEnc?: string;
}> {
  const res = await fetch('/api/crypto/encrypt-sol', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Error cifrando credenciales SOL y API SUNAT.');
  }
  return data;
}

export async function checkSunatToken(input: SunatAuthPayload) {
  const res = await fetch('/api/sunat/token-status', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export async function fetchSunatPeriodos(
  input: SunatAuthPayload & { codLibro: '080000' | '140000' }
) {
  const res = await fetch('/api/sunat/periodos', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export async function fetchSunatRceProposal(
  input: SunatAuthPayload & { period: string; codTipoArchivo?: '0' | '1' }
) {
  const res = await fetch('/api/sunat/rce/propuesta', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export async function fetchSunatRceSummary(
  input: SunatAuthPayload & { period: string; codTipoArchivo?: '0' | '1' }
) {
  const res = await fetch('/api/sunat/rce/resumen', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export async function fetchSunatRvieProposal(
  input: SunatAuthPayload & { period: string; codTipoArchivo?: '0' | '1' }
) {
  const res = await fetch('/api/sunat/rvie/propuesta', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export async function fetchSunatRvieSummary(
  input: SunatAuthPayload & { period: string; codTipoArchivo?: '0' | '1' }
) {
  const res = await fetch('/api/sunat/rvie/resumen', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export async function checkSunatTicketStatus(
  input: SunatAuthPayload & {
    period: string;
    codLibro: '080000' | '140000';
    numTicket?: string;
  }
) {
  const res = await fetch('/api/sunat/ticket/estado', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export async function downloadSunatTicketArchive(
  input: SunatAuthPayload & {
    codLibro: '080000' | '140000';
    nomArchivoReporte: string;
    codTipoArchivoReporte: string | null;
    period?: string;
    codProceso?: string;
    numTicket?: string;
  }
) {
  const res = await fetch('/api/sunat/ticket/archivo', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  return { ok: res.ok && data.ok, status: res.status, data };
}

export interface DocumentLookupResult {
  ok: boolean;
  tipo: 'dni' | 'ruc' | 'ce';
  numero: string;
  displayName: string;
  direccion?: string;
  estado?: string;
  condicion?: string;
  error?: string;
}

export async function lookupIdentityDocument(
  tipo: 'dni' | 'ruc' | 'ce',
  numero: string
): Promise<DocumentLookupResult> {
  const res = await fetch('/api/consulta/documento', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ tipo, numero: numero.trim() }),
  });
  const data = await res.json();
  if (!res.ok) {
    return {
      ok: false,
      tipo,
      numero,
      displayName: '',
      error: data?.error || 'No se pudo consultar el documento.',
    };
  }
  return data;
}

export async function requestServerConstancia(input: {
  fileName: string;
  content: string;
  encoding: 'UTF-8' | 'ASCII';
}): Promise<{
  fileName: string;
  byteSize: number;
  encoding: string;
  checksum: string;
  generatedAt: string;
}> {
  const res = await fetch('/api/export/constancia', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Error generando constancia de exportación.');
  }
  return data;
}

export const SUNAT_SSCO_URL =
  'https://www.sunat.gob.pe/padronesnotificaciones/ssco/sujesincapacidadOperativa.xlsx';

export interface SscoSyncEntry {
  ruc: string;
  businessName: string;
  resolutionNumber: string;
  publicationDate: string;
}

export interface SscoSyncResult {
  ok: boolean;
  sourceUrl: string;
  downloadedAt: string;
  lastModified: string | null;
  sheetName: string;
  byteSize: number;
  totalParsed: number;
  entries: SscoSyncEntry[];
  error?: string;
}

export async function syncSscoFromSunat(): Promise<SscoSyncResult> {
  const res = await fetch('/api/ssco/sync', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({}),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'No se pudo sincronizar el Padrón SSCO desde SUNAT.');
  }
  return data as SscoSyncResult;
}

export interface SunatExchangeRateResult {
  ok: boolean;
  date: string;
  buyRate: number;
  sellRate: number;
  currency: string;
  source: string;
  requestedDate?: string;
  exactMatch?: boolean;
}

export interface SunatExchangeRatesMonthResult {
  ok: boolean;
  year: number;
  month: number;
  period: string;
  count: number;
  rates: Array<{
    date: string;
    buyRate: number;
    sellRate: number;
    currency: string;
    source: string;
  }>;
}

export async function fetchSunatExchangeRate(fecha?: string): Promise<SunatExchangeRateResult> {
  const res = await fetch('/api/sunat/tipo-cambio', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(fecha ? { fecha } : {}),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'No se pudo obtener el tipo de cambio SUNAT.');
  }
  return data as SunatExchangeRateResult;
}

export async function fetchSunatExchangeRatesMonth(
  year: number,
  month: number
): Promise<SunatExchangeRatesMonthResult> {
  const res = await fetch('/api/sunat/tipo-cambio/mes', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ year, month }),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'No se pudo obtener el tipo de cambio mensual SUNAT.');
  }
  return data as SunatExchangeRatesMonthResult;
}

export async function parseSireZipFile(file: File): Promise<{
  ok: boolean;
  sourceFile: string;
  files: Array<{ name: string; byteSize: number; text: string }>;
}> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const base64 = btoa(binary);
  const res = await fetch('/api/sunat/parse-zip', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ base64, fileName: file.name }),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'No se pudo descomprimir el archivo ZIP de SUNAT.');
  }
  return data;
}

export function triggerBase64Download(base64: string, fileName: string, contentType = 'application/zip') {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([new Uint8Array(byteNumbers)], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
