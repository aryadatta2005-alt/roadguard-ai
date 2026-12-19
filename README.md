# RoadGuard AI

AI-powered road inspection and damage intelligence platform.

## Phase 1 — Local Development Setup

### Backend (FastAPI)

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8001
```

Health endpoint: `http://127.0.0.1:8001/api/health`

### Frontend (React + TypeScript + Vite)

```powershell
cd frontend
npm run dev
```

Frontend URL: `http://localhost:5173`
