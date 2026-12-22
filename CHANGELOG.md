# Changelog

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
