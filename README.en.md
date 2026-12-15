# Moodle Client 2

Offline-first Moodle client — ENSPY, Département de Génie Informatique, Groupe 7 (IHM, Pr Batchakui, 2026–2027).

A full rewrite of the previous team's prototype. Only its **feature set** was kept; none of its code.

🇫🇷 Version française : [README.md](README.md)

## Evaluation checklist (Computer Clinic 2)

| Requirement | Where |
|---|---|
| Pre-configured dev environment | [`.devcontainer/devcontainer.json`](.devcontainer/devcontainer.json) (VS Code Dev Containers / Codespaces: Node 24 + Docker, forwarded ports, extensions), [`.vscode/extensions.json`](.vscode/extensions.json), [`.nvmrc`](.nvmrc) |
| Environment variables file | [`.env.example`](.env.example) (dev), [`deploy/.env.prod.example`](deploy/.env.prod.example) (production). The real `.env` is git-ignored |
| Dependencies & versioning | `pnpm-lock.yaml` (installed with `--frozen-lockfile`), `packageManager: pnpm@12.4.1`, `engines.node`, pinned Docker image tags, Prisma migrations, ADRs in [`docs/architecture/decisions.pdf`](docs/architecture/decisions.pdf). Tool and library tables: [French README](README.md#dépendances-et-versionnage) |
| Virtual environments | [`docker-compose.yml`](docker-compose.yml) (Moodle, 2 × Postgres, LiveKit, Mailpit), [`deploy/`](deploy/) (production stack), dev container |
| Routing files | UI: [`apps/web/src/app/router.tsx`](apps/web/src/app/router.tsx). API: every `*.controller.ts` (see [Central API](#central-api-phase-1)) |
| One-command install | `node scripts/setup.mjs` (or `pnpm setup`) |
| Up-to-date diagrams (business class diagram at least) | [`docs/architecture/diagrammes.pdf`](docs/architecture/diagrammes.pdf) (PDF, Mermaid diagrams) |
| README in English and French | this file + [`README.md`](README.md) |
| Research questions (keypress → screen, formatting storage) | [`docs/rapport/questions-recherche.pdf`](docs/rapport/questions-recherche.pdf) (French) |

## Architecture (3 tiers)

```
Desktop app (Electron)                 Browser
  local NestJS + SQLite                   │
  100% offline                            │ web app
        │ sync                            ▼
        └──────────────►  Central NestJS server + Postgres
                                   │ REST (only tier that calls Moodle)
                                   ▼
                                Moodle
```

- **Desktop** runs its own NestJS backend inside Electron, bound to `127.0.0.1` only. Each user on a shared machine has their own SQLite file.
- **Central server** is the sync hub, the web app's backend, and the only tier that calls Moodle.
- The **same NestJS modules** (`@mc/core`) run in both tiers. Each app mounts them with its own tier and datasource.

## Layout

| Path | What it is |
|---|---|
| `apps/server` | Central NestJS server |
| `apps/desktop` | Electron shell + embedded local NestJS backend |
| `apps/web` | React client (Vite): all UI. Used by browsers **and** loaded by the desktop window |
| `packages/core` | Shared NestJS domain modules |
| `packages/sync` | Sync decision logic: diagnose / owner-table conflict resolution / cursor (tested) |
| `packages/moodle` | Typed Moodle REST client (central server only) |
| `packages/types` | Contracts shared by every tier |
| `packages/db` | Prisma schemas: local master + local per-user (SQLite), central (Postgres) |

## Getting started

Prerequisites: Node ≥ 22.18 (24 recommended), Docker with Compose v2. pnpm is provisioned through Corepack if missing.

**One command** (installs dependencies, creates `.env` with generated secrets, starts the containers, configures the dev Moodle, migrates the central DB, builds everything; safe to re-run):

```bash
node scripts/setup.mjs            # flags: --no-docker, --no-build
```

Or step by step:

```bash
pnpm install
cp .env.example .env          # then edit secrets
pnpm db:generate              # Prisma clients
pnpm build                    # compile everything
pnpm test
```

Run it:

```bash
pnpm server:dev               # central server  -> http://localhost:5000/api/v1/health
pnpm web:dev                  # web app         -> http://localhost:5173
pnpm desktop:dev              # desktop app (needs web:dev running in dev)
```

### Dev Moodle

```bash
pnpm stack:up        # Moodle (+ Postgres 17), central Postgres (host port 5434), Mailpit
pnpm moodle:setup    # authoring plugin, web services, admin service + dev server token, SMTP -> Mailpit, test data (idempotent)
pnpm moodle:plugin   # (re)install only the local_mcauthoring plugin after changing it (ADR-011)
pnpm --filter @mc/db migrate:central:deploy   # central schema
AUTH_RATE_LIMIT_PER_MIN=100 pnpm server:dev   # in another terminal
pnpm e2e             # every end-to-end suite against the real stack
```

Emails Moodle sends (enrolments, password resets) are caught by Mailpit: http://localhost:8025.

End-to-end suites (`scripts/e2e/`), all run against the real Moodle:

| Suite | Covers |
|---|---|
| `phase1` | login, roles, encrypted token, course import, isolation, S11 |
| `phase3-central` | device tokens, pull/push, no version churn, S7 replay, S12, S9 |
| `phase3-desktop` | the desktop engine through a fault-injecting proxy: offline work, S6, S7 connection cut, S9, S12, lockout, profile wipe |
| `phase4` | S8 Superadmin console, server token (M6), role overrides, audit |
| `grading` | teacher grades offline, grade reaches Moodle and the student |
| `files` | files attached offline reach Moodle; limits; web uploads |
| `realtime` | LiveKit chat delivery to every device of the recipient, receive-only tokens |
| `calls` | ADR-010 with real LiveKit participants: call token grants, ring over the inbox, `/calls/current`, accept and meet in the room, hang up → "Appel vidéo · …" line, decline, cancel → missed, ring timeout → missed, busy, outsiders 404, conversation files (realtime packet, download, 404 for others, 25 MB limit) |
| `quizzes` | quiz answered offline, submitted on reconnect, out-of-sequence → conflict |
| `admin-courses` | ADR-012: Superadmin creates a course with its teacher, duplicate short name → 409, enrol / remove a student, members listed teachers first, teacher and student see the course within seconds, students and ADMIN-level tokens refused; deletes its test courses afterwards |
| `registration` | ADR-013: student sign-up (weak password 400, username / e-mail taken 409), catalogue, one pending request per course, a student can't decide (403), the teacher accepts one and refuses one with a reason, the accepted student sees the course; teacher application with a generated PNG + PDF (missing or fake document 400, duplicate 409), login → `REGISTRATION_PENDING`, KYC refused to a student / an ADMIN / anonymous, the SUPERADMIN reads the exact bytes, approves with a course (documents deleted, login as TEACHER, sees the course), refusal needs a reason → `REGISTRATION_REJECTED` + reason; switches off → `403 REGISTRATION_CLOSED`. Central needs `REGISTRATION_RATE_LIMIT_PER_HOUR=100`; deletes its course and Moodle accounts afterwards |
| `enrolment-windows` | ADR-014: a course's period is open by default; closed by the switch, scheduled or ended → `POST /enrolment-requests` answers `403 ENROLMENT_CLOSED` (`details: [status]`), closing before opening → 400, reopened → accepted; a teacher can't read / change the period of a course he doesn't teach (403), students can't either, the SUPERADMIN sees and changes every course; requests sent before closing stay reviewable; cross-course review list (teacher: his courses only; SUPERADMIN: all); bulk approve with per-item results (`FORBIDDEN` for another teacher's course, `CONFLICT` on a second run), bulk reject with a reason by the SUPERADMIN, history with who decided and why; the accepted student sees the course. Deletes its courses and Moodle accounts afterwards |
| `assignments` | ADR-015: invalid drafts (no submission type, dates out of order, no name / grade 0) → 400 with their codes; the teacher creates an assignment in IHM (in the course and the assignments list at once, `moduleId` set), reads it back, edits it (name, grade, dates, files); students get 403; the student sees it on the web and submits text; the teacher sees it in the grading queue and the editor reports submissions; the student's desktop gets it through sync; deleted at the end, gone for everyone |
| `authoring` | ADR-011: plugin status, `canEdit`; add / rename / delete a section; page, link, label, two files in one upload; rename, hide; validation errors; quiz with truefalse + shortanswer, edit to 4 questions and back; students get 403; a student sees the content (not the hidden item) and scores 10/10; attempted quiz locked; desktop relay (sync, JSON, multipart, central errors passed through). `E2E_CENTRAL` picks the server |

UI end-to-end suite (`apps/web/e2e-real/`): Playwright drives the real interface against the same stack, with no mocks. It covers the web client per role and the **packaged** desktop app, with the network cut by a proxy.

```bash
pnpm --filter @mc/web build && pnpm --filter @mc/web preview --port 5173 --strictPort   # web client on :5173
pnpm package:desktop -- --dir                                                          # desktop.spec only
pnpm e2e:ui
```

| Spec | Covers |
|---|---|
| `web-student` | "À faire" start page; course content and in-app pages; hand in text + 2 files (both reach Moodle); quiz to grade; new conversation with the teacher; unread messages; calendar add/edit/delete; media; theme + language persist; admin refused |
| `web-teacher` | grade from "À corriger" → Moodle → student sees it; gradebook + CSV; reply; no admin console |
| `web-admin` | S8: create a teacher account, change and restore a role, list courses; devices, audit; announcement on the login page; server token never displayed |
| `web-authoring` | the teacher adds a section, a text page, a file and a two-question quiz from the course page; a fresh student sees them, reads the page and scores 10 / 10; the section is deleted afterwards |
| `web-calls` | two browsers with Chromium's fake camera, microphone and screen: the student video-calls the teacher, who answers from the incoming-call notice; timer, both cameras, mute, screen share seen by the other side, a file shared from the call reaches the teacher, minimise and restore, hang up → call line and file in both threads |
| `web-registration` | ADR-013: a student signs up from the login page, asks to join a course from the catalogue, the teacher accepts it from the course's "Demandes d'inscription" tab, the student sees the course; a teacher applies with two documents, the login page explains the pending state, the SUPERADMIN views both documents in the app and approves, the new account is TEACHER |
| `desktop` | packaged app: first login adds the profile, offline draft, automatic catch-up when the network returns (S6/S7), offline login after restart |

Write-heavy tests use a fresh student created for each run through the admin API, so the suite can be re-run against the same Moodle.

## Windows installer (M5 / S10)

```bash
MC_CENTRAL_URL=https://sync.example.cm pnpm package:desktop          # → apps/desktop/release/<version>/MoodleClient-Setup-<version>.exe
pnpm package:desktop -- --dir                                        # unpacked app only (quick smoke test)
```

`scripts/package-desktop.mjs` builds everything, stages the desktop app with `pnpm deploy` (flat `node_modules`), and runs electron-builder (NSIS, per-user install, no admin rights needed). The installed app has no runtime prerequisites: Electron bundles Node, SQLite is compiled in, and the local backend serves the UI itself on `127.0.0.1:5174`. The online server address is built in from `MC_CENTRAL_URL` and pre-fills the installer's "Serveur de synchronisation" page, so users just click Next; a school with its own server on a private network types that server's address instead (remembered for upgrades). Silent installs take `/S /SERVER=<url>`. The address lands in `resources/app-config.json`. See [docs/install/windows.pdf](docs/install/windows.pdf).

The first Moodle start installs Moodle and takes several minutes. Moodle is at http://localhost:8080 (admin / `Moodle_Dev_2026!`). Seeded **fictional** accounts:

| Username | Password | Role |
|---|---|---|
| `prof.ngono` | `Prof_Dev_2026!` | teacher in IHM and GL |
| `etu.mbarga`, `etu.fotso` | `Etu_Dev_2026!` | students |
| `admin` | `Moodle_Dev_2026!` | becomes SUPERADMIN (via `SUPERADMIN_USERNAMES`) |

These passwords are for the local dev container only.

## Online server (production)

`deploy/` holds the production stack: Docker Compose with Caddy (HTTPS), the central server, Postgres, LiveKit and an optional bundled Moodle, plus `install.sh` / `update.sh` / `backup.sh`. Step-by-step guide in French, including a school-LAN variant: [docs/deploy/serveur-en-ligne.pdf](docs/deploy/serveur-en-ligne.pdf).

## Central API (Phase 1)

All routes are under `/api/v1`. Errors always have the shape `{ statusCode, code, message, details? }`, and clients act on `code`.

| Route | Auth | Purpose |
|---|---|---|
| `GET /health` | public | liveness + tier |
| `POST /auth/login` | public, 5/min/IP | Moodle username + password → app JWT. Moodle checks the password; we store only its token, AES-256-GCM encrypted |
| `GET /auth/me` | JWT | current user, including `moodleTokenExpired` |
| `POST /auth/moodle/reconnect` | JWT, 5/min | S11: new Moodle token from the password |
| `GET /courses`, `GET /courses/:id` | JWT | the caller's courses / sections / modules / files (shared `@mc/core` controller) |
| `GET /courses/:id/participants` | JWT | people enrolled in the course (teachers first); e-mail only for the course's teachers and admins; served offline by the desktop |
| `POST /courses/refresh` | JWT | pull the caller's courses and contents from Moodle (server wins) |
| `GET /grades/:courseId/overview` | TEACHER, ADMIN | gradebook: students × assignments, mean /20 (also on the desktop, offline) |
| `GET /chat/contacts` | JWT | people from the caller's courses, teachers first, to start a conversation |
| `GET /chat/conversations` | JWT | conversations with `unreadCount`; opening one marks it read |
| `POST /calls` | JWT | start a 1:1 audio or video call (ADR-010) → LiveKit URL + token for the call room; `503 CALLS_UNAVAILABLE` without LiveKit |
| `GET /calls/current` | JWT | my ringing or active call (clients ask when their inbox connects) |
| `POST /calls/:id/accept`, `/decline`, `/hangup` | JWT, a party of the call | answer, refuse, end; ends write the call line in the conversation. Rings for `CALL_RING_TIMEOUT_SEC` (default 30) |
| `POST /chat/files`, `GET /chat/files/:id/content` | JWT | share a file in a conversation (multipart, 25 MB maximum); only the two people can download it |
| `GET /authoring/status` | TEACHER, ADMIN | ADR-011: `{ available }`, false when the school's Moodle lacks the `local_mcauthoring` plugin |
| `POST /authoring/courses/:courseId/sections` | TEACHER, ADMIN of the course | add a section `{ name }` |
| `PATCH`, `DELETE /authoring/sections/:sectionId` | TEACHER, ADMIN of the course | rename a section; delete it with its content (never the general section) |
| `POST /authoring/courses/:courseId/contents` | TEACHER, ADMIN of the course | add a text page, a link or a label `{ sectionId, type, name, … }` |
| `POST /authoring/courses/:courseId/files` | TEACHER, ADMIN of the course | multipart `sectionId` + `files` (1 to 10): one file resource each |
| `PATCH`, `DELETE /authoring/modules/:moduleId` | TEACHER, ADMIN of the course | rename, show / hide; delete an item |
| `POST /authoring/courses/:courseId/quizzes`, `GET`/`PUT /authoring/quizzes/:moduleId` | TEACHER, ADMIN of the course | create, read, update a quiz with its questions (multichoice, truefalse, shortanswer, numerical). Questions are locked once a student attempted it (`409 CONFLICT`); settings still save |
| `POST /authoring/courses/:courseId/assignments`, `GET`/`PUT /authoring/assignments/:moduleId` | TEACHER, ADMIN of the course | ADR-015: create, read, update an assignment `{ sectionId (create), name, intro, allowSubmissionsFromDate, dueDate, cutoffDate?, gradingDueDate?, maxGrade, onlineText, fileSubmissions, maxFiles, maxFileBytes, visible }`. Problems → `400 VALIDATION_FAILED` with codes in `details` (`submissionTypes`, `dates`, `cutoffDate`, …). Delete with `DELETE /authoring/modules/:moduleId` |
| `GET /admin/courses` | ADMIN | every Moodle course with its teachers and student count (server token, M6) |
| `POST /admin/courses` | SUPERADMIN | ADR-012: create a course `{ fullname, shortname, categoryId, startDate?, teacherMoodleUserIds? }`; a used short name → `409 CONFLICT` |
| `GET /admin/course-categories` | ADMIN | Moodle course categories |
| `POST /teaching/courses`, `GET /teaching/course-categories` | TEACHER | ADR-012 (amended): a teacher creates their own course `{ fullname, shortname, categoryId, startDate? }` and is enrolled as its teacher; choosing other teachers is refused |
| `GET /admin/moodle-users?q=` | ADMIN | search the whole Moodle site by name or email (≥ 2 characters, 30 results) |
| `GET`, `POST /admin/courses/:moodleId/members` | ADMIN reads, SUPERADMIN adds | course members, teachers first; add `{ moodleUserIds, role: TEACHER \| STUDENT }` |
| `DELETE /admin/courses/:moodleId/members/:moodleUserId` | SUPERADMIN | remove someone from a course (204) |
| `POST /registration/students` | public, `REGISTRATION_RATE_LIMIT_PER_HOUR`/IP (5) | ADR-013: `{ firstname, lastname, email, username, password }` → Moodle account (server token) + the same response as `/auth/login`. Taken username / e-mail → `409 CONFLICT` `details: [field]` |
| `POST /registration/teachers` | public, same limit | multipart: identity fields + `phone`, `institution`, `subjects`, `message?` and files `identity`, `credential` (required), `other?` (PDF / JPEG / PNG by content, 10 MB each) → `201 { id, username, submittedAt }`. No Moodle account yet |
| `GET /catalogue/courses` | STUDENT, TEACHER | visible courses the caller is not in, with teachers, the caller's latest request and the enrolment period's state (`window`, ADR-014) |
| `GET`, `POST /enrolment-requests`; `POST /enrolment-requests/:id/cancel` | JWT (create: STUDENT, TEACHER) | my requests; ask to join `{ moodleCourseId, message? }` (one pending per course); cancel a pending one |
| `GET /enrolment-requests/review?moodleCourseId=&status=PENDING\|DECIDED` | TEACHER, ADMIN | requests for the courses the caller teaches in Moodle (admins: all); no course = every course (the Demandes page). `DECIDED` = approved / refused, newest first, 200 max |
| `POST /enrolment-requests/:id/approve`, `/reject` | a teacher of that course in Moodle, or ADMIN | accept → Moodle student enrolment; refuse `{ reason? }` |
| `POST /enrolment-requests/bulk` | TEACHER, ADMIN (each item: a teacher of its course, or ADMIN) | ADR-014: `{ action: APPROVE\|REJECT, ids: [1..100], reason? }` → `{ results: [{ id, ok, request, code, message }], succeeded, failed }`; one failure never stops the others |
| `GET /enrolment-windows` | TEACHER, ADMIN | ADR-014: the courses the caller may review, each with `pending` and its enrolment period |
| `GET`, `PUT /enrolment-windows/:moodleCourseId` | a teacher of that course in Moodle, or ADMIN | the period `{ open, opensAt?, closesAt? }` (no row = always open) with its computed `status` (`OPEN`, `SCHEDULED`, `ENDED`, `CLOSED`); `closesAt` must follow `opensAt` (400). Outside it, `POST /enrolment-requests` → `403 ENROLMENT_CLOSED` |
| `GET /admin/teacher-applications?status=PENDING\|DECIDED`, `GET /admin/teacher-applications/:id` | SUPERADMIN | teacher applications (KYC) |
| `GET /admin/teacher-applications/:id/documents/:docId` | SUPERADMIN | a document's bytes (`no-store`, sandboxed) for the in-app viewer |
| `POST /admin/teacher-applications/:id/approve`, `/reject` | SUPERADMIN | approve `{ courseMoodleIds? }` → Moodle account with the applicant's password, role TEACHER; refuse `{ reason }`. Documents and the encrypted password are deleted after the decision |

Authoring routes are online only (the desktop relays them to central and answers `503` offline). They act in Moodle with the teacher's own token, so Moodle checks the teacher's capabilities; invalid input gets `400 VALIDATION_FAILED` with `details`. Schools install the plugin once: [docs/install/plugin-moodle.pdf](docs/install/plugin-moodle.pdf).

Web clients never sync, so the server keeps each user's Moodle copy fresh on their reads (`MIRROR_MAX_AGE_SEC`, default 180). A user never seen before waits for the first copy, up to 25 s. Otherwise stale data refreshes in the background, and a new submission or grade marks the other party's copy stale.

Error codes: `INVALID_CREDENTIALS`, `UNAUTHENTICATED`, `FORBIDDEN`, `MOODLE_REAUTH_REQUIRED` (prompt for the password, keep local data), `MOODLE_UNREACHABLE` (retry later), `MOODLE_ERROR`, `VALIDATION_FAILED`, and for self-registration (ADR-013) `REGISTRATION_PENDING` / `REGISTRATION_REJECTED` (`details[0]` = reason) on login with the applicant's right password, `REGISTRATION_CLOSED` when a SUPERADMIN closed the form (Administration → Configuration), and `ENROLMENT_CLOSED` (`details[0]` = the period's status) for an enrolment request outside the course's enrolment period (ADR-014).

## Stack notes (things that will bite you)

- **ESM everywhere.** NestJS 12 is ESM. Source files import siblings with a real `.ts` extension (`./foo.ts`), and TypeScript rewrites these to `.js` on build.
- **TypeScript 7** (native compiler). It no longer auto-loads `@types/*`: Node types are enabled in `tsconfig.base.json`.
- **Workspace packages** expose an `@mc/source` export condition. Vite and the tests read TypeScript source, while the Node apps run compiled `dist/`. After changing a package, rebuild with `pnpm build` (or `tsc -b`) before running the server or desktop app.
- **Prisma 7**: connection URLs live in `packages/db/prisma.*.config.ts`, not in the schemas.
- **pnpm build scripts** must be approved in `pnpm-workspace.yaml` → `allowBuilds`.

## Roadmap

| Phase | Content | Cahier |
|---|---|---|
| 0 ✅ | Monorepo skeleton, shared packages, schemas, dev stack | — |
| 1 ✅ | Central server: Moodle-delegated login, encrypted token, reconnect, course import, RBAC | M6, S11 |
| 2 ✅ | Desktop: per-profile SQLite, offline login with lockout, local API; UI per `docs/design/phase2-ui-spec.pdf` (light/dark, FR/EN, keyboard + axe checked) | M3 |
| 3 ✅ | Automatic sync: outbox, device tokens, Moodle mirror, conflicts; plus teacher grading and file submissions (no regression) | M1, S6, S7, S9, S12 |
| 4 ✅ | Superadmin console (web), role overrides, Moodle account creation, server token, announcement banner | M2, M6, S8 |
| 5 ✅ | Offline chat with LiveKit realtime delivery, offline quizzes, gradebook | M4, S9 |
| 6 ✅ build · ⏳ user tests | Windows installer (verified: install, first sync, upgrade, uninstall); usability test plan in `docs/usability/` — the sessions with real users remain to be run | M3, M5, S10 |
