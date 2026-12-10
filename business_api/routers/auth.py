from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from business_api.config import ACCESS_TOKEN_MINUTES, COOKIE_SAMESITE, COOKIE_SECURE
from business_api.database import get_db, set_tenant_context
from business_api.dependencies import current_user
from business_api.models import AutomationSetting, Business, User, new_id
from business_api.rate_limit import limiter
from business_api.schemas import AuthResponse, BusinessRead, LoginRequest, RegisterRequest, UserRead
from business_api.security import create_access_token, hash_password, verify_password
from business_api.services.automations import AUTOMATION_CATALOG
from business_api.services.audit import record_audit

router = APIRouter(prefix="/auth", tags=["authentication"])
COOKIE_NAME = "ameera_access"


def _set_session_cookie(response: Response, user_id: str) -> None:
    response.set_cookie(
        key=COOKIE_NAME,
        value=create_access_token(user_id),
        max_age=ACCESS_TOKEN_MINUTES * 60,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite=COOKIE_SAMESITE,
        path="/",
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("3/hour")
def register(
    request: Request,
    payload: RegisterRequest,
    response: Response,
    session: Session = Depends(get_db),
):
    existing = session.scalar(select(User.id).where(User.email == str(payload.email).lower()))
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    business = Business(id=new_id(), name=payload.business_name.strip(), currency=payload.currency)
    set_tenant_context(session, business.id)
    try:
        session.add(business)
        session.flush()
        user = User(
            business_id=business.id,
            email=str(payload.email).lower(),
            password_hash=hash_password(payload.password),
            role="owner",
        )
        session.add(user)
        session.flush()
        session.add_all(
            AutomationSetting(business_id=business.id, kind=kind)
            for kind, _label in AUTOMATION_CATALOG
        )
        record_audit(session, user, "created", "business", business.id)
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(status_code=409, detail="Account could not be created with those details.") from exc

    session.refresh(user)
    session.refresh(business)
    _set_session_cookie(response, user.id)
    return AuthResponse(user=user, business=business)


@router.post("/login", response_model=AuthResponse)
@limiter.limit("5/minute")
def login(
    request: Request,
    payload: LoginRequest,
    response: Response,
    session: Session = Depends(get_db),
):
    user = session.scalar(select(User).where(User.email == str(payload.email).lower()))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")

    set_tenant_context(session, user.business_id)
    business = session.get(Business, user.business_id)
    if business is None:
        raise HTTPException(status_code=403, detail="Business account is unavailable.")
    record_audit(session, user, "signed_in", "user", user.id)
    session.commit()
    _set_session_cookie(response, user.id)
    return AuthResponse(user=user, business=business)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    response: Response,
    user: User = Depends(current_user),
    session: Session = Depends(get_db),
):
    record_audit(session, user, "signed_out", "user", user.id)
    session.commit()
    response.delete_cookie(
        COOKIE_NAME,
        path="/",
        httponly=True,
        secure=COOKIE_SECURE,
        samesite=COOKIE_SAMESITE,
    )
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/me", response_model=AuthResponse)
def me(user: User = Depends(current_user), session: Session = Depends(get_db)):
    business = session.get(Business, user.business_id)
    if business is None:
        raise HTTPException(status_code=403, detail="Business account is unavailable.")
    return AuthResponse(user=UserRead.model_validate(user), business=BusinessRead.model_validate(business))
