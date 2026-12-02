# SummitDesk MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (default for Antigravity orchestrator mode) or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the desktop-only **SummitDesk** Obsidian plugin (slimmed and rebranded from `carrot-home 2.2.3`) delivering a Feishu daily execution workspace (Calendar + Tasks with local isolated credentials) and a Obsidian Wiki/LLM-contract-driven Department Dashboard.

**Architecture:** Preserve the verified `src/home-base.js` multi-dashboard/grid core with minimal literal rebranding (`Dt = "summit-desk-view"`), remove sample seeding / top-area / TaskNotes / unrelated cards, and append modular SummitDesk JS subsystems concatenated by `scripts/build-runtime.cjs` into `main.js`. Pure logic cores (`feishu-credentials`, `feishu-auth`, `feishu-api`, `feishu-tasks-core`, `wiki-contract-core`) are decoupled from Obsidian UI views for fast Node `node:test` TDD, then verified end-to-end in `jsdom`.

**Tech Stack:** Node.js 22+, Obsidian Plugin API (>=1.12.2, `isDesktopOnly: true`), CommonJS module concatenation (`scripts/build-runtime.cjs`), `node:test` + `jsdom` + `moment`, Feishu Open Platform REST APIs (Authen v2, Calendar v4, Task v2).

**Spec:** `docs/superpowers/specs/2026-12-02-summitdesk-mvp-design.md`

---

## Global Constraints

- `manifest.json` MUST set `id: "summit-desk"`, `name: "SummitDesk"`, `version: "0.1.0"`, `minAppVersion: "1.12.2"`, `isDesktopOnly: true`; `LICENSE` and `NOTICE.md` MUST preserve `ondreu/Hearth` (`Copyright (c) 2026 ondreu`) and `carrot-tree/carrot-home` MIT attribution.
- First run MUST NOT create any sample Markdown notes or `share-install.json` in the Vault; `defaults.json` defines the default daily workbench (`clock`, `feishu-calendar`, `bookmarks`, `recent`, `feishu-tasks`).
- Feishu credentials (`appId`, `appSecret`, `userAccessToken`, `refreshToken`, `expiresAt`, `refreshExpiresAt`, `user`) MUST ONLY live in `~/.config/summitdesk/credentials.json` (`0o700` dir, `0o600` file) and MUST NEVER be written to `.obsidian/plugins/summit-desk/data.json` or backup JSONs.
- Feishu calendar/task data MUST stay in memory (never written to Vault Markdown); refresh ONLY on workspace open/focus (60s throttle) or explicit manual refresh — NO background `setInterval` polling.
- Feishu write timeouts/unknown states MUST raise `UNCERTAIN_WRITE` and NEVER silently retry; task creation MUST send UUID `client_token`.
- Timestamps: Calendar v4 uses **seconds** strings; Task v2 `due.timestamp` and `completed_at` use **milliseconds** strings.
- `CardDefinition.renderEditor(containerEl, editorModal)` takes container first and editor modal second.
- All UI styles for new components MUST be scoped under `.sd-*` classes and respect Obsidian CSS theme variables.

## Review Focus

1. **Concurrent `refresh_token` rotation race**: Two Feishu cards (`feishu-calendar` and `feishu-tasks`) loading simultaneously when the token is near expiry MUST share one single-flight refresh Promise so the one-time `refresh_token` is never consumed twice (pinned in Task 3 tests).
2. **`UNCERTAIN_WRITE` timeout handling**: A 15s timeout or 502/504 response on `createTask` / `updateTask` MUST throw `FeishuUncertainWriteError` (`code: "UNCERTAIN_WRITE"`) with zero automatic retries and preserve the caller's `client_token` (pinned in Task 4 tests).
3. **Credential zero-leak across OneDrive & backups**: Calling `plugin.saveData()` or `backup-reliability.js` export with accidentally attached `appSecret` / `userAccessToken` / `refreshToken` MUST strip those keys recursively before disk write (pinned in Task 2 tests).
4. **Timestamp unit & all-day boundary**: Task v2 millisecond strings (`"1764691199000"`) vs Calendar v4 second strings (`"1764648000"`), plus `is_all_day: true` tasks/events near local midnight MUST classify into the exact local `YYYY-MM-DD` bucket without off-by-one UTC shift (pinned in Task 4 & Task 5 tests).
5. **Malformed frontmatter & exclusion safety**: Department scanning MUST skip `_收件箱/`, `_wiki/`, `.obsidian/`, and `review_status: draft`, handle missing/non-string frontmatter fields without throwing, and locate renamed `type: project_overview` files (pinned in Task 7 tests).

---

## File Structure Map

| File | Responsibility |
| --- | --- |
| `manifest.json`, `versions.json`, `package.json`, `LICENSE`, `NOTICE.md` | Root plugin metadata, npm scripts, MIT attribution |
| `resources/defaults.json` | Slimmed SummitDesk default daily workbench layout |
| `scripts/build-runtime.cjs`, `scripts/verify-release.cjs`, `scripts/install-to-vault.cjs` | Runtime concatenation (`main.js`), release verification, Vault deployment |
| `src/summit-brand-and-slim.js` | Rebranding, SVG icon, card whitelist/picker pruning, no-sample first run |
| `src/feishu-credentials.js` | `~/.config/summitdesk/credentials.json` (`0600`) store + `saveData` leak guard |
| `src/feishu-auth.js` | `127.0.0.1` OAuth callback server, manual code fallback, single-flight token refresh |
| `src/feishu-api.js` | `requestUrl` Feishu Calendar v4 & Task v2 client + `UNCERTAIN_WRITE` boundary |
| `src/feishu-tasks-core.js` | Pure task normalization, quick focus, dual kanban (urgency / section) & agenda |
| `src/feishu-calendar-card.js`, `src/feishu-tasks-card.js` | Feishu Calendar & Feishu Tasks cards + 60s focus refresh |
| `src/wiki-contract-core.js` | Vault contract scanner, sorting, recent-note filtering, `CONVENTIONS.md`/`CLAUDE.md` templates |
| `src/wiki-scaffold.js` | 4 scaffolding commands & modals (init contract, new dept/project/knowledge note) |
| `src/dept-projects-card.js`, `src/dept-recent-card.js` | Department Projects (quick-edit `processFrontMatter`, sub-notes) & Recent cards |
| `src/summit-settings.js` | `gs.prototype` routes for `feishu` (local creds + OAuth) and `wiki` (contract + scaffold) |
| `styles.css` | Slimmed styles + `.sd-*` scoped styles |

---

### Task 1: Root Migration, Deep Slimming, Brand Layer & Build/Install Scripts

**Files:**
- Migrate from `carrot-home-2.2.3/` to root: `manifest.json`, `versions.json`, `package.json`, `package-lock.json`, `LICENSE`, `NOTICE.md`, `styles.css`, `resources/defaults.json`, `src/home-base.js`, `src/modal-style.js`, `src/backup-reliability.js`, `src/workbench-polish.js`, `src/dashboard-shortcuts.js`, `src/tooltip-policy.js`, `scripts/build-runtime.cjs`, `scripts/verify-release.cjs`
- Keep & adapt tests: `tests/helpers/runtime-host.cjs`, `tests/backup-reliability.test.cjs`, `tests/dashboard-shortcuts.test.cjs`, `tests/modal-style.test.cjs`, `tests/tooltip-policy.test.cjs`, `tests/workbench-refresh.test.cjs`
- Delete after migration: `carrot-home-2.2.3/` (including unused `brat-bootstrap.js`, `tasks-workspace.js`, `sticky-notes-*.js`, `focus-moment.js`, `top-area*.js`, `sample-notes.json`, and dropped feature tests)
- Create: `src/summit-brand-and-slim.js`, `scripts/install-to-vault.cjs`, `tests/summit-brand-slim.test.cjs`

**Interfaces:**
- Consumes: `src/home-base.js` globals (`bs`, `En`, `gs`, `ls`, `Jo`, `Il`, `ds`, `ZC`, `im`, `Pl`, `ua`, `Dt`)
- Produces:
  - `window.summitRegisterCard(cardDef, categoryMeta)` — registers a card into `ls`, `Jo`, `Il`, `im`, `Pl` and localizes `ua.editors.kinds` / `ua.templates` / `ua.templateDescriptions`
  - `scripts/install-to-vault.cjs` CLI accepting `--vault <path>` and optional `--symlink`

- [ ] **Step 1: Migrate baseline files from `carrot-home-2.2.3/` to repo root and install npm deps**

Copy the retained directories/files from `carrot-home-2.2.3/` into root (`src/`, `scripts/`, `resources/`, `tests/`, `manifest.json`, `versions.json`, `package.json`, `package-lock.json`, `LICENSE`, `NOTICE.md`, `styles.css`), excluding `brat-bootstrap.js`, `tasks-workspace.js`, `sticky-notes-*.js`, `focus-moment.js`, `top-area*.js`, `sample-notes.json`, and obsolete tests. Do NOT delete `carrot-home-2.2.3/` until `npm ci` and verification succeed.

Update `manifest.json`, `versions.json`, `package.json`, and `NOTICE.md`:
- `manifest.json`: `{ "id": "summit-desk", "name": "SummitDesk", "version": "0.1.0", "minAppVersion": "1.12.2", "isDesktopOnly": true, ... }`
- `versions.json`: `{ "0.1.0": "1.12.2" }`
- `package.json`: `"name": "summit-desk"`, add scripts `"build": "node scripts/build-runtime.cjs"`, `"verify": "node --check main.js && node scripts/verify-release.cjs"`, `"test": "node --test tests/*.test.cjs"`, `"deploy": "node scripts/install-to-vault.cjs"`.
- `NOTICE.md`: keep `Copyright (c) 2026 ondreu` (Hearth) and `carrot-tree/carrot-home` MIT attribution.

Run: `npm ci`
Expected: `node_modules/` installed cleanly with `jsdom` and `moment`.

- [ ] **Step 2: Write failing tests in `tests/summit-brand-slim.test.cjs` and `tests/install-to-vault.test.cjs`**

```js
// tests/summit-brand-slim.test.cjs
// Assert:
// 1. manifest.id === 'summit-desk', manifest.isDesktopOnly === true
// 2. defaults.json has 1 dashboard ('日常工作台') with cards: clock, feishu-calendar, bookmarks, recent, feishu-tasks
// 3. Allowed built-in kinds exclude 'reading', 'pet', 'jira', 'tasks', 'schedule', 'calendar', 'weather', 'rss'
// 4. First-run bootstrap does NOT create any Markdown files in vault.adapter
// 5. summitRegisterCard() registers a new card into ls, Jo, Il, im, Pl
```

```js
// tests/install-to-vault.test.cjs
// Assert installToVault({ vaultDir, sourceDir, symlink: false }) copies main.js, manifest.json, styles.css
// into <vaultDir>/.obsidian/plugins/summit-desk/ and NEVER overwrites an existing data.json.
```

Run: `node --test tests/summit-brand-slim.test.cjs`
Expected: FAIL (missing `src/summit-brand-and-slim.js` / `scripts/install-to-vault.cjs`).

- [ ] **Step 3: Apply minimal literal branding patch to `src/home-base.js`, update `resources/defaults.json`, and implement `src/summit-brand-and-slim.js`**

- In `src/home-base.js`: change `var Dt="carrot-home-view"` → `var Dt="summit-desk-view"`, `carrot-home:` command targets in defaults/actions → `summit-desk:`, and remove the hardcoded `install-reading-dashboard` command registration inside `bs.prototype.onload`.
- In `resources/defaults.json`: replace default dashboard `"Home"` with `"日常工作台"` containing 5 cards (`clock`, `feishu-calendar`, `bookmarks`, `recent`, `feishu-tasks`) using the 25% left / 75% right layout.
- Implement `src/summit-brand-and-slim.js`:
  - Export/attach `summitBrandCore()` & `summitRegisterCard(cardDef, { category, title, description })`.
  - Prune `Jo`, `Il`, `ds`, `ZC`, `im`, `Pl` to whitelist `['clock','bookmarks','recent','favorites','links','commands','text','embed','daily','search','stats','leaf']` plus `'summit'` category at index 0.
  - Register custom mountain SVG icon `'summit-desk'`, override `En.prototype.getIcon` / `bs.prototype.brandIconId`, rewrite `ua` strings (`Carrot Home` → `SummitDesk`), and override `bs.prototype.loadSettings` so first run writes deep-copied `defaults.json` with zero sample files.
- Implement `scripts/install-to-vault.cjs` exporting `installToVault({ vaultDir, sourceDir, symlink })` when required and running CLI when `require.main === module`.
- Update `scripts/build-runtime.cjs` and `scripts/verify-release.cjs` for SummitDesk module list and assertions, update `tests/helpers/runtime-host.cjs` and retained tests (`backup-reliability`, `workbench-refresh`) to remove dropped top-area/sticky/reading assumptions, and remove the now-redundant `carrot-home-2.2.3/` folder once `build` + `verify` + tests pass.

- [ ] **Step 4: Build, verify, and run tests**

Run: `node scripts/build-runtime.cjs && node --check main.js && node scripts/verify-release.cjs && node --test tests/*.test.cjs`
Expected: All builds, release checks, and tests PASS (`fail 0`). Remove `carrot-home-2.2.3/` after confirming clean pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: migrate carrot-home baseline to SummitDesk root and slim core"
```

---

### Task 2: Local Credential Store & Anti-Leak Guards

**Files:**
- Create: `src/feishu-credentials.js`
- Modify: `src/backup-reliability.js` (register new card kinds + strengthen secret stripping), `scripts/build-runtime.cjs`
- Test: `tests/feishu-credentials.test.cjs`

**Interfaces:**
- Consumes: Node `fs`, `path`, `os`; `bs.prototype.saveData`
- Produces:
  - `createFeishuCredentialStore(customPath?: string)` returning:
    - `getPath(): string` (defaults to `~/.config/summitdesk/credentials.json`)
    - `load(): CredentialsRecord`
    - `save(partial: Partial<CredentialsRecord>): CredentialsRecord` (atomic write, `0o700` dir, `0o600` file)
    - `clearTokens(): CredentialsRecord` (keeps `domain`, `appId`, `appSecret`, `callbackPort`)
    - `clearAll(): void`
    - `isConfigured(creds?): boolean`
    - `isAuthorized(creds?): boolean`
    - `needsRefresh(creds?, skewMs?: number): boolean`
  - `stripSensitiveFields(obj): any` (recursively removes `appSecret`, `userAccessToken`, `refreshToken`, `access_token`, `refresh_token`, etc.)

- [ ] **Step 1: Write the failing test in `tests/feishu-credentials.test.cjs`**

```js
// Test cases:
// 1. save() creates parent dir with mode 0o700 and file with mode 0o600 on macOS/POSIX
// 2. load() returns normalized defaults when file missing; throws clear error on corrupt JSON without mutating file
// 3. clearTokens() clears userAccessToken/refreshToken/expiresAt/user while keeping appId/appSecret
// 4. stripSensitiveFields() recursively removes appSecret, userAccessToken, refreshToken, credentials from nested objects/arrays
// 5. Wrapped plugin.saveData() strips secret keys before writing data.json
```

Run: `node --test tests/feishu-credentials.test.cjs`
Expected: FAIL (`createFeishuCredentialStore` not defined).

- [ ] **Step 2: Implement `src/feishu-credentials.js` and update `src/backup-reliability.js`**

- Write `src/feishu-credentials.js` implementing `createFeishuCredentialStore`, `stripSensitiveFields`, and wrapping `bs.prototype.saveData` so any secret fields are stripped before persisting to Vault `data.json`.
- Update `src/backup-reliability.js` `configObjects` / `validateConfig` to accept `feishuCalendar`, `feishuTasks`, `deptProjects`, `deptRecent` and add `appId`, `appSecret`, `userAccessToken`, `refreshToken`, `openId` to the `secret` key regex so backups never export credentials.
- Add `src/feishu-credentials.js` to `scripts/build-runtime.cjs`.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/feishu-credentials.test.cjs tests/backup-reliability.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/feishu-credentials.js src/backup-reliability.js scripts/build-runtime.cjs main.js tests/feishu-credentials.test.cjs
git commit -m "feat: add local 0600 Feishu credential store and OneDrive anti-leak guards"
```

---

### Task 3: Feishu OAuth v2 Localhost Callback, Manual Fallback & Single-Flight Refresh

**Files:**
- Create: `src/feishu-auth.js`
- Modify: `scripts/build-runtime.cjs`
- Test: `tests/feishu-auth.test.cjs`

**Interfaces:**
- Consumes: `createFeishuCredentialStore()` from `src/feishu-credentials.js`, Obsidian `requestUrl` (or injected `httpRequest`), Node `http` / `crypto`
- Produces:
  - `FEISHU_USER_SCOPES` constant array (`offline_access`, `calendar:calendar:readonly`, `calendar:calendar.event:read`, `task:task:read`, `task:task:write`, `task:tasklist:read`, `task:section:read`, `contact:user.base:readonly`)
  - `createFeishuAuthClient({ store, requestUrl, openExternal, timeoutMs })` returning:
    - `getEndpoints(domain): { authBase, apiBase }`
    - `buildAuthorizeUrl({ domain, appId, port, state }): string`
    - `startOAuthFlow(): Promise<CredentialsRecord>` (starts ephemeral `127.0.0.1` server, validates CSRF `state`, exchanges code, fetches `user_info`, saves to store, closes server immediately)
    - `exchangeManualCode(codeOrCallbackUrl: string): Promise<CredentialsRecord>`
    - `getValidAccessToken(): Promise<string>` (single-flight lock when `< 5min` to expiry; throws `Error` with `err.code = 'FEISHU_REAUTH_REQUIRED'` if refresh fails)
    - `cancelPendingFlow(): void`

- [ ] **Step 1: Write the failing test in `tests/feishu-auth.test.cjs`**

```js
// Test cases:
// 1. startOAuthFlow() binds 127.0.0.1 ephemeral/configured port, rejects mismatched state with 400,
//    accepts valid /feishu/callback?code=abc&state=..., calls authen/v2/oauth/token + authen/v1/user_info,
//    persists tokens into store, returns success HTML, and closes HTTP server immediately.
// 2. exchangeManualCode() extracts code from full redirect URL or raw code string and stores tokens.
// 3. Single-flight concurrency lock: 5 simultaneous getValidAccessToken() calls with an expiring token
//    trigger ONLY ONE refresh_token HTTP POST and all 5 resolve with the new token.
// 4. Failed refresh_token clears tokens via store.clearTokens() and throws err.code === 'FEISHU_REAUTH_REQUIRED'.
// 5. cancelPendingFlow() cleanly closes active HTTP server on plugin unload.
```

Run: `node --test tests/feishu-auth.test.cjs`
Expected: FAIL (`createFeishuAuthClient` not defined).

- [ ] **Step 2: Implement `src/feishu-auth.js` and register in `scripts/build-runtime.cjs`**

Implement `createFeishuAuthClient` using `http.createServer` bound strictly to `'127.0.0.1'`, `crypto.randomBytes(32).toString('hex')` for `state`, `inFlightRefresh` Promise guard, and `plugin.register(() => authClient.cancelPendingFlow())` integration.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/feishu-auth.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/feishu-auth.js scripts/build-runtime.cjs main.js tests/feishu-auth.test.cjs
git commit -m "feat: add Feishu OAuth v2 localhost callback, manual fallback, and single-flight refresh"
```

---

### Task 4: Feishu API Client (Calendar v4 & Task v2 with `UNCERTAIN_WRITE`)

**Files:**
- Create: `src/feishu-api.js`
- Modify: `scripts/build-runtime.cjs`
- Test: `tests/feishu-api.test.cjs`

**Interfaces:**
- Consumes: `authClient.getValidAccessToken()`, `authClient.getEndpoints(domain)`, `store.load()`
- Produces:
  - `FeishuUncertainWriteError` (`error.code === 'UNCERTAIN_WRITE'`)
  - `FeishuApiError` (`error.code`, `error.feishuCode`)
  - `createFeishuApiClient({ authClient, store, requestUrl, writeTimeoutMs = 15000 })` returning:
    - `getPrimaryCalendar(): Promise<{ calendarId: string, summary: string }>`
    - `listCalendarInstances(startSec: number, endSec: number): Promise<FeishuCalendarEvent[]>`
    - `listMyTasks(): Promise<FeishuTask[]>`
    - `listTasklists(): Promise<FeishuTasklist[]>`
    - `listTasklistSections(tasklistGuid: string): Promise<FeishuSection[]>`
    - `listTasklistTasks(tasklistGuid: string): Promise<FeishuTask[]>`
    - `createTask({ summary, dueTimestampMs?, isAllDay?, tasklistGuid?, sectionGuid?, assigneeOpenId?, clientToken }): Promise<FeishuTask>`
    - `updateTask(taskGuid: string, patch: object, updateFields: string[]): Promise<FeishuTask>`
    - `moveTaskToSection(taskGuid: string, tasklistGuid: string, sectionGuid: string): Promise<void>`

- [ ] **Step 1: Write the failing test in `tests/feishu-api.test.cjs`**

```js
// Test cases:
// 1. Calendar v4 pagination: getPrimaryCalendar() caches calendar_id in memory; listCalendarInstances() sends
//    second-precision start_time/end_time strings and merges multi-page instance_view responses.
// 2. Task v2 read: listMyTasks(), listTasklists(), listTasklistSections(), listTasklistTasks() paginate cleanly.
// 3. createTask() sends UUID client_token and millisecond-string due.timestamp.
// 4. Write safety (UNCERTAIN_WRITE): timeout / AbortError / HTTP 504 on createTask() or updateTask()
//    throws FeishuUncertainWriteError (code === 'UNCERTAIN_WRITE') after EXACTLY 1 attempt (zero retries).
// 5. Explicit 4xx / Feishu non-zero code throws FeishuApiError without pretending UNCERTAIN_WRITE.
```

Run: `node --test tests/feishu-api.test.cjs`
Expected: FAIL (`createFeishuApiClient` not defined).

- [ ] **Step 2: Implement `src/feishu-api.js` and register in `scripts/build-runtime.cjs`**

Implement request wrapper with `Promise.race` 15s write timeout, `Authorization: Bearer <token>`, pagination loop (`page_token` / `has_more`), Calendar v4 second strings vs Task v2 millisecond strings, and `FeishuUncertainWriteError`.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/feishu-api.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/feishu-api.js scripts/build-runtime.cjs main.js tests/feishu-api.test.cjs
git commit -m "feat: add Feishu Calendar v4 and Task v2 API client with UNCERTAIN_WRITE safety"
```

---

### Task 5: Feishu Tasks Pure Logic Core

**Files:**
- Create: `src/feishu-tasks-core.js`
- Modify: `scripts/build-runtime.cjs`
- Test: `tests/feishu-tasks-core.test.cjs`

**Interfaces:**
- Consumes: raw `FeishuTask[]` & `FeishuSection[]` from `src/feishu-api.js`
- Produces:
  - `createFeishuTasksCore()` returning:
    - `normalizeTask(rawTask): NormalizedTask` (`guid`, `summary`, `done`, `dueMs`, `dueDay`, `isAllDay`, `members`, `tasklistGuids`, `sectionByTasklist`, `url`)
    - `filterTasks(tasks, { focus, query, tasklistGuid }, now?): NormalizedTask[]` (`focus` in `['all','pending','today','overdue','unscheduled']`)
    - `groupByKanbanUrgency(tasks, now?): KanbanColumn[]` (5 columns: `overdue`, `today`, `upcoming`, `later`, `done`)
    - `groupByTasklistSections(tasks, tasklistGuid, sections): KanbanColumn[]` (ordered by `sections` + `'__no_section__'` + `'done'`)
    - `groupByAgenda(tasks, now?): AgendaGroup[]` (`overdue`, `today`, `upcoming`, `later`, `unplanned`, `done`)
    - `formatDuePayload(dateStrOrNull, isAllDay?): { timestamp: string, is_all_day: boolean } | null` (produces millisecond string in local timezone)

- [ ] **Step 1: Write the failing test in `tests/feishu-tasks-core.test.cjs`**

```js
// Test cases:
// 1. normalizeTask() converts Task v2 millisecond string due.timestamp (including is_all_day: true near local midnight)
//    to exact local YYYY-MM-DD and distinguishes completed_at === "0" vs completed timestamp.
// 2. filterTasks() accurately evaluates 'all', 'pending', 'today', 'overdue' (respecting timed vs all-day end-of-day),
//    'unscheduled', keyword query, and tasklistGuid filter.
// 3. groupByKanbanUrgency() places tasks into overdue / today / upcoming (next 7d) / later / done.
// 4. groupByTasklistSections() orders open tasks into configured Feishu sections, puts unsectioned open tasks in
//    default bucket, and puts completed tasks in 'done'.
// 5. groupByAgenda() partitions into overdue / today / upcoming / later / unplanned / done.
// 6. formatDuePayload('2026-12-03', true) returns local end-of-day/start millisecond string; null returns null.
```

Run: `node --test tests/feishu-tasks-core.test.cjs`
Expected: FAIL (`createFeishuTasksCore` not defined).

- [ ] **Step 2: Implement `src/feishu-tasks-core.js` and register in `scripts/build-runtime.cjs`**

Write clean, zero-DOM pure functions matching the exact interface above.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/feishu-tasks-core.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/feishu-tasks-core.js scripts/build-runtime.cjs main.js tests/feishu-tasks-core.test.cjs
git commit -m "feat: add Feishu tasks normalization, quick focus, dual kanban, and agenda core"
```

---

### Task 6: Feishu Calendar & Tasks Cards + 60s On-Focus Refresh

**Files:**
- Create: `src/feishu-calendar-card.js`, `src/feishu-tasks-card.js`
- Modify: `src/workbench-polish.js` (register `feishu-calendar` and `feishu-tasks` with 60s focus throttle; `dept-projects` and `dept-recent` immediate), `scripts/build-runtime.cjs`
- Test: `tests/feishu-cards.test.cjs`

**Interfaces:**
- Consumes: `summitRegisterCard` (Task 1), `createFeishuCredentialStore` (Task 2), `createFeishuAuthClient` (Task 3), `createFeishuApiClient` (Task 4), `createFeishuTasksCore` (Task 5)
- Produces:
  - Registered card `kind: "feishu-calendar"` (Today / Next 7 Days toggle, prev/next day, RSVP badge, direct click to `meeting_url || app_link`, manual refresh, auth prompt)
  - Registered card `kind: "feishu-tasks"` (Kanban / Agenda toggle, focus pills, tasklist dropdown, search, inline quick-create, checkbox complete/reopen, due date popover, section drag-drop, external Feishu link, `UNCERTAIN_WRITE` notice)
  - `plugin.feishuServices` singleton attached in `bs.prototype.onload` (`{ store, auth, api, refreshState }`)

- [ ] **Step 1: Write the failing test in `tests/feishu-cards.test.cjs`**

```js
// Test cases (using JSDOM + mocked api/auth):
// 1. feishu-calendar renders unconfigured/unauth CTA when credentials missing; renders Today & Next 7 Days events
//    with RSVP badges (declined dimmed) and opens external URL directly on click without opening a detail modal.
// 2. feishu-tasks renders Kanban (urgency mode & section mode when tasklist selected) and Agenda views,
//    supports quick-create (calling api.createTask with UUID clientToken and assigneeOpenId), checkbox toggle,
//    and displays explicit verification Notice without retrying when api.createTask rejects with FeishuUncertainWriteError.
// 3. renderEditor(containerEl, editorModal) follows (container, modal) argument order without throwing.
// 4. On-focus refresh throttles Feishu cards within 60_000 ms and refreshes after >= 60_000 ms; no setInterval created.
```

Run: `node --test tests/feishu-cards.test.cjs`
Expected: FAIL.

- [ ] **Step 2: Implement `src/feishu-calendar-card.js`, `src/feishu-tasks-card.js`, and update `src/workbench-polish.js`**

- Wire shared `plugin.feishuServices` in `bs.prototype.onload` and register `auth.cancelPendingFlow()` on unload.
- Implement both cards using `.sd-*` CSS classes and safe DOM creation (`createEl` / `createDiv` / `createSpan`, no raw `innerHTML`).
- In `src/workbench-polish.js`, track `lastFeishuSyncAt` per card/service so `maybeRefreshOnFocus` only refreshes Feishu cards when `Date.now() - lastFeishuSyncAt >= 60000`, while manual refresh bypasses the throttle.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/feishu-cards.test.cjs tests/workbench-refresh.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/feishu-calendar-card.js src/feishu-tasks-card.js src/workbench-polish.js scripts/build-runtime.cjs main.js tests/feishu-cards.test.cjs
git commit -m "feat: add Feishu Calendar and Feishu Tasks cards with 60s focus refresh"
```

---

### Task 7: Obsidian Wiki/LLM Contract Core & Template Generators

**Files:**
- Create: `src/wiki-contract-core.js`
- Modify: `scripts/build-runtime.cjs`
- Test: `tests/wiki-contract-core.test.cjs`

**Interfaces:**
- Consumes: Obsidian-like file metadata descriptors (`{ path, basename, name, stat: { mtime }, frontmatter }`)
- Produces:
  - `WIKI_EXCLUDED_DIRS` (`['_收件箱', '_wiki', '.obsidian']`), `PROJECT_STATUS_ORDER` (`['进行中','筹备中','暂停','已归档']`), `KNOWLEDGE_TYPES` (`object`, `case`, `topic`, `decision`, `log`, `thought`), `VALIDITY_STATES` (`current`, `superseded`, `invalid`)
  - `createWikiContractCore()` returning:
    - `isExcludedPath(filePath: string): boolean`
    - `collectDepartmentProjects(files, deptFolder, sortBy?): ProjectSummary[]` (includes `subNotes` array and `subNoteCount`)
    - `collectDepartmentRecentNotes(files, deptFolder, options?: { includeOverviews?: boolean, includeInactive?: boolean, limit?: number }): RecentNoteItem[]`
    - `buildConventionsMarkdown(): string` (`_wiki/CONVENTIONS.md` content)
    - `buildClaudeMd(): string` (Vault root `CLAUDE.md` pointing Claudian to `@_wiki/CONVENTIONS.md`)
    - `buildProjectOverviewMarkdown({ department, project, status, summary, progress, nextStep, updated }): string`
    - `buildKnowledgeNoteMarkdown({ type, department, project, title, summary, validity, updated }): string`
    - `appendBacklinkToOverview(content: string, noteName: string): string` (idempotent under `## 核心知识页`)

- [ ] **Step 1: Write the failing test in `tests/wiki-contract-core.test.cjs`**

```js
// Test cases:
// 1. collectDepartmentProjects() locates both '_项目总览.md' and renamed files with type: 'project_overview',
//    excludes '_收件箱/', '_wiki/', and review_status: 'draft', and handles malformed/missing frontmatter safely.
// 2. Sorting puts pinned: true first, then 进行中 > 筹备中 > 暂停 > 已归档, then updated/mtime descending.
// 3. subNotes counts non-overview formal .md notes under the project directory.
// 4. collectDepartmentRecentNotes() excludes project_overview and superseded/invalid by default, and includes them
//    when includeOverviews / includeInactive are toggled true.
// 5. appendBacklinkToOverview() appends '- [[页面名]]' under '## 核心知识页' and does not duplicate on second call.
```

Run: `node --test tests/wiki-contract-core.test.cjs`
Expected: FAIL.

- [ ] **Step 2: Implement `src/wiki-contract-core.js` and register in `scripts/build-runtime.cjs`**

Implement pure scanner, sorters, safe YAML serialization (quoting strings cleanly), and Markdown generators.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/wiki-contract-core.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/wiki-contract-core.js scripts/build-runtime.cjs main.js tests/wiki-contract-core.test.cjs
git commit -m "feat: add Obsidian Wiki/LLM contract core scanner and template generators"
```

---

### Task 8: Knowledge Base Scaffolding Commands & Modals

**Files:**
- Create: `src/wiki-scaffold.js`
- Modify: `scripts/build-runtime.cjs`
- Test: `tests/wiki-scaffold.test.cjs`

**Interfaces:**
- Consumes: `createWikiContractCore()` (Task 7), `bs` plugin instance, `app.vault`, `app.metadataCache`, `app.workspace`
- Produces:
  - `createWikiScaffoldService(plugin)` exposing:
    - `initWikiContract(): Promise<{ created: string[], skipped: string[] }>`
    - `createDepartmentWithDashboard(deptName: string): Promise<{ folder: string, dashboardId: string }>`
    - `createProject({ department, project, status, summary, progress, nextStep }): Promise<TFile>`
    - `createKnowledgeNote({ department, projectFolder, project, type, title, summary, linkToOverview }): Promise<TFile>`
    - `openDepartmentModal()`, `openProjectModal(defaultDept?)`, `openKnowledgeNoteModal(defaultDept?, defaultProjectFolder?)`
  - 4 registered Obsidian commands: `summit-desk:init-wiki-contract`, `summit-desk:new-department`, `summit-desk:new-project`, `summit-desk:new-knowledge-note`

- [ ] **Step 1: Write the failing test in `tests/wiki-scaffold.test.cjs`**

```js
// Test cases:
// 1. initWikiContract() creates _wiki/CONVENTIONS.md, CLAUDE.md, 工作日志/, _收件箱/ and NEVER overwrites pre-existing files.
// 2. createDepartmentWithDashboard('社群部门') creates folder '社群部门', appends a dashboard with dept-projects + dept-recent
//    bound to '社群部门', saves settings, and sets activeDashboardId.
// 3. createProject() sanitizes invalid filename chars, creates '<dept>/<project>/_项目总览.md', refuses duplicate overwrite.
// 4. createKnowledgeNote({ ..., linkToOverview: true }) creates note and idempotently appends '- [[title]]' to _项目总览.md.
```

Run: `node --test tests/wiki-scaffold.test.cjs`
Expected: FAIL.

- [ ] **Step 2: Implement `src/wiki-scaffold.js` and register in `scripts/build-runtime.cjs`**

Hook into `bs.prototype.onload` to attach `plugin.wikiScaffold = createWikiScaffoldService(this)` and register the 4 commands.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/wiki-scaffold.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/wiki-scaffold.js scripts/build-runtime.cjs main.js tests/wiki-scaffold.test.cjs
git commit -m "feat: add 4 knowledge base contract scaffolding commands and modals"
```

---

### Task 9: Department Projects & Department Recent Updates Cards

**Files:**
- Create: `src/dept-projects-card.js`, `src/dept-recent-card.js`
- Modify: `src/workbench-polish.js` (add `'dept-projects'` & `'dept-recent'` to `dataKinds`), `scripts/build-runtime.cjs`
- Test: `tests/dept-cards.test.cjs`

**Interfaces:**
- Consumes: `summitRegisterCard` (Task 1), `createWikiContractCore` (Task 7), `plugin.wikiScaffold` (Task 8), `app.fileManager.processFrontMatter`
- Produces:
  - Registered card `kind: "dept-projects"` (`card.deptProjects = { departmentFolder, viewMode: 'cards'|'list', sortBy: 'default'|'updated'|'name', showArchived: false }`)
  - Registered card `kind: "dept-recent"` (`card.deptRecent = { departmentFolder, count: 12, includeOverviews: false, includeInactive: false }`)

- [ ] **Step 1: Write the failing test in `tests/dept-cards.test.cjs`**

```js
// Test cases:
// 1. dept-projects renders cards/list views, hides 已归档 by default until toggled, opens _项目总览.md on card click,
//    expands sub-notes list when clicking 'N 篇知识页' badge, and updates frontmatter + updated date via quick-edit modal
//    using app.fileManager.processFrontMatter.
// 2. dept-recent hides _项目总览.md and superseded/invalid notes by default; toggling '显示历史失效/已替代' reveals them
//    with dimmed/strikethrough styling class and type/project badges.
// 3. Both cards' renderEditor(containerEl, editorModal) accept (container, modal) and persist departmentFolder changes.
```

Run: `node --test tests/dept-cards.test.cjs`
Expected: FAIL.

- [ ] **Step 2: Implement `src/dept-projects-card.js`, `src/dept-recent-card.js`, and update `src/workbench-polish.js`**

Wire `summitRegisterCard` under category `'summit'`, bind `vault` / `metadataCache` change refresh via `workbench-polish.js`, and implement the Quick-Update modal & expandable sub-note drawer.

- [ ] **Step 3: Run tests and build**

Run: `node scripts/build-runtime.cjs && node --test tests/dept-cards.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/dept-projects-card.js src/dept-recent-card.js src/workbench-polish.js scripts/build-runtime.cjs main.js tests/dept-cards.test.cjs
git commit -m "feat: add Department Projects and Department Recent Updates cards"
```

---

### Task 10: SummitDesk Settings Pages (`feishu` & `wiki`) & Scoped `.sd-*` Styles

**Files:**
- Create: `src/summit-settings.js`
- Modify: `styles.css` (remove `.cta-*` top-area rules, add scoped `.sd-*` styles), `scripts/build-runtime.cjs`
- Test: `tests/summit-settings.test.cjs`

**Interfaces:**
- Consumes: `gs.prototype` (`activeRoute`, `renderIndex`, `renderInto`, `hide`), `plugin.feishuServices`, `plugin.wikiScaffold`
- Produces:
  - Two top-positioned entries in SummitDesk settings index: `feishu`（「飞书集成（本机隔离）」）and `wiki`（「知识库契约与快捷脚手架」）
  - Scoped CSS classes `.sd-*` in `styles.css` (compatible with `verify-release.cjs` modal scope check)

- [ ] **Step 1: Write the failing test in `tests/summit-settings.test.cjs`**

```js
// Test cases:
// 1. Settings index displays '飞书集成（本机隔离）' and '知识库契约与快捷脚手架' entries at top.
// 2. Navigating to 'feishu' route renders local credential path notice (~/.config/summitdesk/credentials.json),
//    domain selector, App ID / App Secret inputs, OAuth authorize button, manual code fallback button,
//    test connection button, clear credentials button, and expandable required-scopes checklist.
// 3. Navigating to 'wiki' route displays CONVENTIONS.md & CLAUDE.md readiness status and 4 scaffold action buttons.
// 4. styles.css passes modal-scope audit in verify-release.cjs.
```

Run: `node --test tests/summit-settings.test.cjs`
Expected: FAIL.

- [ ] **Step 2: Implement `src/summit-settings.js`, update `styles.css`, and register in `scripts/build-runtime.cjs`**

Follow `top-area-settings.js` pattern cleanly without touching `home-base.js` internals. Ensure all modal styles in `styles.css` stay scoped so `verify-release.cjs` passes.

- [ ] **Step 3: Run tests, build, and verify release**

Run: `node scripts/build-runtime.cjs && node scripts/verify-release.cjs && node --test tests/summit-settings.test.cjs`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/summit-settings.js styles.css scripts/build-runtime.cjs main.js tests/summit-settings.test.cjs
git commit -m "feat: add SummitDesk Feishu and Wiki settings tabs and scoped .sd-* styles"
```

---

### Task 11: End-to-End `jsdom` Runtime Verification & Final Docs Sync

**Files:**
- Create: `tests/summit-runtime-e2e.test.cjs`
- Modify: `README.md` (update structure map once root migration is complete if any paths changed)

**Interfaces:**
- Consumes: built `main.js`, `manifest.json`, `styles.css`, `tests/helpers/runtime-host.cjs`
- Produces: full E2E verification covering boot, 4 SummitDesk cards, pruned picker, local credential isolation, wiki scaffolding, and clean `verify-release.cjs`

- [ ] **Step 1: Write `tests/summit-runtime-e2e.test.cjs` and run full test suite**

```js
// E2E scenarios inside real jsdom + vm runtime host loading compiled main.js:
// 1. Fresh install loads '日常工作台' with 5 cards, creates ZERO files in vault, saves ZERO secrets to data.json.
// 2. Card picker lists 'SummitDesk 核心卡片' first with 4 new cards and excludes removed cards (reading/pet/jira/tasks/schedule).
// 3. Running summit-desk:init-wiki-contract & new-department creates contract files + dept dashboard and renders dept-projects/dept-recent.
// 4. Plugin unload cleanly triggers cleanup callbacks (e.g. closing any pending OAuth server).
```

Run: `node scripts/build-runtime.cjs && node --check main.js && node scripts/verify-release.cjs && node --test tests/*.test.cjs`
Expected: ALL tests PASS (0 failed, 0 skipped), `verify-release.cjs` PASS.

- [ ] **Step 2: Commit final verification**

```bash
git add tests/summit-runtime-e2e.test.cjs README.md
git commit -m "test: add end-to-end SummitDesk runtime suite and finalize MVP verification"
```

---

## Verification Gate (Run Before Declaring MVP Complete)

```sh
npm ci
node scripts/build-runtime.cjs
node --check main.js
node scripts/verify-release.cjs
node --test tests/*.test.cjs
```
All 5 commands MUST exit `0` with real output read in the final session, followed by `superpowers:requesting-code-review` (whole-branch review on the strongest model) and `superpowers:finishing-a-development-branch`.
