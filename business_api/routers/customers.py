from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from business_api.database import get_db
from business_api.dependencies import current_user
from business_api.models import Customer, Event, Expense, Invoice, Payment, Task, User
from business_api.schemas import (
    CustomerCreate,
    CustomerRead,
    CustomerUpdate,
    EventRead,
    InvoiceRead,
    TaskRead,
)
from business_api.services.audit import record_audit

router = APIRouter(prefix="/customers", tags=["customers"])


def _customer_or_404(session: Session, business_id: str, customer_id: str) -> Customer:
    customer = session.scalar(
        select(Customer).where(
            Customer.id == customer_id,
            Customer.business_id == business_id,
        )
    )
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer not found.")
    return customer


@router.get("", response_model=list[CustomerRead])
def list_customers(
    q: str = Query(default="", max_length=100),
    limit: int = Query(default=100, ge=1, le=250),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    query = select(Customer).where(Customer.business_id == user.business_id)
    if q.strip():
        term = f"%{q.strip()}%"
        query = query.where(
            or_(
                Customer.name.ilike(term),
                Customer.email.ilike(term),
                Customer.phone.ilike(term),
                Customer.company.ilike(term),
            )
        )
    return session.scalars(
        query.order_by(Customer.name).offset(offset).limit(limit)
    ).all()


@router.post("", response_model=CustomerRead, status_code=status.HTTP_201_CREATED)
def create_customer(
    payload: CustomerCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    customer = Customer(
        business_id=user.business_id,
        name=payload.name.strip(),
        email=str(payload.email).lower() if payload.email else None,
        phone=payload.phone,
        company=payload.company,
        notes=payload.notes,
    )
    session.add(customer)
    session.flush()
    record_audit(session, user, "created", "customer", customer.id)
    session.commit()
    session.refresh(customer)
    return customer


@router.get("/{customer_id}", response_model=CustomerRead)
def get_customer(
    customer_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    return _customer_or_404(session, user.business_id, customer_id)


@router.get("/{customer_id}/history")
def customer_history(
    customer_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    customer = _customer_or_404(session, user.business_id, customer_id)
    events = session.scalars(
        select(Event)
        .where(Event.business_id == user.business_id, Event.customer_id == customer.id)
        .order_by(Event.event_date.desc())
    ).all()
    event_ids = [event.id for event in events]
    tasks = session.scalars(
        select(Task)
        .where(Task.business_id == user.business_id, Task.event_id.in_(event_ids))
        .order_by(Task.due_at)
    ).all() if event_ids else []
    invoices = session.scalars(
        select(Invoice)
        .where(Invoice.business_id == user.business_id, Invoice.customer_id == customer.id)
        .order_by(Invoice.issued_at.desc())
    ).all()
    invoice_ids = [invoice.id for invoice in invoices]
    paid_totals = dict(
        session.execute(
            select(Payment.invoice_id, func.coalesce(func.sum(Payment.amount), 0))
            .where(Payment.business_id == user.business_id, Payment.invoice_id.in_(invoice_ids))
            .group_by(Payment.invoice_id)
        ).all()
    ) if invoice_ids else {}
    event_expenses = dict(
        session.execute(
            select(Expense.event_id, func.coalesce(func.sum(Expense.amount), 0))
            .where(Expense.business_id == user.business_id, Expense.event_id.in_(event_ids))
            .group_by(Expense.event_id)
        ).all()
    ) if event_ids else {}

    return {
        "customer": CustomerRead.model_validate(customer),
        "events": [
            {
                **EventRead.model_validate(event).model_dump(),
                "actual_expenses": event_expenses.get(event.id, 0),
            }
            for event in events
        ],
        "tasks": [TaskRead.model_validate(task) for task in tasks],
        "invoices": [
            {
                **InvoiceRead.model_validate(invoice).model_dump(),
                "paid_amount": paid_totals.get(invoice.id, 0),
                "outstanding_amount": max(invoice.amount - paid_totals.get(invoice.id, 0), 0),
            }
            for invoice in invoices
        ],
    }


@router.patch("/{customer_id}", response_model=CustomerRead)
def update_customer(
    customer_id: str,
    payload: CustomerUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    customer = _customer_or_404(session, user.business_id, customer_id)
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if field == "name" and value is not None:
            value = value.strip()
        if field == "email" and value:
            value = str(value).lower()
        setattr(customer, field, value)
    record_audit(session, user, "updated", "customer", customer.id)
    session.commit()
    session.refresh(customer)
    return customer


@router.delete("/{customer_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_customer(
    customer_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    customer = _customer_or_404(session, user.business_id, customer_id)
    has_events = session.scalar(
        select(Event.id).where(Event.business_id == user.business_id, Event.customer_id == customer.id).limit(1)
    )
    has_invoices = session.scalar(
        select(Invoice.id).where(Invoice.business_id == user.business_id, Invoice.customer_id == customer.id).limit(1)
    )
    if has_events or has_invoices:
        raise HTTPException(
            status_code=409,
            detail="Customers linked to events or invoices cannot be deleted.",
        )
    record_audit(session, user, "deleted", "customer", customer.id)
    session.delete(customer)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=409, detail="Customer is still linked to business records.") from exc
    return None
