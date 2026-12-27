# Medications & Supplements

Scheduled and as-needed medicines, every dose logged, and how well you keep to them.

![The Medications page: adherence, checklist and calendar](/screenshots/medications/medications.png)

**Add a medication** or **Add a supplement** at the top. A supplement is a medication whose nutrients count in your daily totals.

1. Open **Medications** from the top bar.
2. Press **Add medication**, give it a name and a schedule, then press **Save**.
3. In **Log**, tick the dose in today's checklist.
4. Press **Cabinet** to see the medicine with its pens or vials, and **Symptoms** to log a side effect.

## If it does not work

If **Save** does nothing: both are needed. If a dose will not tick, the day is already closed, so pick today.

## The three tabs

The page has three tabs at the top: **Log**, **Cabinet** and **Symptoms**. **Add medication** and **Add supplement** sit beside them and work from every tab. **All**, **Meds** and **Supplements** narrow the list below the tabs, and the date arrows move the whole page to another day.

### Log

The day as it stands. It is the tab the page opens on.

![The Log tab: adherence, the checklist, the GLP-1 check-in and the calendar](/screenshots/medications/log.png)

| Block                | What it shows                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| Adherence overview   | **Doses today**, **14-day adherence** and **Perfect days (14d)**, the 14-day bar row, your streak and the ring |
| Today's Checklist    | Every dose due today, with a percentage of the day done                                                        |
| GLP-1 daily check-in | Hunger, Food noise, Fullness and Energy on four sliders, saved with **Save today's check-in**                  |
| Today's medications  | **Due today** and **As needed** medicines, with their times                                                    |
| Today's supplements  | The same, for supplements                                                                                      |
| Month calendar       | Each day coloured by how complete it was, with a filter and the count of doses logged that month               |
| Logged today         | Every dose taken or skipped that day, with **Edit** and **Delete**                                             |

GLP-1 daily check-in appears only while a GLP-1 medicine is active. The answers are saved as a daily measurement, so they also show in Check-In and Reports.

### Cabinet

The medicines themselves, not the day. Four cards count them: **Active scripts**, **GLP-1 meds**, **Scheduled today** and **Total meds**.

Below the cards the list on the left holds every medicine and supplement with its form, strength and schedule. Pick one and the panel on the right shows its schedules, its notes, its pen or vial inventory and, for a GLP-1 medicine, its coaching tools. Until you pick one the panel says **No medication selected**.

![The Cabinet tab: the four counts and the list of medicines](/screenshots/medications/cabinet.png)

**Edit** changes a medicine, and **Delete** removes it after a confirmation.

### Symptoms

What the medicine does to you, with nothing about doses.

![The Symptoms tab: today's answer, the log, the GI sub-tracker and the calendar](/screenshots/medications/symptoms.png)

- **Any symptoms on today?** answers **No symptoms**, or repeats one you logged before under **LOG AGAIN**.
- **Log a symptom:** **Quick log** for one entry, **Episode** for something that lasts, and **New symptom** for another one. Each takes a severity (**1 mild** to **10 worst**), a start (**Now**, **−15 min**, **−1 h**, **−3 h** or **Pick…**), **Still ongoing**, and **Where** on the body.
- **GI sub-tracker:** **Nausea / wk**, **Vomiting / wk**, **Reflux / wk** and **Avg Bristol** over the last 30 days.
- **Symptom Activity Calendar:** the last 30 days, shaded from **Mild (1-3)** to **Severe (7-10)**.
- **Recent symptoms:** the newest entries, and **Manage** to change them.

There is no **All**, **Meds** or **Supplements** filter on this tab, because it holds no medicines.

While Symptoms is turned off on the website (**Settings → Features**), this tab leaves the page.

## Doses

A **scheduled** medication carries a schedule: daily, weekly, every N days, monthly, cyclic or a taper. Its dose appears in the day's checklist, where you **take**, **skip** or **undo** it.

An **as-needed** medicine has no time. Log it whenever you take it.

A **GLP-1 injection** is logged as an injection, so the pen inventory stays correct.

A dose logged from an API key, a shortcut, the AI assistant or an MCP client can name its slot with `schedule_id`; a dose that names none fills the nearest open one. A medicine taken twice a day keeps its other slot open.

An **All**, **Meds** or **Supplements** filter narrows every view.

## Adherence

**Doses today** counts what you took out of what was due.

**14-day adherence** is the share of due doses you took. As-needed doses count up to the number of scheduled doses due, and a day with only as-needed doses counts as complete. A skipped dose never counts.

**Perfect days** are the days in that window where everything due was taken. The ring turns green at 90%, amber at 70%, red below.

**The bar row** gives one bar per day: green for all taken, amber for part, orange for most missed, red for none, grey when nothing was due. Your streak of perfect days sits beside it. A day still running does not break the streak; a skipped dose does.

## Month calendar

Each day is coloured by how complete it was: every dose taken, partly taken, mostly skipped, all skipped, or snoozed only. A badge counts the doses on a busy day.

A dot marks a day with a side-effect symptom or a general symptom. Symptom dots appear only when you may see symptoms, and cycle and pregnancy symptoms never show here. While Symptoms is turned off in **Settings → Features**, the dots leave the calendar there; each platform has its own switch, and someone acting for you on the website still sees them as their permissions allow.

A filter narrows the month to all medications or one of them, and the header counts the doses logged that month. Pick a day and the checklist, the adherence window and the day log follow it.

## Day log

**Logged today** (or **Logged on …** for another day) lists every dose taken or skipped that day, with its time and a **Taken** or **Skipped** chip.

**Edit** changes the time, the status (taken, skipped, snoozed) and the notes, and for an injection the site too. **Delete** asks first, and deleting an injection credits the dose back to its pen or vial.

A change refreshes the dashboard card, the checklist, the adherence numbers and the calendar together.

## On the phone

Open the Dashboard card (**View all**) or **Library → Medications**, then **Adherence & log**. The screen holds the overview, the checklist, today's medicines, the month calendar and the day log. Pull down to refresh, and choose **Back to today** after another day. The GLP-1 daily check-in opens from the medicine itself.

## Apple Health medications

On an iPhone with iOS 26 or later, turn on **Medications** in **Health Sync**. SparkyFitness copies the medicines in Apple Health, their stopped state and every logged dose. A dose taken on an as-needed medicine is logged as needed.

The copy is one way. Apple Health shares no schedule times, so an imported medicine starts with **No schedule. Doses are logged as needed**; add times in SparkyFitness if you want them in the checklist. A change in SparkyFitness does not go back to Apple Health. A dose you also logged by hand within 10 minutes is not counted twice, and it stays yours if you undo it in Apple Health. Deleting an imported medicine also deletes its SparkyFitness schedules and notes; the next sync adds the medicine back without them.

An imported medicine shows an **Apple Health** chip. To fill history, use **Import Full History** in Health Sync.

## Vial preparation and mass stock

**Open Medications → Inventory** to choose an injectable peptide/medication or supported prepared nasal medication. The GLP-1 flag is not required. Use **Add peptide / injectable** for a new record, or select an existing injectable. This tab can be bookmarked at `/medications?tab=stock`. Preparation and inventory live in this tab. Use **Cabinet** and select the medication to log an injection or review and correct injection history. Those dose changes still reconcile stock automatically. The same tools are available in the Cabinet detail for supported prepared medications; oral logging retains its existing workflow.

Click **Prepare a vial** for the three-step flow: choose dry powder or premixed, enter the labelled inputs, then review before saving. Dry preparation takes labelled mass in **mg or mcg** and **final prepared volume in mL**. Premixed preparation takes the labelled concentration in **mg/mL** and fill volume. Both record the preparation date and optional diluent. Final volume means total prepared solution, rather than an assumed amount of diluent. Review shows the resulting preparation and existing draw information; it does not select a treatment dose.

Saving records the initial labelled inputs and server-derived mass/concentration under a stable preparation ID. An unused legacy vial can receive a preparation, but past inputs are never inferred. To correct a saved preparation, use **Edit preparation → Review → Confirm**. Review shows the concentration/stock effect and number of linked doses whose mass would change. If the preparation or linked history changes before confirmation, review it again.

A concentration correction preserves each known physical draw volume and its recorded marking, unit, timestamp, tracking day, site and notes; delivered mass is recalculated from that volume. Incomplete or unaccounted physical draw history blocks a concentration change rather than inventing consumption. Metadata-only edits remain possible. Changing fill with the same concentration preserves dose masses; an already unknown balance stays unknown. Omitted diluent/BUD fields retain their values, including the existing BUD basis when preparation date changes; deliberate clearing follows the form controls.

Corrections retain immutable before/after and per-dose mass audit records, including after the medication, vial, preparation or dose is removed. Account deletion removes its audit records. This is correction of the current preparation, not a new re-preparation/generation workflow. Web vial tools stay in Inventory and logging/history in Cabinet. Mobile keeps its combined tracker; native source changes need rebuilt apps.

Lot number and storage location are optional stock details and remain editable. Sealed expiry, opened date and preparation date are separate fields. Beyond-use dates require an explicit date or an entered interval with a base date and source/reference. There is no automatic 28-day default. Existing saved dates remain available without inventing their provenance; an unknown date stays unknown. Beyond-use dates and their sources describe current vial handling metadata, not an immutable history of date revisions. Approaching or passed date warnings do not establish product stability or sterility.

For a vial with complete records, remaining mass is concentration × prepared volume minus the sum of the doses linked to that vial. Remaining volume follows from that mass and concentration. Variable doses, edited doses and deleted injections all affect the balance. Only injections logged with stock deduction consume stock. Existing count-based pen inventory continues to work.

If older usage counts do not match linked injections, a dose amount is missing, or preparation details are incomplete, mass stock is unavailable. A historic dose count is not treated as a known mass. Recorded use above the vial content is retained and flagged; it is never silently discarded. These figures describe recorded stock and do not account for unlogged waste, spills or device dead space.

Changing only injection notes or site preserves the saved timestamp, tracking day and recorded administration route. New prepared doses retain the medication route at logging; legacy records without a route snapshot stay generic rather than being backfilled from a later medication setting. A deliberate date/time edit updates those fields; opening an edit form does not itself change them.

Deleting a medication removes its linked vial/preparation records while retaining stored injection history and its delivered quantities, timestamps, site and notes. The removed medication, vial and preparation references are cleared by database cleanup. Used vials and used preparations cannot be deleted directly while their parent medication remains; application updates cannot detach preparation provenance while its stock still exists. Account deletion retains its existing full cleanup behavior.

### Prepared dose calculations

Reusable syringe, pen and pump settings have a name and the capacity, scale and increment relevant to that device. Account-owned devices can be added, edited and removed; available global devices are read-only. An owned or global device can be preferred. Settings belong to the device, not the preparation. Removing a device clears its preference/history link while retaining saved delivered mass, volume and markings. An untouched form chooses a compatible preferred device, otherwise the first available; explicit Manual remains available for legacy injection logging.

For injection, enter a target in mg, mcg, mL or device units. Prepared nasal doses use a compatible pump and offer pump-count/mass input without an injection site. Medication route controls the flow; selecting a device does not turn another medication into a nasal or GLP-1 treatment.

The preview shows target mass and volume, the nearest measurable marking, delivered mass and volume, and the rounding difference. Decimal calculations round half-up to the device increment. Logging stores the delivered mass/volume and device reference; the preview does not establish a measured biological dose. Legacy mass-only entries retain their existing behavior.

For a saved calibrated dose, edit in its supported input unit, review the resulting draw and stock impact, then confirm. If its original device was removed, the quantity remains read-only; metadata can still be corrected without rewriting the delivered values. A different device is not substituted to reinterpret that history. Existing legacy manual-mass records keep their compatible editing path.

A target volume above device capacity or above known remaining vial volume blocks a calibrated draw. A unit-graduated draw below two raw units, a target filling the barrel exactly, or mass rounding error greater than 5% shows a warning. Exactly two units or exactly 5% does not trigger those warnings. No extra dose-range rules or already-taken override are added.

The Cabinet preview includes the matching syringe, pen or pump visual. Syringe fill shows target volume relative to capacity with quarter-capacity ticks and a **Draw to** marking. The pen uses a **Dial to** dose window and capacity strip; the pump uses a **Spray** count without a fictitious barrel fill. Target-unit details show mcg, mg, mL and raw syringe units from that same calculation. These figures remain separate from the delivered mass/volume after rounding. Graphics and captions use capacity/increment from the same calculated response; a refreshed device list cannot alter an older preview. These tools remain in Cabinet, not the stock tab.

With a vial and compatible saved devices available, an untouched form automatically chooses the valid preferred device, otherwise the first available compatible device. No separate device-selection step is needed to reveal that preview. It keeps a neutral device figure and an em-dash caption visible before a current calculation is available, including while loading or after an error. Target and delivered numbers appear only for the current valid response; an earlier dose or device preview is not reused. Explicit manual entry remains available, and dose/unit/device changes keep the existing clearing guards. No device is assumed when the saved list is empty. A neutral figure and em-dash caption remain as a placeholder; configure an available device before using calibrated logging. No capacity or marking is guessed. Dose, device and calculation controls appear above the injection-site map within the same Cabinet card; nasal doses have no site map.

### Finished and discarded vials

Use the existing inventory controls to mark stock finished or discarded, or edit its status to reopen it. Retiring stock records its status and finish time without zeroing remaining mass/volume or deleting injection history. Finished/discarded stock is grouped separately from active stock. This is lifecycle management, not a spill, priming or manual stock-adjustment ledger.

### Dose units

Preparation and vial stock use mg and mL. A saved default dose in mcg (including µg/μg) is divided by 1,000 before it fills a dose field in mg or is deducted from stock. Gram doses are multiplied by 1,000. For non-GLP-1 mass-based injectables, the daily Log tab also deducts stock using the scheduled dose amount when one is present. Default volume, device units and unspecified peptide units are never assumed to mean mg. Use the calibrated preparation/device flow to convert supported volume or markings, or enter an explicit mg dose in legacy manual mode. Existing GLP-1 records without a dose unit retain their legacy mg interpretation.

## Medication invoices

The invoice flow is implemented and tested; instance deployment verification is recorded separately. Open **Medications → Costs** to enter an invoice with its own currency, vendor, ordered/received dates, reference and notes. Add medication or consumable lines, quantities and unit prices. Shipping, tax, fees and discounts are entered once; choose allocation by line value, quantity or no allocation and review the resulting landed costs. Currency is editable and defaults to AUD, following the reference app; invoices are not converted or totalled across different currencies.

Match existing vials to medication lines from the invoice or Inventory. The purchased quantity determines the per-vial allocation even when only some vials have been entered. Linking more vials than purchased produces a warning, rather than changing stock or imposing a quantity cap. A linked zero-priced vial is distinct from a vial with no invoice linkage. Unlinking or deleting an invoice preserves vials, preparations, dose history and remaining quantities.

Consumable lines need a description; complete it or remove an unused row. After an uncertain save, retry the same invoice. Reload/review when another change produces a conflict. Invoices are private to the authenticated owner and are not included in medication/report sharing. The selected flow includes no invoice OCR, automatic vial creation, consumed-dose/waste/course dashboard or currency conversion.

## Consumed-cost report

The report is implemented and tested, with instance deployment verification recorded separately. It adds By medication Spend, Per dose and Per mg with costed/uncosted dose coverage inside Costs. Source 3/6/12-month and All windows default to 12 months and affect the report only; your complete invoice ledger remains visible.

An optional explicit vial labelled mass is separate from preparation and remaining stock. No existing vial is backfilled from its preparation, concentration, volume or dose counts. Changing the labelled mass or invoice price changes the current report retrospectively; it does not alter physical stock or recorded doses. Known zero/negative cost is not the same as an unknown rate. Mixed currencies make the affected metric unavailable with a warning, without conversion or a new grouping workflow. The initial report excluded consumable estimates and unused value; the continuation below adds those panels. Prescription estimates and inclusive total cost per dose remain excluded.

## Diary chart

The owner-requested web Diary chart is implemented and source-tested. It reuses the existing modelled absorbed, injection-site and total amounts below Caffeine as an independent widget. Cabinet keeps its chart and dose tools. The widget respects the active profile and existing medication read permissions; it does not add logging controls or change the model. Client and isolated final-build verification are complete; live release readback is recorded separately.

## Selected cost breakdown extension

The selected extension is implemented and source-tested inside Costs. It adds monthly invoice spend split into medication, consumables and net overhead; consumable category spend and explicit or amortised administration estimates; and an unused-value estimate for qualifying finished/discarded vials. These are reporting reads, not stock or usage adjustments.

The unused-value estimate uses current explicit vial labelled mass and invoice rates against all recorded delivered mass, independently of the analytics window. Following the reference reporting rule, only closed vials with utilisation at or below 70% appear, with negative residual mass clamped to zero. This is an estimate and a selected display rule, not universal accounting. Unknown rates stay unknown; incompatible currencies are not added. Source/client checks are complete; live release readback is recorded separately. Prescription estimates, an inclusive headline cost per dose, course costs and native presentation are not part of this extension.

Monthly presentation applies a deterministic category rounding residual so rounded bands reconcile to paid invoice totals while preserving the actual net shipping/tax/fee/discount overhead. This is a documented correction to the reference rounding defect, not an extra charge or stock adjustment.

## Selected model availability notices

The selected chart extension is implemented and source-tested. Cabinet and Diary will explain missing required modelling parameters separately from no logged dose history. Custom profiles, the existing absorbed/site/total model and latest-60 history notice remain intact. This adds clarity about model coverage, not a new model or an expansion of recorded history. Final client and live verification are separate gates.

Existing custom-profile fallback values remain part of model resolution; the notice does not turn a missing/zero/non-numeric custom setting that already uses those defaults into an unavailable model. The selected diagnostic distinguishes an unresolved profile or invalid effective parameters from an otherwise available model with no logged history.

## Prescriptions that cover several medicines

A prescription can cover up to 20 medicines, for example one compounded fill for a stack, and a medicine can have several prescriptions. Pick the medicines on the prescription form (the first is the primary); the list shows them all, a deleted medicine stays as a named chip, and vial and plan pickers offer every prescription that covers the medicine. A medicine cannot be removed from a prescription while stock or a plan still uses it; unlink those first. A total price for several medicines is not a per-vial price: choose "Whole prescription" and each vial linked to it gets an equal share, rounded down. A vial with its own invoice price keeps the invoice and its share is not given to the others.

## Selected opt-in course history

The selected website course-history extension is implemented and source-tested inside existing Cabinet schedule/titration tools. You explicitly opt into a course; old schedules and doses are not converted automatically. A review step identifies which existing schedule rules will be bounded before the new course supplies future dues. Unselected rules remain unchanged. Material revisions keep prior course history rather than rewriting it.

Courses use Active, Scheduled, Paused, Past end date and Completed groups. Pausing and resuming do not generate missed doses for the paused period. Actual dose timestamps, delivered quantities and stock remain recorded facts. Older native apps retain the bounded legacy reminder path and do not gain reminders for these new website courses; no native binary is included. Ramps, stacks, forecasts and prescriptions are not part of this selected extension. Focused source/client and isolated transaction checks pass; exact App and live release evidence are recorded separately.

Managed course creation, revision and explicitly attributed logging are website flows in this tranche. Older native clients keep their legacy behavior; they do not gain the new course-management/association controls or new-course reminders.

Managed plans feed the website checklist; this tranche does not add a timed website medication-notification transport. Existing native apps do not schedule these plans until they are updated.

## Privacy

Medications are your own data. Acting for someone else needs the medications permission, and symptom dots need the symptom permission or **View Reports**, or they stay off. Cycle and pregnancy data never appears in a medication view. See [Family & Friends Sharing](/features/family-friends-sharing).

## Turning it off

**Settings → Features** hides medications, supplements and GLP-1 tracking together: the tab, the Add menu entry and the report on the website, the Library row, the dashboard card and the reminder settings in the app. Nothing is deleted, supplement nutrients still count, and the AI assistant can still read and log them. In the app, medication reminders stop while it is off. Each platform has its own switch. On the watch, the Medications page leaves and the Wear OS tile and complication say it is off; if it was the only page shown, Goals appears. A server without **Settings → Features** keeps medications on and asks you to update. See [User Settings](/features/user-settings).

Next step: [Check-In](/features/check-in) to carry on from here.

The mobile app can log these with no connection to your server. See [Offline Use](/features/exercises/offline-workouts#medications-mood-journal-measurements-and-symptoms).
