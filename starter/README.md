# Angular + FastAPI demo

Minimal full-stack app:

- **backend/** — FastAPI (Python) serving `/api/messages`
- **frontend/** — Angular app that lists and posts messages

## Run

Two terminals.

### 1. Backend

```bash
cd backend
python3 -m venv .venv          # if this fails on Debian/Ubuntu: sudo apt install python3-venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

API: http://localhost:8000/api/messages
Docs: http://localhost:8000/docs

### 2. Frontend

```bash
cd frontend
npm install   # first time only
npm start
```

App: http://localhost:4200
