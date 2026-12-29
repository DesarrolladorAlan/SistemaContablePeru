import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Account,
  CashBankMovement,
  CostCenter,
  EntryTemplate,
  ExchangeRate,
  ExportLog,
  InventoryItem,
  InventoryMovement,
  JournalEntry,
  LockedPeriod,
  NonResidentPurchase,
  PurchaseDoc,
  SaleDoc,
  SscoEntry,
  SunatLog,
  SunatProposalItem,
  Taxpayer,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  PCGE_STARTER_TEMPLATE,
  STARTER_COST_CENTERS,
  STARTER_ENTRY_TEMPLATES,
} from './sunatCatalogs';

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Debes iniciar sesión con tu cuenta de Google.');
  }
  return uid;
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

// ---- Taxpayers (Multi-RUC) ----
export async function listTaxpayers(): Promise<Taxpayer[]> {
  const uid = requireUid();
  const path = 'taxpayers';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Taxpayer, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createTaxpayer(
  data: Omit<Taxpayer, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<Taxpayer> {
  const uid = requireUid();
  const id = `ruc-${data.ruc}-${Date.now().toString(36)}`;
  const path = `taxpayers/${id}`;
  const payload = {
    ...data,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'taxpayers', id), payload);
    return { id, ...data, ownerId: uid };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTaxpayer(
  taxpayerId: string,
  patch: Partial<
    Pick<
      Taxpayer,
      | 'businessName'
      | 'taxRegime'
      | 'rmtAnnualUitBracket'
      | 'sireEnabled'
      | 'sireStartDate'
      | 'journalFormat'
      | 'currency'
      | 'solConfigured'
      | 'solUserEnc'
      | 'solPassEnc'
      | 'solSecUserEnc'
      | 'solSecPassEnc'
      | 'solActiveMode'
      | 'sunatAppName'
      | 'clientIdEnc'
      | 'clientSecretEnc'
    >
  >
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}`;
  try {
    await updateDoc(doc(db, 'taxpayers', taxpayerId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTaxpayer(taxpayerId: string): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}`;
  try {
    await deleteDoc(doc(db, 'taxpayers', taxpayerId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Generic subcollection helpers ----
async function listSub<T>(taxpayerId: string, subName: string, maxRows = 200): Promise<T[]> {
  const uid = requireUid();
  const path = `taxpayers/${taxpayerId}/${subName}`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function createSub<T extends object>(
  taxpayerId: string,
  subName: string,
  prefix: string,
  data: T
): Promise<string> {
  const uid = requireUid();
  const id = makeDocId(prefix);
  const path = `taxpayers/${taxpayerId}/${subName}/${id}`;
  try {
    await setDoc(doc(db, `taxpayers/${taxpayerId}/${subName}`, id), {
      ...data,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function deleteSub(taxpayerId: string, subName: string, docId: string): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/${subName}/${docId}`;
  try {
    await deleteDoc(doc(db, `taxpayers/${taxpayerId}/${subName}`, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Accounts (PCGE) ----
export const listAccounts = (tid: string) => listSub<Account>(tid, 'accounts', 200);
export const createAccount = (
  tid: string,
  data: Omit<Account, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'accounts', 'acc', data);
export const deleteAccount = (tid: string, id: string) => deleteSub(tid, 'accounts', id);

export async function updateAccount(
  taxpayerId: string,
  accountId: string,
  patch: Partial<Omit<Account, 'id' | 'ownerId' | 'createdAt'>>
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/accounts/${accountId}`;
  const cleanPatch = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  );
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/accounts`, accountId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function loadStarterPcge(taxpayerId: string): Promise<number> {
  const uid = requireUid();
  const existing = await listAccounts(taxpayerId);
  const existingCodes = new Set(existing.map((a) => a.code));
  const missing = PCGE_STARTER_TEMPLATE.filter((t) => !existingCodes.has(t.code));
  if (missing.length === 0) return 0;

  const batch = writeBatch(db);
  for (const item of missing) {
    const id = `pcge-${item.code}`;
    batch.set(doc(db, `taxpayers/${taxpayerId}/accounts`, id), {
      ...item,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return missing.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/accounts`);
  }
}

async function createSubBatch<T extends object>(
  taxpayerId: string,
  subName: string,
  prefix: string,
  rows: T[]
): Promise<number> {
  const uid = requireUid();
  if (rows.length === 0) return 0;
  const CHUNK = 400;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (let j = 0; j < slice.length; j++) {
      const clean = Object.fromEntries(
        Object.entries(slice[j] as Record<string, unknown>).filter(([, v]) => v !== undefined)
      );
      const id = `${prefix}-${Date.now()}-${i + j}-${Math.random().toString(36).slice(2, 6)}`;
      batch.set(doc(db, `taxpayers/${taxpayerId}/${subName}`, id), {
        ...clean,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/${subName}`);
    }
  }
  return rows.length;
}

// ---- Sales (RVIE / 140100) ----
export const listSales = (tid: string) => listSub<SaleDoc>(tid, 'sales', 1000);
export const createSale = (tid: string, data: Omit<SaleDoc, 'id' | 'ownerId' | 'createdAt'>) =>
  createSub(tid, 'sales', 'vta', data);
export const createSalesBatch = (
  tid: string,
  rows: Array<Omit<SaleDoc, 'id' | 'ownerId' | 'createdAt'>>
) => createSubBatch(tid, 'sales', 'vta', rows);
export const deleteSale = (tid: string, id: string) => deleteSub(tid, 'sales', id);

export async function updateSale(
  taxpayerId: string,
  saleId: string,
  patch: Partial<Omit<SaleDoc, 'id' | 'ownerId' | 'createdAt'>>
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/sales/${saleId}`;
  const cleanPatch = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  );
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/sales`, saleId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---- Purchases (RCE / 080100) ----
export const listPurchases = (tid: string) => listSub<PurchaseDoc>(tid, 'purchases', 1000);
export const createPurchase = (
  tid: string,
  data: Omit<PurchaseDoc, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'purchases', 'cmp', data);
export const createPurchasesBatch = (
  tid: string,
  rows: Array<Omit<PurchaseDoc, 'id' | 'ownerId' | 'createdAt'>>
) => createSubBatch(tid, 'purchases', 'cmp', rows);
export const deletePurchase = (tid: string, id: string) => deleteSub(tid, 'purchases', id);

export async function updatePurchase(
  taxpayerId: string,
  purchaseId: string,
  patch: Partial<Omit<PurchaseDoc, 'id' | 'ownerId' | 'createdAt'>>
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/purchases/${purchaseId}`;
  const cleanPatch = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  );
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/purchases`, purchaseId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePurchaseRceInclusion(
  taxpayerId: string,
  purchaseId: string,
  includedInRce: boolean
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/purchases/${purchaseId}`;
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/purchases`, purchaseId), { includedInRce });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---- Non-resident Purchases (Anexo 9) ----
export const listNonResident = (tid: string) =>
  listSub<NonResidentPurchase>(tid, 'nonResidentPurchases', 200);
export const createNonResident = (
  tid: string,
  data: Omit<NonResidentPurchase, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'nonResidentPurchases', 'nd', data);
export const deleteNonResident = (tid: string, id: string) =>
  deleteSub(tid, 'nonResidentPurchases', id);

// ---- Journal Entries (050100 / 050200) ----
export const listJournalEntries = (tid: string) =>
  listSub<JournalEntry>(tid, 'journalEntries', 300);
export const createJournalEntry = (
  tid: string,
  data: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'journalEntries', 'asi', data);
export const deleteJournalEntry = (tid: string, id: string) =>
  deleteSub(tid, 'journalEntries', id);

/**
 * Idempotent upsert of derived journal entries using deterministic document IDs.
 * Re-running derivation for the same RUC + period updates existing derived lines instead of duplicating.
 */
export async function upsertDerivedJournalEntries(
  taxpayerId: string,
  entries: Array<{ id: string; data: Omit<JournalEntry, 'id' | 'ownerId' | 'createdAt'> }>,
  existingIds: Set<string>
): Promise<{ created: number; updated: number }> {
  const uid = requireUid();
  if (entries.length === 0) return { created: 0, updated: 0 };
  let created = 0;
  let updated = 0;

  // Chunk into batches of 400 (Firestore limit is 500 writes/batch)
  for (let i = 0; i < entries.length; i += 400) {
    const chunk = entries.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = doc(db, `taxpayers/${taxpayerId}/journalEntries`, item.id);
      const cleanData = Object.fromEntries(
        Object.entries(item.data).filter(([, v]) => v !== undefined)
      );
      if (existingIds.has(item.id)) {
        batch.update(ref, cleanData);
        updated += 1;
      } else {
        batch.set(ref, {
          ...cleanData,
          ownerId: uid,
          createdAt: serverTimestamp(),
        });
        created += 1;
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/journalEntries`);
    }
  }
  return { created, updated };
}

// ---- Cash & Bank Movements (010100 / 010200) ----
export const listCashBank = (tid: string) =>
  listSub<CashBankMovement>(tid, 'cashBankMovements', 250);
export const createCashBank = (
  tid: string,
  data: Omit<CashBankMovement, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'cashBankMovements', 'cb', data);
export const deleteCashBank = (tid: string, id: string) =>
  deleteSub(tid, 'cashBankMovements', id);

export async function updateCashBankReconciliation(
  taxpayerId: string,
  movementId: string,
  reconciled: boolean
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/cashBankMovements/${movementId}`;
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/cashBankMovements`, movementId), {
      reconciled,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Idempotent upsert of derived cash & bank movements using deterministic document IDs.
 */
export async function upsertDerivedCashBankMovements(
  taxpayerId: string,
  movements: Array<{ id: string; data: Omit<CashBankMovement, 'id' | 'ownerId' | 'createdAt'> }>,
  existingIds: Set<string>
): Promise<{ created: number; updated: number }> {
  const uid = requireUid();
  if (movements.length === 0) return { created: 0, updated: 0 };
  let created = 0;
  let updated = 0;

  for (let i = 0; i < movements.length; i += 400) {
    const chunk = movements.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = doc(db, `taxpayers/${taxpayerId}/cashBankMovements`, item.id);
      const cleanData = Object.fromEntries(
        Object.entries(item.data).filter(([, v]) => v !== undefined)
      );
      if (existingIds.has(item.id)) {
        batch.update(ref, cleanData);
        updated += 1;
      } else {
        batch.set(ref, {
          ...cleanData,
          ownerId: uid,
          createdAt: serverTimestamp(),
        });
        created += 1;
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/cashBankMovements`);
    }
  }
  return { created, updated };
}

// ---- SUNAT Proposal Items ----
export const listSunatProposals = (tid: string) =>
  listSub<SunatProposalItem>(tid, 'sunatProposals', 250);
export const createSunatProposal = (
  tid: string,
  data: Omit<SunatProposalItem, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'sunatProposals', 'prop', data);
export const deleteSunatProposal = (tid: string, id: string) =>
  deleteSub(tid, 'sunatProposals', id);

export async function updateProposalDecision(
  taxpayerId: string,
  proposalId: string,
  decision: 'INCLUIR' | 'EXCLUIR' | 'PENDIENTE'
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/sunatProposals/${proposalId}`;
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/sunatProposals`, proposalId), { decision });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---- SUNAT Logs ----
export const listSunatLogs = (tid: string) => listSub<SunatLog>(tid, 'sunatLogs', 100);
export const createSunatLog = (
  tid: string,
  data: Omit<SunatLog, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'sunatLogs', 'slog', data);

// ---- Export Constancias ----
export const listExportLogs = (tid: string) => listSub<ExportLog>(tid, 'exportLogs', 100);
export const createExportLog = (
  tid: string,
  data: Omit<ExportLog, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'exportLogs', 'exp', data);

// ---- SSCO Registry (El Peruano / DL 1532) ----
export async function listSscoEntries(): Promise<SscoEntry[]> {
  const uid = requireUid();
  const path = 'sscoEntries';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(5000));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SscoEntry, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSscoEntry(
  data: Omit<SscoEntry, 'id' | 'ownerId' | 'createdAt'>
): Promise<string> {
  const uid = requireUid();
  const id = `ssco-${uid.slice(0, 12)}-${data.ruc}`;
  const path = `sscoEntries/${id}`;
  try {
    await setDoc(doc(db, 'sscoEntries', id), {
      ...data,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

/**
 * Chunked idempotent batch upsert for the official SUNAT SSCO registry or Excel imports.
 * Uses owner-scoped deterministic document IDs to avoid duplicates and cross-user collisions.
 * Skips unchanged records to minimize Firestore write quota usage.
 */
export async function upsertSscoEntries(
  incoming: Array<{
    ruc: string;
    businessName: string;
    resolutionNumber: string;
    publicationDate: string;
    actionPolicy: SscoEntry['actionPolicy'];
    source?: string;
  }>,
  existingEntries: SscoEntry[]
): Promise<{ created: number; updated: number; unchanged: number }> {
  const uid = requireUid();
  if (incoming.length === 0) return { created: 0, updated: 0, unchanged: 0 };

  const existingByRuc = new Map<string, SscoEntry>();
  for (const e of existingEntries) {
    existingByRuc.set(e.ruc, e);
  }

  const deduped = new Map<string, (typeof incoming)[number]>();
  for (const row of incoming) {
    const cleanRuc = row.ruc.replace(/\D/g, '');
    if (!/^[0-9]{11}$/.test(cleanRuc)) continue;
    const cleanName = row.businessName.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (cleanName.length < 2) continue;
    const cleanRes = (row.resolutionNumber || 'Res. SUNAT El Peruano')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    const cleanDate =
      row.publicationDate && row.publicationDate.length === 10
        ? row.publicationDate
        : new Date().toISOString().slice(0, 10);
    const cleanSource = (row.source || 'SUNAT sujesincapacidadOperativa.xlsx').slice(0, 120);

    deduped.set(cleanRuc, {
      ruc: cleanRuc,
      businessName: cleanName,
      resolutionNumber: cleanRes.length >= 2 ? cleanRes : 'Res. SUNAT',
      publicationDate: cleanDate,
      actionPolicy: row.actionPolicy === 'ADVERTIR' ? 'ADVERTIR' : 'BLOQUEAR',
      source: cleanSource,
    });
  }

  type WriteOp =
    | { kind: 'create'; id: string; data: Omit<SscoEntry, 'id' | 'ownerId' | 'createdAt'> }
    | { kind: 'update'; id: string; data: Omit<SscoEntry, 'id' | 'ownerId' | 'createdAt'> };

  const ops: WriteOp[] = [];
  let unchanged = 0;

  for (const item of deduped.values()) {
    const prev = existingByRuc.get(item.ruc);
    if (prev) {
      const isSame =
        prev.businessName === item.businessName &&
        prev.resolutionNumber === item.resolutionNumber &&
        prev.publicationDate === item.publicationDate &&
        prev.actionPolicy === item.actionPolicy &&
        (prev.source || '') === (item.source || '');
      if (isSame) {
        unchanged++;
        continue;
      }
      ops.push({ kind: 'update', id: prev.id, data: item });
    } else {
      ops.push({ kind: 'create', id: `ssco-${uid.slice(0, 12)}-${item.ruc}`, data: item });
    }
  }

  let created = 0;
  let updated = 0;
  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, 'sscoEntries', op.id);
      if (op.kind === 'update') {
        batch.update(ref, {
          businessName: op.data.businessName,
          resolutionNumber: op.data.resolutionNumber,
          publicationDate: op.data.publicationDate,
          actionPolicy: op.data.actionPolicy,
          source: op.data.source || 'SUNAT sujesincapacidadOperativa.xlsx',
        });
        updated++;
      } else {
        batch.set(ref, {
          ...op.data,
          ownerId: uid,
          createdAt: serverTimestamp(),
        });
        created++;
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'sscoEntries');
    }
  }

  return { created, updated, unchanged };
}

export async function deleteSscoEntry(entryId: string): Promise<void> {
  requireUid();
  const path = `sscoEntries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'sscoEntries', entryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Cost Centers (per RUC) ----
export const listCostCenters = (tid: string) => listSub<CostCenter>(tid, 'costCenters', 100);
export const createCostCenter = (
  tid: string,
  data: Omit<CostCenter, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'costCenters', 'cc', data);
export const deleteCostCenter = (tid: string, id: string) =>
  deleteSub(tid, 'costCenters', id);

export async function updateCostCenter(
  taxpayerId: string,
  ccId: string,
  patch: Partial<Pick<CostCenter, 'code' | 'name' | 'active'>>
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/costCenters/${ccId}`;
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/costCenters`, ccId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function loadStarterCostCenters(taxpayerId: string): Promise<number> {
  const uid = requireUid();
  const existing = await listCostCenters(taxpayerId);
  const existingCodes = new Set(existing.map((c) => c.code.toUpperCase()));
  const missing = STARTER_COST_CENTERS.filter((t) => !existingCodes.has(t.code.toUpperCase()));
  if (missing.length === 0) return 0;
  const batch = writeBatch(db);
  for (const item of missing) {
    batch.set(doc(db, `taxpayers/${taxpayerId}/costCenters`, `cc-${item.code}`), {
      ...item,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return missing.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/costCenters`);
  }
}

// ---- Entry Templates ("Mago" SISCONT, per RUC) ----
export const listEntryTemplates = (tid: string) =>
  listSub<EntryTemplate>(tid, 'entryTemplates', 100);
export const createEntryTemplate = (
  tid: string,
  data: Omit<EntryTemplate, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'entryTemplates', 'tpl', data);
export const deleteEntryTemplate = (tid: string, id: string) =>
  deleteSub(tid, 'entryTemplates', id);

export async function loadStarterEntryTemplates(taxpayerId: string): Promise<number> {
  const uid = requireUid();
  const existing = await listEntryTemplates(taxpayerId);
  const existingNames = new Set(existing.map((t) => t.name.toLowerCase()));
  const missing = STARTER_ENTRY_TEMPLATES.filter((t) => !existingNames.has(t.name.toLowerCase()));
  if (missing.length === 0) return 0;
  const batch = writeBatch(db);
  missing.forEach((item, idx) => {
    const clean = Object.fromEntries(
      Object.entries(item).filter(([, v]) => v !== undefined && v !== '')
    );
    const id = `tpl-base-${idx + 1}`;
    batch.set(doc(db, `taxpayers/${taxpayerId}/entryTemplates`, id), {
      ...clean,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
  });
  try {
    await batch.commit();
    return missing.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/entryTemplates`);
  }
}

// ---- Locked Periods (per RUC) ----
export const listLockedPeriods = (tid: string) =>
  listSub<LockedPeriod>(tid, 'lockedPeriods', 120);

export async function setPeriodLock(
  taxpayerId: string,
  period: string,
  locked: boolean,
  existingIds: Set<string>,
  note?: string
): Promise<void> {
  const uid = requireUid();
  const id = period;
  const path = `taxpayers/${taxpayerId}/lockedPeriods/${id}`;
  const ref = doc(db, `taxpayers/${taxpayerId}/lockedPeriods`, id);
  try {
    if (existingIds.has(id)) {
      await updateDoc(ref, {
        locked,
        note: (note || '').slice(0, 160),
        lockedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        period,
        locked,
        note: (note || '').slice(0, 160),
        lockedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ---- SUNAT Daily Exchange Rates (top-level per owner) ----
export async function listExchangeRates(): Promise<ExchangeRate[]> {
  const uid = requireUid();
  const path = 'exchangeRates';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ExchangeRate, 'id'>) }))
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertExchangeRate(input: {
  date: string;
  buyRate: number;
  sellRate: number;
  source: string;
  alreadyExists?: boolean;
}): Promise<string> {
  const uid = requireUid();
  const date = input.date.trim();
  const buyRate = Number(input.buyRate);
  const sellRate = Number(input.sellRate);
  const source = (input.source || 'SUNAT').trim().slice(0, 60) || 'SUNAT';

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Fecha de tipo de cambio inválida (use YYYY-MM-DD).');
  }
  if (!Number.isFinite(buyRate) || buyRate <= 0 || buyRate >= 100) {
    throw new Error('Tipo de cambio compra inválido (debe ser mayor a 0 y menor a 100).');
  }
  if (!Number.isFinite(sellRate) || sellRate <= 0 || sellRate >= 100) {
    throw new Error('Tipo de cambio venta inválido (debe ser mayor a 0 y menor a 100).');
  }

  const id = `tc-${uid.slice(0, 12)}-${date}`;
  const path = `exchangeRates/${id}`;
  const ref = doc(db, 'exchangeRates', id);
  const updatePayload = { buyRate, sellRate, source };

  try {
    if (input.alreadyExists) {
      await updateDoc(ref, updatePayload);
      return id;
    }
    try {
      await setDoc(ref, {
        ownerId: uid,
        date,
        ...updatePayload,
        createdAt: serverTimestamp(),
      });
      return id;
    } catch (createErr) {
      const code = (createErr as { code?: string })?.code;
      if (code === 'permission-denied') {
        await updateDoc(ref, updatePayload);
        return id;
      }
      throw createErr;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertExchangeRatesBatch(
  rows: Array<{ date: string; buyRate: number; sellRate: number; source: string }>,
  existingDates: Set<string>,
  existingRates?: Map<string, { buyRate: number; sellRate: number; source: string }>
): Promise<{ created: number; updated: number; skipped: number }> {
  const uid = requireUid();
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const deduped = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue;
    const buyRate = Number(r.buyRate);
    const sellRate = Number(r.sellRate);
    if (!(Number.isFinite(buyRate) && buyRate > 0 && buyRate < 100 && Number.isFinite(sellRate) && sellRate > 0 && sellRate < 100)) {
      continue;
    }
    const source = (r.source || 'Excel').trim().slice(0, 60) || 'Excel';
    deduped.set(r.date, { date: r.date, buyRate, sellRate, source });
  }

  const ops: Array<{ type: 'create' | 'update'; item: (typeof rows)[number] }> = [];
  for (const item of deduped.values()) {
    const prev = existingRates?.get(item.date);
    if (prev && Math.abs(prev.buyRate - item.buyRate) < 1e-6 && Math.abs(prev.sellRate - item.sellRate) < 1e-6 && prev.source === item.source) {
      skipped += 1;
      continue;
    }
    if (existingDates.has(item.date)) {
      ops.push({ type: 'update', item });
    } else {
      ops.push({ type: 'create', item });
    }
  }

  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const id = `tc-${uid.slice(0, 12)}-${op.item.date}`;
      const ref = doc(db, 'exchangeRates', id);
      if (op.type === 'update') {
        batch.update(ref, {
          buyRate: op.item.buyRate,
          sellRate: op.item.sellRate,
          source: op.item.source,
        });
        updated += 1;
      } else {
        batch.set(ref, {
          ownerId: uid,
          date: op.item.date,
          buyRate: op.item.buyRate,
          sellRate: op.item.sellRate,
          source: op.item.source,
          createdAt: serverTimestamp(),
        });
        created += 1;
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'exchangeRates');
    }
  }
  return { created, updated, skipped };
}

export async function deleteExchangeRate(rateId: string): Promise<void> {
  requireUid();
  const path = `exchangeRates/${rateId}`;
  try {
    await deleteDoc(doc(db, 'exchangeRates', rateId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Inventory Items & Kardex Movements (RMT) ----
export const listInventoryItems = (tid: string) =>
  listSub<InventoryItem>(tid, 'inventoryItems', 1000);

export const createInventoryItem = (
  tid: string,
  data: Omit<InventoryItem, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'inventoryItems', 'inv', data);

export async function updateInventoryItem(
  taxpayerId: string,
  itemId: string,
  patch: Partial<Omit<InventoryItem, 'id' | 'ownerId' | 'createdAt'>>
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/inventoryItems/${itemId}`;
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/inventoryItems`, itemId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export const deleteInventoryItem = (tid: string, id: string) =>
  deleteSub(tid, 'inventoryItems', id);

export async function upsertInventoryItemsBatch(
  taxpayerId: string,
  rows: Array<Omit<InventoryItem, 'id' | 'ownerId' | 'createdAt'>>,
  existingItems: InventoryItem[]
): Promise<{ created: number; updated: number }> {
  const uid = requireUid();
  const byCode = new Map<string, InventoryItem>();
  for (const it of existingItems) byCode.set(it.code.toUpperCase(), it);

  let created = 0;
  let updated = 0;
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const prev = byCode.get(row.code.toUpperCase());
      if (prev) {
        batch.update(doc(db, `taxpayers/${taxpayerId}/inventoryItems`, prev.id), {
          code: row.code,
          description: row.description,
          existenceType: row.existenceType,
          unitCode: row.unitCode,
          accountCode: row.accountCode,
          catalogCode: row.catalogCode,
          valuationMethod: row.valuationMethod,
          openingQty: row.openingQty,
          openingUnitCost: row.openingUnitCost,
          active: row.active,
        });
        updated += 1;
      } else {
        const id = makeDocId('inv');
        batch.set(doc(db, `taxpayers/${taxpayerId}/inventoryItems`, id), {
          ...row,
          ownerId: uid,
          createdAt: serverTimestamp(),
        });
        created += 1;
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/inventoryItems`);
    }
  }
  return { created, updated };
}

export const listInventoryMovements = (tid: string) =>
  listSub<InventoryMovement>(tid, 'inventoryMovements', 2000);

export const createInventoryMovement = (
  tid: string,
  data: Omit<InventoryMovement, 'id' | 'ownerId' | 'createdAt'>
) => createSub(tid, 'inventoryMovements', 'kdx', data);

export async function updateInventoryMovement(
  taxpayerId: string,
  movId: string,
  patch: Partial<Omit<InventoryMovement, 'id' | 'ownerId' | 'createdAt'>>
): Promise<void> {
  requireUid();
  const path = `taxpayers/${taxpayerId}/inventoryMovements/${movId}`;
  try {
    await updateDoc(doc(db, `taxpayers/${taxpayerId}/inventoryMovements`, movId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export const deleteInventoryMovement = (tid: string, id: string) =>
  deleteSub(tid, 'inventoryMovements', id);

export async function createInventoryMovementsBatch(
  taxpayerId: string,
  rows: Array<Omit<InventoryMovement, 'id' | 'ownerId' | 'createdAt'>>
): Promise<number> {
  const uid = requireUid();
  let created = 0;
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const clean = Object.fromEntries(
        Object.entries(row).filter(([, v]) => v !== undefined)
      );
      const id = makeDocId('kdx');
      batch.set(doc(db, `taxpayers/${taxpayerId}/inventoryMovements`, id), {
        ...clean,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
      created += 1;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `taxpayers/${taxpayerId}/inventoryMovements`);
    }
  }
  return created;
}


