# LibraryHub

LibraryHub is a containerized three-tier book library application:

- React 18 and Vite frontend, served by Nginx
- Express and Node.js REST API
- PostgreSQL 17 database
- Docker Compose service orchestration

The application supports listing, adding, updating, and deleting books. The current baseline is documented in [`docs/baseline-validation.md`](docs/baseline-validation.md).

## Architecture

```text
Browser
  |
  | http://127.0.0.1:8080
  v
Frontend (React/Nginx, container port 8080)
  |
  | /api/* proxied within Docker to http://backend:5000
  v
Backend (Express, container port 5000)
  |
  | PostgreSQL protocol through Docker DNS name db:5432
  v
Database (PostgreSQL, container port 5432)
```

The `frontend` container serves the compiled React application and proxies same-origin `/api/*` requests to the `backend` container. Only the frontend is published to the host: `127.0.0.1:8080`. The backend and database communicate on the private `libraryhub` Compose network.

Database records persist in the named `dbdata` Docker volume mounted at `/var/lib/postgresql/data`.

## Technology

| Layer | Implementation |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS, Axios |
| Web server | Unprivileged Nginx image |
| Backend | Node.js 22, Express |
| Database | PostgreSQL 17 Alpine |
| Orchestration | Docker Compose |

## Project Structure

```text
.
├── docker-compose.yaml
├── docs/
│   └── baseline-validation.md
├── frontend/
│   ├── Dockerfile
│   ├── nginx.conf
│   └── src/
├── backend/
│   ├── Dockerfile
│   └── src/
├── database/
│   └── init.sql
└── .env.example
```

## Prerequisites

- Docker Engine with Docker Compose v2
- A local root `.env` file

## Environment Configuration

Copy the provided environment template:

```bash
cp .env.example .env
```

Set the PostgreSQL values in `.env`. Compose uses `POSTGRES_USER`, `POSTGRES_DB`, and `POSTGRES_PASSWORD` for both PostgreSQL initialization and backend database connection configuration.

- `POSTGRES_USER`: PostgreSQL role used by the application
- `POSTGRES_DB`: database initialized on first volume creation
- `POSTGRES_PASSWORD`: password used by PostgreSQL and the backend

Keep `.env` local and never commit actual credentials. The Compose file requires `POSTGRES_PASSWORD` and stops with an error if it is missing or empty.

The backend image has no host port mapping. Its database settings are supplied by Compose. The current React code uses an empty API base URL, so browser requests remain same-origin and Nginx performs API routing.

## Deployment

Build and start the services:

```bash
docker compose up --build -d
```

Check service and health status:

```bash
docker compose ps
```

Open the application:

- Application: `http://127.0.0.1:8080`
- Backend health endpoint: available through the Compose network, not published to the host

Stop containers without deleting the database volume:

```bash
docker compose down
```

Delete containers and database records by removing the named volume:

```bash
docker compose down -v
```

Use the volume-removal command only when resetting the database is intended.

## Verification

Check container state:

```bash
docker compose ps
```

The PostgreSQL health check runs `pg_isready` using the configured database and user. The backend health check requests `/health` and verifies a live database connection. The frontend starts after the backend reports healthy.

Verify the API through Nginx:

```bash
curl -i http://127.0.0.1:8080/api/books
```

A current baseline CRUD verification used the following results:

| Operation | Status |
|---|---:|
| `POST /api/books` | `201` |
| `GET /api/books` | `200` |
| `PUT /api/books/:id` | `200` |
| `DELETE /api/books/:id` | `200` |
| Repeated or missing `DELETE /api/books/:id` | `404` |

Persistence was verified after container removal and recreation with the `dbdata` named volume retained.

## Container Configuration

- Frontend image: multi-stage build with a Node.js builder and unprivileged Nginx runtime
- Frontend runtime UID: `101`
- Backend runtime UID: `1000`
- Backend health check: every 10 seconds, with a 10-second startup period
- Database health check: every 5 seconds
- Network: user-defined `libraryhub` bridge
- Database volume: `dbdata`

## Known Limitations

- Backend and database ports are intentionally not published on the host.
- The implementation is intended for local containerized deployment; it does not include a public TLS or secret-management setup.
- There is no automated test suite in the repository.
- There is no Kubernetes deployment configuration.
- No AWS deployment configuration is included.
- No CI/CD pipeline is included.
- This documentation describes the verified baseline and does not claim production readiness.

