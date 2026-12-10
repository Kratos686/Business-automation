from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from business_api.ai import AIUnavailable, classify_owner_question
from business_api.database import get_db
from business_api.dependencies import require_owner
from business_api.models import Business, Customer, Invoice, Payment, User
from business_api.rate_limit import limiter
from business_api.schemas import OwnerAssistantRequest
from business_api.services.analytics import build_dashboard_summary

router = APIRouter(prefix="/assistant", tags=["owner assistant"])
ZERO = Decimal("0.00")


@router.post("/owner")
@limiter.limit("20/minute")
def ask_owner_assistant(
    request: Request,
    payload: OwnerAssistantRequest,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    business = session.get(Business, user.business_id)
    if business is None:
        raise HTTPException(status_code=403, detail="Business account is unavailable.")

    try:
        intent = classify_owner_question(payload.query)
    except AIUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    summary = build_dashboard_summary(session, user, business, payload.start, payload.end)
    period = summary["reporting_period"]
    response_period = {"start": period["start"], "end": period["end"]}
    metrics = summary["metrics"]
    currency = business.currency

    if intent == "highest_revenue_month":
        monthly = _revenue_by_month(session, user.business_id)
        response_period = {"start": "all recorded history", "end": "all recorded history"}
        if monthly:
            best_month = max(monthly, key=lambda item: item["amount"])
            answer = f"The highest recorded revenue month is {best_month['period']} at {currency} {best_month['amount']:.2f}."
        else:
            answer = "There is not enough recorded payment data to identify a highest-revenue month."
        data = {"monthly_revenue": monthly}
    elif intent == "revenue":
        amount = metrics["revenue"]
        answer = f"Recorded revenue for {period['start']} through {period['end']} is {currency} {amount:.2f}."
        data = {"revenue": amount}
    elif intent == "upcoming_events":
        response_period = {"start": "as of now", "end": "future"}
        count = metrics["upcoming_events"]
        answer = f"There are {count} upcoming event(s) currently recorded."
        data = {"upcoming_events": count, "events": summary["upcoming_events"]}
    elif intent in {"outstanding", "outstanding_customers"}:
        balances = _customer_balances(session, user.business_id, period["end"])
        total = sum((item["outstanding"] for item in balances), ZERO)
        if intent == "outstanding_customers":
            answer = (
                "Customers with recorded outstanding balances: "
                + (", ".join(
                    f"{item['name']} ({currency} {item['outstanding']:.2f})"
                    for item in balances if item["outstanding"] > 0
                ) or "none.")
            )
        else:
            answer = f"Recorded outstanding payments as of {period['end']} total {currency} {total:.2f}."
        data = {"outstanding_payments": total, "customers": balances}
    elif intent == "biggest_expenses":
        categories = summary["charts"]["expense_breakdown"]
        answer = (
            "Largest recorded expense category in the selected period: "
            + (
                f"{max(categories, key=lambda item: item['amount'])['category']} "
                f"({currency} {max(categories, key=lambda item: item['amount'])['amount']:.2f})."
                if categories else "no expenses are recorded."
            )
        )
        data = {"expense_breakdown": categories}
    elif intent == "event_categories":
        categories = summary["charts"]["profitable_categories"]
        answer = (
            "Recorded net by event category: "
            + (
                ", ".join(
                    f"{item['category']} ({currency} {item['net']:.2f})"
                    for item in categories
                )
                if categories else "there is not enough event-linked financial data."
            )
        )
        data = {"profitable_categories": categories}
    elif intent == "customer_count":
        response_period = {"start": "all recorded history", "end": "all recorded history"}
        count = metrics["total_customers"]
        answer = f"There are {count} customer record(s) in this business."
        data = {"total_customers": count}
    else:
        answer = (
            "I can answer using saved business records about revenue, upcoming events, "
            "outstanding payments, expenses, event categories, and customer counts. "
            "Try one of those questions."
        )
        data = {}

    return {
        "answer": answer,
        "intent": intent,
        "reporting_period": response_period,
        "data_source": "Recorded business database records",
        "filters": {
            "business_id": user.business_id,
            "query": payload.query,
            "requested_start": payload.start,
            "requested_end": payload.end,
            "applied": (
                "all recorded history"
                if intent in {"highest_revenue_month", "customer_count"}
                else {"as_of": period["end"]}
                if intent in {"outstanding", "outstanding_customers"}
                else {"from": period["start"], "through": period["end"]}
                if intent in {"revenue", "biggest_expenses", "event_categories"}
                else "future events as of now"
                if intent == "upcoming_events"
                else "none"
            ),
        },
        "data": data,
    }


def _customer_balances(session: Session, business_id: str, as_of: date) -> list[dict]:
    end_before = datetime.combine(as_of + timedelta(days=1), time.min, tzinfo=timezone.utc)
    invoices = session.execute(
        select(Invoice.id, Invoice.customer_id, Invoice.amount, Customer.name)
        .join(Customer, Customer.id == Invoice.customer_id)
        .where(
            Invoice.business_id == business_id,
            Customer.business_id == business_id,
            Invoice.issued_at < end_before,
        )
    ).all()
    paid = dict(
        session.execute(
            select(Payment.invoice_id, func.coalesce(func.sum(Payment.amount), ZERO))
            .where(
                Payment.business_id == business_id,
                Payment.paid_at < end_before,
            )
            .group_by(Payment.invoice_id)
        ).all()
    )
    balances: dict[str, dict] = {}
    for invoice_id, customer_id, amount, name in invoices:
        balance = max(amount - Decimal(str(paid.get(invoice_id, ZERO))), ZERO)
        current = balances.setdefault(customer_id, {"name": name, "outstanding": ZERO})
        current["outstanding"] += balance
    return sorted(balances.values(), key=lambda item: item["outstanding"], reverse=True)


def _revenue_by_month(
    session: Session,
    business_id: str,
) -> list[dict]:
    rows = session.execute(
        select(Payment.paid_at, Payment.amount)
        .where(Payment.business_id == business_id)
        .order_by(Payment.paid_at)
    ).all()
    totals: dict[str, Decimal] = {}
    for paid_at, amount in rows:
        month = paid_at.strftime("%Y-%m")
        totals[month] = totals.get(month, ZERO) + amount
    return [{"period": month, "amount": amount} for month, amount in sorted(totals.items())]
