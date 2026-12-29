import React, { useState } from 'react';
import { KeyRound, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { CurrencyCode, JournalFormat, TaxRegime, Taxpayer } from '../types';
import { encryptSolCredentials, hasSunatCredentials, lookupIdentityDocument } from '../lib/apiClient';
import { createTaxpayer, deleteTaxpayer, updateTaxpayer } from '../lib/firestoreRepo';
import { TAX_REGIMES } from '../lib/sunatCatalogs';
import { isValidRuc } from '../lib/validators';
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

export function TaxpayersView({
  taxpayers,
  activeTaxpayerId,
  onSelectTaxpayer,
  onRefresh,
}: {
  taxpayers: Taxpayer[];
  activeTaxpayerId: string;
  onSelectTaxpayer: (id: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editingSolFor, setEditingSolFor] = useState<Taxpayer | null>(null);
  const [ruc, setRuc] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [taxRegime, setTaxRegime] = useState<TaxRegime>('RG');
  const [sireEnabled, setSireEnabled] = useState(true);
  const [sireStartDate, setSireStartDate] = useState('2024-01-01');
  const [journalFormat, setJournalFormat] = useState<JournalFormat>('050100');
  const [currency, setCurrency] = useState<CurrencyCode>('PEN');

  // Credenciales SOL Principal, Secundario y API SUNAT (ID / CLAVE)
  const [sunatAppName, setSunatAppName] = useState('');
  const [solUser, setSolUser] = useState('');
  const [solPass, setSolPass] = useState('');
  const [solSecUser, setSolSecUser] = useState('');
  const [solSecPass, setSolSecPass] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');

  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function openSolEditor(tp: Taxpayer) {
    setError('');
    setNotice('');
    setEditingSolFor(tp);
    setSunatAppName(tp.sunatAppName || '');
    setSolUser('');
    setSolPass('');
    setSolSecUser('');
    setSolSecPass('');
    setClientId('');
    setClientSecret('');
  }

  async function handleLookupRuc() {
    setError('');
    setNotice('');
    if (!isValidRuc(ruc)) {
      setError('Ingresa un RUC válido de 11 dígitos antes de consultar.');
      return;
    }
    setLookupBusy(true);
    try {
      const res = await lookupIdentityDocument('ruc', ruc);
      if (!res.ok) {
        setError(res.error || 'No se pudo consultar el RUC.');
      } else {
        setBusinessName(res.displayName || businessName);
        setNotice(
          `SUNAT: ${res.displayName}${res.estado ? ` · ${res.estado}` : ''}${res.condicion ? ` · ${res.condicion}` : ''}`
        );
      }
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!isValidRuc(ruc)) {
      setError('El RUC ingresado no supera la validación Módulo 11 de SUNAT (11 dígitos iniciados en 10, 15, 17 o 20).');
      return;
    }
    if (taxpayers.some((t) => t.ruc === ruc.trim())) {
      setError('Ya existe un contribuyente registrado con ese RUC.');
      return;
    }
    setBusy(true);
    try {
      const created = await createTaxpayer({
        ruc: ruc.trim(),
        businessName: businessName.trim(),
        taxRegime,
        sireEnabled,
        sireStartDate: sireEnabled ? sireStartDate : '',
        journalFormat,
        currency,
        solConfigured: false,
      });
      await onRefresh();
      onSelectTaxpayer(created.id);
      setRuc('');
      setBusinessName('');
      setShowForm(false);
      setNotice(`Contribuyente RUC ${created.ruc} creado correctamente. Configura sus credenciales SOL y API SUNAT en la tabla.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar el contribuyente.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSol(e: React.FormEvent) {
    e.preventDefault();
    if (!editingSolFor) return;
    setError('');
    setNotice('');

    const payload: {
      solUser?: string;
      solPass?: string;
      solSecUser?: string;
      solSecPass?: string;
      clientId?: string;
      clientSecret?: string;
    } = {};
    if (solUser.trim()) payload.solUser = solUser.trim();
    if (solPass) payload.solPass = solPass;
    if (solSecUser.trim()) payload.solSecUser = solSecUser.trim();
    if (solSecPass) payload.solSecPass = solSecPass;
    if (clientId.trim()) payload.clientId = clientId.trim();
    if (clientSecret.trim()) payload.clientSecret = clientSecret.trim();

    const finalHasClientId = Boolean(payload.clientId || editingSolFor.clientIdEnc);
    const finalHasClientSecret = Boolean(payload.clientSecret || editingSolFor.clientSecretEnc);
    const finalHasPrimary =
      Boolean(payload.solUser || editingSolFor.solUserEnc) &&
      Boolean(payload.solPass || editingSolFor.solPassEnc);
    const finalHasSecondary =
      Boolean(payload.solSecUser || editingSolFor.solSecUserEnc) &&
      Boolean(payload.solSecPass || editingSolFor.solSecPassEnc);

    if (!finalHasPrimary) {
      setError('Debes registrar el Usuario y Clave SOL Principal. Las consultas SIRE usan únicamente la cuenta principal.');
      return;
    }
    if (!finalHasClientId || !finalHasClientSecret) {
      setError('Debes registrar el ID (Client ID) y la Clave (Client Secret) generados en Gestión Credenciales de API SUNAT.');
      return;
    }

    setBusy(true);
    try {
      const encrypted = Object.keys(payload).length > 0 ? await encryptSolCredentials(payload) : {};
      await updateTaxpayer(editingSolFor.id, {
        solConfigured: true,
        solActiveMode: 'PRINCIPAL',
        sunatAppName: sunatAppName.trim().slice(0, 60),
        ...encrypted,
      });
      await onRefresh();
      setNotice(
        `Credenciales cifradas (AES-256-GCM) para RUC ${editingSolFor.ruc}. Las consultas API SIRE usarán siempre el Usuario SOL Principal.`
      );
      setEditingSolFor(null);
      setSolUser('');
      setSolPass('');
      setSolSecUser('');
      setSolSecPass('');
      setClientId('');
      setClientSecret('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar las credenciales SOL y API SUNAT.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSire(tp: Taxpayer) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await updateTaxpayer(tp.id, {
        sireEnabled: !tp.sireEnabled,
        sireStartDate: !tp.sireEnabled ? tp.sireStartDate || '2024-01-01' : tp.sireStartDate,
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar estado SIRE.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(tp: Taxpayer) {
    setError('');
    setBusy(true);
    try {
      await deleteTaxpayer(tp.id);
      await onRefresh();
      setNotice(`Contribuyente RUC ${tp.ruc} eliminado.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el contribuyente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Contribuyentes (Multi-RUC)"
        description="Aislamiento estricto por RUC: cada empresa mantiene su propio plan contable, correlativos, períodos, credenciales SOL (principal y secundario) y llaves de Web Services SUNAT cifradas."
        actions={
          <button type="button" onClick={() => setShowForm((v) => !v)} className={btnPrimary}>
            <Plus className="w-4 h-4" />
            Nuevo RUC
          </button>
        }
      />

      {error && (
        <div className="mb-5">
          <StatusNotice tone="error" title="Validación">{error}</StatusNotice>
        </div>
      )}
      {notice && (
        <div className="mb-5">
          <StatusNotice tone="success">{notice}</StatusNotice>
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Registrar nuevo contribuyente
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="RUC (11 dígitos)" required hint="Validado con algoritmo Módulo 11 SUNAT">
              <div className="flex gap-2">
                <input
                  className={`${inputClass} font-mono tabular-nums`}
                  value={ruc}
                  onChange={(e) => setRuc(e.target.value.replace(/\D/g, '').slice(0, 11))}
                  placeholder="20100047218"
                  required
                />
                <button
                  type="button"
                  onClick={handleLookupRuc}
                  disabled={lookupBusy}
                  className={btnSecondary}
                  title="Consultar RUC en api.json.pe"
                >
                  <Search className="w-3.5 h-3.5" />
                  {lookupBusy ? '...' : 'Consultar'}
                </button>
              </div>
            </Field>
            <Field label="Razón social" required>
              <input
                className={inputClass}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Comercial Andina S.A.C."
                required
              />
            </Field>
            <Field label="Régimen tributario" required>
              <select
                className={inputClass}
                value={taxRegime}
                onChange={(e) => {
                  const r = e.target.value as TaxRegime;
                  setTaxRegime(r);
                  if (r === 'RMT') setJournalFormat('050200');
                }}
              >
                {TAX_REGIMES.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.code} · {r.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Formato de Libro Diario">
              <select
                className={inputClass}
                value={journalFormat}
                onChange={(e) => setJournalFormat(e.target.value as JournalFormat)}
              >
                <option value="050100">050100 · Formato 5.1 General</option>
                <option value="050200">050200 · Formato 5.3 Simplificado (RMT ≤ 300 UIT)</option>
              </select>
            </Field>
            <Field label="Moneda base">
              <select
                className={inputClass}
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              >
                <option value="PEN">PEN · Soles (1)</option>
                <option value="USD">USD · Dólares (2)</option>
              </select>
            </Field>
            <Field label="Fecha incorporación SIRE" hint="Bloquea PLE 080100 / 140100 desde esta fecha">
              <input
                type="date"
                className={inputClass}
                value={sireStartDate}
                disabled={!sireEnabled}
                onChange={(e) => setSireStartDate(e.target.value)}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-[#334155]">
            <input
              type="checkbox"
              checked={sireEnabled}
              onChange={(e) => setSireEnabled(e.target.checked)}
              className="rounded border-[#CBD5E1]"
            />
            Contribuyente incorporado al SIRE (generará RVIE 140400 y RCE 080400 en lugar de PLE histórico)
          </label>
          <div className="flex items-center gap-2 pt-2">
            <button type="submit" disabled={busy} className={btnPrimary}>
              {busy ? 'Guardando...' : 'Registrar contribuyente'}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className={btnSecondary}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {editingSolFor && (
        <form
          onSubmit={handleSaveSol}
          className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-5"
        >
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3 border-b border-[#E2E6EC] pb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Credenciales SOL y Web Services API SUNAT · RUC {editingSolFor.ruc}
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                {editingSolFor.businessName} · Todas las claves se cifran en el servidor con AES-256-GCM. Deja en blanco los campos ya guardados si no deseas reemplazarlos.
              </p>
            </div>
            <div className="text-xs text-[#475569] inline-flex items-center gap-1.5 whitespace-nowrap">
              <ShieldCheck className="w-4 h-4 text-[#144587]" />
              Cifrado en servidor
            </div>
          </div>

          <div className="bg-[#F8FAFC] border border-[#E2E6EC] rounded-md p-3.5 text-xs text-[#475569] space-y-1">
            <div className="font-medium text-[#0F172A]">Cómo obtener ID y Clave en Portal SOL (Manuales SIRE RCE v22 y RVIE v30):</div>
            <div>
              1. Ingresa a Portal SOL → <span className="font-medium">EMPRESAS / Credenciales de API SUNAT / Gestión Credenciales de API SUNAT</span>.
            </div>
            <div>
              2. Registra tu aplicación, marca la URI <span className="font-mono text-[#0F172A]">MIGE RCE y RVIE – SIRE: /v1/contribuyente/migeigv</span> y elige alcance <span className="font-medium">Web</span>.
            </div>
            <div>
              3. Copia el <span className="font-medium">ID (Client ID)</span> y la <span className="font-medium">CLAVE (Client Secret)</span>. Todas las consultas SIRE se realizan únicamente con el <span className="font-medium">Usuario y Clave SOL Principal</span>.
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="RUC del contribuyente" hint="Se concatena automáticamente con el Usuario SOL al solicitar el token">
              <input
                className={`${inputClass} font-mono tabular-nums bg-[#F8FAFC] text-[#475569]`}
                value={editingSolFor.ruc}
                readOnly
              />
            </Field>
            <Field label="Nombre de aplicación registrada en SUNAT (opcional)" hint="Referencia interna, p. ej. LibrosPE Web">
              <input
                className={inputClass}
                value={sunatAppName}
                onChange={(e) => setSunatAppName(e.target.value)}
                placeholder="MI ORGANIZACIÓN S.A.C."
                maxLength={60}
              />
            </Field>
          </div>

          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569]">
                Cuenta SOL Principal
              </h3>
              <span className="text-xs text-[#64748B]">
                {editingSolFor.solUserEnc && editingSolFor.solPassEnc
                  ? 'Guardada y cifrada'
                  : 'Pendiente'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field
                label="Usuario SOL Principal"
                hint={editingSolFor.solUserEnc ? 'Cifrado actualmente (ingresa solo para cambiar)' : 'Ej. MODDATOS o usuario principal'}
              >
                <input
                  className={`${inputClass} font-mono`}
                  value={solUser}
                  onChange={(e) => setSolUser(e.target.value)}
                  autoComplete="off"
                  placeholder={editingSolFor.solUserEnc ? '•••••••• (guardado)' : 'MODDATOS'}
                />
              </Field>
              <Field
                label="Clave SOL Principal"
                hint={editingSolFor.solPassEnc ? 'Cifrada actualmente (ingresa solo para cambiar)' : undefined}
              >
                <input
                  type="password"
                  className={`${inputClass} font-mono`}
                  value={solPass}
                  onChange={(e) => setSolPass(e.target.value)}
                  autoComplete="new-password"
                  placeholder={editingSolFor.solPassEnc ? '•••••••• (guardada)' : ''}
                />
              </Field>
            </div>
          </div>

          <div className="space-y-3 pt-3 border-t border-[#E2E6EC]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569]">
                Cuenta SOL Secundaria (guardada solo de respaldo · no se usa en SIRE)
              </h3>
              <span className="text-xs text-[#64748B]">
                {editingSolFor.solSecUserEnc && editingSolFor.solSecPassEnc
                  ? 'Guardada y cifrada'
                  : 'No registrada'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field
                label="Usuario SOL Secundario"
                hint={editingSolFor.solSecUserEnc ? 'Cifrado actualmente (ingresa solo para cambiar)' : 'Usuario creado en Administración de Usuarios SOL'}
              >
                <input
                  className={`${inputClass} font-mono`}
                  value={solSecUser}
                  onChange={(e) => setSolSecUser(e.target.value)}
                  autoComplete="off"
                  placeholder={editingSolFor.solSecUserEnc ? '•••••••• (guardado)' : 'USUSIRE1'}
                />
              </Field>
              <Field
                label="Clave SOL Secundaria"
                hint={editingSolFor.solSecPassEnc ? 'Cifrada actualmente (ingresa solo para cambiar)' : undefined}
              >
                <input
                  type="password"
                  className={`${inputClass} font-mono`}
                  value={solSecPass}
                  onChange={(e) => setSolSecPass(e.target.value)}
                  autoComplete="new-password"
                  placeholder={editingSolFor.solSecPassEnc ? '•••••••• (guardada)' : ''}
                />
              </Field>
            </div>
          </div>

          <div className="space-y-3 pt-3 border-t border-[#E2E6EC]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569]">
                Credenciales de API SUNAT (OAuth2 SIRE)
              </h3>
              <span className="text-xs text-[#64748B]">
                {editingSolFor.clientIdEnc && editingSolFor.clientSecretEnc
                  ? 'Guardadas y cifradas'
                  : 'Pendientes'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field
                label="ID (Client ID)"
                hint={editingSolFor.clientIdEnc ? 'Cifrado actualmente (ingresa solo para cambiar)' : 'Formato UUID generado por SUNAT'}
              >
                <input
                  className={`${inputClass} font-mono`}
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  autoComplete="off"
                  placeholder={editingSolFor.clientIdEnc ? '•••••••• (guardado)' : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'}
                />
              </Field>
              <Field
                label="Clave (Client Secret)"
                hint={editingSolFor.clientSecretEnc ? 'Cifrada actualmente (ingresa solo para cambiar)' : 'Valor de la columna CLAVE en Portal SOL'}
              >
                <input
                  type="password"
                  className={`${inputClass} font-mono`}
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  autoComplete="new-password"
                  placeholder={editingSolFor.clientSecretEnc ? '•••••••• (guardada)' : ''}
                />
              </Field>
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E6EC] text-xs text-[#475569]">
            Cuenta activa para todas las consultas SIRE:{' '}
            <span className="font-semibold text-[#0F172A]">Usuario SOL Principal</span>.
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button type="submit" disabled={busy} className={btnPrimary}>
              {busy ? 'Cifrando...' : 'Cifrar y guardar credenciales'}
            </button>
            <button
              type="button"
              onClick={() => setEditingSolFor(null)}
              className={btnSecondary}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {taxpayers.length === 0 ? (
        <EmptyState
          title="No hay contribuyentes registrados"
          description="Registra el primer RUC para aislar su plan contable, comprobantes de ventas, compras, diario, mayor y exportaciones TXT."
          action={
            <button type="button" onClick={() => setShowForm(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              Registrar primer RUC
            </button>
          }
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-4">RUC</th>
                <th className="py-3 px-4">Razón social</th>
                <th className="py-3 px-4">Régimen</th>
                <th className="py-3 px-4">SIRE / PLE</th>
                <th className="py-3 px-4">Diario</th>
                <th className="py-3 px-4">SOL y API SUNAT</th>
                <th className="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {taxpayers.map((tp) => {
                const isActive = tp.id === activeTaxpayerId;
                const ready = hasSunatCredentials(tp);
                const modeLabel = 'Principal';
                return (
                  <tr key={tp.id} className={isActive ? 'bg-[#F0F4FA]' : 'hover:bg-[#F8FAFC]'}>
                    <td className="py-3 px-4 font-mono tabular-nums font-medium text-[#0F172A] whitespace-nowrap">
                      {tp.ruc}
                      {isActive && (
                        <span className="ml-2 text-xs font-sans text-[#144587]">· Activo</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[#0F172A] font-medium">{tp.businessName}</td>
                    <td className="py-3 px-4 text-[#334155] whitespace-nowrap">{tp.taxRegime}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleToggleSire(tp)}
                        className="text-xs font-medium text-[#144587] hover:underline cursor-pointer"
                      >
                        {tp.sireEnabled
                          ? `SIRE desde ${tp.sireStartDate || 'vigencia'}`
                          : 'PLE histórico (080100/140100)'}
                      </button>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#334155] whitespace-nowrap">
                      {tp.journalFormat}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openSolEditor(tp)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#334155] hover:text-[#144587] cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {ready ? `${modeLabel} · API lista` : 'Configurar claves'}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => onSelectTaxpayer(tp.id)}
                            className="text-xs font-medium text-[#144587] hover:underline cursor-pointer"
                          >
                            Seleccionar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(tp)}
                          className={btnDangerGhost}
                          title="Eliminar contribuyente"
                          aria-label="Eliminar contribuyente"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
