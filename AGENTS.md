<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Oasis architecture
- Keep local IndexedDB mode as the default; shared mode is explicitly selected and never automatically uploads local memories, preserving the local-first boundary.
- Run shared governance through the existing MemoryService on the server; browser, canonical API, and MCP delegate to the same authorized facade to avoid divergent lifecycle rules.
- Persist shared snapshots with a pool version and compare-and-swap transaction; database permission and mutation guards independently reject forged proposals and stale writes.
- Treat OAuth client_id as external identity, with owner-managed independent grants; external clients never approve memories or receive owner archive/import privileges.
- Keep MCP tools in src/lib/mcp and let the SDK generate transport routes; browser-local tools are separate and never expose approval or destructive actions.
- Test database guards by loading the real migration files into in-process Postgres (PGlite) via src/lib/oasis/__tests__/pg-harness.ts; SQL that is never executed is not a guard.
- Database functions over the pool snapshot stay set-based (one pass, lookups by key); never scan the pool once per record.
- Run AI Gateway inference only in server-only helpers called by authenticated app server functions; summaries are model candidates governed by MemoryService, not authoritative writes.
- Derive sitemap URLs from explicit route-level staticData.sitemap decisions through src/lib/sitemap.ts; exclude auth, integrations, and memory data so search discovery cannot expose private content.
