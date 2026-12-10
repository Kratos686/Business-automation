from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from starlette.middleware.cors import CORSMiddleware

from business_api.config import CORS_ORIGINS, ROOT_DIR
from business_api.rate_limit import limiter

FRONTEND_BUILD_DIR = ROOT_DIR / "frontend" / "dist"

app = FastAPI(title="AMEERA Business Intelligence API", version="0.1.0")
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(CORS_ORIGINS),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def protect_cookie_mutations(request: Request, call_next):
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        if origin and origin not in CORS_ORIGINS:
            return JSONResponse(status_code=403, content={"detail": "Untrusted request origin."})
    return await call_next(request)


@app.get("/_health")
def health():
    return {"status": "ok"}


@app.get("/")
def frontend():
    index = FRONTEND_BUILD_DIR / "index.html"
    if not index.is_file():
        return JSONResponse(
            status_code=503,
            content={"detail": "Frontend build is missing. Run npm --prefix frontend run build."},
        )
    return FileResponse(index)


from business_api.routers import api_router

app.include_router(api_router, prefix="/api/v1")

if FRONTEND_BUILD_DIR.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_BUILD_DIR, html=True), name="frontend")
