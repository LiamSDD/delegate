# @delegate/public-sites

The separate public origin for 72-hour Studio pages and embeds (ADR 0017 amendment A3, ADR 0026, ADR 0029). Delegate's web app serves these handlers on a second `*.vercel.app` domain of its own Vercel project (ADR 0026, amendment of 2026-11-29); this app can still be deployed on its own. Neither is ever served from Delegate's own domain.

| Path | What it serves |
|---|---|
| `/` | What this origin is, in four sentences |
| `/p/<slug>` | The shell: the user-generated banner, the expiry and the report button, outside a sandboxed frame. No JavaScript. |
| `/api/studio/content/<slug>/…` | The kit's recompiled files, only into that frame (`Sec-Fetch-Dest`), under the Studio isolation headers plus `noindex` |
| `/r/<slug>` | `POST` from the report form; same-origin only; one reporter per normalised address |
| `/embed.js` | The embed loader (ADR 0029): reads `data-embed`, checks the page's origin against the embed's list and frames it, resizing only on a typed message from its own frame |
| `/e/<embedId>/meta.json` | `{ kind, src, origins }` for an active embed, readable from any site, cached for at most 60 s; no content |
| `/e/<embedId>/…` | The approved snapshot of an active static embed, only into a frame on its listed origins (`frame-ancestors`), under the Studio isolation headers |
| `/robots.txt` | `Disallow: /` |

There is no session, no cookie and no Delegate interface or API here. Every query runs as `delegate_public_reader`, which may execute `resolve_public_link(text)`, `report_public_link(text, text, text, text)`, `resolve_studio_embed(uuid)` and `read_studio_embed_file(uuid, text)` and nothing else: either over `PUBLIC_READER_DATABASE_URL`, a login role that is a member of it, or over Delegate's `DATABASE_URL` after `set local role delegate_public_reader` in the same transaction (migration `0032_public_reader_login`). The handlers refuse to serve if the role can read a table.

```bash
pnpm --filter @delegate/public-sites dev    # http://localhost:3100
pnpm --filter @delegate/public-sites test
```
