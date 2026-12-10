from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from business_api.database import get_db
from business_api.dependencies import current_user, require_owner
from business_api.models import Expense, Invoice, Payment, User
from business_api.schemas import (
    ExpenseCreate,
    ExpenseRead,
    InvoiceCreate,
    InvoiceRead,
    PaymentCreate,
    PaymentRead,
)
from business_api.services.audit import record_audit

router = APIRouter(tags=["finance"])
ZERO = Decimal("0.00")


def _invoice_or_404(session: Session, business_id: str, invoice_id: str) -> Invoice:
    invoice = session.scalar(
        select(Invoice)
        .where(Invoice.id == invoice_id, Invoice.business_id == business_id)
        .with_for_update()
    )
    if invoice is None:
        raise HTTPException(status_code=404, detail="Invoice not found.")
    return invoice


def _paid_amount(session: Session, business_id: str, invoice_id: str) -> Decimal:
    return session.scalar(
        select(func.coalesce(func.sum(Payment.amount), 0)).where(
            Payment.business_id == business_id,
            Payment.invoice_id == invoice_id,
        )
    ) or ZERO


@router.get("/invoices")
def list_invoices(
    q: str = Query(default="", max_length=100),
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    query = select(Invoice).where(Invoice.business_id == user.business_id)
    if q.strip():
        term = f"%{q.strip()}%"
        query = query.where(
            Invoice.invoice_number.ilike(term) | Invoice.description.ilike(term)
        )
    invoices = session.scalars(query.order_by(Invoice.issued_at.desc())).all()
    result = []
    now = datetime.now(timezone.utc)
    for invoice in invoices:
        paid = _paid_amount(session, user.business_id, invoice.id)
        outstanding = max(invoice.amount - paid, ZERO)
        due_at = invoice.due_at
        due_at_utc = due_at.replace(tzinfo=timezone.utc) if due_at and due_at.tzinfo is None else due_at
        is_overdue = outstanding > 0 and due_at_utc is not None and due_at_utc < now
        payment_status = (
            "paid" if outstanding == 0
            else "overdue" if is_overdue
            else "partial" if paid > 0
            else "outstanding"
        )
        result.append({
            "invoice": InvoiceRead.model_validate(invoice),
            "paid_amount": paid,
            "outstanding_amount": outstanding,
            "payment_status": payment_status,
        })
    return result


@router.post("/invoices", status_code=status.HTTP_201_CREATED)
def create_invoice(
    payload: InvoiceCreate,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    invoice = Invoice(
        business_id=user.business_id,
        customer_id=payload.customer_id,
        event_id=payload.event_id,
        invoice_number=f"INV-{datetime.now(timezone.utc):%Y%m%d}-{uuid4().hex[:8].upper()}",
        description=payload.description.strip(),
        amount=payload.amount,
        due_at=payload.due_at,
    )
    session.add(invoice)
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=404,
            detail="Customer or event does not belong to this business.",
        ) from exc
    record_audit(session, user, "created", "invoice", invoice.id)
    session.commit()
    session.refresh(invoice)
    return {"invoice": InvoiceRead.model_validate(invoice), "paid_amount": ZERO,
            "outstanding_amount": invoice.amount, "payment_status": "outstanding"}


@router.post("/invoices/{invoice_id}/payments", response_model=PaymentRead, status_code=status.HTTP_201_CREATED)
def record_payment(
    invoice_id: str,
    payload: PaymentCreate,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    invoice = _invoice_or_404(session, user.business_id, invoice_id)
    outstanding = invoice.amount - _paid_amount(session, user.business_id, invoice.id)
    if payload.amount > outstanding:
        raise HTTPException(
            status_code=409,
            detail=f"Payment exceeds the recorded outstanding balance ({outstanding}).",
        )
    payment = Payment(
        business_id=user.business_id,
        invoice_id=invoice.id,
        amount=payload.amount,
        paid_at=payload.paid_at or datetime.now(timezone.utc),
        method=payload.method.strip(),
        reference=payload.reference.strip(),
    )
    session.add(payment)
    session.flush()
    record_audit(session, user, "recorded", "payment", payment.id)
    session.commit()
    session.refresh(payment)
    return payment


@router.get("/payments", response_model=list[PaymentRead])
def list_payments(
    limit: int = Query(default=100, ge=1, le=250),
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    return session.scalars(
        select(Payment)
        .where(Payment.business_id == user.business_id)
        .order_by(Payment.paid_at.desc())
        .limit(limit)
    ).all()


@router.get("/expenses", response_model=list[ExpenseRead])
def list_expenses(
    q: str = Query(default="", max_length=100),
    limit: int = Query(default=100, ge=1, le=250),
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    query = select(Expense).where(Expense.business_id == user.business_id)
    if q.strip():
        term = f"%{q.strip()}%"
        query = query.where(Expense.category.ilike(term) | Expense.description.ilike(term))
    return session.scalars(query.order_by(Expense.incurred_at.desc()).limit(limit)).all()


@router.post("/expenses", response_model=ExpenseRead, status_code=status.HTTP_201_CREATED)
def create_expense(
    payload: ExpenseCreate,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    expense = Expense(
        business_id=user.business_id,
        event_id=payload.event_id,
        category=payload.category.strip(),
        description=payload.description.strip(),
        amount=payload.amount,
        incurred_at=payload.incurred_at or datetime.now(timezone.utc),
    )
    session.add(expense)
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=404, detail="Event does not belong to this business.") from exc
    record_audit(session, user, "created", "expense", expense.id)
    session.commit()
    session.refresh(expense)
    return expense


@router.delete("/expenses/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_expense(
    expense_id: str,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    expense = session.scalar(
        select(Expense).where(Expense.id == expense_id, Expense.business_id == user.business_id)
    )
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found.")
    record_audit(session, user, "deleted", "expense", expense.id)
    session.delete(expense)
    session.commit()
    return None
