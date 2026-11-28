# M6 plan: Studio, from an idea to a working site or app

For the owner. One page, no jargon. The engineering decision is in `docs/adr/0017-studio-idea-to-product.md`; the work is split in `docs/plans/m6-workstreams.json`.

## What will be built

**Studio**: a new part of Delegate where a visitor describes what they want ("a landing page for my dog-walking business with booking requests", "a habit tracker", "docs for my API", "a dashboard for this CSV") and gets a real, working, good-looking website or small web app.

The one idea behind it: **the AI never writes the code.** We build our own kit of about 40 well-designed building blocks (headers, pricing tables, forms, charts, trackers, and so on). The AI only chooses blocks and writes the words that go in them, one small piece at a time. Our own code then assembles the site. That is why it works on free models, why it cannot produce a broken page, and why it is safe.

## How a visitor uses it

1. **Describe it** on the home page. Studio opens with a first version on screen in a couple of seconds. That first version is assembled by code from the visitor's own words and is labelled "no AI yet".
2. **Watch it fill in.** Over about a minute or two the AI writes each block. Every block shows whether the AI wrote it, code wrote it, or the visitor did.
3. **Ask for changes** in plain language ("make it warmer, add an FAQ"), or click a block and edit it directly. Every saved change is a new version; old versions can be compared and restored, and a project can be branched into a new one.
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
- **Size.** Up to 8 pages and 48 blocks a project (the first build makes at most 24; the rest are added by asking). A CSV can have up to 2,000 rows.
- **Guests** (no sign-in): 3 projects, 20 versions each, kept for 7 days, like every guest run. The screen shows the countdown and "Download to keep it". When a project reaches 20 versions it says so and offers to branch into a new project. If Studio's shared storage is nearly full, guests see "Studio storage is full today" instead of a broken page.
- **Sharing a public link needs a connected GitHub account**, and each link is approved by its author, expires (7 days for guests), and can be reported and taken down. The approval is the author confirming what goes public; it is not a safety review by us. If we take a page down, that GitHub account cannot publish again and its other links go down with it. A link taken down by mistake can be restored by the operator. At most 3 live links per account. Anonymous visitors cannot publish pages under Delegate's name. This is deliberate: an anonymous page builder on our address would be used for phishing, and one such page could get the whole site flagged.
- **AI inside a built site** is rationed (for example 200 calls a day for a project) so that it can never slow down the main product. When the free models are busy the site says "AI is at capacity" rather than failing silently.
- **When the AI is unavailable**, a build still finishes, with our scaffold and the visitor's own words, clearly labelled "Built without a model".
- **A build always finishes.** While the page is open it keeps building. If the visitor leaves, the project is still there with its first version, and it picks up as soon as they come back. If they never come back, our code finishes it within a day, using the scaffold for whatever the AI had not written yet, and labels it. Continuing in the background within seconds needs a Vercel feature that is still in beta; it is built switched off and turned on only after it has been tried on the real site.

## What was cut, and why

- **AI-written code and "any app you can imagine".** The free models are not reliable enough, and it would need paid or scarce infrastructure to run that code safely. Studio builds what the kit can express, and the kit grows over time. *Put back by the owner; see the amendment below.*
- **A React project export and "it compiled in a sandbox" proof.** The output is plain web files that need no build step, so there is nothing to compile. The proof shown is the checks on the exact files.
- **Public links for anonymous guests, custom domains, search-engine listing.** Abuse risk. *Public links for guests were put back by the owner, on a separate address only; custom domains and search listing stay cut.*
- **A form inbox, payments, sign-in for built sites.** They need servers and accounts. *Payments and sign-in were put back for the code tier, running in the visitor's own accounts; a hosted form inbox stays cut.*
- **CodeSandbox.** Only StackBlitz for "open elsewhere".

## Added back by the owner (amendment)

The owner decided to put three of the cuts back. They are built beside the kit, labelled clearly, and switched on last, one at a time. Three more workstreams build them in parallel with the other ten.

- **AI-written code ("any app"), marked Experimental.** The AI writes a real project, one small file at a time, starting from one of our vetted templates (a React site or a Next.js app) whose list of libraries is fixed: the AI cannot add a library or anything that runs on install. The project is installed, checked, built and tested inside Vercel's isolated sandbox, never on our own servers, and the AI fixes what the compiler and the tests complain about, up to three rounds. The free sandbox allowance is about 5 hours of computer time a month, shared with Ship-a-PR, so it is rationed: connected workspaces get about 20 minutes a month, guests one build a day (and guests pause for the month once half of Studio's share is used). When the allowance is used or the build fails, the visitor gets the normal kit version and is told why.
- **Full apps with sign-in, payments and a database.** A Next.js template already has sign-in, a database with migrations, API routes and Stripe payments in test mode. In the preview everything is fake: made-up users, a throwaway database inside the sandbox, a pretend checkout. Delegate never sees anyone's keys or their customers' data. Going live means a pull request in the visitor's own GitHub repository and a "Deploy to Vercel" button into their own free accounts, with the list of settings they need to fill in; we check that list against the code.
- **Public links for guests.** A guest can publish a page built with the kit for 72 hours, but only on a separate web address (a second free Vercel project that you create and name in the optional setting STUDIO_PUBLIC_ORIGIN), never on Delegate's own address. Without that setting the option stays off and says so. Before publishing, an automatic safety scan blocks password and card fields, forms that send data elsewhere, outside scripts and brand look-alikes. Every page carries a "user-generated, made with Delegate" banner, is hidden from search engines, is limited per guest and per address, and goes down after three visitors report it, or when we take it down. AI-written code and full apps are never hosted publicly for guests.

## What exists today (this step)

The foundation, not the product. Decided and written down: the architecture. Built and tested: the shared contracts every team builds against, the database tables and their safety rules, the plumbing that lets up to ten engineers work in parallel without stepping on each other, and 41 new attack tests (396 in total with the webhook and tenant tests from main and the workstreams' own tests merged, 165 at the foundation; 0 succeed), plus a table of attacks against the database rules themselves. The Studio pages exist but say "not available yet", and Studio is switched off by a code flag; turning it on at the end needs no new setting.

The foundation was then reviewed by three independent reviewers (security, feasibility, how the work is split). They found 36 problems, four of them blocking. All were fixed before the teams start, and five proposed fixes were rejected for a stated reason; the list is at the end of the ADR. The main changes: a taken-down publisher is now stopped, not just one page; one visitor can no longer switch AI off for every built site or fill the database; a project created from a description now really works against the database; the CSV dashboard has a complete path from upload to chart; and "continues without a tab" was replaced by the honest version above.

## What happens next

First the lead merges this foundation with the four other foundations of the milestone, so that everyone starts from one base. Then ten workstreams build in parallel (and three more workstreams for the amendment: the code tier, full-stack apps and public links): the kit; the checks; the builder agents; storage and API; the safe preview; the Studio screens; export and shipping; AI plug-ins; long-running builds; and the tests that measure quality. Then: wire it together, run the four example projects live, measure, review the screens and the security, and switch it on in steps (building first, sharing and AI features after a day of watching).

**Not verified yet, to be honest about it:** nothing here has run on a live model (there is no key in the build environment); the background fast path and the StackBlitz hand-off each depend on an outside service behaving as documented and must be tried on the real site before they are switched on; the isolation of previews has been tested as rules in code, not yet in real browsers (that is the preview team's first deliverable); and the database changes have run on the test database, not on Neon.
