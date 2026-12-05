# Factory

A self-hosted software factory for one developer (see [SPEC.md](SPEC.md)). AI agents turn a task into code through the official `claude` and `codex` CLIs on your own subscription; you approve the spec, review the important parts in a review UI built for understanding, and merge.

This build covers milestones M1–M3:

- **M1 review UI**: any local branch or GitHub pull request. Important files in full, boring files collapsed with an AI summary (rules from `factory.yaml`, AI flags, your override). Hover labels (one word + one sentence), Ask per symbol saved as review notes, runtime flow with every step checked against the code. tree-sitter code intel for TypeScript/JavaScript, Python and Rust.
- **M2 agents**: `claude` (stream-json) and `codex` (`app-server`) runners, one git worktree per task, a queue where hover/Ask/flow always go first, background runs that stop at `reserve_for_review`, and pause/resume of the same agent session at the plan limit (SPEC §8.2), with `wait`, `switch_agent` and `api_key` modes.
- **M3 pipeline**: board, spec with touch map, the three gates (spec, code review, merge), verify commands plus an AI second-opinion review, PR creation, merge, and a `factory.yaml` editor (form or raw YAML).

Every page works on a phone (FRONTEND.md §7).

## Run it locally

Needs Node 24 or newer (tested on 26), git, and the `claude` CLI logged in (`claude auth login`). `codex` is optional (`codex login`).

```bash
npm install
npm run factory          # builds the UI and serves http://127.0.0.1:4317
```

Then on the board, add a repository path (a local clone). For a quick look without your own repo:

```bash
npm run demo             # creates data/demo/shop with branch factory/retry-charges
```

and open **Review**, repository `data/demo/shop` (absolute path), branch `factory/retry-charges`.

Development with hot reload: `npm run dev` (API on :4317, UI on :5173).

## Run it in Docker

```bash
docker build -t factory .
docker run -d --name factory -p 4317:4317 \
  -v factory-data:/data \
  -v /home/you/code:/repos \
  -e FACTORY_PASSWORD=choose-one \
  factory
# log the CLIs in once, inside the container (their login stays in the /data volume):
docker exec -it factory claude auth login
docker exec -it factory codex login --device-auth   # optional
```

Repositories are added by their path inside the container (`/repos/project`). Worktrees live in `/data/worktrees`, so the paths git records for them are container paths: let the container own task branches while a task is running.

## Configuration

Per repository, in `factory.yaml` (editable on the Settings page; see SPEC §7). Note the importance list form: `- default: boring` and `- ai_flags: true` are list items (the SPEC example puts `ai_flags` after the list, which is not valid YAML).

Server environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT`, `HOST` | `4317`, `127.0.0.1` | Where to listen |
| `FACTORY_PASSWORD` | none | One password (HTTP basic auth, any user name). Without it, keep the server on localhost or behind Tailscale |
| `FACTORY_DATA_DIR` | `./data` | SQLite database and worktrees |
| `FACTORY_MODEL_FAST` / `FACTORY_MODEL_SMART` | `haiku` / `sonnet` | claude models for labels/overview and for everything else |
| `FACTORY_MODEL_CODEX` | codex default | codex model |
| `GITHUB_TOKEN` | none | For PR review, push and PR creation (fine-grained token: contents and pull requests read/write) |
| `FACTORY_ANTHROPIC_API_KEY` | none | Only for `on_limit: api_key`; passed to the `claude` CLI, never stored |
| `FACTORY_NOTIFY_URL` | none | Webhook for pause/resume and "needs you" notifications (ntfy-compatible POST) |
| `FACTORY_WINDOW_TOKENS` | none | Token budget of one plan window, used only when a CLI doesn't report its usage |
| `FACTORY_ALLOWED_HOSTS` | none | Extra host names (comma separated) the UI may be opened by when no password is set. Without a password, only IP addresses, `localhost` and Tailscale `*.ts.net` names are accepted (protection against DNS rebinding) |
| `FACTORY_VERIFY_TIMEOUT_MS` | 600000 | Timeout for each verify command (the whole process group is killed) |
| `FACTORY_PR_POLL_MS` | 120000 | How often Factory checks whether PRs were merged or closed on GitHub |

Agents and verify commands run with Factory's secrets removed from their environment (`GITHUB_TOKEN`, `FACTORY_*`, API keys).

## Tests

```bash
npm test                 # unit + API tests (fake claude/codex CLIs, fake GitHub, throwaway repos)
npm run e2e              # Playwright: desktop 1366x860 and phone 390x844 with touch
npm run typecheck
SHOTS=1 npx playwright test e2e/screens.spec.ts   # screenshot tour into test-results/shots
```

No test touches real GitHub or spends your plan, except the opt-in smoke test: `node scripts/smoke-real-claude.ts` runs one small task on a throwaway repo with the real `claude` CLI.

## Testing against real GitHub

With `gh` logged in (scope `repo`): `node scripts/smoke-real-github.ts`. It creates one private throwaway repository on your account and checks, with the real `claude` CLI and real GitHub: reviewing an outside PR (M1), a task through to a PR that Factory opens and merges (M3), a PR merged on GitHub being noticed, a PR closed on GitHub failing its task, and that the token never lands in the database or logs. The token comes from `gh auth token` into the server's environment only. The script prints the command to delete the repository afterwards.

Doing the same by hand:

Use a throwaway repository you own:

```bash
# 1. a throwaway repo and a fine-grained token limited to it (contents + pull requests: read/write)
gh repo create factory-sandbox --private --clone && cd factory-sandbox
printf 'export function add(a: number, b: number) {\n  return a + b\n}\n' > math.ts
cat > factory.yaml <<'EOF'
version: 1
agents: { default: claude, spec: claude, implement: claude, review: claude }
gates: { spec_approval: true, code_review: important_only, merge: human }
importance:
  - path: "**/*.ts"
    class: important
  - default: boring
  - ai_flags: true
verify: { commands: [] }
git: { host: github, branch_prefix: factory/ }
EOF
git add -A && git commit -m init && git push -u origin main

# 2. start Factory with the token
cd /path/to/factory && GITHUB_TOKEN=github_pat_... npm run factory

# 3. in the UI: add the repo path, create a task ("add a subtract function"), approve the spec,
#    open the review, mark the important file reviewed, approve. A PR appears on GitHub; click Merge.
# 4. M1 on a PR: Review > Pull request > the PR number.
```

## Layout

`server/` (Node, `node:http`, `node:sqlite`, TypeScript run directly), `web/` (Vue 3 + Vite + CodeMirror 6), `shared/types.ts`, `test/` (unit and API tests, fakes), `e2e/` (Playwright), `docs/notes/` (decisions and surprises, one per file), `prototype/` (the earlier M1 prototype, kept for reference).
