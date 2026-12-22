import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Percent,
  ReceiptText,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingCart,
  UserCog,
  Target,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import {
  CardsGridSkeleton,
  DashboardSkeleton,
  PosSkeleton,
  TableViewSkeleton,
} from './components/Skeleton';
import { ApiError, FirestoreDiagnostic, api, setUnauthorizedHandler } from './services/apiClient';
import { printDbDiagnostic } from './services/dbDiagnostic';

const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const PosView = lazy(() =>
  import('./components/PosView').then((m) => ({ default: m.PosView }))
);
const InvoicesView = lazy(() =>
  import('./components/InvoicesView').then((m) => ({ default: m.InvoicesView }))
);
const CustomersView = lazy(() =>
  import('./components/CustomersView').then((m) => ({ default: m.CustomersView }))
);
const DebtsView = lazy(() =>
  import('./components/DebtsView').then((m) => ({ default: m.DebtsView }))
);
const InventoryView = lazy(() =>
  import('./components/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const OffersView = lazy(() =>
  import('./components/OffersView').then((m) => ({ default: m.OffersView }))
);
const RepReportsView = lazy(() =>
  import('./components/RepReportsView').then((m) => ({ default: m.RepReportsView }))
);
const SupervisorReportsView = lazy(() =>
  import('./components/SupervisorReportsView').then((m) => ({ default: m.SupervisorReportsView }))
);
const ManagerReportsView = lazy(() =>
  import('./components/ManagerReportsView').then((m) => ({ default: m.ManagerReportsView }))
);
const TargetsView = lazy(() =>
  import('./components/TargetsView').then((m) => ({ default: m.TargetsView }))
);
const UsersView = lazy(() =>
  import('./components/UsersView').then((m) => ({ default: m.UsersView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const InvoicePrintModal = lazy(() =>
  import('./components/InvoicePrintModal').then((m) => ({ default: m.InvoicePrintModal }))
);
import {
  AppUser,
  BusinessSettings,
  Customer,
  DebtRecord,
  GovernorateConfig,
  Invoice,
  NavSection,
  Payment,
  PriceDiscountOffer,
  Product,
  PromoOffer,
  USER_ROLE_LABELS,
} from './types';

function SalesWorkspace() {
  useEffect(() => {
    printDbDiagnostic();
  }, []);

  // Keep Bearer session token strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return typeof window !== 'undefined' && localStorage.getItem('yasir_theme') === 'dark';
  });

  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [governorates, setGovernorates] = useState<GovernorateConfig[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [debts, setDebts] = useState<DebtRecord[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [promos, setPromos] = useState<PromoOffer[]>([]);
  const [discountOffers, setDiscountOffers] = useState<PriceDiscountOffer[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [workspaceDiagnostic, setWorkspaceDiagnostic] = useState<FirestoreDiagnostic | null>(null);
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [sessionChecking, setSessionChecking] = useState(true);
  const [posCustomerId, setPosCustomerId] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('yasir_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('yasir_theme', 'light');
    }
  }, [darkMode]);

  const handleLogout = useCallback(() => {
    api.logout().catch(() => {});
    setToken(null);
    setCurrentUser(null);
    setProducts([]);
    setCustomers([]);
    setInvoices([]);
    setPayments([]);
    setDebts([]);
    setUsers([]);
    setPromos([]);
    setDiscountOffers([]);
    setSettings(null);
    setGovernorates([]);
    setWorkspaceError(null);
    setWorkspaceDiagnostic(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((msg) => {
      setSessionNotice(msg || 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.');
      setToken(null);
      setCurrentUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const lastSessionRefreshRef = useRef<number>(Date.now());

  // Keep active user session fresh automatically every 6 hours and when tab returns to foreground (throttled)
  useEffect(() => {
    if (!token) return;
    const doRefresh = () => {
      lastSessionRefreshRef.current = Date.now();
      api
        .refreshSession(token)
        .then((res) => {
          if (res?.token) setToken(res.token);
        })
        .catch(() => {
          // 401 is handled globally by unauthorizedHandler
        });
    };
    const timer = window.setInterval(doRefresh, 1000 * 60 * 60 * 6);
    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastSessionRefreshRef.current >= 1000 * 60 * 5
      ) {
        doRefresh();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [token]);

  const loadWorkspace = useCallback(
    async (authToken: string) => {
      setDataLoading(true);
      setWorkspaceError(null);
      setWorkspaceDiagnostic(null);
      try {
        const data = await api.getWorkspace(authToken);
        setSettings(data?.settings ?? null);
        setGovernorates(Array.isArray(data?.governorates) ? data.governorates : []);
        setProducts(Array.isArray(data?.products) ? data.products : []);
        setCustomers(Array.isArray(data?.customers) ? data.customers : []);
        setInvoices(Array.isArray(data?.invoices) ? data.invoices : []);
        setPayments(Array.isArray(data?.payments) ? data.payments : []);
        setDebts(Array.isArray(data?.debts) ? data.debts : []);
        const loadedUsers = Array.isArray(data?.users) ? data.users : [];
        setUsers(loadedUsers);
        setCurrentUser((prev) => {
          if (!prev) return prev;
          const match = loadedUsers.find((u) => u.id === prev.id);
          return match || prev;
        });
        setPromos(Array.isArray(data?.promos) ? data.promos : []);
        setDiscountOffers(Array.isArray(data?.discountOffers) ? data.discountOffers : []);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleLogout();
          return;
        }
        setWorkspaceError(err instanceof Error ? err.message : 'تعذر تحميل بيانات النظام.');
        setWorkspaceDiagnostic(err instanceof ApiError ? err.firestoreDiagnostic ?? null : null);
      } finally {
        setDataLoading(false);
      }
    },
    [handleLogout]
  );

  const handleAuthenticated = async (authToken: string, user: AppUser) => {
    setSessionNotice(null);
    setToken(authToken);
    setCurrentUser(user);
    setActiveSection(user.role === 'data_entry' ? 'inventory' : 'dashboard');
    await loadWorkspace(authToken);
  };

  // Restore persistent HttpOnly cookie session on initial load / browser refresh
  useEffect(() => {
    let active = true;
    api
      .getSession()
      .then(async (res) => {
        if (!active) return;
        if (res?.authenticated && res.token && res.user) {
          setSessionNotice(null);
          setToken(res.token);
          setCurrentUser(res.user);
          setActiveSection(res.user.role === 'data_entry' ? 'inventory' : 'dashboard');
          await loadWorkspace(res.token);
        }
      })
      .catch(() => {
        // Ignore transient startup checks; LoginScreen handles DB diagnostics
      })
      .finally(() => {
        if (active) setSessionChecking(false);
      });
    return () => {
      active = false;
    };
  }, [loadWorkspace]);

  const handleRefresh = useCallback(async () => {
    if (!token) return;
    await loadWorkspace(token);
  }, [token, loadWorkspace]);

  const isAdmin = currentUser?.role === 'admin';
  const isSalesManager = currentUser?.role === 'sales_manager';
  const isSupervisor = currentUser?.role === 'supervisor';
  const isRep = currentUser?.role === 'rep';
  const canManageUsers = isAdmin;
  const isDataEntry = currentUser?.role === 'data_entry';

  const navItems = useMemo(() => {
    if (isDataEntry) {
      return [
        { id: 'inventory' as NavSection, label: 'المخزون والمواد', icon: Package },
        { id: 'offers' as NavSection, label: 'العروض والتخفيضات', icon: Percent },
        { id: 'customers' as NavSection, label: 'العملاء', icon: Users },
        { id: 'targets' as NavSection, label: 'أهداف المبيعات', icon: Target },
        { id: 'dashboard' as NavSection, label: 'لوحة التحكم', icon: LayoutDashboard },
      ];
    }
    if (isRep) {
      return [
        { id: 'dashboard' as NavSection, label: 'لوحة التحكم', icon: LayoutDashboard },
        { id: 'pos' as NavSection, label: 'نقطة البيع', icon: ShoppingCart },
        { id: 'invoices' as NavSection, label: 'الفواتير', icon: ReceiptText },
        { id: 'customers' as NavSection, label: 'العملاء', icon: Users },
        { id: 'debts' as NavSection, label: 'الديون', icon: Wallet },
        { id: 'inventory' as NavSection, label: 'المخزون والمواد', icon: Package },
        { id: 'offers' as NavSection, label: 'العروض والتخفيضات', icon: Percent },
        { id: 'reps_reports' as NavSection, label: 'تقارير المندوبين', icon: Users },
      ];
    }
    if (isSupervisor) {
      return [
        { id: 'dashboard' as NavSection, label: 'لوحة التحكم', icon: LayoutDashboard },
        { id: 'pos' as NavSection, label: 'نقطة البيع', icon: ShoppingCart },
        { id: 'invoices' as NavSection, label: 'الفواتير', icon: ReceiptText },
        { id: 'customers' as NavSection, label: 'العملاء', icon: Users },
        { id: 'debts' as NavSection, label: 'الديون', icon: Wallet },
        { id: 'inventory' as NavSection, label: 'المخزون والمواد', icon: Package },
        { id: 'offers' as NavSection, label: 'العروض والتخفيضات', icon: Percent },
        { id: 'reps_reports' as NavSection, label: 'تقارير المندوبين', icon: Users },
        { id: 'supervisors_reports' as NavSection, label: 'تقارير المشرفين', icon: ShieldCheck },
        { id: 'targets' as NavSection, label: 'أهداف المبيعات', icon: Target },
      ];
    }
    const base: {
      id: NavSection;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
    }[] = [
      { id: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
      { id: 'pos', label: 'نقطة البيع', icon: ShoppingCart },
      { id: 'invoices', label: 'الفواتير', icon: ReceiptText },
      { id: 'customers', label: 'العملاء', icon: Users },
      { id: 'debts', label: 'الديون', icon: Wallet },
      { id: 'inventory', label: 'المخزون والمواد', icon: Package },
      { id: 'offers', label: 'العروض والتخفيضات', icon: Percent },
      { id: 'reps_reports', label: 'تقارير المندوبين', icon: Users },
      { id: 'supervisors_reports', label: 'تقارير المشرفين', icon: ShieldCheck },
      { id: 'managers_reports', label: 'تقارير المدراء', icon: Building2 },
      { id: 'targets', label: 'أهداف المبيعات', icon: Target },
    ];
    if (canManageUsers) {
      base.push({ id: 'users', label: 'إدارة المستخدمين', icon: UserCog });
    }
    if (isAdmin) {
      base.push({ id: 'settings', label: 'الإعدادات', icon: Settings });
    }
    return base;
  }, [isAdmin, isSalesManager, isSupervisor, isRep, canManageUsers, isDataEntry]);

  const invoiceCount = Array.isArray(invoices) ? invoices.length : 0;
  const nextInvoiceNumber = useMemo(() => `YSR-${1001 + invoiceCount}`, [invoiceCount]);

  if (!token || !currentUser) {
    return (
      <LoginScreen
        onAuthenticated={handleAuthenticated}
        sessionNotice={sessionNotice}
        checkingSession={sessionChecking}
      />
    );
  }

  const currentNavLabel = navItems.find((n) => n.id === activeSection)?.label || 'لوحة التحكم';

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop / Laptop Sidebar (240px on lg, 260px on xl) */}
      <aside className="no-print hidden lg:flex w-[240px] xl:w-[260px] shrink-0 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex-col justify-between sticky top-0 h-dvh overflow-y-auto">
        <div className="p-5 space-y-6">
          <div className="flex items-center gap-3 px-2">
            <img
              src="/assets/aistudio/kallah_branch_1241x930_125762b1.jpg"
              alt="شعار كالة للمبيعات"
              className="w-12 h-9 rounded-lg object-cover object-[42%_26%] border border-slate-200 dark:border-slate-700 shadow-sm shrink-0"
            />
            <div className="min-w-0">
              <div className="font-display font-bold text-base text-slate-900 dark:text-slate-100 truncate">
                Kallah-Iraq
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                إدارة المبيعات
              </div>
            </div>
          </div>

          <nav className="space-y-1" aria-label="القائمة الرئيسية">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* User Profile Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-3">
            {!avatarFailed ? (
              <img
                src="/src/assets/images/yasir_rep_avatar_1795596445838.jpg"
                alt={currentUser.displayName}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-9 h-9 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-xs font-bold shrink-0">
                {(currentUser.displayName || 'K').slice(0, 1)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {currentUser.displayName === 'المدير العام (Admin)'
                  ? 'المدير العام للتطبيق (Admin)'
                  : currentUser.displayName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {USER_ROLE_LABELS[currentUser.role] || currentUser.role} ·{' '}
                {currentUser.assignedZone === 'كل المناطق'
                  ? 'كل المحافظات'
                  : currentUser.assignedZone}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>تسجيل الخروج</span>
          </button>

          <p className="text-[10px] leading-relaxed text-slate-400 dark:text-slate-500 text-center pt-1">
            برمجة وتصميم المهندس ياسر عامر المعجون
          </p>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full p-5 flex flex-col justify-between gap-6 z-10 overflow-y-auto pb-safe">
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/assets/aistudio/kallah_branch_1241x930_125762b1.jpg"
                    alt="شعار كالة للمبيعات"
                    className="w-10 h-8 rounded-lg object-cover object-[42%_26%] border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                  <span className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                    Kallah-Iraq · المبيعات
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="إغلاق القائمة"
                  className="p-1.5 text-slate-500 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveSection(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                        active
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>

              <p className="text-[10px] leading-relaxed text-slate-400 dark:text-slate-500 text-center">
                برمجة وتصميم المهندس ياسر عامر المعجون
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="فتح القائمة"
              className="lg:hidden p-2 -mr-2 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <img
                src="/assets/aistudio/kallah_branch_1241x930_125762b1.jpg"
                alt="شعار كالة"
                className="w-9 h-7 rounded-md object-cover object-[42%_26%] border border-slate-200 dark:border-slate-700 shrink-0 sm:hidden"
              />
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap shrink-0">
                Kallah-Iraq
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-slate-100 truncate">
                {currentNavLabel}
              </h1>
            </div>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-6 lg:p-8 pb-36 sm:pb-40 lg:pb-8 max-w-[1440px] w-full mx-auto space-y-4 sm:space-y-5">
          {workspaceError && (
            <div
              role="alert"
              className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-4 space-y-2.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-sm text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>{workspaceError}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={dataLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>إعادة المحاولة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceError(null);
                      setWorkspaceDiagnostic(null);
                    }}
                    aria-label="إغلاق التنبيه"
                    className="p-1.5 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 rounded-lg cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {workspaceDiagnostic && (
                <div className="p-3 rounded-lg bg-white/80 dark:bg-slate-900/80 border border-amber-200/80 dark:border-amber-900/70 text-xs space-y-1 text-slate-700 dark:text-slate-300">
                  <div className="font-bold text-amber-900 dark:text-amber-200">
                    التشخيص التقني للمطور: {workspaceDiagnostic.categoryLabel}
                  </div>
                  <div dir="ltr" className="font-mono text-[11px] text-slate-600 dark:text-slate-400 break-all">
                    projectId=&quot;{workspaceDiagnostic.projectId}&quot; · db=&quot;{workspaceDiagnostic.databaseId}&quot; · code={String(workspaceDiagnostic.code)} · reason={workspaceDiagnostic.category}
                  </div>
                  <div>{workspaceDiagnostic.developerSummary}</div>
                  <div className="text-slate-600 dark:text-slate-400">{workspaceDiagnostic.developerHint}</div>
                </div>
              )}
            </div>
          )}
          {activeSection === 'dashboard' && (
            <Suspense fallback={<DashboardSkeleton />}>
              <DashboardView
                token={token}
                currentUser={currentUser}
                governorates={governorates}
                users={users}
                products={products}
                customers={customers}
                invoices={invoices}
                payments={payments}
                loading={dataLoading}
                onNavigate={setActiveSection}
                onOpenInvoice={setPrintInvoice}
              />
            </Suspense>
          )}

          {activeSection === 'pos' && !isDataEntry && (
            <Suspense fallback={<PosSkeleton />}>
              <PosView
                token={token}
                userRole={currentUser.role}
                userGovernorate={currentUser.assignedZone}
                governorates={governorates}
                users={users}
                products={products}
                customers={customers}
                debts={debts}
                loading={dataLoading}
                initialCustomerId={posCustomerId}
                onClearInitialCustomer={() => setPosCustomerId(null)}
                nextInvoiceNumber={nextInvoiceNumber}
                onRefresh={handleRefresh}
                onInvoiceCreated={setPrintInvoice}
              />
            </Suspense>
          )}

          {activeSection === 'invoices' && !isDataEntry && (
            <Suspense fallback={<TableViewSkeleton rows={8} cols={7} />}>
              <InvoicesView
                token={token}
                isAdmin={isAdmin}
                userRole={currentUser.role}
                governorates={governorates}
                invoices={invoices}
                customers={customers}
                products={products}
                users={users}
                settings={settings}
                loading={dataLoading}
                onRefresh={handleRefresh}
                onPrintInvoice={setPrintInvoice}
              />
            </Suspense>
          )}

          {activeSection === 'customers' && (
            <Suspense fallback={<TableViewSkeleton rows={8} cols={6} />}>
              <CustomersView
                token={token}
                isAdmin={isAdmin}
                userRole={currentUser.role}
                currentUserName={currentUser.displayName}
                currentUserRepCode={currentUser.repCode}
                userGovernorate={currentUser.assignedZone}
                governorates={governorates}
                customers={customers}
                debts={debts}
                invoices={invoices}
                payments={payments}
                users={users}
                loading={dataLoading}
                onStartPosForCustomer={(customerId) => {
                  setPosCustomerId(customerId);
                  setActiveSection('pos');
                }}
                onNavigate={setActiveSection}
                onRefresh={handleRefresh}
              />
            </Suspense>
          )}

          {activeSection === 'debts' && !isDataEntry && (
            <Suspense fallback={<TableViewSkeleton rows={8} cols={7} />}>
              <DebtsView
                token={token}
                currentUser={currentUser}
                governorates={governorates}
                users={users}
                debts={debts}
                customers={customers}
                invoices={invoices}
                payments={payments}
                loading={dataLoading}
                onRefresh={handleRefresh}
              />
            </Suspense>
          )}

          {activeSection === 'inventory' && (
            <Suspense fallback={<CardsGridSkeleton count={8} />}>
              <InventoryView
                token={token}
                userRole={currentUser.role}
                userGovernorate={currentUser.assignedZone}
                governorates={governorates}
                products={products}
                promos={promos}
                loading={dataLoading}
                onRefresh={handleRefresh}
                onOpenOffers={() => setActiveSection('offers')}
              />
            </Suspense>
          )}

          {activeSection === 'offers' && (
            <Suspense fallback={<TableViewSkeleton rows={7} cols={7} showToolbar />}>
              <OffersView
                token={token}
                userRole={currentUser.role}
                userGovernorate={currentUser.assignedZone}
                governorates={governorates}
                products={products}
                promos={promos}
                discountOffers={discountOffers}
                loading={dataLoading}
                onRefresh={handleRefresh}
              />
            </Suspense>
          )}

          {activeSection === 'reps_reports' && !isDataEntry && (
            <Suspense fallback={<TableViewSkeleton rows={8} cols={6} />}>
              <RepReportsView
                token={token}
                currentUser={currentUser}
                governorates={governorates}
                users={users}
                invoices={invoices}
                customers={customers}
                products={products}
                loading={dataLoading}
              />
            </Suspense>
          )}

          {activeSection === 'supervisors_reports' && !isDataEntry && !isRep && (
            <Suspense fallback={<TableViewSkeleton rows={8} cols={6} />}>
              <SupervisorReportsView
                token={token}
                currentUser={currentUser}
                governorates={governorates}
                users={users}
                invoices={invoices}
                customers={customers}
                products={products}
                loading={dataLoading}
              />
            </Suspense>
          )}

          {activeSection === 'managers_reports' && !isDataEntry && (isAdmin || isSalesManager) && (
            <Suspense fallback={<TableViewSkeleton rows={8} cols={6} />}>
              <ManagerReportsView
                token={token}
                currentUser={currentUser}
                governorates={governorates}
                users={users}
                invoices={invoices}
                customers={customers}
                products={products}
                loading={dataLoading}
              />
            </Suspense>
          )}

          {activeSection === 'targets' && (
            <Suspense fallback={<TableViewSkeleton rows={8} cols={6} />}>
              <TargetsView
                token={token}
                currentUser={currentUser}
                governorates={governorates}
                users={users}
              />
            </Suspense>
          )}

          {activeSection === 'users' && canManageUsers && (
            <Suspense fallback={<TableViewSkeleton rows={6} cols={5} />}>
              <UsersView
                token={token}
                currentUserId={currentUser.id}
                currentUserRole={currentUser.role}
                currentUserZone={currentUser.assignedZone}
                governorates={governorates}
                users={users}
                loading={dataLoading}
                onRefresh={handleRefresh}
              />
            </Suspense>
          )}

          {activeSection === 'settings' && isAdmin && (
            <Suspense fallback={<DashboardSkeleton />}>
              <SettingsView
                token={token}
                settings={settings}
                governorates={governorates}
                darkMode={darkMode}
                onToggleDarkMode={() => setDarkMode((d) => !d)}
                onRefresh={handleRefresh}
              />
            </Suspense>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="التنقل السريع"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className={`grid h-16 ${isDataEntry ? 'grid-cols-4' : 'grid-cols-5'}`}>
          {(isDataEntry
            ? [
                { id: 'inventory' as NavSection, label: 'المخزون', icon: Package },
                { id: 'customers' as NavSection, label: 'العملاء', icon: Users },
                { id: 'dashboard' as NavSection, label: 'الرئيسية', icon: LayoutDashboard },
              ]
            : [
                { id: 'dashboard' as NavSection, label: 'الرئيسية', icon: LayoutDashboard },
                { id: 'pos' as NavSection, label: 'البيع', icon: ShoppingCart },
                { id: 'invoices' as NavSection, label: 'الفواتير', icon: ReceiptText },
                { id: 'customers' as NavSection, label: 'العملاء', icon: Users },
              ]
          ).map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
                  active
                    ? 'text-teal-700 dark:text-teal-400 font-bold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
              ['debts', 'inventory', 'offers', 'reps_reports', 'supervisors_reports', 'managers_reports', 'targets', 'users', 'settings'].includes(activeSection) && !isDataEntry
                ? 'text-teal-700 dark:text-teal-400 font-bold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span>المزيد</span>
          </button>
        </div>
      </nav>

      {printInvoice && (
        <Suspense fallback={null}>
          <InvoicePrintModal
            invoice={printInvoice}
            customers={customers}
            products={products}
            users={users}
            settings={settings}
            governorates={governorates}
            onClose={() => setPrintInvoice(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SalesWorkspace />
    </ErrorBoundary>
  );
}
