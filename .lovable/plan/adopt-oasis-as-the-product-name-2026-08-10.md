# Adopt Oasis as the product name

## Goal
Use **Oasis** as the product name across the app’s user-facing identity without changing the memory core contract or inspector behavior.

## Changes
- Update the root document title, description, Open Graph title/description, and related metadata to describe Oasis instead of generic template text.
- Update the inspector page title and heading to present Oasis as the product, while keeping the existing memory-pool purpose clear.
- Update the README’s project-facing introduction and development wording to identify the repository as Oasis.
- Leave internal Phase 1 architecture notes, domain terminology, routes, persistence, and lifecycle behavior unchanged.

## Verification
- Search for remaining generic product-name references in user-facing source and documentation.
- Run typecheck and the existing test suite to confirm the rename introduces no regressions.
