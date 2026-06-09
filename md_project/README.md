# Markdown notes — Phase 1

Auth + skeleton. Register, log in, see a placeholder notes page protected by a route guard.

- **backend/** — FastAPI + SQLAlchemy (async) + SQLite, JWT auth
- **frontend/** — Angular with router, `AuthService`, HTTP interceptor, `authGuard`

## Run

Two terminals.

### 1. Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

API: http://localhost:8000 — docs at http://localhost:8000/docs

`app.db` is created on first run.

### 2. Frontend

```bash
cd frontend
npm install
npm start
```

App: http://localhost:4200 — visiting `/` redirects to `/notes`, which redirects to `/login` if you have no token.

## What Phase 1 covers

- `POST /api/auth/register` — create user (email + password)
- `POST /api/auth/login` — returns `{ access_token }` (JWT, 7d)
- `GET  /api/auth/me` — current user, requires `Authorization: Bearer <token>`
- Frontend stores the token in `localStorage` (key `md_token`), attaches it via an HTTP interceptor, and gates `/notes` with `authGuard`.

Next: Phase 2 — notes CRUD + split-pane editor. See [PLAN.md](PLAN.md).
