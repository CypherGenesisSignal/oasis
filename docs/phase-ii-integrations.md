# Oasis Phase II: integration and verification guide

## Status

Implementation is configured, not published. Managed Cloud already existed; OAuth authorization-server support and Google/Lovable sign-in were enabled during Phase II. No profile table or password login was added. Real authenticated shared-pool and external-client end-to-end testing is blocked because this project has no signed-up user. No named client has been connected; do not interpret unit-test transport doubles or manifest extraction as live interoperability.

## Reused architecture

The original MemoryService, MemoryStoreAdapter contract, records, validation, deterministic lexical ranking, candidate/base semantics, revision transactions, invariants, provenance and archive code remain the domain core. IndexedDB is still the default. The shared facade loads a durable pool snapshot, runs the existing service against a request-local adapter, and atomically commits using a pool-version comparison. No server in-memory state is authoritative. Local histories and IDs are never deleted by migration.

Shared snapshots and owner-managed OAuth client grants are stored in Cloud. Database guards independently check client permissions and prevent clients from submitting authoritative records, forging originating client attribution, altering historical events, or overwriting stale pool versions. Shared import rejects rewritten event prefixes; initial migration refuses differing same-ID records.

## Endpoints and tools

- `POST /mcp`: SDK-generated standards-based MCP transport; OAuth tokens require a verified OAuth client identity.
- `POST /api/public/oasis`: canonical JSON API, OAuth-protected inside the handler despite the public routing prefix.
- `/.well-known/oauth-protected-resource`: SDK-generated resource discovery.
- `/.lovable/oauth/consent`: consent, deny, login-return preservation.
- Browser-local companion tools: read currently visible records and select a visible record. They neither approve nor mutate memory.

MCP tools: `oasis_search`, `oasis_get`, `oasis_propose`, `oasis_history`. Search returns only active, externally-shareable memories. History exposes current provenance and revision metadata, not forgotten/unapproved content as approved results. Proposal inputs never accept trusted provenance/status/identity fields. Origin is derived from verified OAuth `client_id`.

Canonical API envelope:

```json
{"operation":"recall","payload":{"text":"preferences","limit":20}}
```

Success: `{ "ok": true, "poolId": "...", "result": ... }`. Failure: `{ "ok": false, "error": { "code": "...", "message": "..." } }`. Authorization must come from the OAuth flow; never copy browser session tokens as an integration mechanism.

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

Local-only and syncable records are unavailable to external clients. To avoid exposing private older revisions, a lineage is externally visible only when every retained record in that lineage is externally-shareable. Changing only the active revision's label does not expose its private ancestors. There is no automatic relabeling or syncing.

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

- Original 98 tests remain intact; additional authorization, proposal, visibility, migration collision, return-path and shared-facade tests run with the full suite. Transport-double tests are labelled explicitly.
- Browser checks verified local create/read, inspector continuity, sign-in screen, consent-to-sign-in return preservation, and unauthenticated canonical API rejection.
- MCP manifest extraction advertises four tools. Extraction does not establish hosted availability.
- Still required: first user sign-in; owner shared create/revise/review/export/import verification; real OAuth allow/deny and provider-failure tests; two independently authorized clients with real persistent read/propose/approval verification; publish and named host connection tests.
- Storage uses bounded whole-pool snapshots (10,000 records), with pool-wide optimistic concurrency rather than per-lineage throughput. Concurrent writes fail and require refresh/retry; no silent retry or sync conflict resolution.
- Five-second shared-view polling is used; no realtime guarantee, automatic cloud sync, embeddings, vector search or standalone local daemon.
- Managed OAuth serves authorization/token/DCR; there is no bespoke token server. Stateless hosting can serve the SDK MCP transport, so no persistent Node daemon is required.