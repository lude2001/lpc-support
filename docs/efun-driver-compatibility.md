# FluffOS driver and bundled efun documentation

The extension bundles a reviewed efun catalogue for the maintained FluffOS
profile. The catalogue is intentionally smaller than every efun declared by a
FluffOS checkout. Optional packages and driver-internal hooks are not presented
as editor capabilities until their signatures, availability rules and user
documentation have been reviewed together.

The compatibility policy is stored in
[`config/efun-docs/driver-compatibility.json`](../config/efun-docs/driver-compatibility.json).
The strict arity audit reads this policy before comparing the bundled catalogue
with `src/packages/**/*.spec` in the maintained driver.

## What the policy means

- Bundled documentation remains authoritative for hover, completion and
  signature help in the extension.
- The maintained driver remains authoritative for runtime behavior.
- An excluded driver efun is a documented compatibility gap, not a claim that
  the efun does not exist.
- Adding an excluded efun to the extension requires a reviewed catalogue entry,
  English and Chinese localization resources, baseline provenance and an
  independent localization review.
- A driver efun that disappears from the source or a policy entry that points
  to a missing bundled document fails the audit. The exclusion list cannot hide
  source drift silently.

The policy currently excludes optional promise, hook, external-process, FFI,
JavaScript bridge and selected PCRE capabilities, together with a small set of
driver-internal or unreviewed efuns. `mapping_origin_stats` remains in the
catalogue because it has an existing reviewed translation baseline, while its
absence from the driver specification is explicitly recorded as a bundled-doc
exclusion.

## Release impact

The release audit now fails only for a real mismatch in the supported catalogue.
It does not turn every optional FluffOS package into a release requirement. The
compatibility report should be reviewed whenever the maintained driver changes.
