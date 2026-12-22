# Oasis

## Independent analysis follow-up (Dec 2026)
- [ ] Quick correctness fixes: recall recency clock and full query filters, archive event-prefix check, lower model proposal confidence default, consent ordering and grant preservation, database error mapping.
- [ ] Owner-only Share full history action with a warning (Joe chose this over narrowing the rule).
- [ ] Database speed-up: set-based snapshot, commit and validation; pool size guard; single parse; one version check instead of three polls.
- [ ] Real Postgres tests of the database guards (PGlite running the project's migration files).
- [ ] Apply the database change to Lovable Cloud (waits on the hosted database being resumed; it is paused).
- [ ] Server name shown to connected models (waits on Joe's answer about renaming the project to Oasis).
- Deferred, not started: move from one snapshot row per pool to normalized record tables (the analysis rated it medium term; it replaces the current snapshot/compare-and-swap design).

## Phase II still open
- [ ] Test a second, independently authorized client and cross-client governance (needs a real external client connected to a published app).
- [ ] Document client setup against a real connected client.
