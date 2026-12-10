from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from business_api.database import get_db
from business_api.dependencies import current_user
from business_api.models import Event, Expense, Invoice, Task, User
from business_api.schemas import EventCreate, EventRead, EventUpdate, TaskCreate, TaskRead, TaskUpdate
from business_api.services.audit import record_audit

router = APIRouter(tags=["events and tasks"])


def _event_or_404(session: Session, business_id: str, event_id: str) -> Event:
    event = session.scalar(
        select(Event).where(Event.id == event_id, Event.business_id == business_id)
    )
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found.")
    return event


def _task_or_404(session: Session, business_id: str, task_id: str) -> Task:
    task = session.scalar(select(Task).where(Task.id == task_id, Task.business_id == business_id))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found.")
    return task


@router.get("/events", response_model=list[EventRead])
def list_events(
    q: str = Query(default="", max_length=100),
    event_status: str | None = Query(default=None, alias="status", max_length=20),
    limit: int = Query(default=100, ge=1, le=250),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    query = select(Event).where(Event.business_id == user.business_id)
    if q.strip():
        term = f"%{q.strip()}%"
        query = query.where(or_(Event.name.ilike(term), Event.category.ilike(term), Event.venue.ilike(term)))
    if event_status:
        query = query.where(Event.status == event_status)
    return session.scalars(
        query.order_by(Event.event_date).offset(offset).limit(limit)
    ).all()


@router.post("/events", response_model=EventRead, status_code=status.HTTP_201_CREATED)
def create_event(
    payload: EventCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    event = Event(business_id=user.business_id, **payload.model_dump())
    session.add(event)
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=404, detail="Customer does not belong to this business.") from exc
    record_audit(session, user, "created", "event", event.id)
    session.commit()
    session.refresh(event)
    return event


@router.get("/events/{event_id}", response_model=EventRead)
def get_event(
    event_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    return _event_or_404(session, user.business_id, event_id)


@router.patch("/events/{event_id}", response_model=EventRead)
def update_event(
    event_id: str,
    payload: EventUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    event = _event_or_404(session, user.business_id, event_id)
    changes = payload.model_dump(exclude_unset=True)
    if "customer_id" in changes and changes["customer_id"] is not None:
        from business_api.models import Customer

        customer = session.scalar(
            select(Customer.id).where(
                Customer.id == changes["customer_id"],
                Customer.business_id == user.business_id,
            )
        )
        if customer is None:
            raise HTTPException(status_code=404, detail="Customer not found.")
    for field, value in changes.items():
        setattr(event, field, value)
    record_audit(session, user, "updated", "event", event.id)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=409, detail="Event update conflicts with linked records.") from exc
    session.refresh(event)
    return event


@router.delete("/events/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_event(
    event_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    event = _event_or_404(session, user.business_id, event_id)
    linked_invoice = session.scalar(
        select(Invoice.id).where(Invoice.business_id == user.business_id, Invoice.event_id == event.id).limit(1)
    )
    linked_expense = session.scalar(
        select(Expense.id).where(Expense.business_id == user.business_id, Expense.event_id == event.id).limit(1)
    )
    if linked_invoice or linked_expense:
        raise HTTPException(status_code=409, detail="Events with financial records cannot be deleted.")
    record_audit(session, user, "deleted", "event", event.id)
    session.delete(event)
    session.commit()
    return None


@router.get("/tasks", response_model=list[TaskRead])
def list_tasks(
    q: str = Query(default="", max_length=100),
    task_status: str | None = Query(default=None, alias="status", max_length=20),
    event_id: str | None = None,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    query = select(Task).where(Task.business_id == user.business_id)
    if q.strip():
        query = query.where(Task.title.ilike(f"%{q.strip()}%"))
    if task_status:
        query = query.where(Task.status == task_status)
    if event_id:
        query = query.where(Task.event_id == event_id)
    return session.scalars(query.order_by(Task.due_at)).all()


@router.post("/tasks", response_model=TaskRead, status_code=status.HTTP_201_CREATED)
def create_task(
    payload: TaskCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    task = Task(business_id=user.business_id, **payload.model_dump())
    session.add(task)
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=404, detail="Event does not belong to this business.") from exc
    record_audit(session, user, "created", "task", task.id)
    session.commit()
    session.refresh(task)
    return task


@router.patch("/tasks/{task_id}", response_model=TaskRead)
def update_task(
    task_id: str,
    payload: TaskUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    task = _task_or_404(session, user.business_id, task_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(task, field, value)
    record_audit(session, user, "updated", "task", task.id)
    session.commit()
    session.refresh(task)
    return task


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(
    task_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    task = _task_or_404(session, user.business_id, task_id)
    record_audit(session, user, "deleted", "task", task.id)
    session.delete(task)
    session.commit()
    return None
