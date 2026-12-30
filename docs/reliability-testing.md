# LibraryHub Day 2 Reliability Testing

**Test environment:** Local Docker Compose  
**Test date:** December 30, 2026  
**Scope:** Backend process health, PostgreSQL dependency behavior, and controlled shutdown/recovery. This record reports only the implementation and experiment results verified for this environment; it is not a production-readiness assessment.

## Objective and engineering rationale

Day 2 reliability work separates process liveness from service readiness, configures bounded PostgreSQL connection-pool behavior, and handles container termination signals gracefully. The goal is to make the backend's condition observable during a dependency outage, avoid treating a database failure as a dead application process, and close HTTP/database resources cleanly when Docker stops the backend.

The controlled experiments recorded below verify shutdown, PostgreSQL outage behavior, and recovery after PostgreSQL is restarted. They do not establish availability under load, resilience to database loss, or production suitability.

## Reliability architecture

```text
Docker Compose
  ├─ PostgreSQL (db)
  │    └─ pg_isready health check
  ├─ Backend (Express, port 5000; internal Compose network)
  │    ├─ /livez  → process-level response; no database query
  │    ├─ /readyz → SELECT 1; returns unavailable during shutdown
  │    ├─ API     → database-backed book operations
  │    ├─ pg Pool → max 10; bounded connection acquisition and idle lifetime
  │    └─ SIGTERM/SIGINT → HTTP close → pool close → process exit
  └─ Frontend (Nginx, published at 127.0.0.1:8080)
       └─ starts after backend reports healthy
```

Compose gates backend startup on PostgreSQL's healthy state, and gates frontend startup on backend health. The backend health check calls `/readyz`; it therefore represents application-and-database readiness, not process liveness. The database and backend remain separate services on the private `libraryhub` Compose network. Only the frontend port is published to the host.

| Compose service | Health check | Interval | Timeout | Retries | Start period |
|---|---|---:|---:|---:|---:|
| `db` | `pg_isready` for the configured user and database | 5 s | 5 s | 10 | Not configured |
| `backend` | Node `fetch` to `http://127.0.0.1:5000/readyz` | 10 s | 5 s | 5 | 10 s |

These health checks inform Compose service health and startup ordering. The backend check can become unhealthy during a PostgreSQL outage, but that status does not by itself stop or restart the backend process.

## Liveness versus readiness

- **Liveness — `GET /livez`:** Returns HTTP 200 with `{"status":"UP"}` without querying PostgreSQL. In the tested database outage, it remained successful while the database-dependent readiness check failed. A successful liveness response means the endpoint is responding; it does not mean database-backed operations can succeed.
- **Readiness — `GET /readyz`:** Runs `SELECT 1` through the PostgreSQL pool and reports HTTP 200 with `READY` when available. It returns HTTP 503 with `NOT_READY` when that query fails, and HTTP 503 with `SHUTTING_DOWN` after shutdown begins. This endpoint is also the Docker Compose backend health check.

During the outage, the API continued to receive requests but could not fulfill the database-backed books request: `/api/books` returned HTTP 500. Readiness is consequently a useful traffic/dependency signal, but this Compose setup does not itself provide a redundant database or an automatic failover mechanism.

## Database connection pool

The PostgreSQL `pg` pool in `backend/src/db.js` is configured as follows:

| Setting | Configured value | Purpose |
|---|---:|---|
| `max` | 10 connections | Caps simultaneous pooled connections. |
| `connectionTimeoutMillis` | 3,000 ms | Bounds time spent acquiring/establishing a connection. |
| `idleTimeoutMillis` | 30,000 ms | Closes unused connections after 30 seconds. |
| Pool `error` handler | Logs the error | Handles unexpected idle-client errors without explicitly exiting the application. |

The connection credentials and host are injected through environment variables. This document intentionally does not include their values.

## Graceful shutdown lifecycle

On `SIGTERM` or `SIGINT`, the backend marks itself as shutting down, so readiness changes to HTTP 503. It starts an 8-second forced-exit timer, stops accepting new HTTP connections via `server.close()`, waits for the server close callback, closes the PostgreSQL pool with `pool.end()`, clears the timer, and exits with status 0. If shutdown fails or exceeds the timeout, the implementation exits with status 1.

```mermaid
sequenceDiagram
    participant Docker
    participant App as Backend process
    participant HTTP as HTTP server
    participant DB as PostgreSQL pool
    Docker->>App: SIGTERM or SIGINT
    App->>App: Set shutting-down state
    Note over App: /readyz responds HTTP 503
    App->>App: Start 8-second forced-exit timer
    App->>HTTP: Stop accepting connections (server.close)
    HTTP-->>App: Close callback after server closes
    App->>DB: Close pool (pool.end)
    DB-->>App: Pool closed
    App->>App: Clear timeout; exit 0
```

### Graceful shutdown experiment

**Command:** `docker compose stop backend`

| Check | Expected from implementation | Actual observation |
|---|---|---|
| Signal and shutdown sequence | Handle Docker termination, close HTTP server and pool, then exit successfully if complete. | Logs were exactly: `SIGTERM received. Starting graceful shutdown.`, `HTTP server closed.`, `Database connection pool closed.`, `Graceful shutdown completed.` |
| Container result | Exit code 0 on successful graceful shutdown. | Exit code `0`. |
| Stop duration | No duration target was defined; the forced-exit limit is 8 seconds. | Observed duration: `0.2` seconds. |

**Test boundary:** Graceful shutdown while active traffic or long-running requests are in progress has not been tested. The observed 0.2-second stop applies only to this experiment.

## Reproducible experiments

Run from the repository root with Docker Compose v2 and the repository's local `.env` configured. These commands do not display or require printing environment credentials. The backend is not published to a host port, so its health endpoints are called from inside its container.

Start the stack and inspect service health:

```bash
docker compose up --build -d
docker compose ps
```

Use this shell helper for backend-local HTTP checks (run in Bash):

```bash
check_backend() {
  docker compose exec -T backend node -e '
    const path = process.argv[1];
    fetch(`http://127.0.0.1:5000${path}`).then(async response => {
      console.log(`HTTP ${response.status}: ${await response.text()}`);
      process.exitCode = response.ok ? 0 : 1;
    }).catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
  ' "$1"
}
```

### Test 1 — Graceful shutdown

```bash
docker compose stop backend
docker compose ps -a backend
```

Confirm the log sequence and exit status in the Docker output or container state. The recorded experiment took 0.2 seconds and exited with code 0. Graceful shutdown under active traffic was not exercised.

Restart the backend before the next experiment:

```bash
docker compose start backend
```

Wait for `docker compose ps` to show the backend healthy before continuing.

### Test 2 — PostgreSQL outage

Capture the backend identity while the stack is healthy, before stopping PostgreSQL:

```bash
backend_id="$(docker compose ps -q backend)"
before="$(docker inspect "$backend_id" --format '{{.Id}}|{{.State.StartedAt}}|{{.RestartCount}}')"
printf 'Before: %s\n' "$before"
```

```bash
docker compose stop db
check_backend /livez
check_backend /readyz
check_backend /api/books
```

The command helper returns a nonzero shell status for non-2xx responses; that is expected for `/readyz` (503) and `/api/books` (500) during this outage. Check that the backend container is still running with `docker compose ps -a` and inspect its recent output with `docker compose logs backend`.

### Test 3 — Recovery without backend restart

Continue in the same Bash session so the `backend_id` and `before` variables from Test 2 remain available. Start PostgreSQL, wait until the database and backend report healthy, check readiness and the records, and compare identity:

```bash
docker compose start db
# Wait for docker compose ps to report db and backend healthy.
check_backend /readyz
docker compose exec -T backend node -e '
  fetch("http://127.0.0.1:5000/api/books").then(async response => {
    console.log(`HTTP ${response.status}: ${await response.text()}`);
    process.exitCode = response.ok ? 0 : 1;
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
'
after="$(docker inspect "$backend_id" --format '{{.Id}}|{{.State.StartedAt}}|{{.RestartCount}}')"
printf 'After:  %s\n' "$after"
diff -u <(printf '%s\n' "$before") <(printf '%s\n' "$after")
```

A successful `diff` produces no output and returns status 0. This verifies identity fields only; it is not a measurement of recovery duration. The exact before-state captured in the experiment was `ID=37e5643a61b8663f76ed63b0f66efcc8736a272b009ef2246855f459d6c3a1a1`, `Started=2026-12-30T14:49:00.3458356Z`, `Restarts=0`.

## Controlled failure and recovery results

### Test 2 — PostgreSQL outage

**Command:** `docker compose stop db`

| Signal or behavior | Expected | Actual |
|---|---|---|
| `/livez` | HTTP 200 independent of database availability. | HTTP 200. |
| `/readyz` | HTTP 503 when `SELECT 1` cannot complete. | HTTP 503. |
| `/api/books` | Database-backed request cannot return book data; application returns its error response. | HTTP 500. |
| Backend process | Pool errors should be logged without an application-level process exit. | Backend remained running; database connection errors were logged without terminating the application. |
| Backend Compose health | Readiness-based health check should fail while the database is unavailable. | The endpoint was 503; Compose health check is configured to call `/readyz`. No separate health-state transition timestamp was recorded. |

Actual error logs:

```text
Unexpected database pool error: terminating connection due to administrator command
Readiness check failed: Connection terminated due to connection timeout
Error fetching books: Connection terminated due to connection timeout
```

### Test 3 — Automatic recovery

**Command:** `docker compose start db`

| Signal or behavior | Expected | Actual |
|---|---|---|
| `/readyz` after PostgreSQL recovery | Return HTTP 200 when `SELECT 1` succeeds again. | HTTP 200. |
| Existing book data | Readable after the database returns. | All three existing book records were retrieved successfully. |
| Backend identity | No backend replacement or restart is required for reconnection. | Backend container ID and start timestamp were unchanged; restart count remained `0`. |
| Before/after state diff | No differences in the compared backend state. | `diff` produced no output. |
| Recovery duration | Measure elapsed recovery time if making a timing claim. | Precise recovery time was not measured. |

The observed identity was `ID=37e5643a61b8663f76ed63b0f66efcc8736a272b009ef2246855f459d6c3a1a1`, `Started=2026-12-30T14:49:00.3458356Z`, `Restarts=0`.

### Before, during, and after failure

| Observation | Before database stop | During PostgreSQL outage | After PostgreSQL start |
|---|---|---|---|
| `/livez` | No outage-specific failure observed. | HTTP 200. | No outage-specific failure observed. |
| `/readyz` | Backend was healthy for the experiment to proceed. | HTTP 503. | HTTP 200. |
| `GET /api/books` | No before-state status was recorded for this experiment. | HTTP 500. | All three existing records retrieved successfully. |
| Backend process/container | Running. | Process remained running. | Same container ID and start timestamp; restart count `0`. |
| Database | Available for initial healthy state. | Stopped with `docker compose stop db`. | Started with `docker compose start db`; readiness recovered. |
| Timing | Not measured. | Not measured. | Precise recovery time was not measured. |

```mermaid
flowchart TD
    A[Healthy state: PostgreSQL available] -->|docker compose stop db| B[Database outage]
    B --> C[/livez returns HTTP 200/]
    B --> D[/readyz returns HTTP 503/]
    B --> E[/api/books returns HTTP 500/]
    B --> F[Backend process remains running; pool errors are logged]
    C --> G[ docker compose start db ]
    D --> G
    E --> G
    F --> G
    G --> H[PostgreSQL accepts connections again]
    H --> I[/readyz returns HTTP 200/]
    H --> J[Three existing books are retrieved]
    H --> K[Backend container identity and start time unchanged; restarts 0]
```

## Technical observations and lessons learned

- Separating liveness from readiness makes the degraded state distinguishable: the backend can remain alive while unable to serve database-dependent work.
- The backend health check follows readiness. During a dependency outage Compose can mark the backend unhealthy, but an unhealthy status is distinct from a container process exit; the experiment observed the backend process continuing to run.
- The pool's `error` listener handles unexpected idle-client errors by logging them. Request handlers and readiness checks separately report their own database failures.
- PostgreSQL recovery restored successful readiness and book reads without restarting the backend in this test. This is observed reconnect behavior for this scenario, not a guarantee for every failure mode.
- The current book API maps database read failures to HTTP 500, while the readiness endpoint reports HTTP 503. Clients should not interpret successful liveness as successful API availability.
- Compose dependency health conditions gate startup; they are not a high-availability or runtime failover strategy.

## Known limitations and future improvements

- **Single point of failure:** PostgreSQL remains a single point of failure. There is no replica, failover database, or durable queue in this Compose topology.
- **Local-only test:** Results are from local Docker Compose and do not establish behavior on Kubernetes, a cloud platform, or production infrastructure.
- **Traffic behavior untested:** Graceful shutdown under active traffic, in-flight request draining, and long-running request behavior have not been tested.
- **Timing not established:** Precise recovery time was not measured. The 0.2-second observation is only the backend stop duration in Test 1.
- **Limited fault coverage:** No packet-loss, slow-database, connection-exhaustion, repeated-flap, or load/stress experiment was run.
- **No automated reliability suite:** The repository does not include automated tests for these outage and recovery scenarios.
- **Potential next steps:** Add repeatable integration/fault-injection tests; measure recovery and shutdown with defined start/stop conditions; test graceful draining with active requests; and evaluate database redundancy, alerting, and operational recovery procedures before making stronger availability claims.

## Repository inspection note

The implementation inspected in `backend/src/index.js`, `backend/src/db.js`, and `docker-compose.yaml` matches the requested reliability details: `/livez`, `/readyz`, Compose health checks, pool limits/timeouts, non-fatal pool error logging, `SIGTERM`/`SIGINT` handlers, and an 8-second forced-shutdown timer. However, the existing `README.md` verification text and `docs/baseline-validation.md` describe a `/health` endpoint, while the current Compose health check calls `/readyz` and the backend defines `/livez` and `/readyz` (not `/health`). Those files were left unchanged per the requested scope.
