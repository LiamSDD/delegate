# @delegate/public-sites

The separate public origin for guests' 72-hour Studio pages (ADR 0017 amendment A3, ADR 0026). It is deployed as a second, free Vercel project from this repository and is never served from Delegate's own domain.

| Path | What it serves |
|---|---|
| `/` | What this origin is, in four sentences |
| `/p/<slug>` | The shell: the user-generated banner, the expiry and the report button, outside a sandboxed frame. No JavaScript. |
| `/api/studio/content/<slug>/…` | The kit's recompiled files, only into that frame (`Sec-Fetch-Dest`), under the Studio isolation headers plus `noindex` |
| `/r/<slug>` | `POST` from the report form; same-origin only; one reporter per normalised address |
| `/robots.txt` | `Disallow: /` |

There is no session, no cookie and no Delegate interface or API here. The only configuration is `PUBLIC_READER_DATABASE_URL`, the connection string of a login role that is a member of `delegate_public_reader`, which may execute `resolve_public_link(text)` and `report_public_link(text, text, text, text)` and nothing else. The app refuses to serve if that role can read a table.

Until the owner creates the project and the role, Delegate's `STUDIO_PUBLIC_ORIGIN` stays unset and the option says it is off. The one-time steps are in ADR 0026.

```bash
pnpm --filter @delegate/public-sites dev    # http://localhost:3100
pnpm --filter @delegate/public-sites test
```
