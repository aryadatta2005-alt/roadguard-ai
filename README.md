# RoadGuard AI

AI-powered road inspection and damage intelligence platform combining **YOLOv8** computer vision, **FastAPI**, **React + TypeScript**, **SQLite**, and **Firebase Authentication**.

---

## Features

- **Photo Inspection:** Upload or capture road images with real-time format validation, YOLOv8 damage detection, annotated bounding-box rendering, confidence thresholding, and explainable heuristic severity scoring.
- **Drive Mode:** Stateless live camera frame detection with temporal hazard tracking, voice alerts, GPS tagging, dynamic risk evaluation, and deduplicated confirmed hazard event logging with HMAC-SHA256 integrity receipts.
- **Analytics Dashboard:** Real per-user KPIs, damage class distribution, severity/risk breakdown charts, recent activity, and priority hazard lists.
- **Damage Map:** Interactive OpenStreetMap-based map plotting GPS-tagged inspections and confirmed Drive Mode hazard events with filtering by source, severity, damage class, and date range.
- **Inspection History & Detail:** Paginated, searchable, sortable, and filterable inspection records with secure original/annotated image viewing and safe record deletion.
- **Reports & CSV Export:** Unified reporting across inspections and Drive Mode events with spreadsheet-formula-safe CSV export.
- **Firebase Authentication:** Email/password sign-in, registration, email verification, password reset, token refresh, and optional opt-in Google Sign-In.

---

## Supported Damage Classes

| Class ID | Identifier | Description |
|---:|---|---|
| `0` | `longitudinal_crack` | Cracks running parallel to the road centerline |
| `1` | `transverse_crack` | Cracks running perpendicular to traffic flow |
| `2` | `alligator_crack` | Interconnected fatigue cracking pattern |
| `3` | `pothole` | Localized pavement depression / cavity |

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, Recharts, Lucide Icons, Firebase JS SDK |
| **Backend** | Python 3.12+, FastAPI, Uvicorn, Pydantic v2, SQLAlchemy 2.x |
| **AI / Computer Vision** | Ultralytics YOLOv8, PyTorch, OpenCV, NumPy (`roadguard_yolo.pt`) |
| **Database** | SQLite (WAL mode, foreign keys enabled) |
| **Auth & Security** | Firebase Authentication, Firebase Admin SDK / `google-auth`, Redis (shared rate limiting in production) |

---

## Project Structure

```text
RoadGuard AI/
├── backend/
│   ├── app/
│   │   ├── api/routes/       # FastAPI route handlers (health, inspections, drive, analytics, reports)
│   │   ├── core/             # Config, Firebase auth verification, rate limiting
│   │   ├── db/               # SQLAlchemy engine, session, SQLite PRAGMAs & migrations
│   │   ├── models/           # ORM models (UploadRecord, InspectionRecord, DriveHazardEvent)
│   │   ├── schemas/          # Pydantic request/response schemas
│   │   ├── services/         # YOLO detection, severity, Drive risk engine, receipts, analytics
│   │   ├── utils/            # Binary image validation (JPEG/PNG/WEBP magic bytes, dims, pixel caps)
│   │   └── main.py           # FastAPI app factory, CORS, TrustedHost, security headers
│   ├── models/               # Place roadguard_yolo.pt here (ignored by Git)
│   ├── uploads/              # Runtime image storage (ignored by Git)
│   ├── tests/                # Backend unittest suite
│   ├── .env.example
│   └── requirements.txt
├── frontend/
│   ├── public/demo/          # Demo drive clip
│   ├── src/
│   │   ├── components/       # UI, layout, auth, charts, dashboard, drive, history, map
│   │   ├── config/           # Firebase client initialization
│   │   ├── context/          # AuthContext (token refresh, session handling)
│   │   ├── hooks/            # Camera, geolocation, Drive detection, health check, blob images
│   │   ├── pages/            # Route pages + auth pages
│   │   ├── services/         # Authenticated API client & resource services
│   │   ├── types/            # Shared TypeScript interfaces
│   │   └── utils/            # Geo, CSV/report analytics, stability tracking, route guards
│   ├── tests/                # Frontend Node unit tests
│   ├── .env.example
│   ├── package.json
│   └── vite.config.ts
├── .gitignore
└── README.md
```

---

## Prerequisites

- **Python 3.12+**
- **Node.js 20+** and **npm**
- A **Firebase project** with Authentication enabled (Email/Password sign-in)
- Trained YOLOv8 weights file: `roadguard_yolo.pt` (not committed to Git)

---

## Local Development Setup

### 1. Backend (FastAPI)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
Copy-Item .env.example .env
```

1. Edit `backend/.env` and set `FIREBASE_PROJECT_ID` to your Firebase project ID.
2. Place your trained YOLO weights at `backend/models/roadguard_yolo.pt`.
   - *(Optional)* You can also provide a dedicated photo inspection model at `backend/models/roadguard_yolo_photo.pt` or via `MODEL_PHOTO_WEIGHTS_PATH`.
3. Start the API server:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8001
```

- Health endpoint: `http://127.0.0.1:8001/api/health`
- Interactive API docs (development only): `http://127.0.0.1:8001/docs`

### 2. Frontend (React + TypeScript + Vite)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
```

1. Edit `frontend/.env` with your Firebase Web App config (`VITE_FIREBASE_*`).
2. Start the dev server:

```powershell
npm run dev
```

- Frontend URL: `http://localhost:5173`

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Description | Default / Notes |
|---|---|---|
| `ENVIRONMENT` | `development`, `test`, `staging`, or `production` | `development` |
| `CORS_ORIGINS` | Comma-separated allowed browser origins | `http://localhost:5173,http://127.0.0.1:5173` |
| `ALLOWED_HOSTS` | Optional comma-separated `TrustedHostMiddleware` hostnames | Empty (recommended in production; no wildcards in prod) |
| `DATABASE_URL` | SQLAlchemy database URL | `sqlite:///roadguard.db` |
| `MODEL_WEIGHTS_PATH` | Path to YOLO weights file | `./models/roadguard_yolo.pt` |
| `FIREBASE_PROJECT_ID` | Firebase project ID for token verification | Required |
| `FIREBASE_CREDENTIALS_PATH` | Path to Firebase service account JSON (keep outside Git) | Optional in dev; enables revocation checks |
| `FIREBASE_CHECK_REVOKED` | Check Firebase token revocation | Forced `true` in production |
| `DRIVE_RECEIPT_SIGNING_SECRET` | Secret (≥32 chars) for HMAC-SHA256 Drive event receipts | Ephemeral in dev; required in production |
| `REDIS_URL` | Redis URL for shared rate limiting | Optional in dev (memory fallback); required in production |
| `RATE_LIMIT_ENABLED` | Enable per-UID / per-IP rate limiting | `true` (cannot be disabled in production) |

### Frontend (`frontend/.env`)

| Variable | Description | Default / Notes |
|---|---|---|
| `VITE_API_BASE_URL` | FastAPI base URL | `http://127.0.0.1:8001/api` |
| `VITE_APP_NAME` | Application display name | `RoadGuard AI` |
| `VITE_FIREBASE_API_KEY` | Firebase Web SDK API key (public client config) | Required |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth domain | Required |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project ID | Required |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase storage bucket | Optional |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase messaging sender ID | Optional |
| `VITE_FIREBASE_APP_ID` | Firebase Web App ID | Required |
| `VITE_FIREBASE_ENABLE_GOOGLE_AUTH` | Enable Google Sign-In button & handler | Defaults to `false` (hidden & blocked) when omitted, empty, or not `"true"` |

---

## API Overview

All protected routes require `Authorization: Bearer <Firebase ID Token>` with a verified email address.

| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | API, model, DB, storage, and rate-limiter status |
| `GET` | `/api/analytics/summary` | Bearer | Per-user dashboard KPIs and distributions |
| `GET` | `/api/inspections` | Bearer | Paginated, filtered, sortable inspection history |
| `POST` | `/api/inspections/upload` | Bearer | Validate & store a road inspection image |
| `POST` | `/api/inspections/analyze` | Bearer | Run YOLO inference & severity scoring on an owned upload |
| `GET` | `/api/inspections/{inspection_id}` | Bearer | Full inspection detail |
| `DELETE` | `/api/inspections/{inspection_id}` | Bearer | Delete an owned inspection & unreferenced files |
| `GET` | `/api/inspections/images/original/{upload_id}` | Bearer | Retrieve owned original image |
| `GET` | `/api/inspections/images/annotated/{upload_id}` | Bearer | Retrieve owned AI-annotated image |
| `POST` | `/api/drive/detect` | Bearer | Stateless real-time Drive Mode frame inference |
| `POST` | `/api/drive/events` | Bearer | Persist confirmed Drive Mode hazard event with receipt |
| `GET` | `/api/drive/events` | Bearer | List owned Drive Mode hazard events |
| `GET` | `/api/drive/events/{event_id}/verify` | Bearer | Verify HMAC-SHA256 integrity receipt |
| `DELETE` | `/api/drive/events/{event_id}` | Bearer | Delete an owned Drive Mode hazard event |
| `GET` | `/api/reports` | Bearer | Reports endpoint placeholder (client aggregates CSV exports) |

---

## Security Highlights

- **Zero-trust API ownership:** Every database query is scoped to the verified Firebase `uid` derived from the server-validated ID token.
- **Hardened image uploads:** Enforces extension & MIME allowlists, size limits (10 MB photo / 4 MB drive frame), binary magic-byte/header validation, dimension caps (8192 px), decompression-bomb protection (25 MP), UUID filenames, and path-traversal checks.
- **Inference protection:** Serialized YOLO execution with bounded lock timeouts (`503` + `Retry-After` when busy) and per-UID rate limiting.
- **Production fail-safes:** Disables `/docs`, `/redoc`, and `/openapi.json`; forbids wildcard CORS origins and wildcard `ALLOWED_HOSTS`; enforces Firebase revocation checks, Redis rate limiting, HSTS, CSP, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff`.
- **Frontend safety:** No `dangerouslySetInnerHTML`/`innerHTML`/`eval`, `rel="noopener noreferrer"` on external links, open-redirect sanitization, spreadsheet formula-injection escaping on CSV exports, and no source maps in production builds.
- **Secrets hygiene:** `.env` files, service-account keys, `roadguard.db`, uploaded images, and `.pt` weights are excluded via `.gitignore`.

---

## Testing & Build

### Frontend unit tests & build
```powershell
cd frontend
node --test tests/*.test.mjs
npm run build
```

### Backend unit & security tests
```powershell
cd backend
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

---

## Notes & Disclaimer

- Severity scores and Drive Mode dynamic risk assessments are **transparent heuristic/prototype scores** intended to assist prioritization — not certified civil-engineering evaluations.
- Model weights (`roadguard_yolo.pt`) are not stored in Git; back them up separately or distribute them via GitHub Releases / private storage.
