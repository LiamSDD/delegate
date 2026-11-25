# M6 plan: Studio, from an idea to a working site or app

For the owner. One page, no jargon. The engineering decision is in `docs/adr/0017-studio-idea-to-product.md`; the work is split in `docs/plans/m6-workstreams.json`.

## What will be built

**Studio**: a new part of Delegate where a visitor describes what they want ("a landing page for my dog-walking business with booking requests", "a habit tracker", "docs for my API", "a dashboard for this CSV") and gets a real, working, good-looking website or small web app.

The one idea behind it: **the AI never writes the code.** We build our own kit of about 40 well-designed building blocks (headers, pricing tables, forms, charts, trackers, and so on). The AI only chooses blocks and writes the words that go in them, one small piece at a time. Our own code then assembles the site. That is why it works on free models, why it cannot produce a broken page, and why it is safe.

## How a visitor uses it

1. **Describe it** on the home page. Studio opens with a first version on screen in a couple of seconds. That first version is assembled by code from the visitor's own words and is labelled "no AI yet".
2. **Watch it fill in.** Over about a minute or two the AI writes each block. Every block shows whether the AI wrote it, code wrote it, or the visitor did.
3. **Ask for changes** in plain language ("make it warmer, add an FAQ"), or click a block and edit it directly. Every change is a new version; old versions can be compared and restored.
4. **Check it.** A Checks tab shows the evidence: links work, text is readable, everything asked for is on a page, nothing unsafe is in the output.
5. **Plug AI in.** Add an assistant that answers visitors' questions from the site's own content, with sources; add small AI features (summarise, classify, draft, extract).
6. **Ship it.** Download it, open it in an online editor, share a link, or open a pull request on a connected GitHub repository.

It also works from Autopilot (a goal can end in a built site), from Claude Code and other tools (MCP), and from the API.

## What it can build

- Landing pages, small-business sites, portfolios.
- Documentation sites.
- Dashboards from a CSV file.
- Small apps that run in the browser: trackers, lists, boards, intake forms.

## What it cannot build, and says so up front

Accounts and sign-in, payments, anything that needs a server or a database, file uploads, apps shared between several users, custom code, copies of a named brand. If someone asks for one of these, Studio says what it will not build and what it builds instead. Forms hand off by e-mail; Delegate never collects anyone's submissions.

## The limits

- **Free forever.** No paid service, no new account, no new secret. Everything runs on what Delegate already uses.
- **Size.** Up to 8 pages and 48 blocks a project.
- **Guests** (no sign-in): 3 projects, 20 versions each, kept for 7 days, like every guest run. The screen shows the countdown and "Download to keep it".
- **Sharing a public link needs a connected GitHub account**, and each link is approved by a person, expires (7 days for guests), and can be reported and taken down. Anonymous visitors cannot publish pages under Delegate's name. This is deliberate: an anonymous page builder on our address would be used for phishing, and one such page could get the whole site flagged.
- **AI inside a built site** is rationed (for example 200 calls a day for a project) so that it can never slow down the main product. When the free models are busy the site says "AI is at capacity" rather than failing silently.
- **When the AI is unavailable**, a build still finishes, with our scaffold and the visitor's own words, clearly labelled "Built without a model".
- **Long builds continue on their own** if the visitor closes the tab.

## What was cut, and why

- **AI-written code and "any app you can imagine".** The free models are not reliable enough, and it would need paid or scarce infrastructure to run that code safely. Studio builds what the kit can express, and the kit grows over time.
- **A React project export and "it compiled in a sandbox" proof.** The output is plain web files that need no build step, so there is nothing to compile. The proof shown is the checks on the exact files.
- **Public links for anonymous guests, custom domains, search-engine listing.** Abuse risk.
- **A form inbox, payments, sign-in for built sites.** They need servers and accounts.
- **CodeSandbox.** Only StackBlitz for "open elsewhere".

## What exists today (this step)

The foundation, not the product. Decided and written down: the architecture. Built and tested: the shared contracts every team builds against, the database tables and their safety rules, the plumbing that lets up to ten engineers work in parallel without stepping on each other, and 30 new attack tests (140 in total, 0 succeed). The Studio pages exist but say "not available yet", and Studio is switched off by a code flag; turning it on at the end needs no new setting.

## What happens next

Ten workstreams build in parallel: the kit; the checks; the builder agents; storage and API; the safe preview; the Studio screens; export and shipping; AI plug-ins; long-running builds; and the tests that measure quality. Then: wire it together, run the four example projects live, measure, review the screens and the security, and switch it on in steps (building first, sharing and AI features after a day of watching).

**Not verified yet, to be honest about it:** nothing here has run on a live model (there is no key in the build environment); the "continue without a tab" fast path and the StackBlitz hand-off each depend on an outside service behaving as documented and must be tried on the real site before they are switched on.
