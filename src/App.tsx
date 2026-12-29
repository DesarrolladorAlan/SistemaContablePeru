import React, { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  BarChart3,
  BookMarked,
  Building2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FileText,
  Globe2,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  Scale,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  Workflow,
  X,
} from 'lucide-react';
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
} from './types';
import { auth, googleProvider, testConnection } from './lib/firebase';
import {
  listAccounts,
  listCashBank,
  listCostCenters,
  listEntryTemplates,
  listExchangeRates,
  listExportLogs,
  listInventoryItems,
  listInventoryMovements,
  listJournalEntries,
  listLockedPeriods,
  listNonResident,
  listPurchases,
  listSales,
  listSscoEntries,
  listSunatLogs,
  listSunatProposals,
  listTaxpayers,
} from './lib/firestoreRepo';
import { getPeriodLabel } from './lib/validators';
import { ErrorBoundary } from './components/ErrorBoundary';
import { btnPrimary, EmptyState, StatusNotice } from './components/UiPrimitives';
import { DashboardView } from './views/DashboardView';
import { TaxpayersView } from './views/TaxpayersView';
import { AccountsView } from './views/AccountsView';
import { SalesView } from './views/SalesView';
import { PurchasesView } from './views/PurchasesView';
import { NonResidentView } from './views/NonResidentView';
import { JournalView } from './views/JournalView';
import { LedgerView } from './views/LedgerView';
import { CashBankView } from './views/CashBankView';
import { SscoView } from './views/SscoView';
import { SunatProposalView } from './views/SunatProposalView';
import { ExportTxtView } from './views/ExportTxtView';
import { DocumentationView } from './views/DocumentationView';
import { BookGeneratorView } from './views/BookGeneratorView';
import { WorkSheetView } from './views/WorkSheetView';
import { ReceivablesPayablesView } from './views/ReceivablesPayablesView';
import { SiscontToolsView } from './views/SiscontToolsView';
import { InventoryView } from './views/InventoryView';
import { ReportsView } from './views/ReportsView';
import { ReportId } from './lib/reportsEngine';

type NavKey =
  | 'dashboard'
  | 'reports'
  | 'taxpayers'
  | 'accounts'
  | 'sales'
  | 'purchases'
  | 'nondom'
  | 'journal'
  | 'ledger'
  | 'inventory'
  | 'cashbank'
  | 'ctacte'
  | 'worksheet'
  | 'siscont'
  | 'proposal'
  | 'ssco'
  | 'generator'
  | 'export'
  | 'docs';

const NAV_SECTIONS: Array<{
  title?: string;
  items: Array<{ key: NavKey; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    items: [
      { key: 'dashboard', label: 'Resumen', icon: LayoutDashboard },
      { key: 'taxpayers', label: 'Contribuyentes', icon: Building2 },
    ],
  },
  {
    title: 'Libros Principales',
    items: [
      { key: 'accounts', label: 'Plan contable', icon: ClipboardList },
      { key: 'sales', label: 'Ventas (RVIE)', icon: TrendingUp },
      { key: 'purchases', label: 'Compras (RCE)', icon: ShoppingCart },
      { key: 'nondom', label: 'No domiciliados', icon: Globe2 },
      { key: 'journal', label: 'Libro Diario', icon: BookMarked },
      { key: 'ledger', label: 'Libro Mayor', icon: FileSpreadsheet },
      { key: 'inventory', label: 'Inventarios y Kardex', icon: Package },
    ],
  },
  {
    title: 'Tesorería y Gestión',
    items: [
      { key: 'reports', label: 'Informes gerenciales', icon: BarChart3 },
      { key: 'cashbank', label: 'Caja y Bancos', icon: Landmark },
      { key: 'ctacte', label: 'Cta. Cte. (CxC / CxP)', icon: Wallet },
      { key: 'worksheet', label: 'Hoja de Trabajo / EE.FF.', icon: Scale },
      { key: 'siscont', label: 'T/C, CC y Asientos Tipo', icon: SlidersHorizontal },
    ],
  },
  {
    title: 'SUNAT y Cierre',
    items: [
      { key: 'proposal', label: 'Propuesta SUNAT', icon: RefreshCw },
      { key: 'ssco', label: 'Padrón SSCO', icon: ShieldCheck },
      { key: 'generator', label: 'Generador Libros', icon: Workflow },
      { key: 'export', label: 'Exportar TXT', icon: Download },
      { key: 'docs', label: 'Documentación', icon: FileText },
    ],
  },
];

const PERIOD_OPTIONS = [
  '202612', '202611', '202610', '202609', '202608', '202607',
  '202606', '202605', '202604', '202603', '202602', '202601',
  '202512', '202511', '202510', '202412', '202312',
];

function Workspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState('');

  const [nav, setNav] = useState<NavKey>('dashboard');
  const [reportTab, setReportTab] = useState<ReportId>('banks');
  const [focusDoc, setFocusDoc] = useState<{ view: 'purchases' | 'sales' | 'nondom'; id: string } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [period, setPeriod] = useState('202612');

  const [taxpayers, setTaxpayers] = useState<Taxpayer[]>([]);
  const [activeTaxpayerId, setActiveTaxpayerId] = useState('');
  const [sscoEntries, setSscoEntries] = useState<SscoEntry[]>([]);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRate[]>([]);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [sales, setSales] = useState<SaleDoc[]>([]);
  const [purchases, setPurchases] = useState<PurchaseDoc[]>([]);
  const [nonResident, setNonResident] = useState<NonResidentPurchase[]>([]);
  const [journal, setJournal] = useState<JournalEntry[]>([]);
  const [cashBank, setCashBank] = useState<CashBankMovement[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [inventoryMovements, setInventoryMovements] = useState<InventoryMovement[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [entryTemplates, setEntryTemplates] = useState<EntryTemplate[]>([]);
  const [lockedPeriods, setLockedPeriods] = useState<LockedPeriod[]>([]);
  const [proposals, setProposals] = useState<SunatProposalItem[]>([]);
  const [sunatLogs, setSunatLogs] = useState<SunatLog[]>([]);
  const [exportLogs, setExportLogs] = useState<ExportLog[]>([]);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const refreshGlobal = useCallback(async () => {
    if (!auth.currentUser) return;
    setLoading(true);
    setLoadError('');
    try {
      const [tps, ssco, rates] = await Promise.all([
        listTaxpayers(),
        listSscoEntries(),
        listExchangeRates(),
      ]);
      setTaxpayers(tps);
      setSscoEntries(ssco);
      setExchangeRates(rates);
      setActiveTaxpayerId((prev) => {
        if (prev && tps.some((t) => t.id === prev)) return prev;
        return tps[0]?.id || '';
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Error cargando datos.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshTaxpayerData = useCallback(async (tid: string) => {
    if (!auth.currentUser || !tid) return;
    setLoading(true);
    setLoadError('');
    try {
      const [acc, sl, pu, nd, jr, cb, invIt, invMv, cc, tpls, locks, pr, slogs, elogs] = await Promise.all([
        listAccounts(tid),
        listSales(tid),
        listPurchases(tid),
        listNonResident(tid),
        listJournalEntries(tid),
        listCashBank(tid),
        listInventoryItems(tid),
        listInventoryMovements(tid),
        listCostCenters(tid),
        listEntryTemplates(tid),
        listLockedPeriods(tid),
        listSunatProposals(tid),
        listSunatLogs(tid),
        listExportLogs(tid),
      ]);
      setAccounts(acc);
      setSales(sl);
      setPurchases(pu);
      setNonResident(nd);
      setJournal(jr);
      setCashBank(cb);
      setInventoryItems(invIt);
      setInventoryMovements(invMv);
      setCostCenters(cc);
      setEntryTemplates(tpls);
      setLockedPeriods(locks);
      setProposals(pr);
      setSunatLogs(slogs);
      setExportLogs(elogs);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Error cargando libros del RUC.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authReady && user) {
      refreshGlobal();
    }
  }, [authReady, user, refreshGlobal]);

  useEffect(() => {
    if (authReady && user && activeTaxpayerId) {
      refreshTaxpayerData(activeTaxpayerId);
    } else {
      setAccounts([]);
      setSales([]);
      setPurchases([]);
      setNonResident([]);
      setJournal([]);
      setCashBank([]);
      setInventoryItems([]);
      setInventoryMovements([]);
      setCostCenters([]);
      setEntryTemplates([]);
      setLockedPeriods([]);
      setProposals([]);
      setSunatLogs([]);
      setExportLogs([]);
    }
  }, [authReady, user, activeTaxpayerId, refreshTaxpayerData]);

  const activeTaxpayer = taxpayers.find((t) => t.id === activeTaxpayerId) || null;
  const isPeriodLocked = lockedPeriods.some((l) => l.period === period && l.locked);

  async function handleSignIn() {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.');
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] text-sm text-[#64748B]">
        Cargando LibrosPE...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E2E6EC] rounded-lg p-8">
          <div className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
            LibrosPE
          </div>
          <p className="mt-2 text-sm text-[#64748B] leading-relaxed">
            Sistema contable multi-RUC para Perú compatible con SUNAT (PLE y SIRE). Gestiona ventas (RVIE), compras (RCE) con control SSCO, no domiciliados (Anexo 9), Diario, Mayor, Caja y Bancos y exportación TXT de 33 caracteres.
          </p>
          {authError && (
            <div className="mt-4">
              <StatusNotice tone="error">{authError}</StatusNotice>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignIn}
            className={`${btnPrimary} w-full mt-6`}
          >
            Continuar con Google
          </button>
          <p className="mt-4 text-xs text-[#64748B] text-center">
            Cada estudio o contador accede únicamente a sus contribuyentes y credenciales cifradas.
          </p>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-14 px-5 flex items-center justify-between border-b border-[#E2E6EC] shrink-0">
        <span className="font-display text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
          LibrosPE
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-[#64748B] hover:text-[#0F172A]"
          aria-label="Cerrar menú"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="px-4 py-3 border-b border-[#E2E6EC]">
        <label className="block text-[11px] font-medium text-[#64748B] mb-1">
          RUC activo
        </label>
        {taxpayers.length > 0 ? (
          <select
            value={activeTaxpayerId}
            onChange={(e) => setActiveTaxpayerId(e.target.value)}
            className="w-full h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#144587]"
          >
            {taxpayers.map((tp) => (
              <option key={tp.id} value={tp.id}>
                {tp.ruc} · {tp.businessName}
              </option>
            ))}
          </select>
        ) : (
          <button
            type="button"
            onClick={() => {
              setNav('taxpayers');
              setMobileMenuOpen(false);
            }}
            className="w-full h-9 px-2.5 rounded-md border border-dashed border-[#CBD5E1] text-xs text-[#144587] font-medium hover:bg-[#F0F4FA] cursor-pointer"
          >
            Registrar primer RUC
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {NAV_SECTIONS.map((section, idx) => (
          <div key={section.title || idx} className="space-y-0.5">
            {section.title && (
              <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                {section.title}
              </div>
            )}
            {section.items.map(({ key, label, icon: Icon }) => {
              const active = nav === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setNav(key);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#EAEFF6] text-[#144587]'
                      : 'text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-[#E2E6EC] shrink-0 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[#0F172A] truncate">
            {user.displayName || user.email}
          </div>
          <div className="text-[11px] text-[#64748B] truncate">{user.email}</div>
        </div>
        <button
          type="button"
          onClick={() => signOut(auth)}
          className="p-2 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer shrink-0"
          title="Cerrar sesión"
          aria-label="Cerrar sesión"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  function renderMain() {
    if (nav === 'taxpayers') {
      return (
        <TaxpayersView
          taxpayers={taxpayers}
          activeTaxpayerId={activeTaxpayerId}
          onSelectTaxpayer={(id) => {
            setActiveTaxpayerId(id);
            setNav('dashboard');
          }}
          onRefresh={refreshGlobal}
        />
      );
    }
    if (nav === 'ssco') {
      return <SscoView entries={sscoEntries} onRefresh={refreshGlobal} />;
    }
    if (nav === 'docs') {
      return <DocumentationView />;
    }

    if (!activeTaxpayer) {
      return (
        <EmptyState
          title="Selecciona o registra un contribuyente (RUC)"
          description="Para mantener el aislamiento contable exigido por SUNAT, todos los libros, correlativos y exportaciones TXT operan sobre un RUC activo."
          action={
            <button type="button" onClick={() => setNav('taxpayers')} className={btnPrimary}>
              Ir a Contribuyentes
            </button>
          }
        />
      );
    }

    switch (nav) {
      case 'dashboard':
        return (
          <DashboardView
            taxpayer={activeTaxpayer}
            period={period}
            sales={sales}
            purchases={purchases}
            nonResident={nonResident}
            journal={journal}
            cashBank={cashBank}
            sscoEntries={sscoEntries}
            onNavigate={(v) => setNav(v as NavKey)}
            onOpenReport={(reportId) => {
              setReportTab(reportId);
              setNav('reports');
            }}
          />
        );
      case 'reports':
        return (
          <ReportsView
            key={reportTab}
            taxpayer={activeTaxpayer}
            period={period}
            initialReport={reportTab}
            accounts={accounts}
            sales={sales}
            purchases={purchases}
            nonResident={nonResident}
            journal={journal}
            cashBank={cashBank}
            costCenters={costCenters}
            exchangeRates={exchangeRates}
          />
        );
      case 'accounts':
        return (
          <AccountsView
            taxpayer={activeTaxpayer}
            accounts={accounts}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'sales':
        return (
          <SalesView
            taxpayer={activeTaxpayer}
            period={period}
            sales={sales}
            accounts={accounts}
            exchangeRates={exchangeRates}
            costCenters={costCenters}
            isPeriodLocked={isPeriodLocked}
            focusDocId={focusDoc?.view === 'sales' ? focusDoc.id : null}
            onClearFocus={() => setFocusDoc(null)}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'purchases':
        return (
          <PurchasesView
            taxpayer={activeTaxpayer}
            period={period}
            purchases={purchases}
            sscoEntries={sscoEntries}
            accounts={accounts}
            exchangeRates={exchangeRates}
            costCenters={costCenters}
            isPeriodLocked={isPeriodLocked}
            focusDocId={focusDoc?.view === 'purchases' ? focusDoc.id : null}
            onClearFocus={() => setFocusDoc(null)}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'nondom':
        return (
          <NonResidentView
            taxpayer={activeTaxpayer}
            period={period}
            items={nonResident}
            exchangeRates={exchangeRates}
            isPeriodLocked={isPeriodLocked}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'journal':
        return (
          <JournalView
            taxpayer={activeTaxpayer}
            period={period}
            accounts={accounts}
            entries={journal}
            entryTemplates={entryTemplates}
            costCenters={costCenters}
            isPeriodLocked={isPeriodLocked}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'ledger':
        return <LedgerView taxpayer={activeTaxpayer} period={period} entries={journal} />;
      case 'inventory':
        return (
          <InventoryView
            taxpayer={activeTaxpayer}
            period={period}
            items={inventoryItems}
            movements={inventoryMovements}
            journalEntries={journal}
            isPeriodLocked={isPeriodLocked}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
            onRefreshGlobal={refreshGlobal}
          />
        );
      case 'cashbank':
        return (
          <CashBankView
            taxpayer={activeTaxpayer}
            period={period}
            movements={cashBank}
            isPeriodLocked={isPeriodLocked}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'ctacte':
        return (
          <ReceivablesPayablesView
            taxpayer={activeTaxpayer}
            period={period}
            sales={sales}
            purchases={purchases}
            accounts={accounts}
            journalEntries={journal}
            exchangeRates={exchangeRates}
            isPeriodLocked={isPeriodLocked}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'worksheet':
        return (
          <WorkSheetView
            taxpayer={activeTaxpayer}
            period={period}
            accounts={accounts}
            journalEntries={journal}
            lockedPeriods={lockedPeriods}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      case 'siscont':
        return (
          <SiscontToolsView
            taxpayer={activeTaxpayer}
            period={period}
            accounts={accounts}
            journalEntries={journal}
            exchangeRates={exchangeRates}
            costCenters={costCenters}
            entryTemplates={entryTemplates}
            isPeriodLocked={isPeriodLocked}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
            onRefreshGlobal={refreshGlobal}
          />
        );
      case 'proposal':
        return (
          <SunatProposalView
            taxpayer={activeTaxpayer}
            period={period}
            sales={sales}
            purchases={purchases}
            sscoEntries={sscoEntries}
            proposals={proposals}
            logs={sunatLogs}
            isPeriodLocked={isPeriodLocked}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
            onNavigateToBook={(book) => setNav(book)}
          />
        );
      case 'generator':
        return (
          <BookGeneratorView
            taxpayer={activeTaxpayer}
            period={period}
            sales={sales}
            purchases={purchases}
            nonResident={nonResident}
            accounts={accounts}
            journal={journal}
            cashBank={cashBank}
            inventoryItems={inventoryItems}
            inventoryMovements={inventoryMovements}
            exportLogs={exportLogs}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
            onNavigateToDoc={(collection, id) => {
              setFocusDoc({ view: collection, id });
              setNav(collection);
            }}
          />
        );
      case 'export':
        return (
          <ExportTxtView
            taxpayer={activeTaxpayer}
            period={period}
            sales={sales}
            purchases={purchases}
            nonResident={nonResident}
            journal={journal}
            cashBank={cashBank}
            inventoryItems={inventoryItems}
            inventoryMovements={inventoryMovements}
            exportLogs={exportLogs}
            onRefresh={() => refreshTaxpayerData(activeTaxpayer.id)}
          />
        );
      default:
        return null;
    }
  }

  return (
    <div className="min-h-screen flex bg-[#F7F8FA]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-white border-r border-[#E2E6EC] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-64 bg-white h-full border-r border-[#E2E6EC] shadow-xl">
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/30" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-[#E2E6EC] px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-[#334155] hover:text-[#0F172A]"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-[#334155] truncate">
              {activeTaxpayer ? (
                <span>
                  <span className="font-mono text-[#0F172A]">{activeTaxpayer.ruc}</span>
                  <span className="hidden sm:inline text-[#94A3B8] mx-2">·</span>
                  <span className="hidden sm:inline">{activeTaxpayer.businessName}</span>
                </span>
              ) : (
                'Gestión Multi-RUC'
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeTaxpayer && isPeriodLocked && (
              <span
                className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-amber-800"
                title={`Período ${period} cerrado`}
              >
                <Lock className="w-3.5 h-3.5" />
                Cerrado
              </span>
            )}
            <select
              aria-label="Período tributario"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="h-8 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#144587]"
            >
              {PERIOD_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  {getPeriodLabel(p)} ({p})
                </option>
              ))}
            </select>
            {nav !== 'export' && activeTaxpayer && (
              <button
                type="button"
                onClick={() => setNav('export')}
                className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#144587] hover:bg-[#0F356A] text-white text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Exportar TXT
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {loadError && (
            <div className="mb-5">
              <StatusNotice tone="error" title="Error de datos">{loadError}</StatusNotice>
            </div>
          )}
          {loading ? (
            <div className="text-sm text-[#64748B] py-12 text-center">
              Actualizando registros contables...
            </div>
          ) : (
            renderMain()
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <Workspace />
    </ErrorBoundary>
  );
}
