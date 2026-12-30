// Import the PostgreSQL connection pool from the pg package.
const { Pool } = require("pg");

// Create a reusable pool of database connections.
const pool = new Pool({

  // Database credentials injected through environment variables.
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,

  // Convert the port from a string to an integer.
  // Use PostgreSQL's default port if not provided.
  port: parseInt(process.env.DB_PORT, 10) || 5432,

  // Maximum number of simultaneous database connections.
  max: 10,

  // Fail if a database connection cannot be acquired
  // within 3 seconds.
  connectionTimeoutMillis: 3000,

  // Close unused connections after 30 seconds.
  idleTimeoutMillis: 30000,
});

// Handle unexpected errors from idle database clients.
// Log the error without terminating the application.
pool.on("error", (err) => {
  console.error("Unexpected database pool error:", err.message);
});

// Export the pool so other application modules can reuse it.
module.exports = pool;
