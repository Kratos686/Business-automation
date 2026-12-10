import json
from typing import Literal

import httpx
from pydantic import BaseModel, ValidationError

from business_api.config import OLLAMA_HOST, OLLAMA_MODEL, OLLAMA_TIMEOUT_SECONDS

OwnerIntent = Literal[
    "revenue",
    "upcoming_events",
    "outstanding",
    "outstanding_customers",
    "biggest_expenses",
    "event_categories",
    "customer_count",
    "highest_revenue_month",
    "unsupported",
]


class OwnerIntentResult(BaseModel):
    intent: OwnerIntent


class AIUnavailable(RuntimeError):
    pass


def classify_owner_question(
    query: str,
    client: httpx.Client | None = None,
) -> OwnerIntent:
    prompt = (
        "Classify the business owner's question into exactly one allowed intent. "
        "Return only the JSON object matching the supplied schema. "
        "Allowed intents: revenue (recorded revenue for the selected date range), "
        "upcoming_events (upcoming event count/list), outstanding (outstanding payment total), "
        "outstanding_customers (customers with outstanding payments), "
        "biggest_expenses (expense categories), event_categories (revenue by event category), "
        "customer_count (saved customer count), highest_revenue_month (highest revenue month "
        "across all recorded history), unsupported (anything else). "
        "Do not answer the question, invent data, generate SQL, or request records."
    )
    payload = {
        "model": OLLAMA_MODEL,
        "stream": False,
        "format": OwnerIntentResult.model_json_schema(),
        "options": {"temperature": 0},
        "messages": [
            {"role": "system", "content": prompt},
            {"role": "user", "content": query},
        ],
    }

    owns_client = client is None
    active_client = client or httpx.Client(
        base_url=OLLAMA_HOST,
        timeout=OLLAMA_TIMEOUT_SECONDS,
        trust_env=False,
    )
    try:
        response = active_client.post("/api/chat", json=payload)
        response.raise_for_status()
        content = response.json()["message"]["content"]
        return OwnerIntentResult.model_validate_json(content).intent
    except (httpx.HTTPError, json.JSONDecodeError, KeyError, TypeError, ValidationError) as exc:
        raise AIUnavailable(
            "The local Ollama assistant is unavailable or returned an unsupported response."
        ) from exc
    finally:
        if owns_client:
            active_client.close()
