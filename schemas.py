from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _strip_nonempty(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value:
        raise ValueError("This value cannot be empty.")
    return value


class RegisterRequest(InputModel):
    business_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)
    currency: str = Field(pattern=r"^[A-Z]{3}$")

    @field_validator("business_name")
    @classmethod
    def normalize_business_name(cls, value: str) -> str:
        return _strip_nonempty(value) or ""

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if "@" not in normalized or normalized.startswith("@") or normalized.endswith("@"):
            raise ValueError("Enter a valid email address.")
        return normalized


class LoginRequest(InputModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower()


class BusinessRead(ORMModel):
    id: str
    name: str
    currency: str


class BusinessUpdate(InputModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str | None) -> str | None:
        return _strip_nonempty(value)


class OwnerAssistantRequest(InputModel):
    query: str = Field(min_length=2, max_length=500)
    start: date | None = None
    end: date | None = None


class UserRead(ORMModel):
    id: str
    email: str
    role: str
    business_id: str


class AuthResponse(BaseModel):
    user: UserRead
    business: BusinessRead


class CustomerCreate(InputModel):
    name: str = Field(min_length=1, max_length=160)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    company: str | None = Field(default=None, max_length=160)
    notes: str = Field(default="", max_length=5000)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return _strip_nonempty(value) or ""


class CustomerUpdate(InputModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    company: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=5000)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str | None) -> str | None:
        return _strip_nonempty(value)


class CustomerRead(ORMModel):
    id: str
    name: str
    email: str | None
    phone: str | None
    company: str | None
    notes: str
    created_at: datetime
    updated_at: datetime


EventStatus = Literal["planned", "booked", "in_progress", "completed", "cancelled"]
TaskStatus = Literal["open", "in_progress", "done"]


class EventCreate(InputModel):
    customer_id: str
    name: str = Field(min_length=1, max_length=180)
    category: str = Field(min_length=1, max_length=100)
    event_date: datetime
    venue: str = Field(default="", max_length=240)
    budget: Decimal = Field(default=Decimal("0"), ge=0, max_digits=12, decimal_places=2)
    estimated_expenses: Decimal = Field(default=Decimal("0"), ge=0, max_digits=12, decimal_places=2)
    status: EventStatus = "planned"

    @field_validator("name", "category")
    @classmethod
    def normalize_required_labels(cls, value: str) -> str:
        return _strip_nonempty(value) or ""


class EventUpdate(InputModel):
    customer_id: str | None = None
    name: str | None = Field(default=None, min_length=1, max_length=180)
    category: str | None = Field(default=None, min_length=1, max_length=100)
    event_date: datetime | None = None
    venue: str | None = Field(default=None, max_length=240)
    budget: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    estimated_expenses: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    status: EventStatus | None = None

    @field_validator("name", "category")
    @classmethod
    def normalize_optional_labels(cls, value: str | None) -> str | None:
        return _strip_nonempty(value)


class EventRead(ORMModel):
    id: str
    customer_id: str
    name: str
    category: str
    event_date: datetime
    venue: str
    budget: Decimal
    estimated_expenses: Decimal
    status: str
    created_at: datetime
    updated_at: datetime


class TaskCreate(InputModel):
    event_id: str | None = None
    title: str = Field(min_length=1, max_length=180)
    due_at: datetime | None = None
    assigned_to: str = Field(default="", max_length=120)
    status: TaskStatus = "open"

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        return _strip_nonempty(value) or ""


class TaskUpdate(InputModel):
    title: str | None = Field(default=None, min_length=1, max_length=180)
    due_at: datetime | None = None
    assigned_to: str | None = Field(default=None, max_length=120)
    status: TaskStatus | None = None

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str | None) -> str | None:
        return _strip_nonempty(value)


class TaskRead(ORMModel):
    id: str
    event_id: str | None
    title: str
    due_at: datetime | None
    assigned_to: str
    status: str


class InvoiceCreate(InputModel):
    customer_id: str
    event_id: str | None = None
    description: str = Field(default="", max_length=240)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    due_at: datetime | None = None


class PaymentCreate(InputModel):
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    paid_at: datetime | None = None
    method: str = Field(default="", max_length=40)
    reference: str = Field(default="", max_length=120)


class ExpenseCreate(InputModel):
    event_id: str | None = None
    category: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=240)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    incurred_at: datetime | None = None

    @field_validator("category")
    @classmethod
    def normalize_category(cls, value: str) -> str:
        return _strip_nonempty(value) or ""


class InvoiceRead(ORMModel):
    id: str
    customer_id: str
    event_id: str | None
    invoice_number: str
    description: str
    amount: Decimal
    issued_at: datetime
    due_at: datetime | None


class PaymentRead(ORMModel):
    id: str
    invoice_id: str
    amount: Decimal
    paid_at: datetime
    method: str
    reference: str


class ExpenseRead(ORMModel):
    id: str
    event_id: str | None
    category: str
    description: str
    amount: Decimal
    incurred_at: datetime


class AutomationUpdate(InputModel):
    enabled: bool
    customer_messages_approved: bool = False


class AutomationRead(ORMModel):
    id: str
    kind: str
    enabled: bool
    customer_messages_approved: bool
    updated_at: datetime
