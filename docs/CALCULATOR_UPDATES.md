# Calculator interface and saved-data updates

The calculator uses one spreadsheet-style input view, with no layout switcher
or stored layout preference. Drafts, validation, options, model versions and
calculation results retain their existing behavior. The bundled preview uses
the approved and active December 19 model (`2.3.0-candidate.1`), with
202 editable inputs. Owner-local previews calculate against its private workbook;
production calculations use the authenticated live calculation route. Spreadsheet
worksheets follow the six input blocks in the
client's calculation workbook. Schedule years use an editable comparison grid;
facility tiers expand vertically. The play-ID reference opens by default.

The Schedule tab opens directly into an editable comparison grid for all 20 years,
with an activity filter and an optional filter for years needing attention.
There is no separate review dialog or set of year accordions. Values use the
existing draft, validation, facilities-year selection and Save controls. Invalid numbers,
out-of-range entries, and fractional well counts use the existing validation
rules. Valid numbers still need a manual comparison to identify an unintended
amount or year. The facilities completion rule is shown separately.
Blank numeric inputs have zero placeholders; activities with no input in a year
display as not applicable. Pending edits and numeric precision are preserved.
The Schedule pane is wider on desktop while keeping results on the right.
On narrow panes all activity inputs form continuous year groups with no
horizontal scrolling or expansion steps. Selecting one activity gives a compact
Year / Value comparison with sticky column headings. Desktop shows all columns
when the available pane width permits it, using the input pane's existing scroller.
Tab moves across inputs; Enter and Shift + Enter move to the next or previous
year in the same activity. Activity-specific help remains available beside the
selector. Results can reveal and focus a changed schedule field inside the grid.
Edits update the current draft immediately; users use the existing Save or
calculation controls.
Accounts without editing access see disabled controls. When filtering issues,
an edited year remains visible while it is corrected, until the issue filter
is refreshed. Switching input tabs preserves draft edits.

Numeric inputs are capped at 240px and other input controls at 320px, shrinking
to fit smaller screens. The desktop input pane is 480–620px wide, aiming for
a 2:5 input/results split on larger screens, and results
fill the remaining width. Desktop results remain on the right of the input editor;
smaller screens stack results beneath the inputs. Other input tabs remain in one
reading column.

The six worksheet tabs sit at the top of the input pane in a compact, wrapping
grid. Previous/Next buttons follow each section's content and move focus to the
next section heading. On taller desktop windows, only the input body scrolls;
the tabs and a footer breadcrumb stay visible. The breadcrumb tracks the current
section and subsection, year or facility tier. Short tab labels retain the full
worksheet names for assistive technology. Smaller windows use normal page
scrolling. Inputs use the workbook subsection headings, with units on a separate line.
Phone controls use 16px text and navigation targets are at least 44px tall.
Repeated spreadsheet column headings remain available to screen readers while
the visible grid focuses on the fields. The open play-ID reference presents
all seven plays as compact cards with a selected play indicator.
The collapsible reference has a pale blue information panel, an information icon,
and a Reference guide label to distinguish it from editable input rows. Its curve
values use plain definition text rather than input-like boxes.
Editing a preset curve parameter switches to G — Custom and copies all four
displayed parameters before applying the edit. The Custom card shows the user's current curve values.
Equivalent numeric edits retain the preset; display rounding never changes the
copied values.

The source-workbook heading audit covers all 202 editable fields. Reservoir,
opex and fiscal subsection headings are visible; repeated fiscal headings are
combined into one block each. Drilling has explicit Vertical drilling, Lateral
drilling and Other cost assumptions headings. Schedule years and gas/oil facility
tiers provide the repeated group context. The seven reservoir balancing outputs
use the source Production Model Balancing heading; calculated lateral length
remains separate under Wellbore and Completion Design feedback.

Results use a matching desktop pane: calculation actions, status and output
views stay visible while the output body scrolls. Financial metrics precede
project context, with Investor NPV, IRR and capital investment first. A chart
shortcut and a return-to-summary action support long dashboards. Normal charts
adapt to the available width; expanded charts and their data tables remain
available. Annual tables initially show the first named column group and
report the visible/total column count. All columns and raw output cells remain
available. Column bands and fixed year headers preserve workbook context, and
returning from raw output retains the table selection and horizontal position.
Input-dependent calculation errors retain the previous outputs and offer a
working Review inputs action. Diagnosed fields inside collapsed schedule years
or facility tiers are revealed before receiving focus.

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

- The approved December 19 release passed a fresh saved-Excel baseline comparison across
  4,582 values, six changed-input/blank scenarios, exact reset and the two-tab,
  eight-chart export. Browser NPV was $111.87M at the source's 19% discount rate;
  gas-price multiplier 1.1 changed it to $124.60M and restoring 1 returned
  $111.87M. The same baseline/change/reset values were verified in the live
  calculation route. Older monetary examples below describe the prior 2.2 interface review.
- TypeScript check, 136 application tests, 79 worker tests, and production
  Next.js build passed for the December workbook update.
- A fresh local LibreOffice calculation used the approved 2.2 runtime. In the
  browser, changing the gas price multiplier from 1 to 1.1 changed investor NPV
  at the selected discount rate from $61.48M to $70.88M; resetting to 1 restored
  $61.48M.
- Three focused Python export tests passed, covering merged/centered dense
  headings, preservation of numeric cells, hidden-column compaction, and chart
  identity colors. The existing values-only export regression also passed.
- Browser review exercised all six unified sections at 1280×900 and 390×844;
  input areas, tabs and pages had no horizontal overflow. The input pane measured
  480px with 711px for results at 1280px, and 523px with 1308px for results at
  1920px. Results remain alongside desktop inputs and stack below on phones.
- Browser review verified grouped numbers display
  correctly, full precision remains available, the reference opens by default,
  and normal/expanded chart legends use the requested colors.
- The informational play reference was reviewed expanded and collapsed at desktop
  and 390px phone widths. Enter and Space toggle the disclosure; all seven play
  cards remain read-only, the selected card stays highlighted, and the panel has
  no horizontal overflow.
- The desktop page has no outer vertical scroll. Top tabs and the breadcrumb
  remain visible while the input body scrolls. At the fiscal section end, the
  breadcrumb identifies Regional CIT Rates and Next is disabled. Previous/Next
  navigation resets the body and focuses the destination heading.
- Editing preset C's b-factor from 0.3 to 0.31 selected G — Custom, copied the
  other three values (0.5, 7 and 0.15) without display rounding, updated the
  selected reference card and produced a fresh $61.85M NPV. Restoring C returned
  $61.48M. The original custom values were restored after the browser check.
  Equivalent numeric edits retain their preset; invalid edits retain validation.
- Results review covered the persistent actions/view controls, 21 dashboard
  metrics and seven charts at desktop and phone widths. All three annual
  tables retained every column; the cash-flow default showed 6 of 28 columns.
  Selecting all 28 displayed their workbook group bands. A raw-view round
  trip retained both selections and the exact horizontal position (78px).
  Normal phone charts fit without horizontal scrolling and used readable
  12px axis labels in a 320px viewBox. Chart shortcuts cleared the measured
  sticky toolbar, and expand/Escape restored focus with Oil green and Gas red.
- An actual undefined-IRR scenario retained all prior metrics, exposed working
  review/restore controls, and fit a 1280×700 viewport. An inline diagnosis link
  opened a previously collapsed Year 20 and focused its input; restoring the
  working inputs cleared the temporary changes and returned NPV to $61.48M.
- Retention confirmations and cancellation were reviewed with synthetic local
  accounts backed by an isolated PGlite database. Ownership, expiry, SQL removal,
  and copy retry behavior are covered by tests; no production data was changed.

## Release state

The December 19 model (`2.3.0-candidate.1`) is approved and active in production
through release merge commit `526ec2dc748567f688935a13356c087413a8d2d9`. Live
review confirmed saved calculations, runs, and exports in the account controls.
Canceling the delete confirmation preserved existing data; no user data was
changed. Retention migration 010 has been applied. Daily cleanup is enabled
using a dedicated restricted login and encrypted Actions secret; it runs from
`main` at 05:17 UTC. Existing account preferences remain unchanged. See the
retention instructions. Its first verification run passed without deleting data.
The live review
did not verify receiving a newly downloaded export file or fresh native Excel
numerical parity.
The worker suite includes the dictionary-row private-storage regression needed
for candidate registration. The two loopback HTTP tests ran with explicit local
socket access after the sandbox blocked those sockets in the first pass.

Homepage changes are deferred and are excluded from this work.
