from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from business_api.database import get_db
from business_api.dependencies import current_user
from business_api.models import Business, User
from business_api.services.analytics import build_dashboard_summary

router = APIRouter(tags=["analytics"])


@router.get("/dashboard/summary")
def dashboard_summary(
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    business = session.get(Business, user.business_id)
    if business is None:
        raise HTTPException(status_code=403, detail="Business account is unavailable.")
    return build_dashboard_summary(session, user, business, start, end)
