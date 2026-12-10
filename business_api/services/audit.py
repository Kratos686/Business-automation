from sqlalchemy.orm import Session

from business_api.models import AuditLog, User


def record_audit(
    session: Session,
    user: User | None,
    action: str,
    entity: str,
    entity_id: str = "",
) -> None:
    session.add(
        AuditLog(
            business_id=user.business_id if user else None,
            user_id=user.id if user else None,
            action=action,
            entity=entity,
            entity_id=entity_id,
        )
    )
