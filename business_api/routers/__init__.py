from fastapi import APIRouter

from business_api.routers.auth import router as auth_router
from business_api.routers.automations import router as automations_router
from business_api.routers.customers import router as customers_router
from business_api.routers.events import router as events_router
from business_api.routers.finance import router as finance_router
from business_api.routers.analytics import router as analytics_router
from business_api.routers.assistant import router as assistant_router
from business_api.routers.reports import router as reports_router
from business_api.routers.settings import router as settings_router

api_router = APIRouter()
api_router.include_router(auth_router)
api_router.include_router(customers_router)
api_router.include_router(events_router)
api_router.include_router(finance_router)
api_router.include_router(analytics_router)
api_router.include_router(assistant_router)
api_router.include_router(automations_router)
api_router.include_router(reports_router)
api_router.include_router(settings_router)
