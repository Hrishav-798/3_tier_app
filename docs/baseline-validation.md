# LibraryHub Baseline Validation

This document records the implementation baseline verified for the current Docker Compose deployment. It describes observed behavior, not a production-readiness assessment.

## Deployment and Routing

- Docker Compose successfully deployed the three services: React/Nginx frontend, Express backend, and PostgreSQL 17 database.
- The frontend uses a multi-stage Docker build: Node.js builds the React application, then the generated static files are copied into an unprivileged Nginx image.
- The React application uses same-origin API URLs under `/api`. Nginx forwards `/api/*` requests to the `backend` Compose service on port `5000`.
- Docker Compose publishes only the frontend port on `127.0.0.1:8080` (`127.0.0.1:8080:8080`). The backend and database are not published to host ports.
- Database credentials are read from root Compose environment variables and injected into the database and backend containers. The backend receives `DB_USER`, `DB_HOST`, `DB_NAME`, `DB_PASSWORD`, and `DB_PORT` from Compose configuration.

## Health Checks

- The PostgreSQL health check uses `pg_isready` and verifies the configured database as the configured user.
- The backend health check requests `http://127.0.0.1:5000/health`. The endpoint verifies a database connection with `SELECT 1` and reports the database status.
- Compose starts the backend only after PostgreSQL is healthy and starts the frontend only after the backend is healthy.

## CRUD Verification

The following HTTP checks were verified through the deployed API:

| Operation | Result |
|---|---:|
| `POST /api/books` | `201 Created` |
| `GET /api/books` | `200 OK` |
| `PUT /api/books/:id` | `200 OK` |
| `DELETE /api/books/:id` | `200 OK` |
| `DELETE` for a missing book | `404 Not Found` |

The `POST` and `DELETE` checks verify book creation and removal, while `PUT` verifies the read-status update. Repeating `DELETE` for an already removed or nonexistent book correctly returns `404`.

## Persistence Verification

Database persistence was verified across container removal and recreation. Records remained in PostgreSQL after the container lifecycle was recreated because the Compose `dbdata` named volume remains attached to `/var/lib/postgresql/data`.

Removing the `dbdata` volume is destructive and is not part of normal container recreation.

## Container Images and Runtime

Observed image sizes and idle memory usage:

| Service | Image size | Observed idle memory |
|---|---:|---:|
| Frontend | 25.9 MB | 10.16 MiB |
| Backend | 64 MB | 18.50 MiB |
| PostgreSQL | 120 MB | 22.95 MiB |

The frontend runs as the unprivileged Nginx image UID `101`. The backend runs as the Node.js image's non-root `node` user, UID `1000`.

## Validation Scope

The baseline covers Docker Compose startup, same-origin HTTP routing, CRUD behavior, database health, persistence, image size, idle memory, and container user IDs. It does not represent an automated test suite, a security audit, load testing, or deployment validation on Kubernetes or cloud infrastructure.
