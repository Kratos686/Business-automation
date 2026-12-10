import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { EChartsOption } from "echarts";
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  FileBarChart,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Plus,
  RefreshCw,
  Search,
  Settings,
  UsersRound,
  WalletCards,
  X,
} from "lucide-react";
import { api, downloadReport } from "./api";
import AuthScreen from "./AuthScreen";
import RecordDialog from "./RecordDialog";
import type {
  AuthResult,
  Automation,
  AutomationExecution,
  Business,
  Customer,
  Dashboard,
  EventRecord,
  ExpenseRecord,
  FieldSpec,
  InvoiceRecord,
  SelectOption,
  TaskRecord,
} from "./types";

const EChartsView = lazy(() => import("./EChartsView"));

type PageId =
  | "dashboard"
  | "customers"
  | "events"
  | "projects"
  | "finance"
  | "assistant"
  | "automations"
  | "reports"
  | "settings";

type NavigationItem = {
  id: PageId;
  label: string;
  icon: typeof LayoutDashboard;
};

type ActionKind = "customer" | "event" | "task" | "invoice" | "expense" | "payment" | "settings";
type DialogState = {
  kind: ActionKind;
  record?: object;
  invoiceId?: string;
  editing?: boolean;
};

type Column<T> = {
  label: string;
  render: (row: T) => ReactNode;
};

const navigation: NavigationItem[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "customers", label: "Customers", icon: UsersRound },
  { id: "events", label: "Events", icon: CalendarDays },
  { id: "projects", label: "Projects & Tasks", icon: CheckSquare },
  { id: "finance", label: "Finance", icon: WalletCards },
  { id: "assistant", label: "AI Assistant", icon: MessageSquareText },
  { id: "automations", label: "Automations", icon: Activity },
  { id: "reports", label: "Reports", icon: FileBarChart },
  { id: "settings", label: "Settings", icon: Settings },
];

const automationLabels: Record<string, string> = {
  upcoming_event_reminders: "Upcoming event reminders",
  pending_payment_reminders: "Pending payment reminders",
  overdue_task_notifications: "Overdue task notifications",
  daily_business_summary: "Daily business summary",
  weekly_revenue_report: "Weekly revenue report",
  new_customer_notifications: "New customer notifications",
};

function localDate(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function selectedPeriod(period: string): { start: string; end: string } {
  const end = new Date();
  const start = new Date(end);
  if (period === "month") start.setDate(1);
  if (period === "30days") start.setDate(start.getDate() - 29);
  if (period === "year") start.setMonth(0, 1);
  return { start: localDate(start), end: localDate(end) };
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: value.includes("T") ? "short" : undefined,
  });
}

function formatAmount(value: number | string | null | undefined, currency: string): string {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) return "—";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(Number(value));
  } catch {
    return `${currency} ${Number(value).toFixed(2)}`;
  }
}

function formatNumber(value: number | undefined): string {
  return value === undefined
    ? "—"
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function chartOption(
  labels: string[],
  values: number[],
  type: "line" | "bar",
  valueName: string,
): EChartsOption | undefined {
  if (!values.length) return undefined;
  return {
    animationDuration: 350,
    grid: { left: 44, right: 18, top: 16, bottom: 30 },
    tooltip: { trigger: "axis" },
    xAxis: {
      type: "category",
      data: labels,
      axisLabel: { color: "#8994a6", fontSize: 9 },
      axisLine: { lineStyle: { color: "#30394a" } },
      axisTick: { show: false },
    },
    yAxis: {
      type: "value",
      name: valueName,
      nameTextStyle: { color: "#7d899d", fontSize: 9 },
      axisLabel: { color: "#8994a6", fontSize: 9 },
      splitLine: { lineStyle: { color: "#252d3b" } },
    },
    series: [{
      type,
      name: valueName,
      data: values,
      smooth: type === "line",
      symbolSize: 6,
      itemStyle: { color: "#c6a878" },
      lineStyle: { color: "#c6a878", width: 2 },
      areaStyle: type === "line" ? { color: "rgba(198,168,120,.1)" } : undefined,
    }],
  };
}

function App() {
  const [auth, setAuth] = useState<AuthResult | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authError, setAuthError] = useState("");
  const [activePage, setActivePage] = useState<PageId>("dashboard");
  const [search, setSearch] = useState("");
  const [recordSearch, setRecordSearch] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [executions, setExecutions] = useState<AutomationExecution[]>([]);
  const [business, setBusiness] = useState<Business | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [period, setPeriod] = useState("month");
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [history, setHistory] = useState<Record<string, unknown> | null>(null);
  const [messages, setMessages] = useState<{ question: string; answer: string; range: string }[]>([]);
  const [assistantQuery, setAssistantQuery] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);

  const page = navigation.find((item) => item.id === activePage) ?? navigation[0];
  const filteredNavigation = useMemo(
    () => navigation.filter((item) => item.label.toLowerCase().includes(search.trim().toLowerCase())),
    [search],
  );
  const dateRange = useMemo(() => selectedPeriod(period), [period]);
  const customerOptions = useMemo<SelectOption[]>(
    () => customers.map((customer) => ({ value: customer.id, label: customer.name })),
    [customers],
  );
  const eventOptions = useMemo<SelectOption[]>(
    () => events.map((event) => ({ value: event.id, label: event.name })),
    [events],
  );
  const fields = useMemo<FieldSpec[]>(() => fieldsForDialog(dialog?.kind, customerOptions, eventOptions), [
    dialog?.kind,
    customerOptions,
    eventOptions,
  ]);
  const initialValues = useMemo(() => dialog?.record ? Object.fromEntries(Object.entries(dialog.record)) : {},
    [dialog?.record]);

  const loadActivePage = useCallback(async () => {
    if (!auth) return;
    setBusy(true);
    setError("");
    try {
      const suffix = recordSearch.trim()
        ? `?q=${encodeURIComponent(recordSearch.trim())}`
        : "";
      if (activePage === "dashboard") {
        const range = selectedPeriod(period);
        const query = new URLSearchParams(range);
        const [result, customerRows, eventRows] = await Promise.all([
          api<Dashboard>(`/dashboard/summary?${query.toString()}`),
          api<Customer[]>("/customers"),
          api<EventRecord[]>("/events"),
        ]);
        setDashboard(result);
        setCustomers(customerRows);
        setEvents(eventRows);
        setBusiness((current) => current ? { ...current, currency: result.currency } : current);
      } else if (activePage === "customers") {
        setCustomers(await api<Customer[]>(`/customers${suffix}`));
      } else if (activePage === "events") {
        setEvents(await api<EventRecord[]>(`/events${suffix}`));
        setCustomers(await api<Customer[]>("/customers"));
      } else if (activePage === "projects") {
        setTasks(await api<TaskRecord[]>(`/tasks${suffix}`));
        setEvents(await api<EventRecord[]>("/events"));
      } else if (activePage === "finance") {
        const [invoiceRows, expenseRows, customerRows, eventRows] = await Promise.all([
          api<InvoiceRecord[]>(`/invoices${suffix}`),
          api<ExpenseRecord[]>(`/expenses${suffix}`),
          api<Customer[]>("/customers"),
          api<EventRecord[]>("/events"),
        ]);
        setInvoices(invoiceRows);
        setExpenses(expenseRows);
        setCustomers(customerRows);
        setEvents(eventRows);
      } else if (activePage === "automations") {
        const [settings, historyRows] = await Promise.all([
          api<Automation[]>("/automations"),
          api<AutomationExecution[]>("/automations/executions"),
        ]);
        setAutomations(settings);
        setExecutions(historyRows);
      } else if (activePage === "settings") {
        const result = await api<Business>("/business");
        setBusiness(result);
      }
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : "Could not load business records.";
      setError(message);
      if (message.includes("Sign in")) setAuth(null);
    } finally {
      setBusy(false);
    }
  }, [activePage, auth, period, recordSearch]);

  useEffect(() => {
    let active = true;
    api<AuthResult>("/auth/me")
      .then((result) => {
        if (active) {
          setAuth(result);
          setBusiness(result.business);
        }
      })
      .catch((authError) => {
        if (active && authError instanceof Error && !authError.message.includes("Sign in")) {
          setAuthError(authError.message);
        }
      })
      .finally(() => {
        if (active) setCheckingAuth(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (auth) void loadActivePage();
  }, [auth, loadActivePage]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function choosePage(id: PageId) {
    setActivePage(id);
    setRecordSearch("");
    setMobileMenuOpen(false);
    setError("");
  }

  function openCreate(kind: ActionKind) {
    const defaultValues: Record<string, unknown> = {};
    if (kind === "event") {
      defaultValues.status = "planned";
      defaultValues.budget = 0;
      defaultValues.estimated_expenses = 0;
    }
    if (kind === "task") defaultValues.status = "open";
    if (kind === "settings" && business) {
      defaultValues.name = business.name;
      defaultValues.currency = business.currency;
    }
    setDialog({ kind, record: defaultValues, editing: false });
  }

  async function submitDialog(values: Record<string, string>) {
    if (!dialog) return;
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {};
      for (const field of fields) {
        const value = values[field.name] ?? "";
        if (!value && !field.required) {
          if (["event_id", "email", "phone", "company", "due_at"].includes(field.name)) payload[field.name] = null;
          if (field.name === "notes") payload[field.name] = "";
          continue;
        }
        payload[field.name] = field.type === "number" ? Number(value) : value;
      }
      const recordId = typeof initialValues.id === "string" ? initialValues.id : null;
      let path = "";
      let method = "POST";
      if (dialog.kind === "customer") {
        path = recordId ? `/customers/${recordId}` : "/customers";
        if (recordId) method = "PATCH";
      } else if (dialog.kind === "event") {
        path = recordId ? `/events/${recordId}` : "/events";
        if (recordId) method = "PATCH";
      } else if (dialog.kind === "task") {
        path = recordId ? `/tasks/${recordId}` : "/tasks";
        if (recordId) method = "PATCH";
      } else if (dialog.kind === "invoice") {
        path = "/invoices";
      } else if (dialog.kind === "expense") {
        path = "/expenses";
      } else if (dialog.kind === "payment" && dialog.invoiceId) {
        path = `/invoices/${dialog.invoiceId}/payments`;
      } else if (dialog.kind === "settings") {
        path = "/business";
        method = "PATCH";
      }
      const result = await api<Business | undefined>(path, { method, body: JSON.stringify(payload) });
      if (dialog.kind === "settings" && result) {
        setBusiness(result);
        setAuth((current) => current ? { ...current, business: result } : current);
      }
      setDialog(null);
      const label = dialog.kind[0].toUpperCase() + dialog.kind.slice(1);
      setNotice(
        dialog.kind === "payment"
          ? "Payment recorded."
          : dialog.kind === "settings"
            ? "Business settings updated."
            : `${label} ${dialog.editing ? "updated" : "created"}.`,
      );
      await loadActivePage();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not save this record.");
    } finally {
      setBusy(false);
    }
  }

  async function removeRecord(path: string, label: string) {
    if (!window.confirm(`Delete this ${label}? This action cannot be undone.`)) return;
    setBusy(true);
    setError("");
    try {
      await api(path, { method: "DELETE" });
      setNotice(`${label[0].toUpperCase()}${label.slice(1)} deleted.`);
      await loadActivePage();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : `Could not delete ${label}.`);
    } finally {
      setBusy(false);
    }
  }

  async function showCustomerHistory(customerId: string) {
    setError("");
    try {
      setHistory(await api<Record<string, unknown>>(`/customers/${customerId}/history`));
    } catch (historyError) {
      setError(historyError instanceof Error ? historyError.message : "Could not load customer history.");
    }
  }

  async function runAssistant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = assistantQuery.trim();
    if (!question) return;
    setAssistantBusy(true);
    setError("");
    try {
      const result = await api<{
        answer: string;
        reporting_period: { start: string; end: string };
      }>("/assistant/owner", {
        method: "POST",
        body: JSON.stringify({ query: question, ...dateRange }),
      });
      setMessages((current) => [
        ...current,
        {
          question,
          answer: result.answer,
          range: `${result.reporting_period.start} — ${result.reporting_period.end}`,
        },
      ]);
      setAssistantQuery("");
    } catch (assistantError) {
      setError(assistantError instanceof Error ? assistantError.message : "Assistant request failed.");
    } finally {
      setAssistantBusy(false);
    }
  }

  async function toggleAutomation(setting: Automation, enabled: boolean) {
    setBusy(true);
    setError("");
    try {
      await api<Automation>(`/automations/${setting.kind}`, {
        method: "PATCH",
        body: JSON.stringify({
          enabled,
          customer_messages_approved: setting.customer_messages_approved,
        }),
      });
      setNotice(`${automationLabels[setting.kind] ?? setting.kind} ${enabled ? "enabled" : "disabled"}.`);
      await loadActivePage();
    } catch (automationError) {
      setError(automationError instanceof Error ? automationError.message : "Could not update automation.");
    } finally {
      setBusy(false);
    }
  }

  async function runAutomation(setting: Automation) {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ message: string }>(`/automations/${setting.kind}/run`, { method: "POST" });
      setNotice(result.message);
      await loadActivePage();
    } catch (automationError) {
      setError(automationError instanceof Error ? automationError.message : "Could not run automation.");
    } finally {
      setBusy(false);
    }
  }

  async function exportReport(format: "csv" | "pdf") {
    setBusy(true);
    setError("");
    try {
      await downloadReport(format, dateRange);
      setNotice(`${format.toUpperCase()} report downloaded.`);
    } catch (reportError) {
      setError(reportError instanceof Error ? reportError.message : "Could not generate the report.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : "Could not sign out.");
      return;
    }
    setAuth(null);
    setDashboard(null);
    setMessages([]);
    setNotice("Signed out.");
  }

  if (checkingAuth) {
    return <main className="auth-shell"><p className="loading-message">Connecting to your secure business workspace…</p></main>;
  }
  if (!auth) {
    return (
      <>
        {authError && <div className="auth-connection-error" role="alert">{authError}</div>}
        <AuthScreen onAuthenticated={(result) => {
          setAuth(result);
          setBusiness(result.business);
          setAuthError("");
        }} />
      </>
    );
  }

  const headerAction = activePage === "customers"
    ? { label: "New customer", kind: "customer" as const }
    : activePage === "events" || activePage === "dashboard"
      ? { label: "New event", kind: "event" as const }
      : activePage === "projects"
        ? { label: "New task", kind: "task" as const }
        : activePage === "finance"
          ? { label: "New invoice", kind: "invoice" as const }
          : null;

  return (
    <div className="app-shell flex min-h-screen">
      {mobileMenuOpen && (
        <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)} />
      )}
      <aside className={`sidebar ${mobileMenuOpen ? "sidebar-open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-symbol">A</div>
          <div>
            <div className="brand-name">AMEERA</div>
            <div className="brand-caption">BUSINESS INTELLIGENCE</div>
          </div>
          <button className="mobile-close icon-button" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div className="workspace-switcher">
          <div className="workspace-icon"><BriefcaseBusiness size={16} /></div>
          <div className="workspace-copy">
            <span>Workspace</span>
            <strong title={business?.name}>{business?.name ?? "Your business"}</strong>
          </div>
          <ChevronDown size={15} className="muted-icon" />
        </div>

        <div className="nav-heading">WORKSPACE</div>
        <nav className="main-navigation" aria-label="Main navigation">
          {filteredNavigation.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={`nav-item ${activePage === id ? "nav-item-active" : ""}`}
              onClick={() => choosePage(id)}
              aria-current={activePage === id ? "page" : undefined}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
            </button>
          ))}
          {filteredNavigation.length === 0 && <p className="nav-empty">No sections match that search.</p>}
        </nav>

        <div className="sidebar-bottom">
          <div className="offline-card">
            <div className="offline-indicator"><span /></div>
            <div>
              <strong>Local AI configured</strong>
              <span>llama3.2:1b · Ollama</span>
            </div>
          </div>
        </div>
      </aside>

      <main className="main-area min-w-0 flex-1">
        <header className="topbar">
          <button className="mobile-menu icon-button" aria-label="Open navigation" onClick={() => setMobileMenuOpen(true)}>
            <Menu size={20} />
          </button>
          <div className="breadcrumb">
            <span>AMEERA</span><span className="breadcrumb-slash">/</span><strong>{page.label}</strong>
          </div>
          <div className="topbar-actions">
            <label className="global-search">
              <Search size={16} />
              <input
                type="search"
                placeholder="Search sections"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search navigation sections"
              />
              <kbd>/</kbd>
            </label>
            <button
              className="icon-button notification-button"
              aria-label="View overdue task notifications"
              title={`${dashboard?.overdue_tasks.length ?? 0} overdue tasks`}
              onClick={() => {
                choosePage("projects");
                setNotice(
                  dashboard?.overdue_tasks.length
                    ? `${dashboard.overdue_tasks.length} overdue task(s) require attention.`
                    : "There are no overdue tasks in the loaded dashboard data.",
                );
              }}
            >
              <Bell size={18} />
              {(dashboard?.overdue_tasks.length ?? 0) > 0 && <span className="notification-mark" />}
            </button>
            <button className="avatar avatar-button" aria-label="Sign out" title={auth.user.email} onClick={() => void signOut()}>
              <LogOut size={14} />
            </button>
          </div>
        </header>

        <div className="page-content mx-auto w-full max-w-[1440px]">
          <div className="page-heading">
            <div>
              <p className="eyebrow">{activePage === "dashboard" ? "BUSINESS OVERVIEW" : "BUSINESS WORKSPACE"}</p>
              <h1>{activePage === "dashboard" ? `Welcome back, ${business?.name ?? "your business"}` : page.label}</h1>
              <p className="page-description">
                {activePage === "dashboard"
                  ? "Your business performance, based on recorded activity."
                  : `Manage ${page.label.toLowerCase()} in one place.`}
              </p>
            </div>
            <div className="heading-actions">
              <button className="button button-secondary" onClick={() => void loadActivePage()} disabled={busy}>
                <RefreshCw size={15} className={busy ? "spin" : ""} />
                {busy ? "Loading" : "Refresh"}
              </button>
              {headerAction && (
                <button className="button button-primary" onClick={() => openCreate(headerAction.kind)}>
                  <Plus size={16} /> {headerAction.label}
                </button>
              )}
              {activePage === "reports" && (
                <button className="button button-primary" onClick={() => void exportReport("pdf")} disabled={busy}>
                  <FileBarChart size={15} /> Generate report
                </button>
              )}
              {activePage === "assistant" && (
                <button className="button button-primary" onClick={() => setMessages([])}>
                  <Plus size={16} /> New conversation
                </button>
              )}
            </div>
          </div>

          {notice && <div className="success-alert" role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss message">×</button></div>}
          {error && (
            <div className="connection-alert" role="alert">
              <div className="alert-symbol">!</div>
              <div><strong>Action could not be completed</strong><span>{error}</span></div>
              <button onClick={() => void loadActivePage()} className="alert-retry">Retry</button>
            </div>
          )}

          {activePage === "dashboard" && (
            <DashboardPage
              dashboard={dashboard}
              currency={business?.currency ?? "USD"}
              period={period}
              onPeriodChange={setPeriod}
              onGoTo={choosePage}
            />
          )}
          {activePage === "customers" && (
            <CustomersPage
              customers={customers}
              search={recordSearch}
              onSearch={setRecordSearch}
              onEdit={(row) => setDialog({ kind: "customer", record: row, editing: true })}
              onDelete={(id) => void removeRecord(`/customers/${id}`, "customer")}
              onHistory={(id) => void showCustomerHistory(id)}
            />
          )}
          {activePage === "events" && (
            <EventsPage
              events={events}
              currency={business?.currency ?? "USD"}
              customers={customers}
              search={recordSearch}
              onSearch={setRecordSearch}
              onEdit={(row) => setDialog({ kind: "event", record: row, editing: true })}
              onDelete={(id) => void removeRecord(`/events/${id}`, "event")}
            />
          )}
          {activePage === "projects" && (
            <TasksPage
              tasks={tasks}
              events={events}
              search={recordSearch}
              onSearch={setRecordSearch}
              onEdit={(row) => setDialog({ kind: "task", record: row, editing: true })}
              onDelete={(id) => void removeRecord(`/tasks/${id}`, "task")}
              onStatus={(task, status) => void api(`/tasks/${task.id}`, {
                method: "PATCH",
                body: JSON.stringify({ status }),
              }).then(loadActivePage).catch((taskError: Error) => setError(taskError.message))}
            />
          )}
          {activePage === "finance" && (
            <FinancePage
              invoices={invoices}
              expenses={expenses}
              customers={customers}
              currency={business?.currency ?? "USD"}
              search={recordSearch}
              onSearch={setRecordSearch}
              onNewExpense={() => openCreate("expense")}
              onPayment={(invoiceId) => setDialog({ kind: "payment", invoiceId })}
              onDeleteExpense={(id) => void removeRecord(`/expenses/${id}`, "expense")}
            />
          )}
          {activePage === "assistant" && (
            <AssistantPage
              messages={messages}
              query={assistantQuery}
              busy={assistantBusy}
              onQuery={setAssistantQuery}
              onSubmit={(event) => void runAssistant(event)}
              range={dateRange}
            />
          )}
          {activePage === "automations" && (
            <AutomationsPage
              settings={automations}
              executions={executions}
              busy={busy}
              onToggle={(setting, enabled) => void toggleAutomation(setting, enabled)}
              onRun={(setting) => void runAutomation(setting)}
            />
          )}
          {activePage === "reports" && (
            <ReportsPage
              dashboard={dashboard}
              currency={business?.currency ?? "USD"}
              busy={busy}
              onExport={(format) => void exportReport(format)}
            />
          )}
          {activePage === "settings" && (
            <SettingsPage
              business={business}
              onEdit={() => openCreate("settings")}
              onSignOut={() => void signOut()}
            />
          )}

          <footer className="page-footer">
            <span>AMEERA Business Intelligence &amp; Automation</span>
            <span>Business data is never estimated or fabricated.</span>
          </footer>
        </div>
      </main>

      {dialog && (
        <RecordDialog
          title={dialogTitle(dialog)}
          fields={fields}
          initial={initialValues}
          submitLabel={dialog.editing || dialog.kind === "settings" ? "Save changes" : "Save record"}
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={(values) => void submitDialog(values)}
        />
      )}
      {history && <HistoryDialog history={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function fieldsForDialog(
  kind: ActionKind | undefined,
  customers: SelectOption[],
  events: SelectOption[],
): FieldSpec[] {
  if (kind === "customer") return [
    { name: "name", label: "Customer name", required: true },
    { name: "email", label: "Email", type: "email" },
    { name: "phone", label: "Phone", type: "tel" },
    { name: "company", label: "Company" },
    { name: "notes", label: "Internal notes", type: "textarea" },
  ];
  if (kind === "event") return [
    { name: "customer_id", label: "Client", type: "select", options: customers, required: true },
    { name: "name", label: "Event name", required: true },
    { name: "category", label: "Category", required: true },
    { name: "event_date", label: "Event date", type: "datetime-local", required: true },
    { name: "venue", label: "Venue" },
    { name: "budget", label: "Budget", type: "number", step: "0.01" },
    { name: "estimated_expenses", label: "Estimated expenses", type: "number", step: "0.01" },
    { name: "status", label: "Status", type: "select", required: true, options: [
      { value: "planned", label: "Planned" },
      { value: "booked", label: "Booked" },
      { value: "in_progress", label: "In progress" },
      { value: "completed", label: "Completed" },
      { value: "cancelled", label: "Cancelled" },
    ] },
  ];
  if (kind === "task") return [
    { name: "event_id", label: "Related event (optional)", type: "select", options: events },
    { name: "title", label: "Task", required: true },
    { name: "due_at", label: "Due date", type: "datetime-local" },
    { name: "assigned_to", label: "Assigned to" },
    { name: "status", label: "Status", type: "select", required: true, options: [
      { value: "open", label: "Open" },
      { value: "in_progress", label: "In progress" },
      { value: "done", label: "Done" },
    ] },
  ];
  if (kind === "invoice") return [
    { name: "customer_id", label: "Client", type: "select", options: customers, required: true },
    { name: "event_id", label: "Related event (optional)", type: "select", options: events },
    { name: "description", label: "Description" },
    { name: "amount", label: "Invoice amount", type: "number", step: "0.01", required: true },
    { name: "due_at", label: "Due date", type: "datetime-local" },
  ];
  if (kind === "expense") return [
    { name: "event_id", label: "Related event (optional)", type: "select", options: events },
    { name: "category", label: "Category", required: true },
    { name: "description", label: "Description" },
    { name: "amount", label: "Amount", type: "number", step: "0.01", required: true },
    { name: "incurred_at", label: "Date incurred", type: "datetime-local" },
  ];
  if (kind === "payment") return [
    { name: "amount", label: "Payment amount", type: "number", step: "0.01", required: true },
    { name: "paid_at", label: "Date received", type: "datetime-local" },
    { name: "method", label: "Payment method" },
    { name: "reference", label: "Reference" },
  ];
  if (kind === "settings") return [
    { name: "name", label: "Business name", required: true },
    { name: "currency", label: "Currency (ISO 4217)", required: true },
  ];
  return [];
}

function dialogTitle(dialog: DialogState): string {
  if (dialog.kind === "payment") return "Record a payment";
  if (dialog.kind === "settings") return "Business settings";
  const label = dialog.kind[0].toUpperCase() + dialog.kind.slice(1);
  return `${dialog.editing ? "Edit" : "New"} ${label.toLowerCase()}`;
}

function Table<T>({
  rows,
  columns,
  empty,
  rowId,
}: {
  rows: T[];
  columns: Column<T>[];
  empty: string;
  rowId: (row: T) => string;
}) {
  if (!rows.length) return <EmptyState title="No records yet" text={empty} />;
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead><tr>{columns.map((column) => <th key={column.label}>{column.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowId(row)}>{columns.map((column) => <td key={column.label}>{column.render(row)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SearchBox({ value, onChange, placeholder = "Search saved records" }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="record-search">
      <Search size={15} />
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  );
}

function DashboardPage({
  dashboard,
  currency,
  period,
  onPeriodChange,
  onGoTo,
}: {
  dashboard: Dashboard | null;
  currency: string;
  period: string;
  onPeriodChange: (value: string) => void;
  onGoTo: (id: PageId) => void;
}) {
  const metrics = dashboard?.metrics;
  const cards = [
    { label: "Total customers", value: formatNumber(metrics?.total_customers), icon: UsersRound },
    { label: "Total events", value: formatNumber(metrics?.total_events), icon: CalendarDays },
    { label: "Upcoming events", value: formatNumber(metrics?.upcoming_events), icon: ArrowUpRight },
    { label: "Completed events", value: formatNumber(metrics?.completed_events), icon: CheckSquare },
    { label: "Cancelled events", value: formatNumber(metrics?.cancelled_events), icon: Activity },
    { label: "Recorded revenue", value: formatAmount(metrics?.revenue, currency), icon: CircleDollarSign },
    { label: "Outstanding payments", value: formatAmount(metrics?.outstanding_payments, currency), icon: WalletCards },
    { label: "Recorded expenses", value: formatAmount(metrics?.expenses, currency), icon: ClipboardList },
    { label: "Net profit", value: formatAmount(metrics?.net_profit, currency), icon: BarChart3 },
  ];
  const charts = dashboard?.charts;
  const currencyOption = (data: { period: string; amount: number }[] | undefined) =>
    chartOption(data?.map((row) => row.period) ?? [], data?.map((row) => Number(row.amount)) ?? [], "line", currency);
  return (
    <>
      <div className="section-title-row">
        <div>
          <h2>Key performance indicators</h2>
          <p>
            {dashboard
              ? `Recorded activity from ${dashboard.reporting_period.start} through ${dashboard.reporting_period.end}.`
              : "Loading saved business records…"}
          </p>
        </div>
        <label className="period-select">
          <CalendarDays size={15} />
          <select value={period} onChange={(event) => onPeriodChange(event.target.value)} aria-label="Reporting period">
            <option value="month">This month</option>
            <option value="30days">Last 30 days</option>
            <option value="year">Year to date</option>
          </select>
          <ChevronDown size={14} />
        </label>
      </div>

      <section className="metric-grid" aria-label="Business metrics">
        {cards.map(({ label, value, icon: Icon }, index) => (
          <article className="metric-card" key={label}>
            <div className={`metric-icon metric-icon-${index % 4}`}><Icon size={17} /></div>
            <span className="metric-label">{label}</span>
            <strong className="metric-value">{value}</strong>
            <span className="metric-footnote">
              {dashboard ? "From recorded business data" : "Waiting for verified records"}
            </span>
          </article>
        ))}
      </section>

      <div className="section-title-row charts-heading">
        <div><h2>Business performance</h2><p>Charts use actual payments, events, expenses, and customer records.</p></div>
        <span className="data-source-label"><span /> VERIFIED RECORDS ONLY</span>
      </div>
      <section className="chart-grid">
        <ChartCard title="Monthly revenue" subtitle="Recorded payments by month" wide option={currencyOption(charts?.monthly_revenue)} />
        <ChartCard
          title="Event bookings"
          subtitle="Event records created by month"
          option={chartOption(
            charts?.event_bookings.map((row) => row.period) ?? [],
            charts?.event_bookings.map((row) => row.count) ?? [],
            "bar",
            "Events",
          )}
        />
        <ChartCard
          title="Expense breakdown"
          subtitle="Recorded expenses by category"
          option={charts?.expense_breakdown.length ? {
            tooltip: { trigger: "item", formatter: "{b}: {c}" },
            legend: { bottom: 0, textStyle: { color: "#9ba5b6", fontSize: 9 } },
            series: [{
              type: "pie",
              radius: ["35%", "68%"],
              center: ["50%", "45%"],
              data: charts.expense_breakdown.map((row) => ({ name: row.category, value: Number(row.amount) })),
              label: { color: "#c9ced7", fontSize: 9 },
              itemStyle: { borderColor: "#171d29", borderWidth: 2 },
            }],
          } : undefined}
        />
        <ChartCard
          title="Payment status"
          subtitle="Invoices grouped by calculated payment state"
          option={charts?.payment_status.length ? {
            tooltip: { trigger: "item" },
            legend: { bottom: 0, textStyle: { color: "#9ba5b6", fontSize: 9 } },
            series: [{
              type: "pie",
              radius: ["35%", "68%"],
              center: ["50%", "45%"],
              data: charts.payment_status.map((row) => ({ name: row.status, value: row.count })),
              label: { color: "#c9ced7", fontSize: 9 },
              itemStyle: { borderColor: "#171d29", borderWidth: 2 },
            }],
          } : undefined}
        />
        <ChartCard
          title="Customer growth"
          subtitle="New customer records by month"
          wide
          option={chartOption(
            charts?.customer_growth.map((row) => row.period) ?? [],
            charts?.customer_growth.map((row) => row.count) ?? [],
            "line",
            "Customers",
          )}
        />
        <ChartCard
          title="Net by event category"
          subtitle="Recorded category-linked payments less expenses"
          option={chartOption(
            charts?.profitable_categories.map((row) => row.category) ?? [],
            charts?.profitable_categories.map((row) => Number(row.net)) ?? [],
            "bar",
            currency,
          )}
        />
      </section>

      <section className="bottom-grid">
        <div className="content-card">
          <div className="card-heading">
            <div><h2>Upcoming events</h2><p>Next scheduled business events</p></div>
            <button className="text-button" onClick={() => onGoTo("events")}>View events <ArrowUpRight size={14} /></button>
          </div>
          <Table
            rows={dashboard?.upcoming_events ?? []}
            rowId={(row) => row.id}
            empty="No upcoming event records are available."
            columns={[
              { label: "Event", render: (row) => row.name },
              { label: "Date", render: (row) => formatDate(row.event_date) },
              { label: "Status", render: (row) => <StatusBadge value={row.status} /> },
            ]}
          />
        </div>
        <div className="content-card">
          <div className="card-heading">
            <div><h2>Tasks & deadlines</h2><p>Overdue items requiring attention</p></div>
            <button className="text-button" onClick={() => onGoTo("projects")}>View tasks <ArrowUpRight size={14} /></button>
          </div>
          <Table
            rows={dashboard?.overdue_tasks ?? []}
            rowId={(row) => row.id}
            empty="No overdue task records."
            columns={[
              { label: "Task", render: (row) => row.title },
              { label: "Due", render: (row) => formatDate(row.due_at) },
              { label: "Status", render: (row) => <StatusBadge value={row.status} /> },
            ]}
          />
        </div>
      </section>
    </>
  );
}

function CustomersPage({
  customers,
  search,
  onSearch,
  onEdit,
  onDelete,
  onHistory,
}: {
  customers: Customer[];
  search: string;
  onSearch: (value: string) => void;
  onEdit: (row: Customer) => void;
  onDelete: (id: string) => void;
  onHistory: (id: string) => void;
}) {
  return (
    <section className="content-card module-card">
      <div className="module-toolbar">
        <div><h2>Customers</h2><p>{customers.length} saved customer record(s)</p></div>
        <SearchBox value={search} onChange={onSearch} />
      </div>
      <Table
        rows={customers}
        rowId={(row) => row.id}
        empty="Add a customer to start recording business history."
        columns={[
          { label: "Customer", render: (row) => <strong>{row.name}</strong> },
          { label: "Contact", render: (row) => <span>{row.email ?? "—"}<small className="cell-subtitle">{row.phone ?? ""}</small></span> },
          { label: "Company", render: (row) => row.company || "—" },
          { label: "Added", render: (row) => formatDate(row.created_at) },
          { label: "Actions", render: (row) => <RowActions onEdit={() => onEdit(row)} onDelete={() => onDelete(row.id)} onHistory={() => onHistory(row.id)} /> },
        ]}
      />
    </section>
  );
}

function EventsPage({
  events,
  currency,
  customers,
  search,
  onSearch,
  onEdit,
  onDelete,
}: {
  events: EventRecord[];
  currency: string;
  customers: Customer[];
  search: string;
  onSearch: (value: string) => void;
  onEdit: (row: EventRecord) => void;
  onDelete: (id: string) => void;
}) {
  const names = new Map(customers.map((customer) => [customer.id, customer.name]));
  return (
    <section className="content-card module-card">
      <div className="module-toolbar">
        <div><h2>Events</h2><p>Scheduled and completed client work</p></div>
        <SearchBox value={search} onChange={onSearch} />
      </div>
      <Table
        rows={events}
        rowId={(row) => row.id}
        empty="Create an event and associate it with a saved customer."
        columns={[
          { label: "Event", render: (row) => <strong>{row.name}</strong> },
          { label: "Client", render: (row) => names.get(row.customer_id) ?? "—" },
          { label: "Category", render: (row) => row.category },
          { label: "Date", render: (row) => formatDate(row.event_date) },
          { label: "Budget", render: (row) => formatAmount(row.budget, currency) },
          { label: "Status", render: (row) => <StatusBadge value={row.status} /> },
          { label: "Actions", render: (row) => <RowActions onEdit={() => onEdit(row)} onDelete={() => onDelete(row.id)} /> },
        ]}
      />
    </section>
  );
}

function TasksPage({
  tasks,
  events,
  search,
  onSearch,
  onEdit,
  onDelete,
  onStatus,
}: {
  tasks: TaskRecord[];
  events: EventRecord[];
  search: string;
  onSearch: (value: string) => void;
  onEdit: (row: TaskRecord) => void;
  onDelete: (id: string) => void;
  onStatus: (task: TaskRecord, status: string) => void;
}) {
  const names = new Map(events.map((event) => [event.id, event.name]));
  return (
    <section className="content-card module-card">
      <div className="module-toolbar">
        <div><h2>Projects &amp; tasks</h2><p>Track responsibilities and due dates</p></div>
        <SearchBox value={search} onChange={onSearch} />
      </div>
      <Table
        rows={tasks}
        rowId={(row) => row.id}
        empty="Create a task to track event deadlines."
        columns={[
          { label: "Task", render: (row) => <strong>{row.title}</strong> },
          { label: "Event", render: (row) => row.event_id ? names.get(row.event_id) ?? "—" : "General" },
          { label: "Due", render: (row) => formatDate(row.due_at) },
          { label: "Assigned to", render: (row) => row.assigned_to || "—" },
          { label: "Status", render: (row) => (
            <select className="status-select" value={row.status} onChange={(event) => onStatus(row, event.target.value)}>
              <option value="open">Open</option><option value="in_progress">In progress</option><option value="done">Done</option>
            </select>
          ) },
          { label: "Actions", render: (row) => <RowActions onEdit={() => onEdit(row)} onDelete={() => onDelete(row.id)} /> },
        ]}
      />
    </section>
  );
}

function FinancePage({
  invoices,
  expenses,
  customers,
  currency,
  search,
  onSearch,
  onNewExpense,
  onPayment,
  onDeleteExpense,
}: {
  invoices: InvoiceRecord[];
  expenses: ExpenseRecord[];
  customers: Customer[];
  currency: string;
  search: string;
  onSearch: (value: string) => void;
  onNewExpense: () => void;
  onPayment: (invoiceId: string) => void;
  onDeleteExpense: (id: string) => void;
}) {
  const names = new Map(customers.map((customer) => [customer.id, customer.name]));
  return (
    <div className="finance-stack">
      <section className="content-card module-card">
        <div className="module-toolbar">
          <div><h2>Invoices &amp; payments</h2><p>Only recorded payments count as revenue</p></div>
          <SearchBox value={search} onChange={onSearch} />
        </div>
        <Table
          rows={invoices}
          rowId={(row) => row.invoice.id}
          empty="Create an invoice to record a customer balance."
          columns={[
            { label: "Invoice", render: (row) => (
              <span>
                <strong>{row.invoice.invoice_number}</strong>
                {row.invoice.description && <small className="cell-subtitle">{row.invoice.description}</small>}
              </span>
            ) },
            { label: "Customer", render: (row) => names.get(row.invoice.customer_id) ?? "—" },
            { label: "Amount", render: (row) => formatAmount(row.invoice.amount, currency) },
            { label: "Paid", render: (row) => formatAmount(row.paid_amount, currency) },
            { label: "Outstanding", render: (row) => formatAmount(row.outstanding_amount, currency) },
            { label: "Status", render: (row) => <StatusBadge value={row.payment_status} /> },
            { label: "Action", render: (row) => row.outstanding_amount > 0
              ? <button className="small-action" onClick={() => onPayment(row.invoice.id)}>Record payment</button>
              : <span className="muted-text">Paid</span> },
          ]}
        />
      </section>
      <section className="content-card module-card">
        <div className="module-toolbar">
          <div><h2>Expenses</h2><p>Actual recorded business expenses</p></div>
          <button className="button button-secondary" onClick={onNewExpense}><Plus size={14} /> Record expense</button>
        </div>
        <Table
          rows={expenses}
          rowId={(row) => row.id}
          empty="No expenses recorded."
          columns={[
            { label: "Category", render: (row) => <strong>{row.category}</strong> },
            { label: "Description", render: (row) => row.description || "—" },
            { label: "Amount", render: (row) => formatAmount(row.amount, currency) },
            { label: "Date", render: (row) => formatDate(row.incurred_at) },
            { label: "Action", render: (row) => <button className="small-action danger-action" onClick={() => onDeleteExpense(row.id)}>Delete</button> },
          ]}
        />
      </section>
    </div>
  );
}

function AssistantPage({
  messages,
  query,
  busy,
  onQuery,
  onSubmit,
  range,
}: {
  messages: { question: string; answer: string; range: string }[];
  query: string;
  busy: boolean;
  onQuery: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  range: { start: string; end: string };
}) {
  return (
    <section className="assistant-panel">
      <div className="assistant-intro">
        <div className="module-placeholder-icon"><MessageSquareText size={22} /></div>
        <div>
          <h2>Owner analytics assistant</h2>
          <p>Answers are calculated from this business's records using validated, read-only analytics. It cannot run arbitrary database queries.</p>
        </div>
      </div>
      <div className="assistant-period">Reporting dates: {range.start} through {range.end}</div>
      <div className="assistant-messages" aria-live="polite">
        {!messages.length && (
          <div className="assistant-examples">
            <span>Try a question using recorded data:</span>
            {["How much revenue did we generate this month?", "How many events are upcoming?", "Which customers have pending payments?", "What are our biggest expenses?"].map((item) => (
              <button key={item} onClick={() => onQuery(item)}>{item}</button>
            ))}
          </div>
        )}
        {messages.map((message, index) => (
          <article className="assistant-exchange" key={`${message.question}-${index}`}>
            <div className="assistant-question"><strong>You</strong><span>{message.question}</span></div>
            <div className="assistant-answer">
              <strong>AMEERA</strong>
              <p>{message.answer}</p>
              <small>Recorded business data · {message.range}</small>
            </div>
          </article>
        ))}
      </div>
      <form className="assistant-form" onSubmit={onSubmit}>
        <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Ask about your business records…" maxLength={500} />
        <button className="button button-primary" type="submit" disabled={busy || !query.trim()}>
          {busy ? "Calculating…" : "Ask"}
        </button>
      </form>
    </section>
  );
}

function AutomationsPage({
  settings,
  executions,
  busy,
  onToggle,
  onRun,
}: {
  settings: Automation[];
  executions: AutomationExecution[];
  busy: boolean;
  onToggle: (setting: Automation, enabled: boolean) => void;
  onRun: (setting: Automation) => void;
}) {
  return (
    <div className="finance-stack">
      <section className="automation-grid">
        {settings.map((setting) => (
          <article className="automation-card" key={setting.id}>
            <div className="automation-card-heading">
              <div className="metric-icon"><Activity size={17} /></div>
              <StatusBadge value={setting.enabled ? "enabled" : "disabled"} />
            </div>
            <h2>{automationLabels[setting.kind] ?? setting.kind}</h2>
            <p>
              {setting.kind.includes("reminder") || setting.kind.includes("notifications")
                ? "Scans saved records and logs matching work. No customer messages are sent."
                : "Runs an owner-only scan against recorded business data and stores its result."}
            </p>
            <div className="automation-actions">
              <label className="toggle-control">
                <input type="checkbox" checked={setting.enabled} disabled={busy} onChange={(event) => onToggle(setting, event.target.checked)} />
                <span>Enabled</span>
              </label>
              <button className="button button-secondary" disabled={busy || !setting.enabled} onClick={() => onRun(setting)}>Run now</button>
            </div>
          </article>
        ))}
        {!settings.length && <EmptyState title="No automation settings" text="Refresh after signing in as the business owner." />}
      </section>
      <section className="content-card module-card">
        <div className="module-toolbar"><div><h2>Execution history</h2><p>Recent runs and their recorded outcomes</p></div></div>
        <Table
          rows={executions}
          rowId={(row) => row.id}
          empty="No automation runs have been recorded."
          columns={[
            { label: "Automation", render: (row) => automationLabels[settings.find((setting) => setting.id === row.automation_id)?.kind ?? ""] ?? "Automation" },
            { label: "Started", render: (row) => formatDate(row.started_at) },
            { label: "Status", render: (row) => <StatusBadge value={row.status} /> },
            { label: "Result", render: (row) => row.message },
            { label: "Attempt", render: (row) => row.attempt },
          ]}
        />
      </section>
    </div>
  );
}

function ReportsPage({
  dashboard,
  currency,
  busy,
  onExport,
}: {
  dashboard: Dashboard | null;
  currency: string;
  busy: boolean;
  onExport: (format: "csv" | "pdf") => void;
}) {
  const metrics = dashboard?.metrics;
  return (
    <div className="report-page">
      <section className="content-card report-summary">
        <div className="card-heading">
          <div>
            <h2>Business summary report</h2>
            <p>Period: {dashboard ? `${dashboard.reporting_period.start} — ${dashboard.reporting_period.end}` : "Loading…"}</p>
          </div>
          <span className="data-source-label"><span /> RECORDED DATA</span>
        </div>
        <div className="report-metrics">
          {[
            ["Recorded revenue", formatAmount(metrics?.revenue, currency)],
            ["Outstanding payments", formatAmount(metrics?.outstanding_payments, currency)],
            ["Recorded expenses", formatAmount(metrics?.expenses, currency)],
            ["Net profit", formatAmount(metrics?.net_profit, currency)],
            ["Customers", formatNumber(metrics?.total_customers)],
            ["Events", formatNumber(metrics?.total_events)],
          ].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        <p className="report-definition">Revenue is recorded payments; net profit is recorded payments minus recorded expenses. Invoices are not counted as paid unless a payment record exists.</p>
        <div className="report-actions">
          <button className="button button-secondary" disabled={busy} onClick={() => onExport("csv")}>Export CSV</button>
          <button className="button button-primary" disabled={busy} onClick={() => onExport("pdf")}>Export PDF</button>
        </div>
      </section>
    </div>
  );
}

function SettingsPage({
  business,
  onEdit,
  onSignOut,
}: {
  business: Business | null;
  onEdit: () => void;
  onSignOut: () => void;
}) {
  return (
    <section className="content-card settings-card">
      <div className="module-toolbar"><div><h2>Business settings</h2><p>Workspace and account configuration</p></div></div>
      <dl className="settings-list">
        <div><dt>Business name</dt><dd>{business?.name ?? "—"}</dd></div>
        <div><dt>Currency</dt><dd>{business?.currency ?? "—"}</dd></div>
        <div><dt>Data isolation</dt><dd>Records scoped to this business</dd></div>
        <div><dt>Authentication</dt><dd>Secure owner session</dd></div>
      </dl>
      <div className="report-actions">
        <button className="button button-primary" onClick={onEdit}>Edit business settings</button>
        <button className="button button-secondary" onClick={onSignOut}>Sign out</button>
      </div>
    </section>
  );
}

function ChartCard({
  title,
  subtitle,
  wide = false,
  option,
}: {
  title: string;
  subtitle: string;
  wide?: boolean;
  option?: EChartsOption;
}) {
  return (
    <article className={`chart-card ${wide ? "chart-card-wide" : ""}`}>
      <div className="chart-card-heading"><div><h3>{title}</h3><p>{subtitle}</p></div></div>
      {option ? (
        <Suspense fallback={<div className="empty-chart">Loading chart…</div>}>
          <EChartsView option={option} />
        </Suspense>
      ) : <div className="empty-chart"><span>No recorded data</span></div>}
    </article>
  );
}

function RowActions({
  onEdit,
  onDelete,
  onHistory,
}: {
  onEdit: () => void;
  onDelete: () => void;
  onHistory?: () => void;
}) {
  return (
    <div className="row-actions">
      {onHistory && <button className="small-action" onClick={onHistory}>History</button>}
      <button className="small-action" onClick={onEdit}>Edit</button>
      <button className="small-action danger-action" onClick={onDelete}>Delete</button>
    </div>
  );
}

function StatusBadge({ value }: { value: string }) {
  return <span className={`status-badge status-${value.replaceAll("_", "-")}`}>{value.replaceAll("_", " ")}</span>;
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty-state">
      <div className="empty-state-mark"><ClipboardList size={18} /></div>
      <strong>{title}</strong><span>{text}</span>
    </div>
  );
}

function HistoryDialog({ history, onClose }: { history: Record<string, unknown>; onClose: () => void }) {
  const customer = history.customer as Customer | undefined;
  const customerEvents = (history.events as EventRecord[] | undefined) ?? [];
  const customerTasks = (history.tasks as TaskRecord[] | undefined) ?? [];
  const customerInvoices = (history.invoices as {
    invoice_number: string;
    amount: number;
    paid_amount: number;
    outstanding_amount: number;
  }[] | undefined) ?? [];
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="record-dialog history-dialog" role="dialog" aria-modal="true" aria-labelledby="history-title">
        <div className="dialog-heading">
          <h2 id="history-title">{customer?.name ?? "Customer"} history</h2>
          <button type="button" className="icon-button" aria-label="Close history" onClick={onClose}>×</button>
        </div>
        <p className="muted-text">{customer?.email ?? "No email"} · {customer?.phone ?? "No phone"}</p>
        <h3>Events ({customerEvents.length})</h3>
        {customerEvents.map((event) => <p className="history-line" key={event.id}>{event.name} · {formatDate(event.event_date)} · {event.status}</p>)}
        <h3>Tasks ({customerTasks.length})</h3>
        {customerTasks.map((task) => <p className="history-line" key={task.id}>{task.title} · {task.status}</p>)}
        <h3>Invoices ({customerInvoices.length})</h3>
        {customerInvoices.map((invoice) => <p className="history-line" key={invoice.invoice_number}>{invoice.invoice_number} · Amount {invoice.amount} · Outstanding {invoice.outstanding_amount}</p>)}
      </section>
    </div>
  );
}

export default App;
