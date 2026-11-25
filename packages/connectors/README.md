# Connectors

`csv.ts` is the main path. Columns are listed in `TEMPLATES`; amounts look like `95` or `95.00`, dates like `2026-06-15`, flags are yes/no. Any row error rejects the whole file, so a partial import never happens. Blank rent, street rate, move-in date, billing day or delinquency is accepted, and that lease is then skipped with `MISSING_DATA`.

`mock.ts` is fictional data for development.

## Not built: Storable/SiteLink, storEDGE, Storeganise

`stubs.ts` throws `NotConfiguredError`. No endpoints or fields have been guessed. For each vendor we need:

1. Partner or developer access, its terms, and confirmation that rent-change automation is permitted.
2. Official API documentation and a sandbox.
3. Per-operator credentials, and how they are issued and revoked.
4. Read access: sites, unit types with street rates, units, leases with billing day, payment status, and rate history.
5. If offered: writing a tenant's rent, with effective dates and an idempotency guarantee.
6. Rate limits, and whether changes can be pushed to us.
