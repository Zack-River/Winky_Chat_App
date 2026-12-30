# Plan and test cases

Each step has its cases written first. The next step begins only when every case up to it has a passing test.
`sh scripts/check.sh <step>` checks that, and writes [TESTS.md](TESTS.md).

## Step 1: base

- P1-01 Health says what works, and names what does not
- P1-02 Errors have one shape and never show the inside of the server
- P1-03 An endpoint that does not say who may use it stops the start
- P1-04 Another website cannot send anything here
- P1-05 Answers are never kept on the way, and pages cannot be framed
- P1-06 The typed model matches the real tables
- P1-07 The database itself refuses what must never happen
- P1-08 Frequent queries use an index
