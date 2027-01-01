# LibraryHub Day 3: Backend Input Validation and Automated Testing

## 1. Overview and Objectives

Day 3 adds server-side validation for book creation and a focused automated unit test suite. The objective is to reject malformed input before database work, normalize accepted values consistently, and verify validation rules independently of the running application and PostgreSQL.

The project uses a React frontend served by Nginx, a Node.js/Express backend, PostgreSQL 17, and Docker Compose. Day 3's automated tests target the pure validation function; API and database behavior described later in this document was checked manually.

## 2. Previous Validation Problems

Book data must meet the database schema's requirements: `title` and `author` are non-null `VARCHAR(255)` values. Requests can still contain missing fields, values of the wrong type, empty or whitespace-only strings, or text longer than the database limit. Leading and trailing whitespace can also leave stored values inconsistent if it is not normalized before insertion.

These are input-contract problems, not database responsibilities. Day 3 validates the request body at the API boundary, before issuing an `INSERT`, and returns a client error for invalid values rather than relying on a database error.

## 3. Testing Architecture

`validateBook` is a pure function in `backend/src/validateBook.js`. It receives a request-body value and either returns normalized `{ title, author }` data or `null`. The function does not access Express, environment variables, or PostgreSQL.

The test file imports this function directly. Node's built-in test runner executes each case, and strict assertions compare expected values. This separation keeps unit-test results focused on the validation contract; it does not exercise HTTP routing, Nginx, Docker Compose, or database persistence.

```mermaid
flowchart LR
    Client --> Nginx --> Express --> validateBook
    validateBook -->|Invalid input| BadRequest[HTTP 400]
    validateBook -->|Valid normalized input| Insert[PostgreSQL INSERT]
    Insert --> Created[HTTP 201]
```

## 4. Technology Selection and Justification

The backend uses CommonJS and already runs on Node.js. The Node.js built-in `node:test` runner and `node:assert/strict` provide test discovery, assertions, and nonzero failure exit codes without adding a test-framework dependency. This keeps the test setup aligned with the backend runtime and avoids installing additional packages for a small, isolated unit suite.

The package script is:

```json
"test": "node --test"
```

## 5. Backend Input Validation Implementation

The validator first verifies that both fields are strings. It then trims their leading and trailing whitespace, rejects empty results, and measures each normalized field by Unicode code point using spread syntax. Values over 255 code points are rejected; exactly 255 are allowed.

```js
function validateBook(body) {
  if (
    typeof body?.title !== "string" ||
    typeof body?.author !== "string"
  ) {
    return null;
  }

  const title = body.title.trim();
  const author = body.author.trim();

  if (!title || !author) {
    return null;
  }

  if ([...title].length > 255 || [...author].length > 255) {
    return null;
  }

  return { title, author };
}
```

In `POST /api/books`, Express passes `req.body` to the validator. A `null` result returns HTTP 400 without attempting an insert. Validated, trimmed values are used as parameters in a parameterized SQL query. Successful inserts return the created row with HTTP 201. Existing liveness/readiness routes and graceful-shutdown handling remain in the backend.

The database schema declares `title` and `author` as `VARCHAR(255) NOT NULL`. Application-side validation provides a clear API response and normalized values before the insert reaches that schema.

## 6. Automated Unit Testing

The automated suite is in `backend/test/validateBook.test.js`. It covers a valid normalized input, eight invalid input cases, and six field-specific length-boundary cases, for 15 tests total.

Each test follows **Arrange, Act, Assert**:

1. **Arrange:** Define the input for the case.
2. **Act:** Call `validateBook(input)`.
3. **Assert:** Check the normalized object or `null` result.

Example:

```js
test("accepts valid book and removes extra whitespace", () => {
  const input = {
    title: "   DevOps Handbook   ",
    author: "   Gene Kim   "
  };

  const result = validateBook(input);

  assert.deepEqual(result, {
    title: "DevOps Handbook",
    author: "Gene Kim"
  });
});
```

## 7. Positive and Negative Testing

Positive testing verifies accepted input and the normalized return value. Negative testing verifies rejection behavior for malformed request bodies and fields.

| Category | Cases | Expected result |
|---|---|---|
| Positive | Valid title and author with surrounding whitespace | Object containing trimmed strings |
| Negative | Missing body; `null` body; missing title; missing author | `null` |
| Negative | Blank title; blank author | `null` |
| Negative | Numeric title; array author | `null` |

The suite therefore contains one positive test and eight negative tests. The negative tests assert only the pure validator's return value; HTTP status behavior is covered in the separate manual API observations below.

## 8. Data-Driven Testing

The eight invalid inputs are held in an `invalidCases` table of descriptions and input values. A loop registers one separately named test per row. This avoids repeating the same assertion structure while preserving case-level test output, so a failure identifies the input category that regressed.

## 9. Boundary Value Analysis

The configured field limit is 255 characters. The suite tests 254, 255, and 256 characters independently for both `title` and `author`.

| Field length | Expected result per field | Number of tests |
|---:|---|---:|
| 254 | Accepted | 2 |
| 255 | Accepted | 2 |
| 256 | Rejected | 2 |

These six cases target the values immediately below, at, and above the allowed maximum. The tests use repeated ASCII `x` characters, while implementation length measurement uses Unicode code points.

## 10. Manual Mutation Testing Experiment

Mutation testing was performed manually to check that the boundary tests detect an off-by-one defect. The correct comparison `> 255` was changed to `>= 255` for both title and author, then the suite was run.

| Mutation result | Observed outcome |
|---|---|
| Tests passing with mutation | 13 |
| Tests failing with mutation | 2 |
| Failing cases | Title and author with exactly 255 characters |

Both failures showed that the tests distinguish the valid maximum from an invalid value. The comparison was restored to `> 255`; all 15 tests passed afterward. This was a manual experiment, not an automated mutation-testing tool or part of the regular test command.

## 11. Test Execution and Exit Codes

Run the suite from the repository root:

```bash
npm --prefix backend test
```

The equivalent command from the backend directory is:

```bash
npm test
```

The recorded execution outcomes were:

| Execution | Observed result | Exit code |
|---|---|---:|
| Initial run with missing validator module | `MODULE_NOT_FOUND` | Not recorded |
| Run with incorrect validation implementation | `ERR_ASSERTION`; test failure | 1 |
| Corrected implementation, final run | 15 passed, 0 failed | 0 |
| Mutated `>= 255` implementation | 13 passed, 2 failed | 1 |
| Restored `> 255` implementation | 15 passed, 0 failed | 0 |

The project owner recorded these outcomes during execution; they are not a claim that the commands were rerun while preparing this document. The passing suite's zero exit status and failing suite's nonzero status can be consumed by future CI/CD steps to decide whether a job should continue. No pipeline enforcement is currently claimed.

## 12. Express API Integration

The API applies the same validator before database access:

```js
const book = validateBook(req.body);

if (book === null) {
  return res.status(400).json({
    error: "Title and author must each be non-empty strings of at most 255 characters after trimming",
  });
}

const result = await pool.query(
  "INSERT INTO books (title, author) VALUES ($1, $2) RETURNING *",
  [book.title, book.author]
);

res.status(201).json(result.rows[0]);
```

The parameterized insert uses the normalized values, not the original request body. Invalid input is rejected before the `try` block that performs the database query. The endpoint's API behavior was checked manually; there is no automated route-level or database integration test in this Day 3 suite.

## 13. Manual API Validation Experiments

The following results were observed manually through the Nginx-published frontend endpoint at `http://localhost:8080`. They are distinct from the 15 automated unit tests. During the manual runtime setup, the backend image rebuilt successfully, the backend and PostgreSQL reported healthy, and the existing frontend container was started. These are manual runtime observations, not automated test results.

Example requests for reproducing the validation behavior in a running local stack:

```bash
curl -i -X POST http://localhost:8080/api/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"   ","author":"Hrishav"}'

curl -i -X POST http://localhost:8080/api/books \
  -H 'Content-Type: application/json' \
  -d '{"title":42,"author":"Hrishav"}'

curl -i -X POST http://localhost:8080/api/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"  Day3 Test Book  ","author":"  Hrishav  "}'
```

Both invalid requests were observed to return HTTP 400 with this error response:

```json
{
  "error": "Title and author must each be non-empty strings of at most 255 characters after trimming"
}
```

The backend remained healthy after these invalid requests. A valid request containing extra whitespace was also sent manually; it returned HTTP 201 with normalized title `Day3 Test Book` and author `Hrishav`. The generated record ID was `5`.

## 14. Database Verification and Cleanup

Direct PostgreSQL inspection confirmed that the manually created row was stored with ID `5`, title `Day3 Test Book`, and author `Hrishav`. The record was then removed through the API:

```bash
curl -i -X DELETE http://localhost:8080/api/books/5
```

The observed response was HTTP 200 with:

```json
{"message":"Book deleted successfully"}
```

Subsequent PostgreSQL inspection confirmed that only the three original records remained. These are manual database verification and cleanup observations; the unit suite does not connect to PostgreSQL, create fixtures, or isolate database state.

For a local manual check, the schema can be inspected with a read-only query from the database container (Compose supplies the database environment variables inside the container):

```bash
docker compose exec -T db sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT id, title, author FROM books ORDER BY id;"'
```

To verify a specific record count without displaying credentials:

```bash
docker compose exec -T db sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*) FROM books;"'
```

The recorded cleanup check returned the three original rows. These commands are reproducibility guidance; no Docker or database commands were run to create this document.

## 15. Relevance to CI/CD

The test command is deterministic at the unit level and communicates pass/fail through its process exit code. A future CI job can invoke `npm --prefix backend test` and fail the job when the process exits nonzero. That would make this validation suite an automated gate for future changes to the validator.

The repository's test script alone does not establish that a CI/CD workflow runs it, blocks merges, or deploys only after it passes. No such enforcement is claimed here.

## 16. Current Limitations

- Tests cover the pure validation function only; they do not start Express or send HTTP requests.
- Tests do not connect to PostgreSQL and do not verify SQL execution or persistence.
- The recorded API and database checks were manual and are not repeatable through the automated test suite.
- No isolated test database or automatic fixture setup/cleanup is configured.
- The length-boundary test values are ASCII; Unicode code-point length behavior is implemented but has no dedicated non-ASCII boundary test in the current suite.
- No coverage percentage, load test, security audit, or production-readiness assessment was performed as part of these results.

## 17. Planned Improvements

Potential follow-up work, not implemented in Day 3:

1. Add automated API tests for HTTP status codes, response bodies, normalization, and invalid input handling.
2. Add database integration tests using a dedicated, isolated test database and controlled setup/teardown.
3. Add Unicode-specific tests to verify code-point handling at the length boundary.
4. Configure CI/CD to run the test command and make its exit status a required quality gate where appropriate.
5. Keep unit, API integration, and database verification results clearly separated in future test reports.