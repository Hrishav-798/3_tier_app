// Validate incoming book data before database operations

function validateBook(body) {

  // Check whether title and author are strings
  // Optional chaining handles null or undefined input
  if (
    typeof body?.title !== "string" ||
    typeof body?.author !== "string"
  ) {
    return null;
  }

  // Remove leading and trailing whitespace
  const title = body.title.trim();
  const author = body.author.trim();

  // Reject empty titles and authors after trimming
  if (!title || !author) {
    return null;
  }

  // Reject values exceeding PostgreSQL VARCHAR(255)
  // Spread syntax counts Unicode code points
  if ([...title].length > 255 || [...author].length > 255) {
  return null;
}

  // Return cleaned and validated data
  return {
    title,
    author
  };
}

// Make the function available to other files
module.exports = validateBook;
