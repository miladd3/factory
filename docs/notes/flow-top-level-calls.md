Flow citation checks must count calls made at a file's top level (tests, scripts, __main__), not only calls inside definitions.

Found by the real-claude smoke test: the agent traced "test file → add → subtract", and every step got ⚠ because `test(...)` callbacks at module level are inside no named definition. Code intel now records top-level calls per file, and a step is reachable if an earlier step's file calls it at top level. Imported external symbols (like `test` from node:test) still get ⚠ "not found", which is honest but could be explained better ("imported from node:test").
