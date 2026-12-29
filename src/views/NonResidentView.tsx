import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { ExchangeRate, NonResidentPurchase, Taxpayer } from '../types';
import { lookupExchangeRateForDate } from '../lib/siscontEngine';
import { createNonResident, deleteNonResident } from '../lib/firestoreRepo';
import { BookImportToolbar } from '../components/BookImportToolbar';
import { normalizeImportedDate, toNumber } from '../lib/excelTemplates';
import {
  COUNTRIES_TABLE_35,
  DOC_TYPES_NO_DOM,
  INCOME_TYPES_TABLE_31,
  SERVICE_MODES,
  TREATY_TABLE_25,
} from '../lib/sunatCatalogs';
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

export function NonResidentView({
  taxpayer,
  period,
  items,
  exchangeRates = [],
  isPeriodLocked = false,
  onRefresh,
}: {
  taxpayer: Taxpayer;
  period: string;
  items: NonResidentPurchase[];
  exchangeRates?: ExchangeRate[];
  isPeriodLocked?: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [showForm, setShowForm] = useState(false);
  const [issueDate, setIssueDate] = useState(`${period.slice(0, 4)}-${period.slice(4, 6)}-18`);
  const [docType, setDocType] = useState('91');
  const [series, setSeries] = useState('INV');
  const [docNumber, setDocNumber] = useState('');
  const [countryCode, setCountryCode] = useState('9249');
  const [vendorName, setVendorName] = useState('');
  const [foreignAddress, setForeignAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [taxBase, setTaxBase] = useState('0');
  const [igv, setIgv] = useState('0');
  const [currency, setCurrency] = useState<NonResidentPurchase['currency']>('USD');
  const [exchangeRate, setExchangeRate] = useState('3.750');
  const [treatyCode, setTreatyCode] = useState('00');
  const [exemptionCode, setExemptionCode] = useState('');
  const [incomeType, setIncomeType] = useState('12');
  const [serviceMode, setServiceMode] = useState('3');
  const [art76Lir, setArt76Lir] = useState(true);
  const [status, setStatus] = useState<NonResidentPurchase['status']>('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (currency === 'PEN') {
      setExchangeRate('1.000');
      return;
    }
    const found = lookupExchangeRateForDate(exchangeRates, issueDate);
    if (found && found.sellRate > 0) {
      setExchangeRate(found.sellRate.toFixed(3));
    }
  }, [currency, issueDate, exchangeRates]);

  const periodItems = useMemo(() => items.filter((i) => i.period === period), [items, period]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const baseNum = Number(taxBase) || 0;
    const igvNum = Number(igv) || 0;
    setBusy(true);
    try {
      await createNonResident(taxpayer.id, {
        period,
        correlative: `ND-${period}-${String(periodItems.length + 1).padStart(4, '0')}`,
        docType,
        series: series.trim(),
        docNumber: docNumber.trim(),
        issueDate,
        countryCode,
        vendorName: vendorName.trim(),
        foreignAddress: foreignAddress.trim(),
        taxId: taxId.trim(),
        taxBase: baseNum,
        igv: igvNum,
        total: Number((baseNum + igvNum).toFixed(2)),
        currency,
        exchangeRate: Number(exchangeRate) || 1,
        treatyCode,
        exemptionCode: exemptionCode.trim(),
        incomeType,
        serviceMode,
        art76Lir,
        status,
      });
      await onRefresh();
      setDocNumber('');
      setVendorName('');
      setTaxId('');
      setForeignAddress('');
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar la operación.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportRows(rows: Array<Record<string, string>>) {
    let imported = 0;
    let skipped = 0;
    let seq = periodItems.length;
    const validCurrencies = new Set(['USD', 'EUR', 'PEN', 'GBP']);
    for (const r of rows) {
      const fDate = normalizeImportedDate(r.fecha_emision);
      const docNum = (r.numero_documento || '').trim();
      const vendor = (r.razon_social || '').trim();
      const taxIdVal = (r.tax_id || '').trim();
      const country = (r.codigo_pais_t35 || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fDate) || !docNum || !vendor || !taxIdVal || country.length !== 4) {
        skipped++;
        continue;
      }
      seq++;
      const baseNum = toNumber(r.base_imponible, 0);
      const igvNum = toNumber(r.igv, 0);
      const currRaw = (r.moneda || 'USD').toUpperCase();
      await createNonResident(taxpayer.id, {
        period,
        correlative: `ND-${period}-${String(seq).padStart(4, '0')}`,
        docType: (r.tipo_documento || '91').padStart(2, '0').slice(0, 2),
        series: (r.serie || '').trim(),
        docNumber: docNum,
        issueDate: fDate,
        countryCode: country,
        vendorName: vendor.slice(0, 150),
        foreignAddress: (r.domicilio_extranjero || '').slice(0, 200),
        taxId: taxIdVal.slice(0, 50),
        taxBase: baseNum,
        igv: igvNum,
        total: Number((baseNum + igvNum).toFixed(2)),
        currency: (validCurrencies.has(currRaw) ? currRaw : 'USD') as NonResidentPurchase['currency'],
        exchangeRate: toNumber(r.tipo_cambio, 1) || 1,
        treatyCode: (r.convenio_cdi_t25 || '00').padStart(2, '0').slice(0, 2),
        exemptionCode: '',
        incomeType: (r.tipo_renta_t31 || '12').padStart(2, '0').slice(0, 2),
        serviceMode: (r.modalidad_servicio || '3').slice(0, 1),
        art76Lir: (r.art76_lir || 'NO').toUpperCase() === 'SI',
        status: '0',
      });
      imported++;
    }
    await onRefresh();
    return { imported, skipped, note: 'El total fue calculado automáticamente (Base + IGV).' };
  }

  return (
    <div>
      <PageHeader
        title="Compras – No Domiciliados (Anexo 9)"
        description={`Exportación SIRE RCE No Domiciliados (080500) con tablas SUNAT 25, 31, 35 y marca Art. 76° LIR · Período ${period}.`}
        actions={
          <button
            type="button"
            disabled={isPeriodLocked}
            onClick={() => setShowForm((v) => !v)}
            className={btnPrimary}
          >
            <Plus className="w-4 h-4" />
            Nueva operación
          </button>
        }
      />

      {isPeriodLocked && (
        <div className="mb-4">
          <StatusNotice tone="warning" title="Período cerrado">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              El período {period} está bloqueado desde Hoja de Trabajo. Reábrelo para registrar operaciones.
            </span>
          </StatusNotice>
        </div>
      )}

      {!isPeriodLocked && (
        <div className="mb-5">
          <BookImportToolbar bookId="nondom" onImportRows={handleImportRows} />
        </div>
      )}

      {error && <div className="mb-4"><StatusNotice tone="error">{error}</StatusNotice></div>}

      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Field label="Fecha emisión" required>
              <input type="date" className={inputClass} value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
            </Field>
            <Field label="Tipo documento" required>
              <select className={inputClass} value={docType} onChange={(e) => setDocType(e.target.value)}>
                {DOC_TYPES_NO_DOM.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
              </select>
            </Field>
            <Field label="Serie">
              <input className={`${inputClass} font-mono`} value={series} onChange={(e) => setSeries(e.target.value)} />
            </Field>
            <Field label="N° comprobante" required>
              <input className={`${inputClass} font-mono`} value={docNumber} onChange={(e) => setDocNumber(e.target.value)} required />
            </Field>
            <Field label="Razón social no domiciliado" required>
              <input className={inputClass} value={vendorName} onChange={(e) => setVendorName(e.target.value)} required />
            </Field>
            <Field label="País residencia (Tabla 35)" required>
              <select className={inputClass} value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                {COUNTRIES_TABLE_35.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            </Field>
            <Field label="Tax ID / Identificación fiscal" required>
              <input className={`${inputClass} font-mono`} value={taxId} onChange={(e) => setTaxId(e.target.value)} required />
            </Field>
            <Field label="Domicilio en el extranjero">
              <input className={inputClass} value={foreignAddress} onChange={(e) => setForeignAddress(e.target.value)} />
            </Field>
            <Field label="Valor adquisición" required>
              <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={taxBase} onChange={(e) => setTaxBase(e.target.value)} required />
            </Field>
            <Field label="IGV no domiciliado">
              <input type="number" step="0.01" className={`${inputClass} font-mono tabular-nums`} value={igv} onChange={(e) => setIgv(e.target.value)} />
            </Field>
            <Field label="Moneda">
              <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value as NonResidentPurchase['currency'])}>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="PEN">PEN</option>
              </select>
            </Field>
            <Field label="Tipo cambio">
              <input type="number" step="0.001" className={`${inputClass} font-mono tabular-nums`} value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} />
            </Field>
            <Field label="Convenio doble imposición (T.25)">
              <select className={inputClass} value={treatyCode} onChange={(e) => setTreatyCode(e.target.value)}>
                {TREATY_TABLE_25.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Tipo renta (Tabla 31)">
              <select className={inputClass} value={incomeType} onChange={(e) => setIncomeType(e.target.value)}>
                {INCOME_TYPES_TABLE_31.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Modalidad servicio">
              <select className={inputClass} value={serviceMode} onChange={(e) => setServiceMode(e.target.value)}>
                {SERVICE_MODES.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="Exoneración / Estado">
              <div className="flex gap-2">
                <input className={`${inputClass} w-20 font-mono`} placeholder="Ej. A" maxLength={2} value={exemptionCode} onChange={(e) => setExemptionCode(e.target.value)} />
                <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as NonResidentPurchase['status'])}>
                  <option value="0">0 · Vigente</option>
                  <option value="8">8 · Omitido</option>
                  <option value="9">9 · Modificado</option>
                </select>
              </div>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-[#334155]">
            <input type="checkbox" checked={art76Lir} onChange={(e) => setArt76Lir(e.target.checked)} />
            Aplica Art. 76° de la Ley del Impuesto a la Renta (retención renta de fuente peruana)
          </label>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>Guardar operación</button>
            <button type="button" onClick={() => setShowForm(false)} className={btnSecondary}>Cancelar</button>
          </div>
        </form>
      )}

      {periodItems.length === 0 ? (
        <EmptyState
          title="Sin operaciones con no domiciliados"
          description="Registra facturas del exterior (software cloud, regalías, asesoría técnica) para emitir el Anexo 9 de SIRE."
          action={<button type="button" onClick={() => setShowForm(true)} className={btnPrimary}>Registrar operación</button>}
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-4">Comprobante</th>
                <th className="py-3 px-4">Proveedor no domiciliado</th>
                <th className="py-3 px-4">País</th>
                <th className="py-3 px-4">Renta / CDI</th>
                <th className="py-3 px-4">Art. 76</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {periodItems.map((n) => (
                <tr key={n.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">
                    <div>{n.docType} · {n.series ? `${n.series}-` : ''}{n.docNumber}</div>
                    <div className="text-[#64748B]">{n.issueDate}</div>
                  </td>
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-[#0F172A]">{n.vendorName}</div>
                    <div className="font-mono text-xs text-[#64748B]">ID: {n.taxId}</div>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-xs">{n.countryCode}</td>
                  <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">T31:{n.incomeType} · CDI:{n.treatyCode}</td>
                  <td className="py-2.5 px-4 text-xs">{n.art76Lir ? 'Sí' : 'No'}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right font-medium whitespace-nowrap">{n.currency} {n.total.toFixed(2)}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteNonResident(taxpayer.id, n.id);
                        await onRefresh();
                      }}
                      className={btnDangerGhost}
                      aria-label="Eliminar registro"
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
