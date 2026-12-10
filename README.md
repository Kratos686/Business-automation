# AMEERA Business Intelligence & Automation

## GitHub Pages frontend

The repository includes a GitHub Actions workflow that builds the React frontend and publishes `frontend/dist` to GitHub Pages. In repository settings, set Pages → Build and deployment → Source to **GitHub Actions**.

GitHub Pages only hosts static frontend files. It cannot run the FastAPI backend or SQLite/PostgreSQL database. Deploy the backend separately and set the repository variable `VITE_API_BASE_URL` to its public HTTPS origin before running the Pages workflow. Without that variable, the frontend uses same-origin `/api/v1` requests and will not authenticate or save records on GitHub Pages.

For a separately hosted backend, set `AMEERA_CORS_ORIGINS=https://kratos686.github.io`, `AMEERA_COOKIE_SECURE=true`, and `AMEERA_COOKIE_SAMESITE=none`. Use a persistent `AMEERA_JWT_SECRET_KEY` and PostgreSQL for production.

## Render deployment

The repository includes `render.yaml` for a Render Blueprint. It creates the FastAPI web service and PostgreSQL database, applies migrations, and configures cross-origin cookies for GitHub Pages. Deploy it from the Render dashboard using the repository URL.

AMEERA combines the existing local Ollama assistant with a separate, tenant-scoped business platform. The legacy assistant remains available on port `5000`; the React business interface and FastAPI API run on port `8000`.

## Local startup

1. Install Python dependencies with `python -m pip install -r requirements-business.txt`.
2. Install frontend dependencies with `npm --prefix frontend install`.
3. Ensure Ollama is running locally and has the configured model (`llama3.2:1b` by default).
4. Run `launch_ameera.bat`. It builds the frontend, applies Alembic migrations, starts the Flask assistant and FastAPI service, then opens the business interface.
5. Create the first owner account from the sign-in screen. New businesses begin with empty records; no sample records are seeded.

The business API uses `memory/business.db` (SQLite) by default. For PostgreSQL, set `AMEERA_DATABASE_URL`. Set configuration in the process environment or your deployment's secret manager; `.env.example` documents supported values and is not automatically loaded. Use a persistent, randomly generated `AMEERA_JWT_SECRET_KEY` before production use. Production deployments must configure `AMEERA_ENVIRONMENT=production`, HTTPS cookies, and explicit `AMEERA_CORS_ORIGINS`.

The production frontend build is minified and source maps are disabled. This does not make browser-delivered JavaScript impossible to inspect; keep secrets and sensitive business logic on the backend. The legacy assistant remains LAN-accessible as configured, so restrict its network access appropriately when deploying beyond a trusted local network.

For manual development:

```powershell
python -m alembic upgrade head
python -m uvicorn business_api.main:app --host localhost --port 8000
npm --prefix frontend run dev
```

The Vite development server proxies API requests to port `8000`.

## Implemented business workflows

- Owner registration, login/logout, secure password hashing, signed HTTP-only session cookies, and owner-only operations.
- Tenant-scoped customer records, customer history, events, task lists, invoices, payments, and expenses.
- Dashboard calculations and charts from saved database records only. Revenue is recorded payments; outstanding balances are invoice amounts less recorded payments; net profit is recorded payments less recorded expenses for the selected period.
- CSV/PDF summary exports with dates, source, currency, and generated timestamp.
- Owner automations can be configured, run manually, and inspected through execution history. Runs scan saved data and do not send customer messages.
- Owner analytics questions are classified by the configured local Ollama model into a closed set of read-only intents. The API computes every numeric answer; the model cannot query the database, create SQL, or see customer records.
- SQLite development migrations and PostgreSQL tenant row-level security policies are included in the initial Alembic migration.

## Validation

```powershell
python -m pytest tests -q
npm --prefix frontend run build
```

The API tests use isolated temporary SQLite databases. PostgreSQL-specific row-level security and production deployment settings still require validation against the target PostgreSQL service. The repository root also contains legacy manual test scripts; the `tests` directory is the automated suite.

## Current limitations

- Automations currently run on demand; no scheduler, message delivery, retries, or distributed worker is configured.
- The customer-facing support chatbot, human handoff, real-time WebSockets, and backup/restore workflow are not part of this backend milestone.
- Report exports currently provide the business summary report; specialized report templates and Excel export remain future work.
- The analytics assistant requires the local Ollama service. If it is unavailable, the endpoint returns an explicit service error instead of fabricating an answer.
