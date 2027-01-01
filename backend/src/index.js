// Load environment variables.
require("dotenv").config();

// Import required dependencies.
const express = require("express");
const cors = require("cors");
const pool = require("./db");

// Import the book validation function (Day 3).
const validateBook = require("./validateBook");

// Initialize the Express application.
const app = express();
const PORT = process.env.PORT || 5000;

// Track whether the application is shutting down.
let isShuttingDown = false;

// ---------------- MIDDLEWARE ----------------

// Enable Cross-Origin Resource Sharing.
app.use(cors());

// Parse incoming JSON request bodies.
app.use(express.json());


// ---------------- HEALTH CHECKS ----------------

// Liveness: Check whether the backend process is alive.
// This endpoint does not depend on PostgreSQL.
app.get("/livez", (req, res) => {
  res.status(200).json({
    status: "UP",
  });
});


// Readiness: Check whether the backend is ready
// to serve database-dependent requests.
app.get("/readyz", async (req, res) => {

  // Report unavailable during graceful shutdown.
  if (isShuttingDown) {
    return res.status(503).json({
      status: "SHUTTING_DOWN",
    });
  }

  try {

    // Execute a lightweight database query.
    await pool.query("SELECT 1");

    res.status(200).json({
      status: "READY",
      database: "CONNECTED",
    });

  } catch (error) {

    console.error("Readiness check failed:", error.message);

    res.status(503).json({
      status: "NOT_READY",
      database: "UNAVAILABLE",
    });
  }
});


// ---------------- CRUD OPERATIONS ----------------

// GET: Retrieve all books.
app.get("/api/books", async (req, res) => {
  try {

    const result = await pool.query(
      "SELECT * FROM books ORDER BY added_at DESC"
    );

    res.json(result.rows);

  } catch (error) {

    console.error("Error fetching books:", error.message);

    res.status(500).json({
      error: "Failed to fetch books",
    });
  }
});


// POST: Add a new book.
app.post("/api/books", async (req, res) => {

  // Day 3: Validate and normalize incoming book data.
  // Check data types, remove whitespace and enforce length limits.
  const book = validateBook(req.body);

  // Reject invalid input before executing database queries.
  if (book === null) {
    return res.status(400).json({
      error: "Title and author must each be non-empty strings of at most 255 characters after trimming",
    });
  }

  try {

    // Parameterized queries help prevent SQL injection.
    // Use the cleaned values returned by the validator.
    const result = await pool.query(
      "INSERT INTO books (title, author) VALUES ($1, $2) RETURNING *",
      [book.title, book.author]
    );

    // Return the newly created book.
    res.status(201).json(result.rows[0]);

  } catch (error) {

    console.error("Error adding book:", error.message);

    res.status(500).json({
      error: "Failed to add book",
    });
  }
});


// PUT: Update the reading status of a book.
app.put("/api/books/:id", async (req, res) => {

  const { id } = req.params;
  const { is_read } = req.body;

  // Reading status must be a boolean.
  if (typeof is_read !== "boolean") {
    return res.status(400).json({
      error: "is_read must be a boolean",
    });
  }

  try {

    const result = await pool.query(
      "UPDATE books SET is_read = $1 WHERE id = $2 RETURNING *",
      [is_read, id]
    );

    // Return 404 if the book does not exist.
    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "Book not found",
      });
    }

    res.json(result.rows[0]);

  } catch (error) {

    console.error("Error updating book:", error.message);

    res.status(500).json({
      error: "Failed to update book",
    });
  }
});


// DELETE: Remove a book.
app.delete("/api/books/:id", async (req, res) => {

  const { id } = req.params;

  try {

    const result = await pool.query(
      "DELETE FROM books WHERE id = $1 RETURNING *",
      [id]
    );

    // Return 404 if the book does not exist.
    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "Book not found",
      });
    }

    res.json({
      message: "Book deleted successfully",
    });

  } catch (error) {

    console.error("Error deleting book:", error.message);

    res.status(500).json({
      error: "Failed to delete book",
    });
  }
});


// ---------------- SERVER STARTUP ----------------

// Store the HTTP server reference so that
// we can close it during graceful shutdown.
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});


// ---------------- GRACEFUL SHUTDOWN ----------------

function shutdown(signal) {

  // Prevent duplicate shutdown operations.
  if (isShuttingDown) return;

  // Mark the application as unavailable.
  isShuttingDown = true;

  console.log(`${signal} received. Starting graceful shutdown.`);

  // Force termination if shutdown exceeds 8 seconds.
  const forceExit = setTimeout(() => {

    console.error("Graceful shutdown timed out.");

    process.exit(1);

  }, 8000);

  // Stop accepting new connections and wait
  // for active HTTP requests to finish.
  server.close(async (error) => {

    try {

      if (error) throw error;

      console.log("HTTP server closed.");

      // Safely close PostgreSQL connection pool.
      await pool.end();

      console.log("Database connection pool closed.");

      // Cancel the forced termination timer.
      clearTimeout(forceExit);

      console.log("Graceful shutdown completed.");

      // Exit successfully.
      process.exit(0);

    } catch (error) {

      console.error("Shutdown failed:", error.message);

      process.exit(1);
    }
  });
}


// SIGTERM: Termination signal from Docker and Kubernetes.
process.on("SIGTERM", () => shutdown("SIGTERM"));

// SIGINT: Interrupt signal generated by Ctrl+C.
process.on("SIGINT", () => shutdown("SIGINT"));
