# Lab Results

Your blood work in one place, each marker over time and against its range.

![The Lab results page](/screenshots/lab-results/lab-results.png)

**A marker** is one thing the lab measured: HbA1c, LDL, vitamin D. Built-in markers carry a unit and an adult reference range. You can add your own. A built-in marker appears once it has a result; your own markers always appear.

## Add a result

1. Open **Lab results** from the top bar.
2. Press **Add lab result**.
3. Pick a marker, or type a new name.
4. Enter the date, the value, the unit and, if your report prints one, the range.
5. Press **Save**. The result joins the marker's history.

If **Save** stays grey, the date or the value is empty. That is the one thing to check.

The unit and range start from your last result for that marker, or from the built-in default. Labs differ, so use the range printed on your report: it is saved with that result.

Each result keeps its own unit and range, and is judged against the range it came with. Units are never converted, so a result in another unit is listed but not drawn on the chart.

## Adding a panel

Use **Add lab panel** to enter a collection date, optional lab/source and notes, then several marker rows. Each row keeps its own saved value text, unit and reference interval. Review the rows and save the panel together; a failed save leaves no partial panel. This does not turn existing standalone results into a panel.

Panel history lists explicit manual and imported panels with their recorded dates, source, notes and results. Deleting one panel removes its linked results atomically. **Delete imported results** remains restricted to imported panels and preserves manual panels and standalone results. Marker history remains available for results from every source.

## Comparing recent panels

The **Latest three panels** section in Lab results is a read-only marker-by-panel table, newest first. Explicit manual and imported panels are included. Standalone manual/FHIR-labelled results are not grouped into invented date panels. Reports use their recorded collection date; an absent date remains unknown, and a differing result date is shown with that cell. Missing results show a dash. Each result keeps its recorded unit, range and qualifiers; a displayed threshold such as `<` or `>` is not an exact measurement. The comparison does not convert incompatible units or add a date/filter workflow. Existing marker identities and assay distinctions remain separate. Movement toward the reference range is indicated only for comparable exact results; incompatible units, qualified values or invalid ranges do not produce a numerical trend claim. The direction compares distance outside the newest available reference interval with the immediately preceding displayed report. Existing marker charts and result editing remain available.

Saved qualified or categorical result text stays visible in the latest marker and history as well as the report comparison. A threshold or category is not treated as an exact number for range badges or plotted chart points.

## Import a report

**Import data** opens a menu: **From a report (PDF / image)** takes a PDF, a photo or a screenshot, and **From C-CDA (XML / zip)** takes a clinical document. A file may be up to 14 MB and a photo up to 6 MB. Your active AI provider reads it and returns the rows for review.

- Each row is matched to a built-in marker, one of yours, or a new one.
- Check or correct each value, and untick the rows you do not want.
- Two results for the same marker in one report are blocked.
- A unit that differs from earlier results shows a warning.

Nothing is saved until you confirm, and the report file itself is not kept. A report saves in one step: if it fails, none of it is stored. If the connection drops while saving, the review locks and **Save** again sends the same report, which is stored once. Opening or scanning the report again starts a new import, so check the list before you import it twice. AI import needs a provider in **Settings → AI Service**.

A C-CDA record works the same way: the extracted labs are previewed, matched to the built-in markers and imported with their own dates and ranges.

**More actions** holds **Delete imported results**, which removes a whole import at once, and any of your markers it leaves empty. Results you typed are kept.

## Delete

Delete one result from a marker's history, or press **Delete marker and all results** to remove a built-in marker's whole history, or your own marker with its results.

## Marker explanations

Accessible marker explanations cover the web Lab results surfaces. Hover, focus or tap the help control to learn what a built-in test measures. Descriptions use verified primary medical/laboratory sources; they do not interpret your result or add diagnoses, reference ranges or treatment advice. Custom or unrecognised markers have an honest fallback rather than a guessed definition.

## Privacy

Lab results belong to your account and follow the same sharing rules as check-in data. See [Family & Friends Sharing](/features/family-friends-sharing).

## Turning it off

**Settings → Features** hides the tab, the Add menu entry, the Library row and the Dashboard card. Your results stay and come back when you turn it on again.

Next step: [Reports](/features/reports) to carry on from here.
