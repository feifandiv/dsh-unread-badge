# Changelog

## 0.4.2 (2026-12-31)

- Show Host-confirmed tasks from other clients of the same Host in the sidebar and floating panel, including completions already unread when the desktop connects. No local visit required for workspace sessions. See [issue #2](https://github.com/feifandiv/dsh-unread-badge/issues/2).
- Separate **All unread** from **History on this device**. Keep local history and synthetic completions local, preserve the Dock and workspace dot gates, and avoid replaying unknown remnants or mistaking a failed turn for a successful finish.
- Refresh titles, pending reasons, membership and unread counts independently of visible row IDs. Cross-device behavior depends on shared DSH status, not a mobile-specific integration.

## 0.4.1 (2026-12-31)

- Added localized display metadata and icon exports.

## 0.4.0 (2026-12-24)

- Scheduled / automatic completions can cross the visit gate only through fresh Host evidence: after the reading stream is ready, an unvisited Session must first be observed with `completionUnread=false`, then become idle, non-pending and non-failed with `completionUnread=true`. The first baseline after startup or reading-stream reconnection is observation-only, so historical unread rows and AI Hub status/timestamp changes do not create phantom completions. There is deliberately no scheduler `origin` whitelist: DSH 0.3.0-rc.5 defines only `subagent | side | rewind`
- Existing automatic completions present before a renderer reload are not replayed by this narrow exception; a Host restart also resets DSH's in-memory reading records. Unvisited running, pending and failed Sessions stay hidden
- The Dock badge now counts every Session with any `pendingInteraction != null`, an unread completion, or a failure exactly once. Question, approval, plan-review and custom kinds all count; task-group kind mapping is unchanged, and Workspace `unread` still means completion-unread only
- Session-status read/subscribe failures now produce one `console.warn` per failure episode, expose `statusError`, and show a localized warning in Settings and the task panel. Reads and subscriptions retry automatically and the warning clears after recovery; rejected Dock writes keep their existing retry behavior
- Expanded offline regressions for fast and running scheduled completions, historical/reconnect baselines, pending/failure boundaries, restart behavior, every pending kind, per-session de-duplication, Workspace semantics, warning throttling and recovery. Verified against DSH 0.3.0-rc.5 source, where Host reading records change on live `turn/end` and earlier history starts read

## 0.3.2 (2026-12-22)

- Fixed DSH 0.2.2-rc.2+ integration: load `@deepseek-ai/dsh-client-ui-session-status` in the Client manifest and inject `uiSession.sessionStatus`; restores Host-backed completion unread and all pending-interaction kinds, so the Dock number and the top-priority **Blocked** group work again on 0.3.0-rc.4
- Phantom completion defence: every panel state, Dock unread and Workspace aggregate now requires a real recent/main-view visit; never-visited running, unread, pending or failed sessions do not surface by themselves
- "Just finished" now requires observed running plus Host completion evidence, or a genuinely watched run with prompt/observation evidence; `updatedAt` is parsed as rc.4's numeric `lastPromptAt` timestamp but is not sufficient on its own outside the main view. Legacy finished records are not migrated (`dsh-unread-badge:finished:v2`)
- Dock badge writes handle Electron's asynchronous Promise failures, retry on a later recompute and expose `badgeError` in the debug state; both badge APIs are checked during capability detection
- Tests cover the two-level status-service injection, never-visited unread/running/error/pending, baseline replay, AI Hub status and timestamp changes, real completion, the existing watched-finish behaviour, and Dock retry after rejection

## 0.3.1 (2026-12-14)

- Done group: a session that just finished now enters **Done** even when the host has already cleared `completionUnread` (the session shown in the main view). The plugin keeps its own "just finished" record in `localStorage` (`dsh-unread-badge:finished`) and clears it on the next visit, a new run, an error, or removal/archiving; it only feeds the Done group, not the Dock badge
- History: raised the limit from 3 to 6 sessions
- History: opening an entry jumps to the session **and removes that entry** from history, instead of leaving it behind
- History: the per-entry remove `×` is always visible, no longer revealed on hover
- Tests: offline smoke now covers "finish → Done → open → History", "finished while viewing", the 6-entry cap and click-to-remove; docs, version and package description updated

## 0.3.0 (2026-11-18)

- Sidebar task overview in `sidebar.footer.action`: blocked / failed / running / done groups, relative times, click-through to the session, 30 rows per group (this is the 0.2.0 work, folded in — it was never published)
- Floating handle in `shell.overlay` while the sidebar is collapsed: opens the same task panel, drags up and down, position persisted
- History: the last three sessions you actually visited (tracked through `retainedBy.mainView`), persisted in `localStorage`, de-duplicated against the live groups, per-entry hide and clear-all
- Settings: two new switches (floating handle, history)
- Subagent and archived sessions are excluded from counts, dots and history
- Docs: English and Chinese README, CHANGELOG, CONTRIBUTING, RELEASING

## 0.1.1 (2026-11-13)

- Point the bundle row and docs at the `@fanfan4589` package name
- Add npm and license badges

## 0.1.0 (2026-11-13)

- First public release: Dock number badge (finished-unread + failed) and a coloured dot on every Workspace row
- Settings switches for the Dock badge, workspace dots, and running-only dots
