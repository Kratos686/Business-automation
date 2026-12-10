from datetime import datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from business_api.models import (
    AutomationExecution,
    AutomationSetting,
    Customer,
    Event,
    Invoice,
    Payment,
    Task,
    User,
)

AUTOMATION_CATALOG = (
    ("upcoming_event_reminders", "Upcoming event reminders"),
    ("pending_payment_reminders", "Pending payment reminders"),
    ("overdue_task_notifications", "Overdue task notifications"),
    ("daily_business_summary", "Daily business summary"),
    ("weekly_revenue_report", "Weekly revenue report"),
    ("new_customer_notifications", "New customer notifications"),
)


def scan_automation(session: Session, user: User, kind: str) -> str:
    now = datetime.now(timezone.utc)
    if kind == "upcoming_event_reminders":
        count = session.scalar(
            select(func.count(Event.id)).where(
                Event.business_id == user.business_id,
                Event.event_date >= now,
                Event.event_date < now + timedelta(days=7),
                Event.status.in_(("planned", "booked", "in_progress")),
            )
        ) or 0
        matching = f"{count} upcoming event(s) in the next 7 days"
    elif kind == "pending_payment_reminders":
        rows = session.execute(
            select(Invoice.id, Invoice.amount).where(Invoice.business_id == user.business_id)
        ).all()
        paid_totals = dict(
            session.execute(
                select(Payment.invoice_id, func.coalesce(func.sum(Payment.amount), Decimal("0")))
                .where(Payment.business_id == user.business_id)
                .group_by(Payment.invoice_id)
            ).all()
        )
        count = sum(int(amount > paid_totals.get(invoice_id, Decimal("0"))) for invoice_id, amount in rows)
        matching = f"{count} invoice(s) with outstanding balances"
    elif kind == "overdue_task_notifications":
        count = session.scalar(
            select(func.count(Task.id)).where(
                Task.business_id == user.business_id,
                Task.due_at.is_not(None),
                Task.due_at < now,
                Task.status != "done",
            )
        ) or 0
        matching = f"{count} overdue task(s)"
    elif kind == "daily_business_summary":
        day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        event_count = session.scalar(
            select(func.count(Event.id)).where(
                Event.business_id == user.business_id,
                Event.event_date >= day_start,
                Event.event_date < day_start + timedelta(days=1),
            )
        ) or 0
        matching = f"summary scan completed for today; {event_count} event(s) scheduled"
    elif kind == "weekly_revenue_report":
        revenue = session.scalar(
            select(func.coalesce(func.sum(Payment.amount), Decimal("0"))).where(
                Payment.business_id == user.business_id,
                Payment.paid_at >= now - timedelta(days=7),
                Payment.paid_at <= now,
            )
        ) or Decimal("0")
        matching = f"7-day recorded revenue total: {revenue}"
    elif kind == "new_customer_notifications":
        count = session.scalar(
            select(func.count(Customer.id)).where(
                Customer.business_id == user.business_id,
                Customer.created_at >= now - timedelta(days=1),
                Customer.created_at <= now,
            )
        ) or 0
        matching = f"{count} new customer(s) recorded in the last 24 hours"
    else:
        raise ValueError(f"Unknown automation type: {kind}")

    return f"Scan completed: {matching}. No customer messages were sent."


def log_execution(
    session: Session,
    user: User,
    setting: AutomationSetting,
    message: str,
) -> AutomationExecution:
    execution = AutomationExecution(
        business_id=user.business_id,
        automation_id=setting.id,
        status="completed",
        attempt=1,
        message=message,
        completed_at=datetime.now(timezone.utc),
    )
    session.add(execution)
    session.flush()
    return execution
