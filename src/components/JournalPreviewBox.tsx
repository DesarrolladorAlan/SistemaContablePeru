import React from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';

export interface JournalPreviewLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  note?: string;
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function JournalPreviewBox({
  lines,
  title = 'Asiento proyectado · Libro Diario (PEN)',
}: {
  lines: JournalPreviewLine[];
  title?: string;
}) {
  if (lines.length === 0) return null;

  const totalDebit = round2(lines.reduce((acc, l) => acc + l.debit, 0));
  const totalCredit = round2(lines.reduce((acc, l) => acc + l.credit, 0));
  const balanced = Math.abs(totalDebit - totalCredit) <= 0.01;

  return (
    <div className="rounded-md border border-[#E2E6EC] bg-[#F8FAFC] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="text-xs font-semibold text-[#0F172A]">{title}</div>
        <div
          className={`inline-flex items-center gap-1 text-[11px] font-medium ${
            balanced ? 'text-emerald-700' : 'text-amber-700'
          }`}
        >
          {balanced ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              Asiento cuadrado (Debe = Haber)
            </>
          ) : (
            <>
              <AlertTriangle className="w-3.5 h-3.5" />
              Diferencia: S/ {(totalDebit - totalCredit).toFixed(2)}
            </>
          )}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#E2E6EC] text-left text-[11px] text-[#64748B]">
              <th className="py-1 pr-3 font-medium">Cuenta</th>
              <th className="py-1 pr-3 font-medium">Descripción PCGE</th>
              <th className="py-1 px-2 text-right font-medium">Debe (S/)</th>
              <th className="py-1 pl-2 text-right font-medium">Haber (S/)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E6EC]/70">
            {lines.map((line, i) => (
              <tr key={`${line.accountCode}-${i}`}>
                <td className="py-1 pr-3 font-mono font-medium text-[#144587] whitespace-nowrap">
                  {line.accountCode}
                </td>
                <td className="py-1 pr-3 text-[#334155]">
                  {line.accountName}
                  {line.note && (
                    <span className="text-[#64748B]"> · {line.note}</span>
                  )}
                </td>
                <td className="py-1 px-2 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                  {line.debit > 0 ? line.debit.toFixed(2) : '—'}
                </td>
                <td className="py-1 pl-2 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                  {line.credit > 0 ? line.credit.toFixed(2) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-[#CBD5E1] font-mono tabular-nums text-[11px] font-semibold text-[#0F172A]">
              <td className="pt-1.5 pr-3" colSpan={2}>
                Totales
              </td>
              <td className="pt-1.5 px-2 text-right">{totalDebit.toFixed(2)}</td>
              <td className="pt-1.5 pl-2 text-right">{totalCredit.toFixed(2)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
