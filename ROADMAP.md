# Miriam Roadmap

Internal notes on features to explore in later iterations. Not user-facing.

## Irregular cycles (future feature)

**Status:** Removed from the app (Dec 2026). The onboarding and Me tab used to have a
"My cycle is irregular" checkbox promising "wider prediction windows", but the flag was
never read, so it did nothing. It was removed rather than leave a promise the app didn't keep.

Old profiles may still contain `profile.isIrregular`; it is ignored.

**Things to explore before rebuilding it:**

- **Learn from history first.** Once users can log each new period, use the spread of
  past cycle lengths (not a checkbox) to decide whether a cycle is irregular. A common
  clinical definition is cycle lengths varying by more than 7–9 days.
- **Show ranges, not a single day.** For variable cycles, show the predicted next period
  and ovulation as a window (e.g. "likely between day 18 and day 24") and lower the
  confidence of the phase shown on the Today tab.
- **Lean on symptoms.** With irregular cycles, what the user notices (energy, cervical
  fluid, temperature) is more useful than a calendar estimate. Consider letting users
  say "I think I've ovulated" or "my period started" to re-anchor the phases.
- **Signpost medical help.** Persistently irregular cycles (shorter than 21 or longer than
  35 days, or very unpredictable) can point to conditions like PCOS or thyroid problems.
  The feature should suggest speaking to a doctor, not just widen the windows.
- **Copy:** don't promise prediction accuracy the app can't deliver.
