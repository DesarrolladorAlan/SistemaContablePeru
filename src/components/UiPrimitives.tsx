import React from 'react';
import { AlertCircle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#E2E6EC] pb-5 mb-6">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-[#64748B] max-w-3xl">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
}

export function StatusNotice({
  tone,
  title,
  children,
}: {
  tone: 'error' | 'warning' | 'success' | 'info';
  title?: string;
  children: React.ReactNode;
}) {
  const styles = {
    error: 'bg-red-50 border-red-200 text-red-900',
    warning: 'bg-amber-50 border-amber-200 text-amber-900',
    success: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    info: 'bg-slate-50 border-[#E2E6EC] text-[#0F172A]',
  }[tone];

  const Icon = {
    error: ShieldAlert,
    warning: AlertCircle,
    success: CheckCircle2,
    info: Info,
  }[tone];

  const iconColor = {
    error: 'text-red-700',
    warning: 'text-amber-700',
    success: 'text-emerald-700',
    info: 'text-[#144587]',
  }[tone];

  return (
    <div className={`border rounded-lg p-4 flex items-start gap-3 text-sm ${styles}`} role="alert">
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} aria-hidden="true" />
      <div className="min-w-0">
        {title && <div className="font-semibold mb-0.5">{title}</div>}
        <div className="leading-relaxed">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="border border-dashed border-[#CBD5E1] rounded-lg bg-white p-10 text-center">
      <h3 className="font-display text-base font-semibold text-[#0F172A]">{title}</h3>
      <p className="mt-1.5 text-sm text-[#64748B] max-w-md mx-auto">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-[#334155] mb-1">
        {label}
        {required && <span className="text-red-700 ml-0.5">*</span>}
      </span>
      {children}
      {hint && <span className="block mt-1 text-[11px] text-[#64748B]">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full h-9 px-3 rounded-md border border-[#CBD5E1] bg-white text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#144587]/20 focus:border-[#144587] transition-colors';

export const btnPrimary =
  'inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-[#144587] hover:bg-[#0F356A] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#144587] focus-visible:ring-offset-2';

export const btnSecondary =
  'inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#0F172A] text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#144587] focus-visible:ring-offset-2';

export const btnDangerGhost =
  'inline-flex items-center justify-center h-8 w-8 rounded-md text-[#64748B] hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer';
