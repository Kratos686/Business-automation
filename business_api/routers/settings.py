from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from business_api.database import get_db
from business_api.dependencies import require_owner
from business_api.models import Business, User
from business_api.schemas import BusinessRead, BusinessUpdate
from business_api.services.audit import record_audit

router = APIRouter(prefix="/business", tags=["business settings"])


@router.get("", response_model=BusinessRead)
def get_business(user: User = Depends(require_owner), session: Session = Depends(get_db)):
    business = session.get(Business, user.business_id)
    if business is None:
        raise HTTPException(status_code=404, detail="Business account not found.")
    return business


@router.patch("", response_model=BusinessRead)
def update_business(
    payload: BusinessUpdate,
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    business = session.get(Business, user.business_id)
    if business is None:
        raise HTTPException(status_code=404, detail="Business account not found.")
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Provide at least one setting to update.")
    for field, value in changes.items():
        if field == "name" and value is not None:
            value = value.strip()
        setattr(business, field, value)
    record_audit(session, user, "updated", "business", business.id)
    session.commit()
    session.refresh(business)
    return business
