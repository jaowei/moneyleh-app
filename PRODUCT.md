# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A single household — the owner and their partner/family — using a self-hosted instance on the home network. Each adult has their own login; one is the admin. Day-to-day use is on desktop and iPad, in longer review sessions after statements arrive. A mobile view is planned for the future but does not exist yet.

## Product Purpose

Moneyleh turns months of Singapore bank, card, CPF and brokerage e-statements into one reviewed, categorized, household-level transaction ledger without any of that data leaving the house. Success is: a statement PDF goes in, the user confirms the suggested tags and splits, and the dashboard, inventory, portfolio and split views all reflect it — entirely on local hardware.

## Positioning

Statements are parsed locally from the PDF formats Singapore institutions actually issue, and transactions are auto-tagged by a locally trained classifier. No bank credentials, no aggregator, no cloud sync — the mechanism a cloud budgeting app cannot truthfully copy.

## Operating Context

- Monthly ritual: the user downloads e-statements from each institution's portal, uploads them, reviews the parsed rows (amounts, dates, tags, splits, holdings), then confirms.
- Statements arrive as PDF e-statements and, for some sources, CSV exports.
- Several institutions and account types per household: cash accounts, credit cards (miles, cashback, rewards), CPF, brokerages (e.g. IBKR, Chocolate Finance).
- Household expenses are split by percentage and settled informally; the app computes net owed/received.
- Runs via Docker Compose on a home server, NAS or mini PC; `BETTER_AUTH_URL` must match the LAN address.
- Statement text identifiers (e.g. the printed card name) are mapped to internal cards/accounts through a one-time linking step.

## Capabilities and Constraints

- PDF parsers exist for DBS/POSB, UOB, Citibank, Standard Chartered, Trust Bank, GXS, CPF and Chocolate Finance, plus CSV import.
- Auto-tagging via local classifiers; the lightweight Naive Bayes model is the runtime default, heavier KNN/USE models exist but are expensive on home hardware.
- Domain terms in use: account, card, statement, statement ownership, transaction, tag, split/share, holding, security.
- Stack: Bun, Hono, embedded SQLite via Drizzle, React 19 with TanStack Router, Tailwind v4 + DaisyUI v5. Single container serves API and SPA.
- Every transaction belongs to exactly one account or one card.
- Duplicate statement uploads for the same date, ownership and user are rejected; duplicate-looking transactions currently abort a batch and are known debt to soften.
- Backend routes do not yet enforce session ownership; it is a recorded roadmap item.
- Open decisions: whether the app is ever distributed to other self-hosters; when and how a mobile view ships.

## Brand Commitments

- Name: **Moneyleh** (Singaporean "money lah" wordplay). Fixed.
- Singaporean-casual voice and tone are fixed and must be preserved in copy.

## Evidence on Hand

- Sample statement PDFs from the supported institutions live in `test-files/`, which is gitignored because they contain real personal financial data.
- A seeded admin account (`testUser1@test.com`) exists for local development.

There is no marketing surface, no testimonials, no customers, no pricing and no public benchmark. Do not fabricate any of these.

## Product Principles

1. Privacy is the product: anything requiring a cloud round-trip for financial data is out of bounds.
2. The statement is the source of truth; the review step is where the user confirms, not where they re-key.
3. Optimise for one household's real monthly ritual over a stranger's onboarding.
4. Prefer the boring local mechanism (SQLite, on-disk models, one container) over new infrastructure.
5. Splitting and multi-user must stay fair and legible at a glance.

## Accessibility & Inclusion

No product-specific accessibility standard has been established. Treat baseline web accessibility (keyboard reachability, labels, contrast, readable type at iPad and desktop sizes) as required by default.
