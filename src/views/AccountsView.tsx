import React, { useMemo, useState } from 'react';
import { BookOpen, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Account, Taxpayer } from '../types';
import {
  createAccount,
  deleteAccount,
  loadStarterPcge,
  updateAccount,
} from '../lib/firestoreRepo';
import { BookImportToolbar } from '../components/BookImportToolbar';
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

export function AccountsView({
  taxpayer,
  accounts,
  onRefresh,
}: {
  taxpayer: Taxpayer;
  accounts: Account[];
  onRefresh: () => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState<Account['accountType']>('ACTIVO');
  const [acceptsMovement, setAcceptsMovement] = useState(true);
  const [destDebitAccount, setDestDebitAccount] = useState('');
  const [destCreditAccount, setDestCreditAccount] = useState('');
  const [destDebitAccount2, setDestDebitAccount2] = useState('');
  const [destPercent1, setDestPercent1] = useState('100');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accounts
      .filter(
        (a) =>
          !q ||
          a.code.includes(q) ||
          a.name.toLowerCase().includes(q) ||
          (a.destDebitAccount || '').includes(q) ||
          (a.destCreditAccount || '').includes(q)
      )
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [accounts, query]);

  function resetForm() {
    setEditingId(null);
    setCode('');
    setName('');
    setAccountType('ACTIVO');
    setAcceptsMovement(true);
    setDestDebitAccount('');
    setDestCreditAccount('');
    setDestDebitAccount2('');
    setDestPercent1('100');
    setShowForm(false);
  }

  function startEdit(acc: Account) {
    setError('');
    setNotice('');
    setEditingId(acc.id);
    setCode(acc.code);
    setName(acc.name);
    setAccountType(acc.accountType);
    setAcceptsMovement(acc.acceptsMovement);
    setDestDebitAccount(acc.destDebitAccount || '');
    setDestCreditAccount(acc.destCreditAccount || '');
    setDestDebitAccount2(acc.destDebitAccount2 || '');
    setDestPercent1(
      typeof acc.destPercent1 === 'number' ? String(acc.destPercent1) : acc.destDebitAccount2 ? '50' : '100'
    );
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    const cleanCode = code.trim();
    if (!/^[0-9]{2,12}$/.test(cleanCode)) {
      setError('El código contable debe tener entre 2 y 12 dígitos numéricos.');
      return;
    }
    if (!editingId && accounts.some((a) => a.code === cleanCode)) {
      setError(`La cuenta ${cleanCode} ya existe en el plan de este RUC.`);
      return;
    }

    const d1 = destDebitAccount.replace(/\D/g, '').slice(0, 12);
    const c1 = destCreditAccount.replace(/\D/g, '').slice(0, 12);
    const d2 = destDebitAccount2.replace(/\D/g, '').slice(0, 12);

    if ((d1 && !c1) || (!d1 && c1)) {
      setError('Para configurar un amarre (destino), completa tanto la cuenta destino Debe como la cuenta Haber.');
      return;
    }
    if (d1 && !/^[0-9]{2,12}$/.test(d1)) {
      setError('La cuenta destino Debe debe tener entre 2 y 12 dígitos.');
      return;
    }
    if (c1 && !/^[0-9]{2,12}$/.test(c1)) {
      setError('La cuenta destino Haber debe tener entre 2 y 12 dígitos.');
      return;
    }
    if (d2 && !/^[0-9]{2,12}$/.test(d2)) {
      setError('La segunda cuenta destino Debe debe tener entre 2 y 12 dígitos.');
      return;
    }

    let p1: number | undefined;
    let p2: number | undefined;
    if (d1 && d2) {
      const parsed = Number(destPercent1);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= 100) {
        setError('Cuando defines 2 cuentas destino, el % principal debe estar entre 1 y 99.');
        return;
      }
      p1 = Number(parsed.toFixed(2));
      p2 = Number((100 - p1).toFixed(2));
    } else if (d1) {
      p1 = 100;
    }

    setBusy(true);
    try {
      const destFields = d1 && c1
        ? {
            destDebitAccount: d1,
            destCreditAccount: c1,
            destDebitAccount2: d2 || undefined,
            destPercent1: p1,
            destPercent2: p2,
          }
        : {
            destDebitAccount: undefined,
            destCreditAccount: undefined,
            destDebitAccount2: undefined,
            destPercent1: undefined,
            destPercent2: undefined,
          };

      if (editingId) {
        await updateAccount(taxpayer.id, editingId, {
          name: name.trim().slice(0, 160),
          accountType,
          acceptsMovement,
          ...destFields,
        });
        setNotice(`Cuenta ${cleanCode} actualizada correctamente.`);
      } else {
        await createAccount(taxpayer.id, {
          code: cleanCode,
          name: name.trim().slice(0, 160),
          element: cleanCode.slice(0, 1),
          accountType,
          acceptsMovement,
          ...(d1 && c1
            ? {
                destDebitAccount: d1,
                destCreditAccount: c1,
                ...(d2 ? { destDebitAccount2: d2, destPercent1: p1, destPercent2: p2 } : { destPercent1: 100 }),
              }
            : {}),
        });
        setNotice(`Cuenta contable ${cleanCode} agregada.`);
      }
      await onRefresh();
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadStarter() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const added = await loadStarterPcge(taxpayer.id);
      await onRefresh();
      setNotice(
        added > 0
          ? `Se cargaron ${added} cuentas base del PCGE 2019 (con amarres automáticos) para RUC ${taxpayer.ruc}.`
          : 'El plan base del PCGE ya se encuentra cargado para este RUC.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el PCGE base.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportRows(rows: Array<Record<string, string>>) {
    const existing = new Set(accounts.map((a) => a.code));
    let imported = 0;
    let skipped = 0;
    const allowedTypes = new Set(['ACTIVO', 'PASIVO', 'PATRIMONIO', 'GASTO', 'INGRESO', 'ORDEN']);
    for (const r of rows) {
      const c = (r.codigo_cuenta || '').replace(/\D/g, '').slice(0, 12);
      const n = (r.denominacion || '').trim();
      const rawType = (r.tipo_cuenta || 'ACTIVO').toUpperCase();
      if (!/^[0-9]{2,12}$/.test(c) || !n || existing.has(c)) {
        skipped++;
        continue;
      }
      const mov = (r.permite_movimiento || 'SI').toUpperCase() !== 'NO';
      await createAccount(taxpayer.id, {
        code: c,
        name: n.slice(0, 160),
        element: c.slice(0, 1),
        accountType: (allowedTypes.has(rawType) ? rawType : 'ACTIVO') as Account['accountType'],
        acceptsMovement: mov,
      });
      existing.add(c);
      imported++;
    }
    await onRefresh();
    return { imported, skipped };
  }

  function formatAmarre(acc: Account): string {
    if (!acc.destDebitAccount || !acc.destCreditAccount) return '—';
    if (acc.destDebitAccount2 && typeof acc.destPercent1 === 'number' && acc.destPercent1 < 100) {
      const p2 = acc.destPercent2 ?? Number((100 - acc.destPercent1).toFixed(2));
      return `${acc.destDebitAccount} (${acc.destPercent1}%) / ${acc.destDebitAccount2} (${p2}%) → ${acc.destCreditAccount}`;
    }
    return `${acc.destDebitAccount} → ${acc.destCreditAccount}`;
  }

  return (
    <div>
      <PageHeader
        title="Plan Contable (PCGE) y Amarres"
        description={`Catálogo aislado y destinos automáticos para ${taxpayer.businessName} · RUC ${taxpayer.ruc}.`}
        actions={
          <>
            <button type="button" onClick={handleLoadStarter} disabled={busy} className={btnSecondary}>
              <BookOpen className="w-4 h-4" />
              Cargar PCGE base
            </button>
            <button
              type="button"
              onClick={() => {
                if (showForm && !editingId) {
                  resetForm();
                } else {
                  resetForm();
                  setShowForm(true);
                }
              }}
              className={btnPrimary}
            >
              <Plus className="w-4 h-4" />
              Nueva cuenta
            </button>
          </>
        }
      />

      <div className="mb-5">
        <BookImportToolbar bookId="accounts" onImportRows={handleImportRows} />
      </div>

      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}
      {notice && <div className="mb-4"><StatusNotice tone="success">{notice}</StatusNotice></div>}

      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-5">
          <div className="text-sm font-semibold text-[#0F172A]">
            {editingId ? `Editar cuenta ${code}` : 'Nueva cuenta PCGE'}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Código PCGE" required>
              <input
                className={`${inputClass} font-mono tabular-nums`}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 12))}
                placeholder="63111"
                disabled={Boolean(editingId)}
                required
              />
            </Field>
            <Field label="Denominación" required>
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Transporte de carga"
                required
              />
            </Field>
            <Field label="Naturaleza">
              <select
                className={inputClass}
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as Account['accountType'])}
              >
                <option value="ACTIVO">Activo</option>
                <option value="PASIVO">Pasivo</option>
                <option value="PATRIMONIO">Patrimonio</option>
                <option value="GASTO">Gasto</option>
                <option value="INGRESO">Ingreso</option>
                <option value="ORDEN">Orden</option>
              </select>
            </Field>
          </div>

          <div className="pt-3 border-t border-[#E2E6EC] space-y-3">
            <div>
              <div className="text-xs font-semibold text-[#334155]">Amarres automáticos / Destinos PCGE (opcional)</div>
              <p className="text-xs text-[#64748B] mt-0.5">
                Ejemplo compras: 20111 → 6111. Ejemplo gastos: 941 (60%) / 951 (40%) → 791.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Field label="Destino Debe 1">
                <input
                  className={`${inputClass} font-mono`}
                  value={destDebitAccount}
                  onChange={(e) => setDestDebitAccount(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="941 o 20111"
                />
              </Field>
              <Field label="Destino Haber">
                <input
                  className={`${inputClass} font-mono`}
                  value={destCreditAccount}
                  onChange={(e) => setDestCreditAccount(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="791 o 6111"
                />
              </Field>
              <Field label="Destino Debe 2 (split)">
                <input
                  className={`${inputClass} font-mono`}
                  value={destDebitAccount2}
                  onChange={(e) => setDestDebitAccount2(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="951 (opcional)"
                />
              </Field>
              <Field label="% Destino 1">
                <input
                  type="number"
                  min="1"
                  max="99"
                  step="0.01"
                  disabled={!destDebitAccount2}
                  className={`${inputClass} font-mono tabular-nums`}
                  value={destDebitAccount2 ? destPercent1 : '100'}
                  onChange={(e) => setDestPercent1(e.target.value)}
                />
              </Field>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-[#334155]">
            <input
              type="checkbox"
              checked={acceptsMovement}
              onChange={(e) => setAcceptsMovement(e.target.checked)}
            />
            Permite movimientos (cuenta analítica / divisionaria)
          </label>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>
              {editingId ? 'Guardar cambios' : 'Guardar cuenta'}
            </button>
            <button type="button" onClick={resetForm} className={btnSecondary}>Cancelar</button>
          </div>
        </form>
      )}

      {accounts.length > 0 && (
        <div className="mb-4 relative max-w-sm">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-2.5" />
          <input
            className={`${inputClass} pl-9`}
            placeholder="Buscar por código, nombre o destino..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          title="Sin cuentas en el plan contable"
          description="Carga las cuentas base del PCGE 2019 con amarres preconfigurados o registra cuentas personalizadas para este RUC."
          action={
            <button type="button" onClick={handleLoadStarter} disabled={busy} className={btnPrimary}>
              Cargar PCGE base
            </button>
          }
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-4">Código</th>
                <th className="py-3 px-4">Denominación</th>
                <th className="py-3 px-4">Tipo</th>
                <th className="py-3 px-4">Mov.</th>
                <th className="py-3 px-4">Destino (Amarre)</th>
                <th className="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {filtered.map((acc) => (
                <tr key={acc.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-4 font-mono tabular-nums font-medium text-[#0F172A]">{acc.code}</td>
                  <td className="py-2.5 px-4 text-[#0F172A]">{acc.name}</td>
                  <td className="py-2.5 px-4 text-[#334155] text-xs">{acc.accountType}</td>
                  <td className="py-2.5 px-4 text-[#64748B] text-xs">{acc.acceptsMovement ? 'Sí' : 'Título'}</td>
                  <td className="py-2.5 px-4 font-mono text-xs text-[#475569] whitespace-nowrap">
                    {formatAmarre(acc)}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => startEdit(acc)}
                      className="p-1.5 rounded text-[#64748B] hover:text-[#144587] hover:bg-[#EAEFF6] cursor-pointer mr-1"
                      aria-label="Editar cuenta y amarre"
                      title="Editar cuenta / amarre"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteAccount(taxpayer.id, acc.id);
                        await onRefresh();
                      }}
                      className={btnDangerGhost}
                      aria-label="Eliminar cuenta"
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
  );
}
