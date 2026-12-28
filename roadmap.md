# Oasis

## Recall ranking
- [x] Prioritize exact titles, ignore filler words, cap repeated-term credit, and explain scores clearly.
- [x] Add 12 ranking regressions across both adapters; all 172 tests pass, typecheck is clean, and browser search confirms exact-title priority and readable explanations.

## Shared pool AI summary
- [x] Add an owner-triggered AI Gateway summary of recently approved shareable memories, saved as a pending candidate.
- [x] Verify source selection, approval governance, AI completion handling, and the Shared pool interface (160 tests; signed-in browser generated and saved a candidate from two approved memories).

## Independent analysis follow-up (Dec 2026)
- [x] Quick correctness fixes: recall recency clock and full query filters, archive event-prefix check, lower model proposal confidence default, consent ordering and grant preservation, database error mapping.
- [x] Owner-only Share full history action with a warning.
- [x] Database speed-up: set-based snapshot, commit and validation; 8 MB pool size guard; single parse; one version check instead of three polls.
- [x] Real Postgres tests of the database guards (PGlite running the project's migration files).
- [x] Server and project renamed to Oasis.
- Deferred, not started: normalized record tables instead of one snapshot row per pool (the analysis rated it medium term; it replaces the snapshot/compare-and-swap design, so it needs Joe's go-ahead).
- Not done from the analysis's lower-priority notes: extra database-side invariant checks, lineage ID overloading, import preview in the local archive panel, side-by-side candidate comparison.

## Second analysis: subtle bugs (Dec 2026)
- [x] Sharing status no longer claims "visible to clients" before the history has loaded or when loading fails.
- [x] Migration re-run check compares by value, not key order.
- [x] Share full history leaves updatedAt untouched (confirmed by Joe).
- [x] Opening the consent screen no longer creates a pool; own writes no longer trigger a second reload; client-commit checks refuse missing fields directly.

## Phase II still open
- [ ] Test a second, independently authorized client and cross-client governance (needs a real external client connected to a published app).
- [ ] Document client setup against a real connected client.

## Repository and Zenodo release
- [x] Prepare and inspect clean source contents for the Apache-2.0 archive.
- [ ] Connect GitHub sync (Joe must connect it in Project settings → Git).
- [x] Add citation and Zenodo metadata using Joe's confirmed author and affiliation.
- [ ] Publish the repository release and Zenodo record, then add their verified URL and DOI (requires repository connection and Joe's publication approval).

## Google Search Console
- [x] Publish verification tag and same-origin sitemap through the publishing approval flow; confirm both live.
- [x] Verify Oasis, confirm siteOwner access, add its property, and submit the live homepage-only sitemap.
