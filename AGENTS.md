# HyperMart Workspace Rules

- **Frontend (`src/`):** React 19 + TypeScript + Vite + React Router. Keep customer storefront visuals frozen; all backend integration passes through `src/lib/api/*.ts` (`VITE_DATA_SOURCE`).
- **Backend (`backend/`):** Python 3.12+ FastAPI + PostgreSQL + Redis. Follow all rules in [backend/AGENTS.md](backend/AGENTS.md) and the Phase 0 architecture specifications in `docs/`.
