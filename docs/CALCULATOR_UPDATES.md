# Calculator interface and saved-data updates

The Form and Spreadsheet layouts share the same inputs, draft, validation,
options, model version, and calculation results. The selected layout is stored
on the device. The bundled preview uses the recorded approved 2.2 model, with
202 editable inputs. Owner-local previews calculate against its private workbook;
the public production preview still requires sign-in to calculate. Spreadsheet
worksheets follow the six input blocks in the
client's calculation workbook, with year and facility-tier groups expanded
vertically. The play-ID reference opens by default in both layouts.

Numeric inputs are capped at 240px and other input controls at 320px, shrinking
to fit smaller screens. The desktop input pane is 380–460px wide and results
fill the remaining width. Desktop results remain on the right of the input editor;
smaller screens stack results beneath the inputs. Inputs remain in one reading
column in both layouts.
Workbook inputs that use grouped number formats display commas and two decimal
places. Editing exposes the full value; display rounding never changes the
underlying number. Small nonzero values that display as zero also show a full
value hint. Typed or pasted correctly grouped numbers are accepted.

Gas is red and Oil/Liquids is green in web charts, expanded charts, legends,
and newly generated spreadsheet charts, regardless of series order. New Excel
exports merge group headings across adjacent empty header cells up to the next
heading and center them. Existing exported files retain their original styling.

Account settings offer delete-all and optional automatic retention in days,
months, or years. Retention is off by default and is measured from the last
saved edit. Deletion confirms affected counts, removes owned history, jobs,
and linked exports, and refreshes the workspace. Copies cannot recreate a
deleted source during a concurrent deletion. See
[retention deployment instructions](SAVED_CALCULATION_RETENTION.md).

## Validation

- TypeScript check, 128 application tests, and production Next.js build passed.
- A fresh local LibreOffice calculation used the approved 2.2 runtime. In the
  browser, changing the gas price multiplier from 1 to 1.1 changed investor NPV
  at the selected discount rate from $61.48M to $70.88M; resetting to 1 restored
  $61.48M. Results remained visible when switching between layouts.
- Three focused Python export tests passed, covering merged/centered dense
  headings, preservation of numeric cells, hidden-column compaction, and chart
  identity colors. The existing values-only export regression also passed.
- Browser review exercised all six sections in both layouts at a 390px viewport;
  input areas and pages had no horizontal overflow. Desktop numeric controls
  measured 240px. Results are shown on the right on desktop and below inputs
  on smaller screens. The narrower pane measured 430px at a 1280px viewport,
  with 761px for results; both layouts also passed a 390px overflow check.
- Browser review verified edits survive layout changes, grouped numbers display
  correctly, full precision remains available, the reference opens by default,
  and normal/expanded chart legends use the requested colors.
- Retention confirmations and cancellation were reviewed with synthetic local
  accounts backed by an isolated PGlite database. Ownership, expiry, SQL removal,
  and copy retry behavior are covered by tests; no production data was changed.

## Release state

Changes are local and have not been pushed or deployed. Apply migration 010
before releasing the account controls, and configure the daily cleanup workflow
as described in the retention instructions. No hosted scheduler or credential
was configured. The approved local engine was revalidated as described above;
fresh native Excel numerical parity was not revalidated. These changes preserve
the calculation model and numeric data.
The full worker pytest suite was not available in this local Python runtime;
the export checks above used its existing spreadsheet libraries.

Homepage changes are deferred and are excluded from this work.
