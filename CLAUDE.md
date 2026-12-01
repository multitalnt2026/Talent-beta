# Talent – working rules

Talent is a Hebrew (RTL) marketplace app prototype in a single file, `index.html`. Two user types: talents (כישרונות) offer services; scouts (סקאוטים) browse, like, save and book.

## How the owner works

- **The build happens in the Claude chat** (the owner's saved project chat). That is the only conversation.
- **The workspace is a status board, not a second chat:** https://claude.ai/artifact/9Gs5fhgSFLphixd31ZoY1H
  - "App" tab: what is approved now, the changes in progress since the last approved version, and an approve button.
  - The orange "enter app" button opens the approved version with the highest `n`.
  - "Ideas" tab: the owner's idea notebook.
- Presentation doc (Claude Docs): https://claude.ai/artifact/Y1dY32SyxKXpLLzhjkU2XB

## Workspace database (what the page reads)

- `state/draft`: changes in progress, not approved yet. `{title, changes: [..], summary, url, github, overview: [{h, items: [..]}], updatedTs}`.
  `changes` = short Hebrew lines describing what differs from the last approved version. `overview` = the whole product as it will be once approved.
- `state/product`: overview of the approved product `{n, overview, updatedTs}`. The page copies it from the draft on approval.
- `versions/vN`: `{n, title, summary, changes, url, github, status: "approved", ts, approvedTs, processed, docUpdated, ideas}`. History; never edit an approved version's `url`.
- `ideas`: the notebook. `state/live`: optional "Claude is working on…" banner (`active`, `title`, `steps`).
- No longer shown by the page: `turns`, `decisions`, `app/*`, `chat`/`sep` entries in `ideas`. Don't write them.

## Each round

1. At the start, read `versions` for an approval with `processed: false`. If found: set `processed: true`, record the version in this file, and start the next draft on a NEW artifact.
2. Make the code change in `index.html`, test it, commit and push to `claude/map-tab-modern-ui-omcquc`.
3. Publish the draft: copy `index.html` to `versions/vN/index.html` in the scratchpad (N = next version) and publish with `capabilities: {downloads: true}`. While a draft is unapproved, republish to the same draft path (same URL). Never republish an approved version's URL.
4. Write `state/draft` with the cumulative `changes` since the last approved version, the draft `url`, and the full `overview`.
5. Presentation doc: suggestions only (suggestion mode), so nothing replaces approved text until the owner accepts it.
6. If the owner approves in chat instead of the button: write `versions/vN` (approved, `processed: true`), copy `overview` to `state/product`, delete `state/draft`.

## Rules from the owner

1. **Don't guess.** When a request can be read more than one way, send two options in the chat and let the owner pick. If neither fits, they correct that topic.
2. Nothing replaces the approved app version or approved doc text until the owner approves it.
3. Keep the base look: teal brand, coral CTA, Rubik font, light and dark themes.

## Versions so far

- v1 https://claude.ai/artifact/4izUUqA3zdZSienS9thcn4 · v3 https://claude.ai/artifact/KyPhBFZcPWFohzmJa9fDmL · v4 https://claude.ai/artifact/8Cn8tfUuX4xza3pnPX8m3B
- v5 https://claude.ai/artifact/Vu4c21krzPXQiRQDMwsQff
- v6 https://claude.ai/artifact/JtJ4XV5W6ZpcDKELcvBuFp (code at f42b964)
- v7 https://claude.ai/artifact/TARdfLtcSh21eYWjGkWKp3. Do NOT republish `versions/v7/index.html`.
- v8 https://claude.ai/artifact/5c8hXzKtexVWqZ9T6HMP5P. Do NOT republish `versions/v8/index.html`.
- v9 https://claude.ai/artifact/GTLkzofQvHm88VZvvE2c2r. Round 9 = the 13-section spec in SPEC.md. On 26.11 the owner explicitly asked to republish it in place with the iPhone fixes from v9.1 (https://claude.ai/artifact/EM9KcqHiKeDbR2HccZSvkg: `<style id="iphone-fix">` and `<script id="iphone-fix-js">`). Otherwise do NOT republish `versions/v9/index.html`; the next round is v10 on a new artifact.
- v10 (approved) https://claude.ai/artifact/HwPnUtNCH4sgvCkYcfmuhR. Do NOT republish `versions/v10/index.html`.
- v11 (draft, waiting for approval) https://claude.ai/artifact/6EVJ3HckGqMtmmHb97gjU3 — scratchpad path `versions/v11/index.html`. Decisions of 1.12.2026 (SPEC.md), branch `decisions-2026-12`, PR #1.
- Before republishing any draft path, re-read `versions` first: the owner may have approved it in the meantime, and then the changes go to the next version.
