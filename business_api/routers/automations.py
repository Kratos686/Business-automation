from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from business_api.database import get_db
from business_api.dependencies import require_owner
from business_api.models import AutomationExecution, AutomationSetting, User
from business_api.rate_limit import limiter
from business_api.schemas import AutomationRead, AutomationUpdate
from business_api.services.automations import (
    AUTOMATION_CATALOG,
    log_execution,
    scan_automation,
)
from business_api.services.audit import record_audit

router = APIRouter(prefix="/automations", tags=["automations"])
KNOWN_KINDS = {kind for kind, _label in AUTOMATION_CATALOG}


@router.get("", response_model=list[AutomationRead])
def list_automations(
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    return session.scalars(
        select(AutomationSetting)
        .where(AutomationSetting.business_id == user.business_id)
        .order_by(AutomationSetting.kind)
    ).all()


@router.patch("/{kind}", response_model=AutomationRead)
def update_automation(
    kind: str,
    payload: AutomationUpdate,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    if kind not in KNOWN_KINDS:
        raise HTTPException(status_code=404, detail="Automation type not found.")
    setting = session.scalar(
        select(AutomationSetting).where(
            AutomationSetting.business_id == user.business_id,
            AutomationSetting.kind == kind,
        )
    )
    if setting is None:
        raise HTTPException(status_code=404, detail="Automation configuration not found.")
    setting.enabled = payload.enabled
    setting.customer_messages_approved = payload.customer_messages_approved
    record_audit(session, user, "updated", "automation", setting.id)
    session.commit()
    session.refresh(setting)
    return setting


@router.post("/{kind}/run", status_code=status.HTTP_201_CREATED)
@limiter.limit("30/minute")
def run_automation(
    request: Request,
    kind: str,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    if kind not in KNOWN_KINDS:
        raise HTTPException(status_code=404, detail="Automation type not found.")
    setting = session.scalar(
        select(AutomationSetting).where(
            AutomationSetting.business_id == user.business_id,
            AutomationSetting.kind == kind,
        )
    )
    if setting is None:
        raise HTTPException(status_code=404, detail="Automation configuration not found.")
    if not setting.enabled:
        raise HTTPException(status_code=409, detail="Enable this automation before running it.")

    message = scan_automation(session, user, kind)
    execution = log_execution(session, user, setting, message)
    record_audit(session, user, "ran", "automation", setting.id)
    session.commit()
    return {
        "id": execution.id,
        "status": execution.status,
        "message": execution.message,
        "started_at": execution.started_at,
        "completed_at": execution.completed_at,
    }


@router.get("/executions")
def list_executions(
    limit: int = 100,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    if limit < 1 or limit > 250:
        raise HTTPException(status_code=422, detail="Limit must be between 1 and 250.")
    return session.scalars(
        select(AutomationExecution)
        .where(AutomationExecution.business_id == user.business_id)
        .order_by(AutomationExecution.started_at.desc())
        .limit(limit)
    ).all()
