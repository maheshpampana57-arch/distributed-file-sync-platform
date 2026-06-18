# ☁️ Distributed File Sync & Backup Platform

A production-style, full-stack cloud platform for uploading, organizing, synchronizing, versioning, and backing up files through an interactive glassmorphism dashboard.

---

## 🏗️ Architecture

```
User Browser
    │
    ▼
Frontend SPA (HTML + CSS + JS)
    │  REST API calls (/api/*)
    ▼
Spring Boot Backend (Java 17)
    │
    ├─► SQLite Database  (metadata only)  →  database/app.db
    ├─► Storage Directory (actual files)  →  storage/
    └─► Backup Engine (ZIP snapshots)     →  backups/
```

---

## 🛠️ Technology Stack

| Layer      | Technology                          |
|------------|-------------------------------------|
| Frontend   | HTML5, CSS3 (Glassmorphism), JS ES2022 |
| Backend    | Java 17, Spring Boot 3.2            |
| Database   | SQLite (via Hibernate Community Dialects) |
| Storage    | Local filesystem                    |
| Backup     | Apache Commons Compress (ZIP)       |
| Charts     | Chart.js 4                          |
| Deployment | Docker + Docker Compose             |

---

## 📁 Project Structure

```
distributed-file-sync-platform/
├── frontend/
│   ├── index.html          # Single-page application
│   ├── style.css           # Dark glassmorphism theme
│   └── script.js           # Full SPA logic + Chart.js
│
├── backend/
│   ├── pom.xml
│   └── src/main/java/com/filesync/
│       ├── FileSyncApplication.java
│       ├── config/WebConfig.java
│       ├── model/           (User, FileMetadata, SyncHistory, BackupHistory)
│       ├── repository/      (4 Spring Data JPA repos)
│       ├── service/         (FileService, SyncService, BackupService, StatsService)
│       └── controller/      (FileController, SyncController, BackupController, DashboardController)
│
├── database/               # SQLite app.db (auto-created)
├── storage/                # Uploaded files land here
├── backups/                # ZIP backup snapshots
├── screenshots/            # Project screenshots
├── Dockerfile
├── docker-compose.yml
└── README.md
```

---

## 🚀 Quick Start

### Option 1 — Docker (Recommended)

**Prerequisites:** Docker Desktop installed and running.

```bash
# Clone / navigate to project root
cd distributed-file-sync-platform

# Build and start everything
docker compose up --build

# Access at:
# http://localhost:8080
```

> Data persists in `./storage`, `./backups`, and `./database` via Docker volumes.

To stop:
```bash
docker compose down
```

---

### Option 2 — Local Development

**Prerequisites:** Java 17+, Maven 3.8+

```bash
# 1. Start the backend
cd backend
mvn spring-boot:run

# 2. Open the frontend in your browser
# Navigate to: c:\distributed-file-sync-platform\frontend\index.html
# OR serve with any static server:
cd ..\frontend
npx -y serve .
# Then open http://localhost:3000
```

> The backend starts on `http://localhost:8080`. The frontend talks to it via the API.

---

## 🔌 REST API Reference

### Files
| Method | Endpoint              | Description          |
|--------|-----------------------|----------------------|
| POST   | `/api/upload`         | Upload a file        |
| GET    | `/api/files`          | List all files       |
| GET    | `/api/files?search=X` | Search files         |
| GET    | `/api/file/{id}/download` | Download a file  |
| DELETE | `/api/file/{id}`      | Delete a file        |
| PUT    | `/api/rename/{id}`    | Rename a file        |
| PUT    | `/api/move/{id}`      | Move to folder       |
| GET    | `/api/versions/{name}`| Get version history  |

### Sync
| Method | Endpoint           | Description        |
|--------|--------------------|--------------------|
| POST   | `/api/sync/start`  | Start sync         |
| POST   | `/api/sync/pause`  | Pause sync         |
| POST   | `/api/sync/resume` | Resume sync        |
| GET    | `/api/sync/status` | Current sync state |
| GET    | `/api/sync/history`| Sync log           |

### Backup
| Method | Endpoint                  | Description        |
|--------|---------------------------|--------------------|
| POST   | `/api/backup/create`      | Create backup ZIP  |
| POST   | `/api/backup/restore/{id}`| Restore backup     |
| GET    | `/api/backup/history`     | List all backups   |
| GET    | `/api/backup/stats`       | Backup statistics  |
| DELETE | `/api/backup/{id}`        | Delete backup      |

### Dashboard
| Method | Endpoint                  | Description          |
|--------|---------------------------|----------------------|
| GET    | `/api/stats`              | Dashboard KPIs       |
| GET    | `/api/history`            | Activity timeline    |
| GET    | `/api/health`             | Health check         |
| GET    | `/api/analytics/uploads`  | Upload growth data   |
| GET    | `/api/analytics/storage`  | Storage breakdown    |
| GET    | `/api/analytics/sync`     | Sync activity data   |
| GET    | `/api/analytics/backups`  | Backup frequency     |

---

## 📊 Features

### ✅ Dashboard
- KPI cards: Total Files, Storage Used, Sync Events, Backups
- Activity timeline (live, auto-refreshes every 10s)
- Recent uploads list
- Server health status

### ✅ File Manager
- Drag & drop upload with XHR progress bar
- Auto-versioning: `resume.pdf` → `resume_v2.pdf` → `resume_v3.pdf`
- Download, rename, move, soft-delete
- Search by name/type, filter by extension
- Allowed types: PDF, DOCX, DOC, TXT, PNG, JPG, ZIP, CSV, XLSX

### ✅ Folder Manager
- Create virtual folders
- Browse folder hierarchy
- View folder contents
- Move files between folders

### ✅ Sync Center
- Simulated 3-device sync (Local, Cloud, Mobile)
- Start / Pause / Resume sync operations
- Real-time sync queue visualization
- Sync history log

### ✅ Backup Center
- One-click ZIP snapshot of entire storage
- Restore from any backup (ZIP-slip protected)
- Backup history table with file count and size
- Backup statistics

### ✅ Analytics
- Upload growth line chart (7 days)
- Storage breakdown doughnut chart by file type
- Sync activity bar chart (7 days)
- Backup frequency bar chart (7 days)

---

## 🔒 Security

- Input validation on all endpoints
- Extension whitelist: PDF, DOCX, DOC, TXT, PNG, JPG, JPEG, ZIP, CSV, XLSX
- Max file size: 50 MB
- Filename sanitization (removes special characters)
- ZIP-slip attack prevention on restore
- No file execution

---

## 🗃️ Database Schema

```sql
-- Users
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  created_at DATETIME
);

-- Files (metadata only)
CREATE TABLE files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL,
  original_name TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  extension TEXT NOT NULL,
  size INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  folder_path TEXT DEFAULT '/',
  mime_type TEXT,
  uploaded_at DATETIME,
  is_deleted BOOLEAN DEFAULT FALSE
);

-- Sync history
CREATE TABLE sync_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER,
  action TEXT NOT NULL,
  device_name TEXT,
  status TEXT,
  timestamp DATETIME
);

-- Backup history
CREATE TABLE backup_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  backup_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  size_bytes INTEGER,
  file_count INTEGER,
  created_at DATETIME,
  restored_at DATETIME,
  status TEXT DEFAULT 'COMPLETED'
);
```

---

## 🐳 Docker Notes

- The frontend is embedded into the Spring Boot JAR as static resources
- All data volumes are mounted to `./storage`, `./backups`, `./database`
- The container runs as a non-root user (`filesync`)
- Health check polls `/api/health` every 30 seconds

---

## 📷 Screenshots

Screenshots are stored in `screenshots/` after first run.

---

## 📄 License

MIT License — Free to use for portfolio, learning, and production.

---

*Built with ☁️ Spring Boot + SQLite + Glassmorphism UI*
