# Contributing

Issues and pull requests are welcome at <https://github.com/feifandiv/dsh-unread-badge>.

Ground rules for this codebase:

- **Stay renderer-side.** No Host route, no disk writes, no new data source. Every fact comes from `uiSession.sessionStatus` (including `readingReady`), `sessions.list`, `uiWorkspace.workspaces.list` and the `api-session/error` event. Local state is limited to preferences, recent visits, the floating position and evidence-backed completion supplements in `localStorage`.
- **Inject the status service at both levels.** Client code that reads `ctx.uiSession.sessionStatus` needs `uiSession.sessionStatus` in Cordis `inject` and `@deepseek-ai/dsh-client-ui-session-status` in `dsh.client.inject`.
- **Stay on the seams.** Only take the official seats: `sidebar.footer.action`, `settings.general.item` and `shell.overlay`. Do not replace layout, fork built-in plugins, or touch another plugin's data.
- **No Harness package imports** from plugin code. React comes from the client module table; everything else is plain DOM and `localStorage`.
- Style with `--dsw-alias-*` theme tokens and keep the two locale dictionaries (zh/en) in sync — every visible string goes through the locale service.
- **DOM patches must degrade silently.** The workspace dot and the sidebar-shape detection are best-effort; a changed selector may make a decoration disappear, but it must never throw or block a native feature.
- **Preserve the anti-phantom gates.** Shared panel rows require Host list membership and authoritative status; do not manufacture local visits. Keep the Dock and workspace visit gates separate. Their automatic-completion exception requires a post-`readingReady` Host `completionUnread=false → true` transition while idle, non-pending and non-failed; startup/reconnect baselines and `updatedAt` alone are not fresh alerts.
- **Keep Dock and Workspace semantics distinct.** Dock counts each pending/unread/failed Session once, for any pending kind. Workspace `unread` counts only completion-unread, and pending-kind task grouping stays unchanged.
- **Status failures are visible health, not empty state.** A session-status read or subscribe failure must set `statusError`, warn at most once per failure episode, appear in Settings and the task panel, retry, and clear after recovery. Keep Dock Promise retries intact.
- Keep local history at six entries and overview groups at thirty. Filter All unread before truncating the overview.
- Run `node --check client.js` and `node --test test/smoke.mjs` before submitting; keep the smoke test green and extend it for new behaviour.
