# Oasis Phase II: integration and verification guide

## Status

Implementation is configured, not published. Managed Cloud already existed; OAuth authorization-server support and Google/Lovable sign-in were enabled during Phase II. No profile table or password login was added. The owner has signed in and written to the shared pool. No named external client has been connected; do not interpret transport doubles, the in-process database tests or manifest extraction as live interoperability.

## Reused architecture

The original MemoryService, MemoryStoreAdapter contract, records, validation, deterministic lexical ranking, candidate/base semantics, revision transactions, invariants, provenance and archive code remain the domain core. IndexedDB is still the default. The shared facade loads a durable pool snapshot, runs the existing service against a request-local adapter, and atomically commits using a pool-version comparison. No server in-memory state is authoritative. Local histories and IDs are never deleted by migration.

Shared snapshots and owner-managed OAuth client grants are stored in Cloud. Database guards independently check client permissions and prevent clients from submitting authoritative records, forging originating client attribution, altering historical events, or overwriting stale pool versions. Shared import rejects rewritten event prefixes; initial migration refuses differing same-ID records.

## Endpoints and tools

- `POST /mcp`: SDK-generated standards-based MCP transport; OAuth tokens require a verified OAuth client identity.
- `POST /api/public/oasis`: canonical JSON API, OAuth-protected inside the handler despite the public routing prefix.
- `/.well-known/oauth-protected-resource`: SDK-generated resource discovery.
- `/.lovable/oauth/consent`: consent, deny, login-return preservation.
- Browser-local companion tools: read currently visible records and select a visible record. They neither approve nor mutate memory.

The MCP server identifies itself as `oasis` / Oasis, matching the project name. MCP tools: `oasis_search`, `oasis_get`, `oasis_propose`, `oasis_history`. Search returns only active, externally-shareable memories. History exposes current provenance and revision metadata, not forgotten/unapproved content as approved results. Proposal inputs never accept trusted provenance/status/identity fields. Origin is derived from verified OAuth `client_id`.

Canonical API envelope:

```json
{"operation":"recall","payload":{"text":"preferences","limit":20}}
```

Success: `{ "ok": true, "poolId": "...", "version": 12, "result": ... }` (`version` is the pool version after the call). Failure: `{ "ok": false, "error": { "code": "...", "message": "..." } }`. Authorization must come from the OAuth flow; never copy browser session tokens as an integration mechanism.

External API operations: recall, get, lineage, propose, revise, forget. Independent read/propose/revise/revoke grants apply. External revise creates a pending replacement proposal, not an authoritative edit. External forget requires an explicit revoke grant. Approval, rejection, authoritative creation, restore, purge, full archive operations and client administration remain owner-only. The MCP catalog intentionally omits destructive and authority-bearing operations.

## Connect a compatible client

1. Sign in to Oasis with Google or Lovable and open Shared pool & integrations.
2. Select Shared pool. Create approved memory and explicitly mark complete histories externally-shareable when intended for clients.
3. Publish the app. Use the actual published HTTPS origin plus `/mcp`, not localhost or the preview address. The current-address copy control is not a promise of a published endpoint.
4. In an MCP-capable host, add that URL using Streamable HTTP with OAuth discovery/authorization. Complete Oasis consent. New connections receive read/propose grants; no approval privilege.
5. Verify the client identity in Oasis. Toggle read, propose, revise or revoke independently; revoke access when appropriate.
6. Call `oasis_search`, then `oasis_propose`. Review the pending proposal in the same shared inspector and approve it yourself.
7. Repeat with a second independently registered client and verify both retrieve the same approved record ID.

Example Gemini CLI configuration shape (check your installed CLI documentation):

```json
{"mcpServers":{"oasis":{"httpUrl":"https://YOUR-PUBLISHED-ORIGIN/mcp"}}}
```

The symbolic origin above is documentation, not a deployed URL. Use the host's OAuth workflow; no static session bearer configuration is provided.

## Visibility and migration

### AI Gateway summaries in the Shared pool

The owner can choose **Generate summary candidate** in the Shared pool view. Generation is user-triggered, uses workspace AI credits through `@lovable.dev/ai-gateway` with `openai/gpt-6-astra`, and never runs from page loads, polling or MCP requests. The server authenticates the owner and rejects OAuth client identities before inference.

Sources are active memories explicitly approved within the last seven days, with every retained record of their lineage externally-shareable. Local, private, pending, forgotten, rejected and superseded memories are excluded, as are earlier generated summaries. Selection is newest-first with stable ID ties, capped at 20 records and 60,000 input characters without truncating individual memories. The result reports selected and eligible counts. These are initial feature defaults, not a change to memory recall or pool limits.

Only a completed, non-refused AI response can be saved. Sources are rechecked after inference; changed sources prevent saving. The existing shared MemoryService saves a new pending summary with model provenance, confidence 0.5, and source IDs in its content. It does not rewrite source memories, approve itself or change any local data. Review it through the usual candidate approval workflow. Generation failures are shown without an application-level retry loop; an uncertain request may already have been billed.

Local-only and syncable records are unavailable to external clients. To avoid exposing private older revisions, a lineage is externally visible only when every retained record in that lineage is externally-shareable, candidates and rejected candidates included. Changing only the active revision's label does not expose its private ancestors, and because an edit creates a new revision, editing alone can never make a private history shareable.

The owner-only **Share full history** action (operation `share`, in the memory's Sharing section) is the way out: after a warning it marks every record of the lineage externally-shareable and appends an `edited` provenance event to each record it changed. Content, status and revision links are untouched. External clients cannot call it under any grant. Editing the memory back to a private label hides the history again. There is no automatic relabeling or syncing.

In Local pool, export a backup first, then Preview copy to shared pool. Review counts and confirm upload; local-only records need an additional explicit checkbox. IDs, origin, events, statuses and revision links stay unchanged. The local pool remains intact. Migration merges complete histories; conflicting IDs fail instead of overwriting. Refreshing the page returns to local mode intentionally.

## Actual compatibility status

| Environment | Documented path | Verified with Oasis |
|---|---|---|
| ChatGPT | Custom MCP apps where developer/workspace settings permit | Not connected or tested |
| Claude | Remote HTTP MCP through suitable Claude hosts; Claude API supports Streamable HTTP and bearer authorization | Not connected or tested |
| Gemini CLI | Remote Streamable HTTP MCP and OAuth workflow | Not connected or tested |
| Gemini consumer app | No arbitrary remote-MCP setup established here | Unsupported/unverified path |
| Qwen / Ollama | Use a separate MCP-capable host or canonical-API bridge; model tool calling alone is not MCP | Not connected or tested |
| Other MCP/API clients | Must implement compatible transport and OAuth | Not connected or tested |

References: [ChatGPT custom MCP apps](https://help.openai.com/en/articles/12584461-developer-mode-and-full-mcp-connectors-in-chatgpt), [Claude API MCP](https://docs.anthropic.com/en/docs/agents-and-tools/mcp-connector), [Claude Code MCP](https://docs.anthropic.com/en/docs/claude-code/mcp), [Gemini CLI MCP](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md), [Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling).

## Validation and remaining work

- 142 tests run with `bunx vitest run`. Transport-double tests are labelled explicitly.
- Database guards are executed, not assumed: `database-guards.test.ts` loads the project's own migration files into real Postgres (PGlite, in-process) and exercises `oasis_snapshot`, `oasis_commit`, the `oasis_validate_pool` trigger and the row-level security policies, including forged direct calls by a client. The platform's auth schema is stubbed there (caller claims are injected), so the hosted auth service and a real OAuth exchange are still unverified. There is no CI pipeline in this project; the tests run on demand.
- Browser checks verified local create/read, inspector continuity, sign-in screen, consent-to-sign-in return preservation, and unauthenticated canonical API rejection.
- MCP manifest extraction advertises four tools. Extraction does not establish hosted availability.
- Still required: real OAuth allow/deny and provider-failure tests; two independently authorized clients with real persistent read/propose/approval verification; publish and named host connection tests.
- Storage uses bounded whole-pool snapshots (10,000 records and 8 MB, whichever comes first; a write past either is refused with `INVALID_RECORDS` or `POOL_TOO_LARGE`), with pool-wide optimistic concurrency rather than per-lineage throughput. Concurrent writes fail and require refresh/retry; no silent retry or sync conflict resolution. The database functions read the pool a fixed number of times per call rather than once per record. Every request still loads and validates the whole pool once; normalized record tables remain the medium-term fix and are not started.
- The shared view checks the pool's version number every five seconds and reloads memories only when it changed; no realtime guarantee, automatic cloud sync, embeddings, vector search or standalone local daemon.
- Recall takes its clock from the caller (the browser for the inspector, the server for external clients), so recency affects ranking. Model proposals that state no confidence default to 0.5; the owner's own memories default to 0.9.
- Consent: the connection is approved first and permissions are recorded after. A client seen for the first time gets read and propose; a client that already has a grant keeps it exactly as the owner left it, including revoked.
- Known and unchanged: the database does not re-check revision contiguity, symmetric supersede links, cycles, `forgottenAt` coupling or status transitions (the service layer does); the `lineage` operation takes a record ID from clients and a lineage ID from the owner; the client self-read policy on grants never matches, so clients read no grant rows directly (fail-closed).
- Managed OAuth serves authorization/token/DCR; there is no bespoke token server. Stateless hosting can serve the SDK MCP transport, so no persistent Node daemon is required.
## Recall ranking

Local, shared, API and MCP recall use the same deterministic, read-only lexical ranking. Case, punctuation and spacing are normalized for exact full-title matching, retaining articles in the name. An exact title receives a query-sized bonus greater than the maximum non-exact field score plus secondary factors, guaranteeing priority without adding fields to the recall contract.

General matches ignore a conservative list of common English filler words. Each distinct query term earns credit at most once per field (title, content, tags, type, scope); prefix matching remains supported. Repeated words in either a query or a memory do not increase credit. A filler-only query matches only an exact full title; a blank query retains recency/confidence browsing. Browse text filters use the same matching rules.

Explanations report Exact title match and distinct term counts per field, followed by source confidence and recency as secondary factors. Scores are relative weights, not probabilities of correctness; source confidence is not retrieval confidence. Existing timestamp/lineage/ID tie-breakers, filters, lifecycle eligibility, and stored records are unchanged.
