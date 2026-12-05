# Factory — M1 prototype (review UI)

First prototype of SPEC.md §11 M1: point it at a git branch and review it with
important/boring split, hover labels, Ask per symbol, and verified runtime flow.
AI runs through your own logged-in `claude` CLI (no API key).

## Run

```bash
npm install
npm run demo      # creates .demo/shop with branch factory/retry-charges
npm run build && npm start   # http://127.0.0.1:4317
# or: npm run dev            # Vite on :5173 + API on :4317 with reload
```

Open the UI, use repo path `.demo/shop` (or any local repo), head `factory/retry-charges`.

Env: `PORT`, `HOST`, `FACTORY_PASSWORD` (basic auth), `FACTORY_MODEL_FAST` (default `haiku`, labels/overview),
`FACTORY_MODEL_SMART` (default `sonnet`, ask/flow), `FACTORY_MAX_PARALLEL` (default 3), `FACTORY_DATA` (SQLite path).

## What's real vs stubbed

| Spec item | Prototype |
| --- | --- |
| Diff of repo+branch | ✅ `git` merge-base diff (local branches only, no GitHub PRs yet) |
| `factory.yaml` importance rules + AI flags + human override | ✅ |
| Boring files collapsed with summary | ✅ |
| Hover: word + sentence + added/changed/used | ✅ background pass over the diff, on-demand for others, cached by content hash |
| Ask per symbol, saved as notes, follow-ups | ✅ `claude --resume` keeps the thread's session |
| Runtime flow with citation checks | ✅ step ✓ if symbol is defined in cited file and called by an earlier step |
| Code intel | ⚠ regex + brace/indent scanning instead of tree-sitter/LSP |
| Approve gate | ✅ needs every important file marked reviewed; stored in SQLite |
| Plan-limit pause/resume, Docker, codex | ❌ not yet (limit errors surface as messages) |

Layout: `server/` (node:http, node:sqlite, runs TS directly on Node ≥ 23), `web/` (Vue 3 + Vite + CodeMirror 6), `shared/types.ts`.
