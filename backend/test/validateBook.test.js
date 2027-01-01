// Import built-in testing modules
const test = require("node:test");
const assert = require("node:assert/strict");

// Import validation function
const validateBook = require("../src/validateBook");


// Positive testing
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


// Negative testing using data-driven testing
const invalidCases = [

  ["missing body", undefined],

  ["null body", null],

  ["missing title", { author: "Hrishav" }],

  ["missing author", { title: "Docker" }],

  ["blank title", { title: "   ", author: "Hrishav" }],

  ["blank author", { title: "Docker", author: "   " }],

  ["numeric title", { title: 42, author: "Hrishav" }],

  ["array author", { title: "Docker", author: ["Hrishav"] }]

];


// Generate independent negative tests
for (const [description, input] of invalidCases) {

  test("rejects " + description, () => {

    const result = validateBook(input);

    assert.equal(result, null);
  });
}


// Boundary value testing for title and author
for (const field of ["title", "author"]) {

  // Test values just below and exactly at the limit
  for (const length of [254, 255]) {

    test(`accepts ${field} with ${length} characters`, () => {

      const input = {
        title: "Docker",
        author: "Hrishav",
        [field]: "x".repeat(length)
      };

      const result = validateBook(input);

      assert.deepEqual(result, input);
    });
  }

  // Test a value exceeding the maximum limit
  test(`rejects ${field} with 256 characters`, () => {

    const input = {
      title: "Docker",
      author: "Hrishav",
      [field]: "x".repeat(256)
    };

    assert.equal(validateBook(input), null);
  });
}

