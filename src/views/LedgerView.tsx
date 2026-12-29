import React, { useMemo } from 'react';
import { JournalEntry, Taxpayer } from '../types';
import { buildLedgerFromJournal } from '../lib/sunatTxtEngine';
import { formatMoneyDisplay } from '../lib/validators';
import { EmptyState, PageHeader } from '../components/UiPrimitives';

export function LedgerView({
  taxpayer,
  period,
  entries,
}: {
  taxpayer: Taxpayer;
  period: string;
  entries: JournalEntry[];
}) {
  const rows = useMemo(() => buildLedgerFromJournal(entries, period), [entries, period]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, r) => ({
          openD: acc.openD + r.openingDebit,
          openC: acc.openC + r.openingCredit,
          movD: acc.movD + r.periodDebit,
          movC: acc.movC + r.periodCredit,
          closeD: acc.closeD + r.closingDebit,
          closeC: acc.closeC + r.closingCredit,
        }),
        { openD: 0, openC: 0, movD: 0, movC: 0, closeD: 0, closeC: 0 }
      ),
    [rows]
  );

  return (
    <div>
      <PageHeader
        title="Libro Mayor (Formato 6.1 · PLE 060100)"
        description={`Cálculo automático exclusivo desde el Libro Diario de ${taxpayer.businessName} · Período ${period}. No requiere digitación ni importación manual para garantizar integridad contable.`}
      />

      {rows.length === 0 ? (
        <EmptyState
          title="Sin movimientos para mayorizar"
          description="Registra asientos en el Libro Diario para visualizar automáticamente saldos iniciales, movimientos del mes y saldos finales."
        />
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E2E6EC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-4">Cuenta</th>
                <th className="py-3 px-4">Denominación</th>
                <th className="py-3 px-4 text-right">Saldo ini. Debe</th>
                <th className="py-3 px-4 text-right">Saldo ini. Haber</th>
                <th className="py-3 px-4 text-right">Mov. Debe</th>
                <th className="py-3 px-4 text-right">Mov. Haber</th>
                <th className="py-3 px-4 text-right">Saldo fin. Debe</th>
                <th className="py-3 px-4 text-right">Saldo fin. Haber</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {rows.map((r) => (
                <tr key={r.accountCode} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-4 font-mono tabular-nums font-medium text-[#0F172A]">{r.accountCode}</td>
                  <td className="py-2.5 px-4 text-[#0F172A]">{r.accountName}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#64748B]">{r.openingDebit.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#64748B]">{r.openingCredit.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.periodDebit.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.periodCredit.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right font-medium text-[#0F172A]">{r.closingDebit.toFixed(2)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right font-medium text-[#0F172A]">{r.closingCredit.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[#CBD5E1] bg-[#F8FAFC] font-mono tabular-nums text-xs font-semibold text-[#0F172A]">
                <td colSpan={2} className="py-3 px-4 font-sans">Totales ({taxpayer.currency})</td>
                <td className="py-3 px-4 text-right">{formatMoneyDisplay(totals.openD, taxpayer.currency)}</td>
                <td className="py-3 px-4 text-right">{formatMoneyDisplay(totals.openC, taxpayer.currency)}</td>
                <td className="py-3 px-4 text-right">{formatMoneyDisplay(totals.movD, taxpayer.currency)}</td>
                <td className="py-3 px-4 text-right">{formatMoneyDisplay(totals.movC, taxpayer.currency)}</td>
                <td className="py-3 px-4 text-right">{formatMoneyDisplay(totals.closeD, taxpayer.currency)}</td>
                <td className="py-3 px-4 text-right">{formatMoneyDisplay(totals.closeC, taxpayer.currency)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
