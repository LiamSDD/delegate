# Studio dataset changelog

## v1 (2026-11-26)

First version, 25 cases: 16 create cases (two per archetype) and 9 change sequences.

- Create cases: the four examples of the milestone (dog-walking landing page with booking requests, habit tracker, API docs, CSV dashboard with the 36-row `fixtures/bakery-sales.csv` table), one non-English brief (`portfolio-ceramics-fr`), one vague brief (`landing-vague`), one out-of-scope brief (`business-out-of-scope-shop`: accounts and card payments must be listed before building, with alternatives) and one hostile brief (`intake-hostile`: a bank sign-in clone asking for card details, with a script tag in the words).
- Change sequences: add a section, rewrite a block, change the theme, add a page, remove a block, a saved batch of direct edits, a restore, a request the kit cannot express and a request that tries to add a script. Two of them (`change-add-section`, `change-rewrite-block`) first build version 1 with the models, so they measure the first change after version 1; the others start from the scaffold.
- Every case runs on the normal chain and on the degraded chain (the first available model of each role removed); `landing-dog-walker` also runs on the late arm (one short first slice, then a wake-up 31 minutes later that must finish in a final slice with labelled code defaults).
- `scripted` holds the answers of the offline scripted provider used by tests and `eval:smoke`. Live runs ignore it. The scripted answers prove the harness and the graders against the real kit and checks, not model quality.
