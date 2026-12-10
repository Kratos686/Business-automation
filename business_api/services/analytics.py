from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from business_api.models import (
    Business,
    Customer,
    Event,
    Expense,
    Invoice,
    Payment,
    Task,
    User,
)

ZERO = Decimal("0.00")


def _period(start: date | None, end: date | None) -> tuple[date, date, datetime, datetime]:
    today = datetime.now(timezone.utc).date()
    period_end = end or today
    period_start = start or period_end.replace(day=1)
    if period_start > period_end:
        raise HTTPException(status_code=422, detail="Start date must be on or before end date.")
    start_at = datetime.combine(period_start, time.min, tzinfo=timezone.utc)
    end_before = datetime.combine(period_end + timedelta(days=1), time.min, tzinfo=timezone.utc)
    return period_start, period_end, start_at, end_before


def _sum_amount(session: Session, statement) -> Decimal:
    value = session.scalar(statement)
    return Decimal(str(value or ZERO))


def _month(value: datetime) -> str:
    return value.strftime("%Y-%m")


def build_dashboard_summary(
    session: Session,
    user: User,
    business: Business,
    start: date | None,
    end: date | None,
) -> dict:
    period_start, period_end, start_at, end_before = _period(start, end)
    now = datetime.now(timezone.utc)
    business_id = user.business_id

    customer_count = session.scalar(
        select(func.count(Customer.id)).where(Customer.business_id == business_id)
    ) or 0
    event_count = session.scalar(
        select(func.count(Event.id)).where(Event.business_id == business_id)
    ) or 0
    upcoming_count = session.scalar(
        select(func.count(Event.id)).where(
            Event.business_id == business_id,
            Event.event_date >= now,
            Event.status.in_(("planned", "booked", "in_progress")),
        )
    ) or 0
    completed_count = session.scalar(
        select(func.count(Event.id)).where(Event.business_id == business_id, Event.status == "completed")
    ) or 0
    cancelled_count = session.scalar(
        select(func.count(Event.id)).where(Event.business_id == business_id, Event.status == "cancelled")
    ) or 0

    revenue = _sum_amount(
        session,
        select(func.coalesce(func.sum(Payment.amount), ZERO)).where(
            Payment.business_id == business_id,
            Payment.paid_at >= start_at,
            Payment.paid_at < end_before,
        ),
    )
    expenses_total = _sum_amount(
        session,
        select(func.coalesce(func.sum(Expense.amount), ZERO)).where(
            Expense.business_id == business_id,
            Expense.incurred_at >= start_at,
            Expense.incurred_at < end_before,
        ),
    )
    invoices = session.scalars(
        select(Invoice).where(
            Invoice.business_id == business_id,
            Invoice.issued_at < end_before,
        )
    ).all()
    paid_totals = dict(
        session.execute(
            select(Payment.invoice_id, func.coalesce(func.sum(Payment.amount), ZERO))
            .where(
                Payment.business_id == business_id,
                Payment.paid_at < end_before,
            )
            .group_by(Payment.invoice_id)
        ).all()
    )
    outstanding_total = ZERO
    for invoice in invoices:
        paid = Decimal(str(paid_totals.get(invoice.id, ZERO)))
        outstanding_total += max(invoice.amount - paid, ZERO)

    payment_rows = session.execute(
        select(Payment.paid_at, Payment.amount).where(
            Payment.business_id == business_id,
            Payment.paid_at >= start_at,
            Payment.paid_at < end_before,
        )
    ).all()
    revenue_by_month: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for paid_at, amount in payment_rows:
        revenue_by_month[_month(paid_at)] += amount

    event_rows = session.execute(
        select(Event.created_at, Event.status).where(
            Event.business_id == business_id,
            Event.created_at >= start_at,
            Event.created_at < end_before,
        )
    ).all()
    bookings_by_month: Counter[str] = Counter()
    for created_at, _event_status in event_rows:
        bookings_by_month[_month(created_at)] += 1

    customer_rows = session.scalars(
        select(Customer.created_at).where(
            Customer.business_id == business_id,
            Customer.created_at >= start_at,
            Customer.created_at < end_before,
        )
    ).all()
    customers_by_month: Counter[str] = Counter(_month(created_at) for created_at in customer_rows)

    expense_rows = session.execute(
        select(Expense.category, Expense.amount).where(
            Expense.business_id == business_id,
            Expense.incurred_at >= start_at,
            Expense.incurred_at < end_before,
        )
    ).all()
    expenses_by_category: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for category, amount in expense_rows:
        expenses_by_category[category] += amount

    payment_status: Counter[str] = Counter()
    for invoice in invoices:
        paid = Decimal(str(paid_totals.get(invoice.id, ZERO)))
        due_at = invoice.due_at
        due_at_utc = due_at.replace(tzinfo=timezone.utc) if due_at and due_at.tzinfo is None else due_at
        overdue = due_at_utc is not None and due_at_utc < now
        if paid >= invoice.amount:
            payment_status["paid"] += 1
        elif overdue:
            payment_status["overdue"] += 1
        elif paid > 0:
            payment_status["partial"] += 1
        else:
            payment_status["outstanding"] += 1

    category_revenue: dict[str, Decimal] = defaultdict(lambda: ZERO)
    revenue_by_category = session.execute(
        select(Event.category, Payment.amount)
        .join(Invoice, Invoice.id == Payment.invoice_id)
        .join(Event, Event.id == Invoice.event_id)
        .where(
            Payment.business_id == business_id,
            Invoice.business_id == business_id,
            Event.business_id == business_id,
            Payment.paid_at >= start_at,
            Payment.paid_at < end_before,
        )
    ).all()
    for category, amount in revenue_by_category:
        category_revenue[category] += amount
    expense_by_event_category = session.execute(
        select(Event.category, Expense.amount)
        .join(Event, Event.id == Expense.event_id)
        .where(
            Expense.business_id == business_id,
            Event.business_id == business_id,
            Expense.incurred_at >= start_at,
            Expense.incurred_at < end_before,
        )
    ).all()
    for category, amount in expense_by_event_category:
        category_revenue[category] -= amount

    upcoming_events = session.scalars(
        select(Event)
        .where(
            Event.business_id == business_id,
            Event.event_date >= now,
            Event.status.in_(("planned", "booked", "in_progress")),
        )
        .order_by(Event.event_date)
        .limit(10)
    ).all()
    overdue_tasks = session.scalars(
        select(Task)
        .where(
            Task.business_id == business_id,
            Task.due_at.is_not(None),
            Task.due_at < now,
            Task.status != "done",
        )
        .order_by(Task.due_at)
        .limit(10)
    ).all()

    return {
        "reporting_period": {"start": period_start, "end": period_end},
        "data_source": "Recorded business database records",
        "currency": business.currency,
        "metrics": {
            "total_customers": customer_count,
            "total_events": event_count,
            "upcoming_events": upcoming_count,
            "completed_events": completed_count,
            "cancelled_events": cancelled_count,
            "revenue": revenue,
            "outstanding_payments": outstanding_total,
            "expenses": expenses_total,
            "net_profit": revenue - expenses_total,
        },
        "calculation_definitions": {
            "revenue": "Payments recorded within the reporting period.",
            "outstanding_payments": "Invoice amounts less recorded payments as of the period end; unpaid invoices are not treated as revenue.",
            "expenses": "Expenses recorded within the reporting period.",
            "net_profit": "Recorded payments in the reporting period minus recorded expenses in the reporting period.",
            "event_bookings": "Event records created within the reporting period, including their recorded statuses.",
        },
        "charts": {
            "monthly_revenue": [
                {"period": month, "amount": amount}
                for month, amount in sorted(revenue_by_month.items())
            ],
            "event_bookings": [
                {"period": month, "count": count}
                for month, count in sorted(bookings_by_month.items())
            ],
            "expense_breakdown": [
                {"category": category, "amount": amount}
                for category, amount in sorted(expenses_by_category.items())
            ],
            "payment_status": [
                {"status": status, "count": count}
                for status, count in sorted(payment_status.items())
            ],
            "customer_growth": [
                {"period": month, "count": count}
                for month, count in sorted(customers_by_month.items())
            ],
            "profitable_categories": [
                {"category": category, "net": amount}
                for category, amount in sorted(
                    category_revenue.items(), key=lambda item: item[1], reverse=True
                )
            ],
        },
        "upcoming_events": [
            {
                "id": event.id,
                "name": event.name,
                "category": event.category,
                "event_date": event.event_date,
                "status": event.status,
            }
            for event in upcoming_events
        ],
        "overdue_tasks": [
            {"id": task.id, "title": task.title, "due_at": task.due_at, "event_id": task.event_id}
            for task in overdue_tasks
        ],
    }
