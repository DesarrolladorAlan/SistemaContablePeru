import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import * as XLSX from 'xlsx';
import zlib from 'zlib';
import { z } from 'zod';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Firebase Admin ONLY for cryptographic verifyIdToken() (requires zero IAM)
const adminApp = getApps().length
  ? getApps()[0]
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

// AES-256-GCM encryption key derived from server-side SOL_ENCRYPTION_KEY env var
// (or a transient CSPRNG key in memory during preview when env var is unset)
const RAW_SECRET = process.env.SOL_ENCRYPTION_KEY?.trim() || '';
const ENCRYPTION_KEY = RAW_SECRET
  ? crypto.createHash('sha256').update(RAW_SECRET).digest()
  : crypto.randomBytes(32);

function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Formato de credencial cifrada inválido.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    ENCRYPTION_KEY,
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// In-memory JWT cache per RUC + Client ID + active SOL user (SUNAT tokens expire in 3600s / 1h)
interface CachedSunatToken {
  accessToken: string;
  expiresAtMs: number;
}
const sunatTokenCache = new Map<string, CachedSunatToken>();

// Official SUNAT SIRE endpoints (Manual RCE v22 & Manual RVIE v30)
const SUNAT_AUTH_BASE = 'https://api-seguridad.sunat.gob.pe/v1/clientessol';
const SUNAT_MIGE_BASE = 'https://api-sire.sunat.gob.pe/v1/contribuyente/migeigv/libros';
const JSON_PE_API_BASE = 'https://api.json.pe/api';
// Fixed allowlisted URL for official SUNAT SSCO registry Excel file (D.L. 1532)
const SUNAT_SSCO_URL =
  'https://www.sunat.gob.pe/padronesnotificaciones/ssco/sujesincapacidadOperativa.xlsx';
const MAX_SSCO_BYTES = 10 * 1024 * 1024;
const MAX_SSCO_ROWS = 20_000;

function normalizeHeaderCell(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function excelValueToIsoDate(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1000 && raw < 100000) {
    // Pure UTC Excel serial conversion (1899-12-30 epoch, works across Node ESM and tsx)
    const utcMs = Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000;
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2100) {
      return d.toISOString().slice(0, 10);
    }
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return '';
}

function parseSunatSscoWorkbook(buffer: Buffer): {
  sheetName: string;
  entries: Array<{
    ruc: string;
    businessName: string;
    resolutionNumber: string;
    publicationDate: string;
  }>;
} {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('El archivo Excel de SUNAT no contiene hojas legibles.');
  }
  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    defval: '',
  });
  if (matrix.length === 0) {
    throw new Error('La hoja principal del Excel de SUNAT está vacía.');
  }

  let headerIdx = -1;
  let headers: string[] = [];
  const scanLimit = Math.min(25, matrix.length);
  for (let r = 0; r < scanLimit; r++) {
    const normalized = (matrix[r] || []).map(normalizeHeaderCell);
    const hasRucCol = normalized.some(
      (h) => h === 'ruc' || (h.includes('ruc') && !h.includes('representante'))
    );
    const hasNameCol = normalized.some(
      (h) =>
        h.includes('razon social') ||
        h.includes('razon_social') ||
        h.includes('denominacion')
    );
    if (hasRucCol && hasNameCol) {
      headerIdx = r;
      headers = normalized;
      break;
    }
  }
  if (headerIdx === -1) {
    // Fallback: locate any row with a bare "ruc" cell
    for (let r = 0; r < scanLimit; r++) {
      const normalized = (matrix[r] || []).map(normalizeHeaderCell);
      if (normalized.some((h) => h === 'ruc')) {
        headerIdx = r;
        headers = normalized;
        break;
      }
    }
  }
  if (headerIdx === -1) {
    throw new Error('No se encontraron las columnas RUC y Razón social en el Excel de SUNAT.');
  }

  const findCol = (predicate: (h: string) => boolean) => headers.findIndex(predicate);

  const rucCol =
    findCol((h) => h === 'ruc') !== -1
      ? findCol((h) => h === 'ruc')
      : findCol((h) => h.includes('ruc') && !h.includes('representante') && !h.includes('documento'));

  const nameCol =
    findCol((h) => h.includes('razon social') || h.includes('razon_social')) !== -1
      ? findCol((h) => h.includes('razon social') || h.includes('razon_social'))
      : findCol((h) => (h.includes('denominacion') || h.includes('nombre')) && !h.includes('representante'));

  const resCol =
    findCol((h) => h.includes('resolucion') && !h.includes('fecha')) !== -1
      ? findCol((h) => h.includes('resolucion') && !h.includes('fecha'))
      : findCol((h) => h.includes('acto') || h.includes('numero_resolucion'));

  const pubDateCol =
    findCol((h) => h.includes('publicacion')) !== -1
      ? findCol((h) => h.includes('publicacion'))
      : findCol((h) => h.includes('firme')) !== -1
        ? findCol((h) => h.includes('firme'))
        : findCol((h) => h.includes('emision') || h.includes('fecha'));

  if (rucCol === -1 || nameCol === -1) {
    throw new Error('Estructura inesperada en el Excel de SUNAT (faltan columnas RUC o Razón social).');
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const byRuc = new Map<
    string,
    { ruc: string; businessName: string; resolutionNumber: string; publicationDate: string }
  >();

  const maxRow = Math.min(matrix.length, headerIdx + 1 + MAX_SSCO_ROWS);
  for (let r = headerIdx + 1; r < maxRow; r++) {
    const row = matrix[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const rucRaw = String(row[rucCol] ?? '').replace(/\D/g, '');
    if (!/^[0-9]{11}$/.test(rucRaw)) continue;

    const nameRaw = String(row[nameCol] ?? '').replace(/\s+/g, ' ').trim();
    if (nameRaw.length < 2) continue;

    const resRaw =
      resCol !== -1 ? String(row[resCol] ?? '').replace(/\s+/g, ' ').trim() : '';
    const pubDate =
      (pubDateCol !== -1 ? excelValueToIsoDate(row[pubDateCol]) : '') || todayIso;

    const entry = {
      ruc: rucRaw,
      businessName: nameRaw.slice(0, 200),
      resolutionNumber: (resRaw || 'Res. SUNAT El Peruano').slice(0, 80),
      publicationDate: pubDate.length === 10 ? pubDate : todayIso,
    };

    const existing = byRuc.get(rucRaw);
    if (!existing || entry.publicationDate >= existing.publicationDate) {
      byRuc.set(rucRaw, entry);
    }
  }

  return { sheetName, entries: Array.from(byRuc.values()) };
}

const lookupDocSchema = z.object({
  tipo: z.enum(['dni', 'ruc', 'ce']),
  numero: z.string().trim().min(6).max(15),
});

interface AuthenticatedRequest extends Request {
  userUid?: string;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Token de autenticación requerido.' });
    return;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token inválido.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.userUid = decoded.uid;
    next();
  } catch {
    res.status(401).json({ error: 'Sesión expirada o token inválido.' });
  }
}

async function fetchWithBackoff(
  url: string,
  init: RequestInit,
  maxAttempts = 3
): Promise<{ response: globalThis.Response; attempts: number }> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.status === 429 || response.status >= 500) {
        if (attempt < maxAttempts) {
          const delayMs = 500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
      }
      return { response, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        const delayMs = 500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('No se pudo conectar con SUNAT.');
}

class SunatApiError extends Error {
  statusCode: number;
  attempts: number;
  errorCode?: string;
  activeModeUsed?: 'PRINCIPAL' | 'SECUNDARIO';

  constructor(
    message: string,
    statusCode: number,
    attempts = 1,
    options?: { errorCode?: string; activeModeUsed?: 'PRINCIPAL' | 'SECUNDARIO' }
  ) {
    super(message);
    this.name = 'SunatApiError';
    this.statusCode = statusCode;
    this.attempts = attempts;
    this.errorCode = options?.errorCode;
    this.activeModeUsed = options?.activeModeUsed;
  }
}

const MAX_SIRE_ZIP_ENTRY_BYTES = 15 * 1024 * 1024;
const MAX_SIRE_ZIP_TOTAL_BYTES = 20 * 1024 * 1024;

function decodeTextBuffer(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return buf.toString('latin1');
  }
}

function extractTextFilesFromZip(buffer: Buffer): Array<{ name: string; text: string; byteSize: number }> {
  if (buffer.length < 22 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error('El archivo no tiene formato ZIP válido.');
  }

  // Locate End of Central Directory (EOCD)
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('No se encontró el índice central del archivo ZIP de SUNAT.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset >= buffer.length) {
    throw new Error('El índice central del archivo ZIP está dañado.');
  }

  const out: Array<{ name: string; text: string; byteSize: number }> = [];
  let cursor = cdOffset;
  let totalExtracted = 0;

  for (let i = 0; i < totalEntries && cursor + 46 <= buffer.length; i++) {
    const sig = buffer.readUInt32LE(cursor);
    if (sig !== 0x02014b50) break;

    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const rawName = buffer.subarray(nameStart, nameStart + nameLen).toString('utf8');
    cursor = nameStart + nameLen + extraLen + commentLen;

    const baseName = rawName.split('/').pop() || rawName;
    if (
      !rawName ||
      rawName.endsWith('/') ||
      rawName.startsWith('__MACOSX/') ||
      baseName.startsWith('.')
    ) {
      continue;
    }
    if (uncompressedSize > MAX_SIRE_ZIP_ENTRY_BYTES) {
      throw new Error(`El archivo interno "${baseName}" excede el límite permitido (15 MB).`);
    }
    if (localHeaderOffset + 30 > buffer.length) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) continue;

    const compressed = buffer.subarray(dataStart, dataEnd);
    let contentBuf: Buffer;
    if (method === 0) {
      contentBuf = compressed;
    } else if (method === 8) {
      contentBuf = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_SIRE_ZIP_ENTRY_BYTES });
    } else {
      continue;
    }

    totalExtracted += contentBuf.length;
    if (totalExtracted > MAX_SIRE_ZIP_TOTAL_BYTES) {
      throw new Error('El contenido descomprimido del ZIP excede el límite permitido (20 MB).');
    }

    if (/\.(txt|csv|tsv|dat)$/i.test(baseName) || !baseName.includes('.')) {
      out.push({
        name: baseName,
        text: decodeTextBuffer(contentBuf),
        byteSize: contentBuf.length,
      });
    }
  }

  return out;
}

function sunatErrorResponse(
  res: Response,
  err: unknown,
  endpoint: string,
  fallbackMessage: string,
  activeModeUsed?: 'PRINCIPAL' | 'SECUNDARIO'
) {
  if (err instanceof SunatApiError) {
    const httpStatus = err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 502;
    res.status(httpStatus).json({
      ok: false,
      statusCode: err.statusCode,
      endpoint,
      attempts: err.attempts,
      errorCode: err.errorCode || null,
      activeModeUsed: err.activeModeUsed || activeModeUsed || null,
      error: err.message,
    });
    return;
  }
  const msg = err instanceof Error ? err.message : fallbackMessage;
  res.status(502).json({
    ok: false,
    statusCode: 502,
    endpoint,
    attempts: 1,
    activeModeUsed: activeModeUsed || null,
    error: msg,
  });
}

async function obtainSunatJwt(params: {
  ruc: string;
  solUser: string;
  solPass: string;
  clientId: string;
  clientSecret: string;
  activeModeUsed?: 'PRINCIPAL' | 'SECUNDARIO';
  forceRefresh?: boolean;
}): Promise<{ accessToken: string; expiresIn: number; attempts: number; cached: boolean }> {
  const cleanClientId = params.clientId.trim();
  const cleanClientSecret = params.clientSecret.trim();
  // Normalize SOL username: trim, uppercase, and avoid double-prefixing the RUC
  let cleanSolUser = params.solUser.trim().toUpperCase();
  if (cleanSolUser.startsWith(params.ruc) && cleanSolUser.length > params.ruc.length) {
    cleanSolUser = cleanSolUser.slice(params.ruc.length);
  }
  const fullUsername = `${params.ruc}${cleanSolUser}`;
  const modeLabel = 'Principal';

  const cacheKey = `${params.ruc}:${cleanClientId}:${cleanSolUser}`;
  const now = Date.now();
  const existing = sunatTokenCache.get(cacheKey);
  if (!params.forceRefresh && existing && existing.expiresAtMs > now + 60_000) {
    return {
      accessToken: existing.accessToken,
      expiresIn: Math.floor((existing.expiresAtMs - now) / 1000),
      attempts: 1,
      cached: true,
    };
  }

  // Strictly validate clientId path segment to prevent URL path injection
  if (!/^[a-zA-Z0-9\-_]+$/.test(cleanClientId)) {
    throw new SunatApiError(
      'Client ID de API SUNAT contiene caracteres no permitidos o espacios.',
      400,
      1,
      { activeModeUsed: params.activeModeUsed }
    );
  }

  const tokenUrl = `${SUNAT_AUTH_BASE}/${encodeURIComponent(cleanClientId)}/oauth2/token/`;
  const form = new URLSearchParams({
    grant_type: 'password',
    scope: 'https://api-sire.sunat.gob.pe',
    client_id: cleanClientId,
    client_secret: cleanClientSecret,
    username: fullUsername,
    password: params.solPass,
  });

  const { response, attempts } = await fetchWithBackoff(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    let errCode = '';
    let errDesc = '';
    try {
      const parsedErr = JSON.parse(errText) as { error?: unknown; error_description?: unknown };
      if (typeof parsedErr.error === 'string') errCode = parsedErr.error;
      if (typeof parsedErr.error_description === 'string') errDesc = parsedErr.error_description;
    } catch {
      errDesc = errText.slice(0, 140);
    }

    const baseMsg =
      errCode === 'access_denied'
        ? `SUNAT rechazó la autenticación con cuenta SOL ${modeLabel} (HTTP ${response.status} · access_denied). ${errDesc || 'Error en la autenticación del usuario.'} Causas frecuentes: (1) el usuario SOL ${modeLabel.toLowerCase()} aún no tiene habilitados los permisos MIGE/SIRE en Clave SOL, (2) propagación pendiente en SUNAT (5 a 15 min tras activar el API), o (3) Client ID, Client Secret, Usuario o Clave SOL no coinciden.`
        : `SUNAT rechazó la autenticación con cuenta SOL ${modeLabel} (HTTP ${response.status}). Verifica Client ID, Client Secret, Usuario SOL y Clave SOL.${errDesc ? ' ' + errDesc : errText ? ' ' + errText.slice(0, 140) : ''}`;

    throw new SunatApiError(baseMsg, response.status, attempts, {
      errorCode: errCode || undefined,
      activeModeUsed: params.activeModeUsed,
    });
  }

  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new SunatApiError(
      'La respuesta de SUNAT no incluyó un token JWT válido.',
      502,
      attempts,
      { activeModeUsed: params.activeModeUsed }
    );
  }
  const expiresIn =
    typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
  sunatTokenCache.set(cacheKey, {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + expiresIn * 1000,
  });
  return { accessToken: data.access_token, expiresIn, attempts, cached: false };
}

const encryptSchema = z.object({
  solUser: z.string().trim().min(1).max(64).optional(),
  solPass: z.string().min(1).max(128).optional(),
  solSecUser: z.string().trim().min(1).max(64).optional(),
  solSecPass: z.string().min(1).max(128).optional(),
  clientId: z.string().trim().min(1).max(128).optional(),
  clientSecret: z.string().trim().min(1).max(256).optional(),
});

const sunatCredsSchema = z.object({
  ruc: z.string().regex(/^(10|15|17|20)[0-9]{9}$/),
  period: z.string().regex(/^[0-9]{6}$/).optional(),
  codLibro: z.enum(['080000', '140000']).optional(),
  codTipoArchivo: z.enum(['0', '1', '2']).optional(),
  numTicket: z.string().regex(/^[A-Za-z0-9]{1,32}$/).optional(),
  nomArchivoReporte: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .refine(
      (v) => /^[A-Za-z0-9._\-() ]+$/.test(v) && !v.includes('..') && !v.includes('/') && !v.includes('\\'),
      'Nombre de archivo inválido.'
    )
    .optional(),
  codTipoArchivoReporte: z
    .string()
    .trim()
    .max(20)
    .regex(/^[A-Za-z0-9]*$/)
    .nullable()
    .optional(),
  codProceso: z
    .string()
    .trim()
    .max(10)
    .regex(/^[0-9]+$/)
    .optional(),
  solActiveMode: z.enum(['PRINCIPAL', 'SECUNDARIO']).optional(),
  solUserEnc: z.string().min(10).max(1024).optional(),
  solPassEnc: z.string().min(10).max(1024).optional(),
  solSecUserEnc: z.string().min(10).max(1024).optional(),
  solSecPassEnc: z.string().min(10).max(1024).optional(),
  clientIdEnc: z.string().min(10).max(1024),
  clientSecretEnc: z.string().min(10).max(1024),
});

function resolveSolCredentials(data: z.infer<typeof sunatCredsSchema>): {
  ruc: string;
  solUser: string;
  solPass: string;
  clientId: string;
  clientSecret: string;
  activeModeUsed: 'PRINCIPAL';
} {
  const hasPrimary = Boolean(data.solUserEnc && data.solPassEnc);
  if (hasPrimary && data.solUserEnc && data.solPassEnc) {
    return {
      ruc: data.ruc,
      solUser: decryptSecret(data.solUserEnc),
      solPass: decryptSecret(data.solPassEnc),
      clientId: decryptSecret(data.clientIdEnc),
      clientSecret: decryptSecret(data.clientSecretEnc),
      activeModeUsed: 'PRINCIPAL',
    };
  }
  throw new SunatApiError(
    'Falta configurar el Usuario SOL Principal y su Clave SOL en Contribuyentes. Las consultas SIRE se envían únicamente con la cuenta principal.',
    400,
    1,
    { activeModeUsed: 'PRINCIPAL' }
  );
}

async function callSunatWithRefresh(
  creds: ReturnType<typeof resolveSolCredentials>,
  url: string,
  accept = 'application/json'
) {
  let token = await obtainSunatJwt(creds);
  let call = await fetchWithBackoff(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.accessToken}`,
      Accept: accept,
      'Content-Type': 'application/json',
    },
  });
  if (call.response.status === 401) {
    token = await obtainSunatJwt({ ...creds, forceRefresh: true });
    call = await fetchWithBackoff(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        Accept: accept,
        'Content-Type': 'application/json',
      },
    });
  }
  return call;
}

const checksumSchema = z.object({
  fileName: z.string().min(33).max(40),
  content: z.string(),
  encoding: z.enum(['UTF-8', 'ASCII']).default('UTF-8'),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'librospe-api' });
  });

  // Encrypt SOL (Principal / Secundario) & API SUNAT (Client ID / Client Secret) using AES-256-GCM
  app.post('/api/crypto/encrypt-sol', requireAuth, (req, res) => {
    const parsed = encryptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de credenciales SOL o API SUNAT inválidos.' });
      return;
    }
    const out: Record<string, string> = {};
    try {
      if (parsed.data.solUser) out.solUserEnc = encryptSecret(parsed.data.solUser);
      if (parsed.data.solPass) out.solPassEnc = encryptSecret(parsed.data.solPass);
      if (parsed.data.solSecUser) out.solSecUserEnc = encryptSecret(parsed.data.solSecUser);
      if (parsed.data.solSecPass) out.solSecPassEnc = encryptSecret(parsed.data.solSecPass);
      if (parsed.data.clientId) out.clientIdEnc = encryptSecret(parsed.data.clientId);
      if (parsed.data.clientSecret) out.clientSecretEnc = encryptSecret(parsed.data.clientSecret);
      if (Object.keys(out).length === 0) {
        res.status(400).json({ error: 'No se envió ninguna credencial para cifrar.' });
        return;
      }
      res.json(out);
    } catch {
      res.status(500).json({ error: 'No se pudo cifrar las credenciales en el servidor.' });
    }
  });

  // Request SUNAT JWT token (Manuales v22/v30 §5.1)
  app.post('/api/sunat/token-status', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'RUC o credenciales cifradas inválidas.' });
      return;
    }
    const endpoint = `${SUNAT_AUTH_BASE}/.../oauth2/token/`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      const tokenResult = await obtainSunatJwt(creds);
      res.json({
        ok: true,
        cached: tokenResult.cached,
        expiresIn: tokenResult.expiresIn,
        attempts: tokenResult.attempts,
        activeModeUsed: creds.activeModeUsed,
        endpoint,
        statusCode: 200,
        message: tokenResult.cached
          ? `Token JWT activo reutilizado (${creds.activeModeUsed.toLowerCase()}).`
          : `Token JWT obtenido desde api-seguridad.sunat.gob.pe con usuario ${creds.activeModeUsed.toLowerCase()} (vigencia 1h).`,
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error de autenticación SUNAT.', activeModeUsed);
    }
  });

  // Consultar años y meses habilitados (RCE v22 §5.33 / RVIE v30 §5.2)
  app.post('/api/sunat/periodos', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.codLibro) {
      res.status(400).json({ error: 'Se requiere RUC, codLibro (080000 o 140000) y credenciales cifradas.' });
      return;
    }
    const codLibro = parsed.data.codLibro;
    const endpoint = `${SUNAT_MIGE_BASE}/rvierce/padron/web/omisos/${codLibro}/periodos`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      const call = await callSunatWithRefresh(creds, endpoint);
      const rawText = await call.response.text().catch(() => '');
      if (!call.response.ok) {
        const httpStatus = call.response.status >= 400 && call.response.status < 600 ? call.response.status : 502;
        res.status(httpStatus).json({
          ok: false,
          statusCode: call.response.status,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT SIRE respondió HTTP ${call.response.status} al consultar períodos de ${codLibro}.${rawText ? ' ' + rawText.slice(0, 180) : ''}`,
        });
        return;
      }
      const data = rawText ? JSON.parse(rawText) : [];
      res.json({
        ok: true,
        statusCode: call.response.status,
        endpoint,
        attempts: call.attempts,
        codLibro,
        activeModeUsed: creds.activeModeUsed,
        ejercicios: Array.isArray(data) ? data : [data],
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error consultando períodos habilitados en SUNAT.', activeModeUsed);
    }
  });

  // Helper: SUNAT SIRE proposal/summary is only available from the 8th day of the following month (Lima UTC-5)
  function checkSirePeriodAvailable(period: string): { eligible: boolean; message?: string } {
    const year = Number(period.slice(0, 4));
    const month = Number(period.slice(4, 6));
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
      return { eligible: false, message: 'Período AAAAMM inválido.' };
    }
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    const availableFromIso = `${nextYear}-${String(nextMonth).padStart(2, '0')}-08`;
    const availableDisplay = `08/${String(nextMonth).padStart(2, '0')}/${nextYear}`;
    const todayLimaIso = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    if (todayLimaIso < availableFromIso) {
      return {
        eligible: false,
        message: `El período ${period} aún no está disponible para descarga en SIRE. Podrás solicitarlo a partir del ${availableDisplay} (8vo día del mes siguiente).`,
      };
    }
    return { eligible: true };
  }

  // Descargar propuesta RCE (Manual v22 §5.34 — genera numTicket)
  app.post('/api/sunat/rce/propuesta', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.period) {
      res.status(400).json({ error: 'Se requiere RUC, período AAAAMM y credenciales cifradas.' });
      return;
    }
    const period = parsed.data.period;
    const avail = checkSirePeriodAvailable(period);
    if (!avail.eligible) {
      res.status(400).json({
        ok: false,
        statusCode: 400,
        attempts: 0,
        endpoint: `${SUNAT_MIGE_BASE}/rce/propuesta/web/propuesta/${period}/exportacioncomprobantepropuesta`,
        error: avail.message,
      });
      return;
    }
    const codTipoArchivo = parsed.data.codTipoArchivo === '1' ? '1' : '0';
    const endpoint = `${SUNAT_MIGE_BASE}/rce/propuesta/web/propuesta/${period}/exportacioncomprobantepropuesta`;
    const url = `${endpoint}?codTipoArchivo=${codTipoArchivo}&codOrigenEnvio=2`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      const call = await callSunatWithRefresh(creds, url);
      const rawText = await call.response.text().catch(() => '');
      if (!call.response.ok) {
        const httpStatus = call.response.status >= 400 && call.response.status < 600 ? call.response.status : 502;
        res.status(httpStatus).json({
          ok: false,
          statusCode: call.response.status,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT SIRE respondió HTTP ${call.response.status} al solicitar propuesta RCE ${period}.${rawText ? ' ' + rawText.slice(0, 180) : ''}`,
        });
        return;
      }
      const payload = rawText ? (JSON.parse(rawText) as { numTicket?: string; registros?: unknown[] }) : {};
      res.json({
        ok: true,
        statusCode: call.response.status,
        endpoint,
        attempts: call.attempts,
        period,
        codLibro: '080000',
        activeModeUsed: creds.activeModeUsed,
        numTicket: payload.numTicket || null,
        registros: Array.isArray(payload.registros) ? payload.registros : [],
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error solicitando propuesta RCE en SUNAT.', activeModeUsed);
    }
  });

  // Descargar resumen RCE (Manual v22 §5.35 — devuelve texto delimitado por palote |)
  app.post('/api/sunat/rce/resumen', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.period) {
      res.status(400).json({ error: 'Se requiere RUC, período AAAAMM y credenciales cifradas.' });
      return;
    }
    const period = parsed.data.period;
    const avail = checkSirePeriodAvailable(period);
    if (!avail.eligible) {
      res.status(400).json({
        ok: false,
        statusCode: 400,
        attempts: 0,
        endpoint: `${SUNAT_MIGE_BASE}/rvierce/resumen/web/resumencomprobantes/${period}/1/0/exporta`,
        error: avail.message,
      });
      return;
    }
    const codTipoArchivo = parsed.data.codTipoArchivo === '1' ? '1' : '0';
    const endpoint = `${SUNAT_MIGE_BASE}/rvierce/resumen/web/resumencomprobantes/${period}/1/${codTipoArchivo}/exporta`;
    const url = `${endpoint}?codLibro=080000`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      const call = await callSunatWithRefresh(creds, url, 'text/plain, application/json');
      const rawText = await call.response.text().catch(() => '');
      if (!call.response.ok) {
        const httpStatus = call.response.status >= 400 && call.response.status < 600 ? call.response.status : 502;
        res.status(httpStatus).json({
          ok: false,
          statusCode: call.response.status,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT SIRE respondió HTTP ${call.response.status} al obtener resumen RCE.${rawText ? ' ' + rawText.slice(0, 180) : ''}`,
        });
        return;
      }
      res.json({
        ok: true,
        statusCode: call.response.status,
        endpoint,
        attempts: call.attempts,
        period,
        codLibro: '080000',
        activeModeUsed: creds.activeModeUsed,
        resumenText: rawText,
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error obteniendo resumen RCE en SUNAT.', activeModeUsed);
    }
  });

  // Descargar propuesta RVIE Ventas (Manual v30 §5.18 — genera numTicket)
  app.post('/api/sunat/rvie/propuesta', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.period) {
      res.status(400).json({ error: 'Se requiere RUC, período AAAAMM y credenciales cifradas.' });
      return;
    }
    const period = parsed.data.period;
    const avail = checkSirePeriodAvailable(period);
    if (!avail.eligible) {
      res.status(400).json({
        ok: false,
        statusCode: 400,
        attempts: 0,
        endpoint: `${SUNAT_MIGE_BASE}/rvie/propuesta/web/propuesta/${period}/exportapropuesta`,
        error: avail.message,
      });
      return;
    }
    const codTipoArchivo = parsed.data.codTipoArchivo === '1' ? '1' : '0';
    const endpoint = `${SUNAT_MIGE_BASE}/rvie/propuesta/web/propuesta/${period}/exportapropuesta`;
    const url = `${endpoint}?codTipoArchivo=${codTipoArchivo}`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      const call = await callSunatWithRefresh(creds, url);
      const rawText = await call.response.text().catch(() => '');
      if (!call.response.ok) {
        const httpStatus = call.response.status >= 400 && call.response.status < 600 ? call.response.status : 502;
        res.status(httpStatus).json({
          ok: false,
          statusCode: call.response.status,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT SIRE respondió HTTP ${call.response.status} al solicitar propuesta RVIE ${period}.${rawText ? ' ' + rawText.slice(0, 180) : ''}`,
        });
        return;
      }
      const payload = rawText ? (JSON.parse(rawText) as { numTicket?: string; registros?: unknown[] }) : {};
      res.json({
        ok: true,
        statusCode: call.response.status,
        endpoint,
        attempts: call.attempts,
        period,
        codLibro: '140000',
        activeModeUsed: creds.activeModeUsed,
        numTicket: payload.numTicket || null,
        registros: Array.isArray(payload.registros) ? payload.registros : [],
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error solicitando propuesta RVIE en SUNAT.', activeModeUsed);
    }
  });

  // Descargar resumen RVIE Ventas (Manual v30 §5.20 — devuelve texto delimitado por palote |)
  app.post('/api/sunat/rvie/resumen', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.period) {
      res.status(400).json({ error: 'Se requiere RUC, período AAAAMM y credenciales cifradas.' });
      return;
    }
    const period = parsed.data.period;
    const avail = checkSirePeriodAvailable(period);
    if (!avail.eligible) {
      res.status(400).json({
        ok: false,
        statusCode: 400,
        attempts: 0,
        endpoint: `${SUNAT_MIGE_BASE}/rvierce/resumen/web/resumencomprobantes/${period}/1/0/exporta`,
        error: avail.message,
      });
      return;
    }
    const codTipoArchivo = parsed.data.codTipoArchivo === '1' ? '1' : '0';
    const endpoint = `${SUNAT_MIGE_BASE}/rvierce/resumen/web/resumencomprobantes/${period}/1/${codTipoArchivo}/exporta`;
    const url = `${endpoint}?codLibro=140000`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      const call = await callSunatWithRefresh(creds, url, 'text/plain, application/json');
      const rawText = await call.response.text().catch(() => '');
      if (!call.response.ok) {
        const httpStatus = call.response.status >= 400 && call.response.status < 600 ? call.response.status : 502;
        res.status(httpStatus).json({
          ok: false,
          statusCode: call.response.status,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT SIRE respondió HTTP ${call.response.status} al obtener resumen RVIE.${rawText ? ' ' + rawText.slice(0, 180) : ''}`,
        });
        return;
      }
      res.json({
        ok: true,
        statusCode: call.response.status,
        endpoint,
        attempts: call.attempts,
        period,
        codLibro: '140000',
        activeModeUsed: creds.activeModeUsed,
        resumenText: rawText,
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error obteniendo resumen RVIE en SUNAT.', activeModeUsed);
    }
  });

  // Consultar estado de ticket masivo (RCE v22 §5.31 / RVIE v30 §5.16)
  app.post('/api/sunat/ticket/estado', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.period) {
      res.status(400).json({ error: 'Se requiere RUC, período AAAAMM y credenciales cifradas.' });
      return;
    }
    const period = parsed.data.period;
    const codLibro = parsed.data.codLibro || '080000';
    const numTicket = parsed.data.numTicket || '';
    const endpoint = `${SUNAT_MIGE_BASE}/rvierce/gestionprocesosmasivos/web/masivo/consultaestadotickets`;
    const qs = new URLSearchParams({
      perIni: period,
      perFin: period,
      page: '1',
      perPage: '20',
    });
    if (codLibro === '140000') {
      qs.set('codLibro', '140000');
      qs.set('codOrigenEnvio', '2');
    }
    if (numTicket) {
      qs.set('numTicket', numTicket);
    }
    const url = `${endpoint}?${qs.toString()}`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      const call = await callSunatWithRefresh(creds, url);
      const rawText = await call.response.text().catch(() => '');
      if (!call.response.ok) {
        const httpStatus = call.response.status >= 400 && call.response.status < 600 ? call.response.status : 502;
        res.status(httpStatus).json({
          ok: false,
          statusCode: call.response.status,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT SIRE respondió HTTP ${call.response.status} al consultar estado del ticket.${rawText ? ' ' + rawText.slice(0, 180) : ''}`,
        });
        return;
      }
      const data = rawText ? (JSON.parse(rawText) as { paginacion?: unknown; registros?: unknown[] }) : {};
      const rawRegs = Array.isArray(data.registros) ? data.registros : [];
      const registros = rawRegs.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const r = item as Record<string, unknown>;
        const rawFiles = Array.isArray(r.archivoReporte) ? r.archivoReporte : [];
        const archivoReporte = rawFiles.map((f) => {
          if (!f || typeof f !== 'object') return f;
          const fileObj = f as Record<string, unknown>;
          const tipo =
            fileObj.codTipoArchivoReporte ??
            fileObj.codTipoAchivoReporte ??
            null;
          return {
            ...fileObj,
            codTipoArchivoReporte: tipo === null || tipo === undefined || tipo === '' ? null : String(tipo),
          };
        });
        const detalle =
          r.detalleTicket && typeof r.detalleTicket === 'object'
            ? (r.detalleTicket as Record<string, unknown>)
            : null;
        return {
          ...r,
          perTributario: String(r.perTributario || r.perPeriodoTributario || period),
          fecCargaImportacion: String(
            r.fecCargaImportacion || detalle?.fecCargaImportacion || r.fecInicioProceso || ''
          ),
          horaCargaImportacion: String(
            r.horaCargaImportacion || detalle?.horaCargaImportacion || ''
          ),
          archivoReporte,
        };
      });
      registros.sort((a, b) => {
        if (!a || typeof a !== 'object' || !b || typeof b !== 'object') return 0;
        const ra = a as Record<string, unknown>;
        const rb = b as Record<string, unknown>;
        const da = `${ra.fecCargaImportacion || ''} ${ra.horaCargaImportacion || ''}`.trim();
        const db = `${rb.fecCargaImportacion || ''} ${rb.horaCargaImportacion || ''}`.trim();
        if (da && db && da !== db) return db.localeCompare(da);
        return String(rb.numTicket || '').localeCompare(String(ra.numTicket || ''));
      });
      res.json({
        ok: true,
        statusCode: call.response.status,
        endpoint,
        attempts: call.attempts,
        period,
        codLibro,
        activeModeUsed: creds.activeModeUsed,
        paginacion: data.paginacion || null,
        registros,
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error consultando estado de ticket en SUNAT.', activeModeUsed);
    }
  });

  // Descargar archivo generado por ticket (RCE v22 §5.32 / RVIE v30 §5.17)
  app.post('/api/sunat/ticket/archivo', requireAuth, async (req, res) => {
    const parsed = sunatCredsSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.nomArchivoReporte) {
      const detail = !parsed.success
        ? parsed.error.issues.map((i) => `${i.path.join('.') || 'campo'}: ${i.message}`).join(', ')
        : 'Falta nomArchivoReporte.';
      res.status(400).json({
        ok: false,
        statusCode: 400,
        error: `Parámetros inválidos al descargar archivo SIRE (${detail}).`,
      });
      return;
    }
    const codLibro = parsed.data.codLibro || '080000';
    const endpoint = `${SUNAT_MIGE_BASE}/rvierce/gestionprocesosmasivos/web/masivo/archivoreporte`;
    const normalizedTipo =
      parsed.data.codTipoArchivoReporte === null ||
      parsed.data.codTipoArchivoReporte === undefined ||
      parsed.data.codTipoArchivoReporte === ''
        ? 'null'
        : parsed.data.codTipoArchivoReporte;

    const buildArchiveQs = (includeExtra: boolean) => {
      const p = new URLSearchParams({
        nomArchivoReporte: parsed.data.nomArchivoReporte!,
        codTipoArchivoReporte: normalizedTipo,
      });
      if (includeExtra) {
        p.set('codLibro', codLibro);
        if (parsed.data.period) p.set('perTributario', parsed.data.period);
        if (parsed.data.codProceso) p.set('codProceso', parsed.data.codProceso);
        if (parsed.data.numTicket) p.set('numTicket', parsed.data.numTicket);
      }
      return p;
    };

    const primaryIncludeExtra = codLibro === '140000';
    let url = `${endpoint}?${buildArchiveQs(primaryIncludeExtra).toString()}`;
    let activeModeUsed: 'PRINCIPAL' | 'SECUNDARIO' | undefined;
    try {
      const creds = resolveSolCredentials(parsed.data);
      activeModeUsed = creds.activeModeUsed;
      let call = await callSunatWithRefresh(
        creds,
        url,
        'application/octet-stream, application/zip, application/json'
      );

      if (!call.response.ok && [400, 404, 422].includes(call.response.status)) {
        const altUrl = `${endpoint}?${buildArchiveQs(!primaryIncludeExtra).toString()}`;
        const altCall = await callSunatWithRefresh(
          creds,
          altUrl,
          'application/octet-stream, application/zip, application/json'
        );
        if (altCall.response.ok) {
          call = altCall;
          url = altUrl;
        }
      }

      if (!call.response.ok) {
        const errText = await call.response.text().catch(() => '');
        const httpStatus = call.response.status >= 400 && call.response.status < 600 ? call.response.status : 502;
        res.status(httpStatus).json({
          ok: false,
          statusCode: call.response.status,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT SIRE respondió HTTP ${call.response.status} al descargar ${parsed.data.nomArchivoReporte}.${errText ? ' ' + errText.slice(0, 220) : ''}`,
        });
        return;
      }
      const arrayBuf = await call.response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const contentType = call.response.headers.get('content-type') || 'application/octet-stream';

      // SUNAT sometimes returns HTTP 200 with a JSON error message instead of the ZIP binary
      const looksLikeJson =
        contentType.toLowerCase().includes('json') ||
        (buffer.length > 0 && buffer.length < 2000 && buffer[0] === 0x7b);
      if (looksLikeJson) {
        const maybeJsonText = buffer.toString('utf8').trim();
        try {
          const parsedJson = JSON.parse(maybeJsonText) as Record<string, unknown>;
          const sunatMsg = String(
            parsedJson.msg || parsedJson.message || parsedJson.error_description || parsedJson.error || ''
          );
          res.status(502).json({
            ok: false,
            statusCode: 502,
            endpoint,
            attempts: call.attempts,
            activeModeUsed: creds.activeModeUsed,
            error: `SUNAT no envió el archivo ZIP (${sunatMsg || maybeJsonText.slice(0, 180)}).`,
          });
          return;
        } catch {
          // Not JSON, continue normal extraction
        }
      }

      if (buffer.length === 0) {
        res.status(502).json({
          ok: false,
          statusCode: 502,
          endpoint,
          attempts: call.attempts,
          activeModeUsed: creds.activeModeUsed,
          error: `SUNAT devolvió un archivo vacío (0 bytes) para ${parsed.data.nomArchivoReporte}.`,
        });
        return;
      }

      let extractedText = '';
      let extractedFileName = '';
      let extractedFiles: Array<{ name: string; text: string; byteSize: number }> = [];
      if (buffer.length >= 22 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
        try {
          extractedFiles = extractTextFilesFromZip(buffer);
          if (extractedFiles.length > 0) {
            extractedFileName = extractedFiles[0].name;
            extractedText = extractedFiles[0].text;
          }
        } catch {
          // Keep raw base64 download available even if extraction fails
        }
      } else if (
        contentType.includes('text') ||
        /\.(txt|csv|tsv|dat)$/i.test(parsed.data.nomArchivoReporte)
      ) {
        extractedFileName = parsed.data.nomArchivoReporte;
        extractedText = decodeTextBuffer(buffer);
      }

      res.json({
        ok: true,
        statusCode: call.response.status,
        endpoint,
        attempts: call.attempts,
        activeModeUsed: creds.activeModeUsed,
        fileName: parsed.data.nomArchivoReporte,
        contentType,
        byteSize: buffer.length,
        base64: buffer.toString('base64'),
        extractedFileName: extractedFileName || null,
        extractedText: extractedText || null,
        extractedFiles: extractedFiles.map((f) => ({
          name: f.name,
          byteSize: f.byteSize,
          text: f.text,
        })),
      });
    } catch (err) {
      sunatErrorResponse(res, err, endpoint, 'Error descargando archivo del ticket SUNAT.', activeModeUsed);
    }
  });

  // Extract TXT/CSV entries from a locally uploaded SUNAT SIRE .zip archive
  const parseZipSchema = z.object({
    base64: z.string().min(10).max(12_000_000),
    fileName: z.string().trim().min(1).max(200),
  });

  app.post('/api/sunat/parse-zip', requireAuth, (req, res) => {
    const parsed = parseZipSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Archivo ZIP inválido o demasiado grande (máx. ~8 MB).' });
      return;
    }
    try {
      const buffer = Buffer.from(parsed.data.base64, 'base64');
      const files = extractTextFilesFromZip(buffer);
      if (files.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'El archivo ZIP no contiene archivos TXT o CSV legibles.',
        });
        return;
      }
      res.json({
        ok: true,
        sourceFile: parsed.data.fileName,
        files: files.map((f) => ({ name: f.name, byteSize: f.byteSize, text: f.text })),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo descomprimir el archivo ZIP.',
      });
    }
  });

  // Identity document lookup proxy (DNI, RUC, Carnet de Extranjería via api.json.pe)
  // Token MUST be configured in server-side env var JSON_PE_API_TOKEN (never hardcoded).
  app.post('/api/consulta/documento', requireAuth, async (req, res) => {
    const parsed = lookupDocSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Tipo o número de documento inválido.' });
      return;
    }
    const { tipo, numero } = parsed.data;
    if (tipo === 'dni' && !/^[0-9]{8}$/.test(numero)) {
      res.status(400).json({ error: 'El DNI debe contener exactamente 8 dígitos.' });
      return;
    }
    if (tipo === 'ruc' && !/^(10|15|17|20)[0-9]{9}$/.test(numero)) {
      res.status(400).json({ error: 'El RUC debe contener 11 dígitos iniciados en 10, 15, 17 o 20.' });
      return;
    }
    if (tipo === 'ce' && !/^[A-Za-z0-9]{6,12}$/.test(numero)) {
      res.status(400).json({ error: 'El Carnet de Extranjería debe tener entre 6 y 12 caracteres alfanuméricos.' });
      return;
    }

    const apiToken = process.env.JSON_PE_API_TOKEN?.trim();
    if (!apiToken) {
      res.status(503).json({
        error:
          'La variable JSON_PE_API_TOKEN no está configurada en Secrets del servidor. Configúrala para habilitar la consulta automática de DNI, RUC y CE.',
      });
      return;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      const response = await fetch(`${JSON_PE_API_BASE}/${tipo}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ [tipo]: numero }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!response.ok || !raw || raw.success === false) {
        const errMsg =
          (typeof raw?.message === 'string' && raw.message) ||
          (typeof raw?.error === 'string' && raw.error) ||
          `No se encontraron datos para ${tipo.toUpperCase()} ${numero} (HTTP ${response.status}).`;
        res.status(response.ok ? 404 : 502).json({ error: errMsg });
        return;
      }

      const d = (raw.data && typeof raw.data === 'object' ? raw.data : raw) as Record<string, unknown>;
      let displayName = '';
      if (tipo === 'ruc') {
        displayName = String(d.nombre_o_razon_social || d.razon_social || d.nombre || '').trim();
      } else {
        displayName = String(
          d.nombre_completo ||
            [d.nombres, d.apellido_paterno, d.apellido_materno].filter(Boolean).join(' ') ||
            d.nombre ||
            ''
        ).trim();
      }

      res.json({
        ok: true,
        tipo,
        numero,
        displayName,
        direccion: String(d.direccion_completa || d.direccion || '').trim() || undefined,
        estado: String(d.estado || '').trim() || undefined,
        condicion: String(d.condicion || '').trim() || undefined,
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'La consulta al servicio DNI/RUC/CE excedió el tiempo límite (10s).'
          : 'Error de conexión con api.json.pe.';
      res.status(502).json({ error: msg });
    }
  });

  // Download & parse official SUNAT SSCO Excel registry (D.L. 1532)
  // Fetches ONLY from the hardcoded allowlisted HTTPS URL SUNAT_SSCO_URL.
  app.post('/api/ssco/sync', requireAuth, async (_req, res) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(SUNAT_SSCO_URL, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; LibrosPE/1.0)',
          Accept:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream, */*',
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (!response.ok) {
        res.status(502).json({
          ok: false,
          error: `SUNAT respondió HTTP ${response.status} al descargar el Padrón SSCO. Puedes descargarlo manualmente desde el enlace oficial.`,
        });
        return;
      }

      const contentLengthHeader = Number(response.headers.get('content-length') || '0');
      if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_SSCO_BYTES) {
        res.status(502).json({
          ok: false,
          error: 'El archivo Excel de SUNAT excede el tamaño máximo permitido (10 MB).',
        });
        return;
      }

      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length === 0 || buffer.length > MAX_SSCO_BYTES) {
        res.status(502).json({
          ok: false,
          error: 'El archivo descargado de SUNAT está vacío o excede el límite permitido (10 MB).',
        });
        return;
      }

      // Validate XLSX/ZIP magic bytes ("PK") so WAF/HTML error pages fail gracefully
      if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
        res.status(502).json({
          ok: false,
          error:
            'SUNAT no devolvió un archivo Excel (.xlsx) válido. Descarga el padrón desde el enlace oficial e impórtalo manualmente.',
        });
        return;
      }

      const { sheetName, entries } = parseSunatSscoWorkbook(buffer);
      if (entries.length === 0) {
        res.status(502).json({
          ok: false,
          error: 'No se detectaron registros SSCO válidos en el archivo de SUNAT.',
        });
        return;
      }

      res.json({
        ok: true,
        sourceUrl: SUNAT_SSCO_URL,
        downloadedAt: new Date().toISOString(),
        lastModified: response.headers.get('last-modified') || null,
        sheetName,
        byteSize: buffer.length,
        totalParsed: entries.length,
        entries,
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'La descarga del Padrón SSCO desde SUNAT excedió el tiempo límite (20s).'
          : err instanceof Error
            ? err.message
            : 'No se pudo descargar el Padrón SSCO desde SUNAT.';
      res.status(502).json({
        ok: false,
        error: msg,
      });
    }
  });

  // Fetch real daily/monthly SUNAT exchange rates (USD/PEN) from allowlisted official endpoints
  const SUNAT_TC_MONTH_URL = 'https://e-consulta.sunat.gob.pe/cl-at-ittipcam/tcS01Alias/listarTipoCambio';
  const SUNAT_TC_TXT_URL = 'https://www.sunat.gob.pe/a/txt/tipoCambio.txt';
  const SUNAT_TC_API_BASE = 'https://api.apis.net.pe/v1/tipo-cambio-sunat';

  interface ParsedExchangeRate {
    date: string;
    buyRate: number;
    sellRate: number;
    currency: string;
    source: string;
  }

  function getLimaTodayIso(): string {
    const nowLima = new Date(Date.now() - 5 * 60 * 60 * 1000);
    return nowLima.toISOString().slice(0, 10);
  }

  function dmyToIso(raw: string): string | null {
    const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return null;
    const dd = m[1].padStart(2, '0');
    const mm = m[2].padStart(2, '0');
    return `${m[3]}-${mm}-${dd}`;
  }

  async function fetchSunatMonthRates(year: number, month1To12: number): Promise<ParsedExchangeRate[]> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(SUNAT_TC_MONTH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0',
        },
        body: JSON.stringify({ anio: year, mes: month1To12 - 1, token: 'librospe' }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`SUNAT respondió HTTP ${response.status}.`);
      }

      const payload = (await response.json()) as unknown;
      if (!Array.isArray(payload)) {
        throw new Error('SUNAT no devolvió una lista válida de tipos de cambio.');
      }

      const byDate = new Map<string, { buyRate?: number; sellRate?: number }>();
      for (const item of payload) {
        if (!item || typeof item !== 'object') continue;
        const row = item as { fecPublica?: unknown; valTipo?: unknown; codTipo?: unknown };
        if (typeof row.fecPublica !== 'string') continue;
        const iso = dmyToIso(row.fecPublica);
        if (!iso) continue;
        const val = Number(row.valTipo);
        if (!Number.isFinite(val) || val <= 0 || val >= 100) continue;
        const bucket = byDate.get(iso) ?? {};
        if (row.codTipo === 'C') bucket.buyRate = Number(val.toFixed(4));
        else if (row.codTipo === 'V') bucket.sellRate = Number(val.toFixed(4));
        byDate.set(iso, bucket);
      }

      const rates: ParsedExchangeRate[] = [];
      for (const [date, pair] of byDate.entries()) {
        if (pair.buyRate && pair.sellRate) {
          rates.push({
            date,
            buyRate: pair.buyRate,
            sellRate: pair.sellRate,
            currency: 'USD',
            source: 'SUNAT Oficial',
          });
        }
      }
      rates.sort((a, b) => a.date.localeCompare(b.date));
      return rates;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function fetchSunatTodayFallback(): Promise<ParsedExchangeRate | null> {
    try {
      const r = await fetch(SUNAT_TC_TXT_URL, { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const txt = (await r.text()).trim();
        const parts = txt.split('|');
        const iso = parts[0] ? dmyToIso(parts[0]) : null;
        const buy = Number(parts[1]);
        const sell = Number(parts[2]);
        if (iso && Number.isFinite(buy) && buy > 0 && buy < 100 && Number.isFinite(sell) && sell > 0 && sell < 100) {
          return {
            date: iso,
            buyRate: Number(buy.toFixed(4)),
            sellRate: Number(sell.toFixed(4)),
            currency: 'USD',
            source: 'SUNAT Oficial',
          };
        }
      }
    } catch {
      // fall through to secondary public source
    }
    try {
      const r2 = await fetch(SUNAT_TC_API_BASE, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (r2.ok) {
        const data = (await r2.json()) as {
          compra?: unknown;
          venta?: unknown;
          fecha?: unknown;
          origen?: unknown;
          moneda?: unknown;
        };
        const buy = Number(data?.compra);
        const sell = Number(data?.venta);
        const iso = typeof data?.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.fecha) ? data.fecha : null;
        if (iso && Number.isFinite(buy) && buy > 0 && buy < 100 && Number.isFinite(sell) && sell > 0 && sell < 100) {
          return {
            date: iso,
            buyRate: Number(buy.toFixed(4)),
            sellRate: Number(sell.toFixed(4)),
            currency: typeof data?.moneda === 'string' ? data.moneda : 'USD',
            source: typeof data?.origen === 'string' ? `SUNAT (${data.origen})` : 'SUNAT API',
          };
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  const tipoCambioSchema = z.object({
    fecha: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha inválido (use YYYY-MM-DD).')
      .optional(),
  });

  app.post('/api/sunat/tipo-cambio', requireAuth, async (req, res) => {
    const parsed = tipoCambioSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Fecha inválida. Use formato YYYY-MM-DD.' });
      return;
    }

    const requestedDate = parsed.data.fecha || getLimaTodayIso();
    const [yearStr, monthStr, dayStr] = requestedDate.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);
    const checkDate = new Date(Date.UTC(year, month - 1, day));
    if (
      year < 2000 ||
      year > 2100 ||
      month < 1 ||
      month > 12 ||
      checkDate.getUTCFullYear() !== year ||
      checkDate.getUTCMonth() !== month - 1 ||
      checkDate.getUTCDate() !== day
    ) {
      res.status(400).json({ ok: false, error: 'La fecha indicada no es válida.' });
      return;
    }

    try {
      const monthRates = await fetchSunatMonthRates(year, month);
      let match = monthRates.find((r) => r.date === requestedDate) || null;
      if (!match) {
        const priors = monthRates.filter((r) => r.date <= requestedDate);
        if (priors.length > 0) {
          match = priors[priors.length - 1];
        } else {
          // If requested date is at the very start of a month with no publication yet, check prior month
          const prevYear = month === 1 ? year - 1 : year;
          const prevMonth = month === 1 ? 12 : month - 1;
          const prevRates = await fetchSunatMonthRates(prevYear, prevMonth);
          if (prevRates.length > 0) {
            match = prevRates[prevRates.length - 1];
          }
        }
      }

      if (!match && !parsed.data.fecha) {
        match = await fetchSunatTodayFallback();
      }

      if (!match) {
        res.status(404).json({
          ok: false,
          error: `SUNAT aún no tiene tipo de cambio publicado para ${requestedDate}.`,
        });
        return;
      }

      res.json({
        ok: true,
        ...match,
        requestedDate,
        exactMatch: match.date === requestedDate,
      });
    } catch (err) {
      if (!parsed.data.fecha) {
        const fallback = await fetchSunatTodayFallback();
        if (fallback) {
          res.json({
            ok: true,
            ...fallback,
            requestedDate,
            exactMatch: fallback.date === requestedDate,
          });
          return;
        }
      }
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'La consulta del tipo de cambio SUNAT excedió el tiempo límite (12s).'
          : 'No se pudo conectar con el servicio oficial de tipo de cambio SUNAT.';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  const tipoCambioMesSchema = z.object({
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
  });

  app.post('/api/sunat/tipo-cambio/mes', requireAuth, async (req, res) => {
    const parsed = tipoCambioMesSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Año o mes inválido (año 2000-2100, mes 1-12).' });
      return;
    }

    const { year, month } = parsed.data;
    const period = `${year}${String(month).padStart(2, '0')}`;

    try {
      const rates = await fetchSunatMonthRates(year, month);
      if (rates.length === 0) {
        res.status(404).json({
          ok: false,
          error: `SUNAT no tiene tipos de cambio publicados para ${year}-${String(month).padStart(2, '0')}.`,
        });
        return;
      }
      res.json({
        ok: true,
        year,
        month,
        period,
        count: rates.length,
        rates,
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'La consulta mensual de tipo de cambio SUNAT excedió el tiempo límite (12s).'
          : 'No se pudo obtener el tipo de cambio mensual desde SUNAT.';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  // Compute server-verified SHA-256 constancia for TXT export
  app.post('/api/export/constancia', requireAuth, (req, res) => {
    const parsed = checksumSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Parámetros inválidos para generar constancia.' });
      return;
    }
    const baseName = parsed.data.fileName.replace(/\.TXT$/i, '');
    if (!/^LE[0-9]{11}[0-9]{4}[0-9]{2}00[0-9]{6}[0-9]{2}[0-2][0-1][1-2]1$/.test(baseName)) {
      res.status(400).json({ error: 'Nombre de archivo no cumple la nomenclatura SUNAT de 33 caracteres.' });
      return;
    }
    const buffer =
      parsed.data.encoding === 'ASCII'
        ? Buffer.from(parsed.data.content.replace(/[^\x00-\x7F]/g, ''), 'ascii')
        : Buffer.from(parsed.data.content, 'utf8');
    const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
    res.json({
      fileName: `${baseName}.TXT`,
      byteSize: buffer.length,
      encoding: parsed.data.encoding,
      checksum,
      generatedAt: new Date().toISOString(),
    });
  });

  // Mount Vite middleware in dev, static dist in prod
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`LibrosPE server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
