# Local-first model memory pool

## Recommendation

Build the memory pool as a small, provider-neutral memory layer rather than coupling it to a particular model or MCP implementation. MCP should be one adapter into the pool, alongside direct app access and local/cloud model adapters.

The simplest consumer experience is:

- Memory is saved locally by default.
- The user can inspect, edit, forget, export, and optionally sync selected memories.
- Any model in the stack can request the same small set of operations.
- External clients can use the same operations through an MCP server when enabled.

```text
Cloud model ─┐
Local model ─┼─> Memory adapter contract ─> Local memory store
MCP client ──┘                                  │
                                      optional encrypted sync
```

## Product scope for the first milestone

1. Create a memory record format supporting both conversation memory and project knowledge.
2. Implement the core operations:
   - `remember`: save a fact, preference, decision, summary, or project item.
   - `recall`: retrieve relevant memories for a query and scope.
   - `list`: browse recent memories by scope and type.
   - `forget`: delete one memory or a group of memories.
   - `update`: correct a memory without creating a duplicate.
3. Use explicit scopes such as personal, project, and conversation, with source and confidence metadata.
4. Add a local-first store with export/import so the user owns and can move their data.
5. Build a simple memory inspector in the app so the system is understandable and correctable rather than invisible.
6. Define an MCP-shaped tool contract, but keep the core independent of MCP so local models do not need an MCP runtime to use it.
7. Defer cloud sync, embeddings, automatic extraction, and third-party MCP authentication until the local workflow proves useful.

## Consumer safeguards

- Never silently save every model message; save only explicit memories first, with a clear setting for any automation later.
- Show why a memory was recalled and allow one-click forget/edit.
- Keep private/local memories separate from anything marked for sync or external access.
- Treat model-provided memory writes as pending until the user approves them, unless the user enables trusted automation.
- Make export and full deletion straightforward.

## Technical implementation

- Rewrite the placeholder home route as a usable memory inspector and capture flow.
- Add a client-safe memory domain module containing types, validation, ranking/filtering, and the adapter interface.
- Add a local persistence implementation behind that interface; keep it replaceable so a cloud-backed implementation can be added without changing model integrations.
- Add a server-side MCP definition only after the local contract is stable, exposing the same narrow operations and preserving the local/cloud privacy boundary.
- Add optional cloud sync as a separate authenticated path, with per-user ownership and encrypted transport; do not make it the default source of truth.
- Add route metadata for the finished home experience and preserve the existing TanStack Start structure.

## Suggested rollout

### Phase 1 — trustworthy local core
Memory records, local persistence, inspector, search/filtering, export/import, edit, forget, and the adapter contract.

### Phase 2 — model integration
A model-agnostic tool wrapper that lets any connected model call `remember`, `recall`, and `forget`, with approval controls for writes.

### Phase 3 — optional sync and MCP
Encrypted cloud sync, conflict handling, authenticated MCP access, and connectors for external agents.

### Phase 4 — smarter automation
Semantic retrieval, embeddings, deduplication, automatic candidate memories, retention rules, and user-controlled per-model permissions.

## Success criteria

A consumer can understand what the pool knows, correct it, remove it, export it, and use the same memory across a local model and a cloud model without changing providers or exposing private local data by accident.