export type Business = {
  id: string;
  name: string;
  currency: string;
};

export type User = {
  id: string;
  email: string;
  role: string;
  business_id: string;
};

export type AuthResult = {
  user: User;
  business: Business;
};

export type Customer = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
};

export type EventRecord = {
  id: string;
  customer_id: string;
  name: string;
  category: string;
  event_date: string;
  venue: string;
  budget: number;
  estimated_expenses: number;
  status: string;
};

export type TaskRecord = {
  id: string;
  event_id: string | null;
  title: string;
  due_at: string | null;
  assigned_to: string;
  status: string;
};

export type InvoiceRecord = {
  invoice: {
    id: string;
    customer_id: string;
    event_id: string | null;
    invoice_number: string;
    description: string;
    amount: number;
    due_at: string | null;
  };
  paid_amount: number;
  outstanding_amount: number;
  payment_status: string;
};

export type ExpenseRecord = {
  id: string;
  event_id: string | null;
  category: string;
  description: string;
  amount: number;
  incurred_at: string;
};

export type Automation = {
  id: string;
  kind: string;
  enabled: boolean;
  customer_messages_approved: boolean;
  updated_at: string;
};

export type AutomationExecution = {
  id: string;
  automation_id: string;
  status: string;
  attempt: number;
  message: string;
  started_at: string;
  completed_at: string | null;
};

export type Dashboard = {
  reporting_period: { start: string; end: string };
  data_source: string;
  currency: string;
  metrics: {
    total_customers: number;
    total_events: number;
    upcoming_events: number;
    completed_events: number;
    cancelled_events: number;
    revenue: number;
    outstanding_payments: number;
    expenses: number;
    net_profit: number;
  };
  charts: {
    monthly_revenue: { period: string; amount: number }[];
    event_bookings: { period: string; count: number }[];
    expense_breakdown: { category: string; amount: number }[];
    payment_status: { status: string; count: number }[];
    customer_growth: { period: string; count: number }[];
    profitable_categories: { category: string; net: number }[];
  };
  upcoming_events: EventRecord[];
  overdue_tasks: TaskRecord[];
};

export type SelectOption = { value: string; label: string };

export type FieldSpec = {
  name: string;
  label: string;
  type?: "text" | "email" | "tel" | "number" | "datetime-local" | "textarea" | "select";
  required?: boolean;
  options?: SelectOption[];
  step?: string;
};
