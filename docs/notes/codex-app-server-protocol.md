Codex `app-server` speaks newline-delimited JSON-RPC (no `jsonrpc` field) over stdio: initialize → initialized → thread/start|resume → turn/start → stream item/* → turn/completed.

# codex app-server protocol (client reference)

- Inspected: `@openai/codex` npm, `codex-cli 0.174.0` (linux-x64 musl binary at
  `node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex`).
- Sources: `codex app-server generate-ts --out DIR` and `generate-json-schema --out DIR` (primary),
  plus a live probe against an empty `CODEX_HOME` (not logged in). No web docs used.
- Regenerate types for your installed version: `codex app-server generate-ts --out src/codex-proto`
  (add `--experimental` for experimental methods/fields). The protocol is marked `[experimental]`
  and moves fast; pin the npm version.

## Transport

- Launch: `codex app-server` (default `--listen stdio://`). Config overrides via `-c key=value`.
- Framing: one JSON object per line on stdin/stdout, `\n`-terminated. No Content-Length headers.
- **No `"jsonrpc":"2.0"` field** in either direction (confirmed live). Shapes:
  - request `{id, method, params?, trace?}` (id: string | int64)
  - response `{id, result}` / error `{id, error:{code, message, data?}}`
  - notification `{method, params?}`; server notifications also carry top-level `emittedAtMs`.
- The server sends requests to the client too (approvals etc.): they have `id` + `method`; reply `{id, result}`.
- stderr carries tracing logs (ANSI colored); ignore or log it.
- `CODEX_HOME` env selects the state dir (auth.json, config.toml, `sessions/…/rollout-*.jsonl`, sqlite DBs).

## Full run, in order (all shapes confirmed live except agentMessage/tokenUsage, which come from schema)

```jsonc
// 1. client -> server
{"id":1,"method":"initialize","params":{"clientInfo":{"name":"factory","title":null,"version":"0.1.0"},"capabilities":null}}
// <- {"id":1,"result":{"userAgent":"factory/0.174.0 (...)","codexHome":"/home/u/.codex","platformFamily":"unix","platformOs":"linux"}}
// capabilities (optional): {experimentalApi:bool, requestAttestation:bool, optOutNotificationMethods?: string[] ...}

// 2. client -> server (notification, no id)
{"method":"initialized"}

// 3. new thread
{"id":2,"method":"thread/start","params":{
  "cwd":"/abs/worktree","model":"<model-slug, see model/list>","approvalPolicy":"never","sandbox":"workspace-write",
  "baseInstructions":null,"developerInstructions":"You are running unattended...","ephemeral":false}}
// <- {"id":2,"result":{"thread":{"id":"01a24836-ad51-...","sessionId":"...","path":"/…/rollout-….jsonl","status":{"type":"idle"},"cwd":"...","turns":[],...},
//      "model":"…","modelProvider":"openai","cwd":"…","approvalPolicy":"never",
//      "sandbox":{"type":"workspaceWrite","writableRoots":[],"networkAccess":false,"excludeTmpdirEnvVar":false,"excludeSlashTmp":false},
//      "approvalsReviewer":"user","reasoningEffort":null,"instructionSources":[],"disabledPluginIds":[],"serviceTier":null}}
// <- {"method":"thread/started","params":{"thread":{...same Thread...}}}

// 4. start a turn
{"id":3,"method":"turn/start","params":{"threadId":"01a24836-ad51-...",
  "input":[{"type":"text","text":"Implement X","text_elements":[]}],
  "outputSchema":{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"],"additionalProperties":false}}}
// <- {"id":3,"result":{"turn":{"id":"01a24836-ad58-...","status":"inProgress","items":[],"itemsView":"notLoaded","error":null,...}}}

// 5. events (notifications)
{"method":"thread/status/changed","params":{"threadId":"…","status":{"type":"active","activeFlags":[]}}}
{"method":"turn/started","params":{"threadId":"…","turn":{...,"status":"inProgress"}}}
{"method":"item/started","params":{"threadId":"…","turnId":"…","startedAtMs":0,"item":{"type":"userMessage","id":"…","clientId":null,"content":[...]}}}
{"method":"item/completed","params":{"threadId":"…","turnId":"…","completedAtMs":0,"item":{"type":"userMessage",...}}}
{"method":"item/agentMessage/delta","params":{"threadId":"…","turnId":"…","itemId":"…","delta":"Hel"}}
{"method":"item/completed","params":{"threadId":"…","turnId":"…","completedAtMs":0,"contentTokenCount":null,
  "item":{"type":"agentMessage","id":"…","text":"{\"summary\":\"…\"}","phase":"final_answer","moderation":null,"memoryCitation":null,"delivery":null,"questions":null}}}
{"method":"thread/tokenUsage/updated","params":{"threadId":"…","turnId":"…","tokenUsage":{
  "total":{"totalTokens":0,"inputTokens":0,"cachedInputTokens":0,"cacheWriteInputTokens":0,"outputTokens":0,"reasoningOutputTokens":0},
  "last":{...same shape...},"modelContextWindow":272000}}}
{"method":"account/rateLimits/updated","params":{"rateLimits":{ /* RateLimitSnapshot, see below */ }}}

// 6. done
{"method":"turn/completed","params":{"threadId":"…","turn":{"id":"…","status":"completed","error":null,
  "items":[],"itemsView":"notLoaded","startedAt":1796507872,"completedAt":1796507886,"durationMs":14164}}}
{"method":"thread/status/changed","params":{"threadId":"…","status":{"type":"idle"}}}
```

## Thread start / resume

- `thread/start` params (all optional): `model`, `modelProvider`, `serviceTier`, `cwd`, `approvalPolicy`,
  `approvalsReviewer`, `sandbox`, `config` (free-form overrides map, same keys as config.toml),
  `serviceName`, `baseInstructions` (replaces system prompt), `developerInstructions` (added as developer msg),
  `personality` (deprecated), `ephemeral` (true = not persisted, cannot be resumed), `sessionStartSource`, `threadSource`.
- `approvalPolicy` (AskForApproval): `"untrusted" | "on-request" | "never" | {granular:{...}}`. Use `"never"`.
- `sandbox` (SandboxMode, on thread start/resume): `"read-only" | "workspace-write" | "danger-full-access"`.
  On `turn/start` the override is instead `sandboxPolicy` (SandboxPolicy object, e.g.
  `{"type":"workspaceWrite","writableRoots":[],"networkAccess":false,"excludeTmpdirEnvVar":false,"excludeSlashTmp":false}`).
- Thread id: `result.thread.id` of `thread/start` (UUIDv7; also in `thread/started`). Persist it.
  `thread.path` is the rollout file on disk.
- Resume after process restart: `thread/resume` with `{threadId, excludeTurns?: true, cwd?, model?, approvalPolicy?,
  sandbox?, config?, baseInstructions?, developerInstructions?}` → same shape as ThreadStartResponse plus
  `collaborationMode`, `turnsBackwardsCursor`, `itemsBackwardsCursor`. Then `turn/start` as usual.
  Also accepts `history` / `path` alternatives (thread_id preferred).
  - Confirmed live: resume by id worked in a fresh process. **Observed: sandbox was NOT carried over**
    (resumed as `readOnly`; `approvalPolicy` came back `never`), so always re-send `approvalPolicy` + `sandbox` + `cwd` on resume.
  - Unknown id → `{"error":{"code":-32600,"message":"no rollout found for thread id …"}}`.
- Other useful: `thread/read`, `thread/list`, `thread/turns/list`, `thread/items/list`, `thread/archive`,
  `turn/interrupt` `{threadId, turnId}`, `turn/steer` (add input to active turn).

## Turns

- `turn/start` params: `threadId`, `input: UserInput[]` (required) plus per-turn overrides that stick for
  subsequent turns: `cwd`, `approvalPolicy`, `sandboxPolicy`, `model`, `effort` (string), `summary`,
  `serviceTier`, `outputSchema`, `clientUserMessageId`, etc.
- UserInput text: `{"type":"text","text":"…","text_elements":[]}` (`text_elements` required in the TS type).
  Others: `image` (url|fileId), `localImage` {path}, `skill`, `mention`.
- Finished: `turn/completed` → `params.turn.status` ∈ `"completed" | "interrupted" | "failed"`;
  `turn.error` = `TurnError {message, codexErrorInfo, additionalDetails, misalignment}` when failed.
- **`turn/completed` carries `items: []` / `itemsView:"notLoaded"`** (observed) — collect the final text yourself:
  take the last `item/completed` with `item.type === "agentMessage"` for that turnId (prefer `phase === "final_answer"`;
  `phase` may be null for some models). Streaming text: `item/agentMessage/delta`.
  Alternatively call `thread/items/list` / `thread/read` after completion.
- Other item types: `reasoning`, `commandExecution`, `fileChange`, `mcpToolCall`, `webSearch`, `plan`,
  `contextCompaction`, … Diff: `turn/diff/updated`; plan: `turn/plan/updated`.
- Token usage: `thread/tokenUsage/updated` `{threadId, turnId, tokenUsage:{total, last, modelContextWindow}}`.
- Structured output: **supported**, `turn/start.params.outputSchema` (JSON Schema, non-experimental field;
  accepted live). Result arrives as JSON text in the final `agentMessage.text`.
- Errors during a turn: notification `error` `{error: TurnError, willRetry, threadId, turnId}`.
  `willRetry:true` = transient ("Reconnecting... n/5"); a final `willRetry:false` precedes `turn/completed` with
  `status:"failed"` and `thread/status/changed` → `{"type":"systemError"}`.
  Unauthenticated (observed): `codexErrorInfo: {"httpConnectionFailed":{"httpStatusCode":401}}`, after ~14 s of retries.

## Server → client requests (must reply)

| method | reply `result` |
|---|---|
| `item/commandExecution/requestApproval` | `{"decision":"accept"}` / `"decline"` / `"cancel"` / `"acceptForSession"` |
| `item/fileChange/requestApproval` | `{"decision":"accept" \| "acceptForSession" \| "decline" \| "cancel"}` |
| `item/permissions/requestApproval` | `{permissions: GrantedPermissionProfile, scope, strictAutoReview?}` |
| `mcpServer/elicitation/request` | `{"action":"decline","content":null,"_meta":null}` |
| `item/tool/requestUserInput` (experimental) | `{"answers":{}}` |
| legacy `execCommandApproval` / `applyPatchApproval` | `{"decision":"approved" \| "approved_for_session" \| {"denied":{"rejection":"…"}} \| "abort"}` |
| `item/tool/call`, `account/chatgptAuthTokens/refresh`, `attestation/generate` | only if you opt in / register dynamic tools |

Approval params include `threadId, turnId, itemId, startedAtMs`, plus `command`, `cwd`, `reason` for commands.
Example: `<- {"id":7,"method":"item/commandExecution/requestApproval","params":{...}}` → `{"id":7,"result":{"decision":"decline"}}`.
For unknown server requests, reply with a JSON-RPC error (`{"id":…,"error":{"code":-32601,"message":"unsupported"}}`)
so the turn doesn't hang. `serverRequest/resolved` notifies when a pending request is settled.

## Auth / account (no login needed to call)

- `account/read` params `{refreshToken?: bool}` → `{account: Account|null, userId, requiresOpenaiAuth}`;
  Account = `{type:"apiKey"} | {type:"chatgpt", email, planType, workspaceName} | {type:"amazonBedrock",…} | {type:"gcp"}`.
  Not logged in (live): `{"account":null,"userId":null,"requiresOpenaiAuth":true,"workspaceRouting":null}`.
- Legacy `getAuthStatus` `{includeToken:false, refreshToken:false}` → `{authMethod: AuthMode|null, authToken, requiresOpenaiAuth}`.
  Not logged in: `{"authMethod":null,"authToken":null,"requiresOpenaiAuth":true}`.
- `account/updated` notification on auth change. Login is `account/login/start` (not used here).

## Rate / usage limits

- Pull: `account/rateLimits/read` (no params) → `{ordinaryUsageAllowed, rateLimits: RateLimitSnapshot,
  rateLimitsByLimitId, rateLimitResetCredits, accountId, rateLimitUpsell}`.
  Not logged in: error `{"code":-32600,"message":"codex account authentication required to read rate limits"}`.
- Push: `account/rateLimits/updated` `{rateLimits: RateLimitSnapshot}` (sparse; merge into last snapshot).
- `RateLimitSnapshot = {limitId, limitName, normalModelSlug, primary: RateLimitWindow|null, secondary: RateLimitWindow|null,
  credits: {hasCredits, unlimited, balance}|null, individualLimit, spendControlReached, planType, rateLimitReachedType}`
- `RateLimitWindow = {usedPercent: number, windowDurationMins: number|null, resetsAt: number|null}` (resetsAt: unix seconds, presumably).
- `rateLimitReachedType`: `"rate_limit_reached" | "workspace_owner_credits_depleted" | "workspace_member_credits_depleted" |
  "workspace_owner_usage_limit_reached" | "workspace_member_usage_limit_reached"`.
- Usage limit hit during a turn: not a JSON-RPC error; the turn fails with `TurnError.codexErrorInfo === "usageLimitExceeded"`
  (other related: `"rateLimitExceeded"`, `"sessionBudgetExceeded"`, `"apiKeySpendLimitExceeded"`, `"contextWindowExceeded"`,
  `"serverOverloaded"`, `"unauthorized"`). `message` is human text, e.g. "You've hit your usage limit. … Try again at <time>."
  (strings found in the binary). There is **no `resets_in_seconds` field** in the v2 protocol; get the reset time from
  `account/rateLimits/read` → `primary/secondary.resetsAt`.
- Also present: `account/usage/read`, `account/rateLimitResetCredit/consume` (not inspected).

## Uncertain / not confirmed

- agentMessage / tokenUsage / rateLimits events were not observed live (no account); shapes are from the generated schema.
- Exact ordering of `thread/tokenUsage/updated` vs the final `item/completed` vs `turn/completed`.
- Whether `phase` is reliably `"final_answer"` for the model you use (schema says providers are inconsistent).
- Whether approval requests can arrive at all with `approvalPolicy:"never"` (schema allows them; handle anyway).
- Exact `message` text and whether `codexErrorInfo` is `"usageLimitExceeded"` vs `"rateLimitExceeded"` for a ChatGPT-plan
  usage cap; units of `resetsAt` (assumed unix seconds, like other timestamps).
- Default model observed in this build was `gpt-6.2-sol` (from built-in config); pass `model` explicitly.
- Default `approvalPolicy`/`sandbox` when omitted depend on config.toml/trust; always pass them.
- Experimental-only fields (`--experimental` generation) were not reviewed.
