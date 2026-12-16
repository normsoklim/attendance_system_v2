# ANN & Associates — QR Scan Attendance System

**System Guide & Feature Reference**

> A complete guide to the attendance platform: what it does, how each feature works, who can use it, and the small details that make it work day to day.

---

## Table of Contents

1. [What This System Is](#1-what-this-system-is)
2. [Technology Stack](#2-technology-stack)
3. [Getting Started](#3-getting-started)
4. [Roles & Access Control](#4-roles--access-control)
5. [Navigation Map](#5-navigation-map)
6. [CORE FEATURE — Four-Scan Attendance](#6-core-feature--four-scan-attendance)
7. [CORE FEATURE — Attendance Scanning Methods](#7-core-feature--attendance-scanning-methods)
8. [CORE FEATURE — Leave & Permissions](#8-core-feature--leave--permissions)
9. [CORE FEATURE — Attendance Corrections](#9-core-feature--attendance-corrections)
10. [CORE FEATURE — Dashboard & Analytics](#10-core-feature--dashboard--analytics)
11. [CORE FEATURE — Reports & Export](#11-core-feature--reports--export)
12. [CORE FEATURE — Notifications (Telegram, Teams & Email)](#12-core-feature--notifications-telegram-teams--email)
13. [Management — Staff, Departments, Users](#13-management--staff-departments-users)
14. [Management — Schedules & Khmer Calendar](#14-management--schedules--khmer-calendar)
15. [Account — Profile, Appearance, Language](#15-account--profile-appearance-language)
16. [Small Features & Quality-of-Life Details](#16-small-features--quality-of-life-details)
17. [Security Model](#17-security-model)
18. [API Surface](#18-api-surface)
19. [Environment Variables](#19-environment-variables)
20. [Troubleshooting & FAQ](#20-troubleshooting--faq)

---

## 1. What This System Is

A full-stack attendance management platform built for **ANN & Associates Law Firm**. It replaces a single check-in/check-out punch clock with a **four-scan daily attendance model** (morning in, lunch out, afternoon in, end out), and supports multiple independent ways to record those scans:

- **QR code** scanning (permanent, printable poster)
- **GPS geofencing** (mobile, branch-aware)
- **Face recognition** with liveness (feature-flagged)
- **Quick attendance** (one-tap, for trusted devices)
- **Automatic** attendance (server-side, for scheduled/trusted flows)
- **Telegram** bot-driven attendance

Around that core it provides leave requests, attendance corrections, dashboards, reports, exports, staff/department/user administration, work schedules, a Khmer lunar calendar, and notification integrations.

**Branding:** ANN & Associates Law Firm · **Package name:** `attendx-frontend` · **Timezone:** all attendance logic runs on `Asia/Phnom_Penh` wall-clock time.

---

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Framework | Next.js **16.2.2** (App Router), React **19.2.4** |
| Language | TypeScript 5 |
| Styling | Global CSS + feature CSS (`globals.css`, `dashboard.css`, `attendance.css`), Tailwind 4 + Bootstrap 5 available |
| Database | PostgreSQL (Neon) via Prisma **5.22** (`@prisma/adapter-pg` driver adapter) |
| Auth | JWT sessions (`jose`), `bcryptjs` password hashing |
| Data fetching | `@tanstack/react-query` for client queries, snapshot context for attendance data |
| Validation | `zod` |
| Charts | Recharts 3 |
| Face / Vision | MediaPipe FaceLandmarker (`@mediapipe/tasks-vision`) + `@vladmandic/face-api`, models served from `public/models` |
| QR | `jsqr` for camera decoding, `qrcode` for rendering, custom poster canvas |
| Export | `xlsx` (Excel), shared CSV builder, `jspdf` + `html2canvas` (PDF) |
| Files | Cloudinary (default) and optional AWS S3 (`@aws-sdk/client-s3` + presigner) |
| Email | `nodemailer` (SMTP, with Ethereal fallback) |
| Logging | `pino` |
| Calendar | `khmer-chhankitek-calendar` (+ `khmercal`) |
| Deployment | Vercel |

Key source locations:

- Feature UI: [`src/features/`](src/features)
- API routes: [`src/app/api/v1/`](src/app/api/v1)
- Server modules: [`src/server/modules/`](src/server/modules)
- Shared types/constants: [`src/shared/`](src/shared)
- Prisma schema: [`prisma/schema.prisma`](prisma/schema.prisma)

---

## 3. Getting Started

### 3.1 Install

```bash
npm install
```

### 3.2 Configure environment

Copy [`.env.example`](.env.example) to `.env` and fill in the values. At minimum you need `DATABASE_URL` and `DIRECT_URL`. See [Environment Variables](#19-environment-variables).

### 3.3 Prepare the database

```bash
npx prisma migrate deploy     # apply migrations
npx prisma db seed            # seed roles, departments, demo data
```

### 3.4 Run

| Script | What it does |
|---|---|
| `npm run dev` | Dev server on `0.0.0.0:3000` (webpack) |
| `npm run dev:turbo` | Dev server with Turbopack |
| `npm run dev:https` | Dev server with a self-signed HTTPS certificate — **required for phone camera testing** |
| `npm run build` | `prisma migrate deploy` → `prisma generate` → `next build` |
| `npm run start` | Production server |
| `npm run lint` | ESLint |
| `npm run test:leave` | Leave-balance unit tests |
| `npm run test:attendance` | Attendance data unit tests |
| `npm run test:attendance-evaluation` | Attendance evaluation unit tests |
| `npm run db:migrate` / `db:deploy` / `db:generate` / `db:seed` / `db:reset` | Prisma helpers |
| `npm run reminders` | Standalone scheduler ([`scripts/reminder-scheduler.mjs`](scripts/reminder-scheduler.mjs)) for local/self-hosted use. It drives **all three** background jobs: the missed-scan reminder every tick inside the `08:00`–`20:00` window, the **lunch auto check-out** once at/after `14:00`, and the **evening auto check-out** once at/after `20:00` — each guarded so it fires at most once per day. Configure with `NEXT_PUBLIC_APP_URL`, `CRON_SECRET`, and `REMINDER_INTERVAL_MS`. |
| `node scripts/verify-working-hours.mjs` | Self-check for the 8-hour rule. Runs 7 cases (full day, late arrival, early leave, missing lunch, missing afternoon, auto-checkout at 17:00, zero scans) and prints `All 7 cases passed`. |

> `npm run build` runs `prisma migrate deploy` first, so a production build always applies pending migrations. **Never** run `prisma migrate reset` against production.

### 3.5 Mobile / camera note

Camera-based features (QR scan, face enrollment, face login) require a **secure context**. On a phone, open the app over **HTTPS** (or `localhost`). Plain `http://<LAN-IP>` will block `getUserMedia`. Use `npm run dev:https` and accept the self-signed certificate warning, or expose the dev server through a tunnel (ngrok / cloudflared — `*.ngrok-free.app` is already allowed in [`next.config.ts`](next.config.ts)).

---

## 4. Roles & Access Control

The system uses a role table (`Role` / `UserRole`) rather than a single role column, so a user can hold more than one role.

### 4.1 Role list

| Role (DB) | Client value | Meaning |
|---|---|---|
| `SUPER_ADMIN` | `super_admin` | Full system owner; can manage roles and users |
| `ADMIN` | `admin` | Administrative access to staff, reports, dashboards |
| `BOSS` | `boss` | Management oversight; can review and see all staff |
| `HR` | `hr` | Human resources; leave review, departments, schedules |
| `STAFF` | `staff` | Regular employee |
| `INTERNSHIP` | `intern` | Intern; has intern report features |
| `NOT_YET_ROLE` | `not_yet_role` | Newly self-registered, awaiting role assignment |

### 4.2 "Privileged" roles

A single helper, `isPrivilegedRole`, treats **boss, hr, admin, super_admin** as privileged. Privileged users get:

- Access to the dashboard, activity feed, and reports
- Visibility of **all** staff in history, schedules, and corrections
- The ability to submit corrections **on behalf of** other staff
- The ability to review leave requests and corrections

### 4.3 Page access rules

Access is enforced in [`src/shared/navigation.ts`](src/shared/navigation.ts) via `canAccessPage`, and the sidebar additionally hides items per role.

| Page | Who can access |
|---|---|
| Dashboard | Privileged roles (boss, hr, admin, super_admin) |
| Activity | Privileged roles (boss, hr, admin, super_admin) |
| Attendance (scan) | Everyone |
| Face enrollment | Everyone (only shown when face features are enabled) |
| Attendance history | Everyone (own history; boss / super_admin can view all) |
| Attendance correction | Everyone (privileged roles can also file for others) |
| Permissions (leave) | Everyone |
| My permission | HR only |
| Report / Backup | Everyone **except** admin, boss, and hr (i.e. staff, intern, super_admin, not_yet_role) |
| Staff | Privileged roles (boss, hr, admin, super_admin) |
| Departments | Super admin / admin / HR |
| User management | Super admin / boss / admin |
| Schedule | Everyone (the Requests view is privileged) |
| Calendar | Everyone |
| Profile | Everyone |

> **Note:** the sidebar applies a second, stricter filter on top of `canAccessPage`. For example, `user-management` is hidden from HR in the sidebar even though the page-level check would allow it, and `report-backup` is hidden from admin/boss/hr in both places.

### 4.4 Self-registration

New users can register from the login screen. Registration:

1. Requires full name, email, phone (Cambodian format `09X XXX XXX` or `+855 9X XXX XXX`), and a strong password.
2. Optionally lets the user pick **Staff** or **Intern**; leaving it blank assigns `NOT_YET_ROLE`.
3. Sends a **6-digit email OTP** — the account cannot log in until the email is verified.
4. May require **admin approval** before the account becomes active (`pendingApproval`).

---

## 5. Navigation Map

The sidebar groups pages into three sections. Items are filtered per role, so each user sees a different menu.

**Workspace**

| Item | Hidden from |
|---|---|
| Dashboard | staff, intern, not_yet_role |
| Activity | staff, intern, not_yet_role |
| Attendance (scan) | — |
| Face enrollment | everyone, unless `NEXT_PUBLIC_FACE_FEATURES_ENABLED=true` |
| Attendance history | — |
| Attendance correction | — |
| Report / Backup | admin, boss, hr |
| Permissions | — |

**Management**

| Item | Visible to |
|---|---|
| Staff | privileged roles (hidden from staff, intern, not_yet_role) |
| Departments | super_admin, admin, hr only |
| User management | super_admin, boss, admin (hidden from staff, intern, not_yet_role, hr) |
| Schedule | everyone |
| Calendar | everyone |

**Account**
- Profile

**Routes that exist but are not in the sidebar:**

- `/dashboard/my-permission` — the HR-only "My permission" view (same component as Permissions, in `mode="request"`).
- `/dashboard/reset-password` — password reset for the signed-in user.
- **Reports** (`report`) — the daily / weekly / monthly report page. It is **not** a sidebar item; it is reachable through the topbar search (see below) and is gated by `canAccessPage("report")`, which allows privileged roles only.

**Topbar global search:**

- A single search box in the topbar (desktop only) searches **pages and staff** at once.
- **`Ctrl`/`⌘` + `K`** focuses it from anywhere.
- Page results are filtered through `canAccessPage`, so you can never jump to a page your role cannot open. Each page entry also carries hidden keywords (e.g. "leave", "vacation", "sick" for Permissions; "holiday", "khmer" for Calendar), so searching a concept finds the page.
- Staff results match name, role, department, email, phone, card id, and employee type. **boss** and **hr** can search the whole directory; everyone else only matches their own record.
- Keyboard support: `↑` / `↓` to move, `Enter` to open, `Escape` to close. Selecting a staff result navigates to the Staff page with `?search=<name>` pre-filled.
- Matching is accent-insensitive and multi-term (every word must match somewhere).

**URL routes** (the page is derived from the second path segment, so a deep link always lands on the right screen):

| URL | Page |
|---|---|
| `/dashboard` | Dashboard |
| `/dashboard/activities` | Activity |
| `/dashboard/attendance` | Attendance (scan) |
| `/dashboard/face-enrollment` | Face enrollment |
| `/dashboard/attendance-history` | Attendance history |
| `/dashboard/attendance-corrections` | Attendance correction |
| `/dashboard/permissions` | Permissions |
| `/dashboard/my-permission` | My permission (HR) |
| `/dashboard/reports` | Reports |
| `/dashboard/report-backup` | Report / Backup |
| `/dashboard/schedules` | Schedule |
| `/dashboard/staff` | Staff |
| `/dashboard/departments` | Departments |
| `/dashboard/user-management` | User management |
| `/dashboard/calendar` | Khmer calendar |
| `/dashboard/profile` | Profile |
| `/dashboard/reset-password` | Reset password |

> Note the plural/singular mismatch: the **page id** is `activity` / `attendance-correction` / `report` / `schedule`, but the **URL** is `activities` / `attendance-corrections` / `reports` / `schedules`. The layout maps between them with `ROUTE_TO_PAGE` and `PAGE_TO_ROUTE`.

**Access enforcement in the layout:**

- If the signed-in user cannot access the current page, the layout **redirects** to their home page — `dashboard` for privileged roles, `attendance` for everyone else.
- An unauthenticated visit redirects to `/login?callbackUrl=<current path>`, so the user returns to where they were after signing in.
- The redirect only runs after the session has been restored from storage, so a page refresh never kicks a signed-in user out.

**Sidebar extras:**

- **Live attendance panel** — a Phnom Penh clock ticking every second, today's date, and `present / total staff`. Privileged users also see the **pending** count (pending leave + pending corrections).
- **Badges** on nav items for pending counts (capped at `99+`). Privileged users see the **total** pending leave and correction counts; regular users see only **their own** pending counts.
- **System status footer** — "System online · auto-refresh".
- **Sign out** button with a confirmation dialog.
- On mobile the drawer closes automatically after navigating, and `Escape` closes it. The open/closed state is remembered in `localStorage` under `ann-sidebar-open`.
- The brand logo click goes to the role's home page: **dashboard** for privileged users, **attendance** for everyone else.

---

## 6. CORE FEATURE — Four-Scan Attendance

This is the heart of the system. Instead of one check-in and one check-out, each working day has **four scan events**:

| # | Event | Field | Normal time |
|---|---|---|---|
| 1 | Morning check-in | `morningIn` | 08:00 |
| 2 | Lunch out | `lunchOut` | 12:00 |
| 3 | Afternoon check-in | `afternoonIn` | 13:30 |
| 4 | End-of-day check-out | `endOut` | 17:00 |

> The afternoon **window** still opens at `13:00` (the lunch break is fixed at `12:00`–`13:00`), but the **scheduled** afternoon check-in — the minute that decides Early / Normal / Late — is `13:30`. A `13:00`–`13:29` scan is therefore **Early**, `13:30` is **Normal**, and anything after `13:30` is **Late** and requires a reason.

Each event is evaluated **independently**. There is **no tolerance band**: a scan **before** the scheduled minute is flagged **Early**, a scan **after** it is flagged **Late**, and only a scan at the exact scheduled minute is **Normal**. The bands live in `EVENT_TIMING_NORMAL_BANDS` in [`attendanceData.ts`](src/server/modules/attendance/utils/attendanceData.ts:172), where `normalStart === normalEnd` for every event.

### 6.1 Work rules

`WORK_RULES` in [`src/server/modules/attendance/utils/attendanceData.ts`](src/server/modules/attendance/utils/attendanceData.ts:6) is the single source of truth, and it is shipped to the client inside every snapshot (`snapshot.workRules`):

| Rule | Value |
|---|---|
| Work start | `08:00` |
| Work end | `17:00` |
| Lunch start | `12:00` |
| Early check-in allowed before | `07:55` |
| On-time window | `07:55` – `08:00` |
| Late from | `08:01` |
| Days off | `Saturday`, `Sunday` |
| Check-in window (display constant) | `07:30` – `11:59` |
| Check-out window (display constant) | `17:00` – `23:59` |

> **The badge and the daily status now agree on the morning.** `getStatusForCheckIn` (the daily status) treats anything after **08:00** as late, and the per-event Early/Normal/Late badge uses the same **08:00** boundary, so a `08:12` scan is **Late** in both places. The only remaining difference is the *enforcement* threshold: the server still accepts a morning scan without a written reason until `schedule.lateAfter` (`08:15`), so a `08:12` scan is recorded as **Late** but does not demand a reason.

### 6.1.1 Morning check-in — every threshold in one place

A morning check-in is judged by **four independent thresholds**, so the same scan can be "early" for one purpose and "on time" for another. This is the most common source of confusion, so here is the full picture:

| Time | What it controls | Where it comes from |
|---|---|---|
| **before `07:00`** | Scan is **rejected** — "No attendance event is active at this time." The morning window has not opened yet. | `earlyCheckInStartTime` in the company schedule (default `07:00`); `getEventWindow` / `determineEventForScan` |
| **`07:00` – `07:59`** | Accepted, and flagged **Early** on the timeline badge. | `EVENT_TIMING_NORMAL_BANDS.morningIn.normalStart` = `08:00` |
| **exactly `08:00`** | Accepted, timeline badge shows **Normal**. | `EVENT_TIMING_NORMAL_BANDS.morningIn` (`normalStart === normalEnd`) |
| **before `07:55`** | Daily status counts the check-in as **early** (`getStatusForCheckIn` → `"early"`). | `WORK_RULES.earlyCheckInBefore` = `07:55` |
| **`07:55` – `08:00`** | Daily status is **present / on time**. | `WORK_RULES.onTimeFrom` / `onTimeUntil` |
| **before `08:00`** | Scan result message reads **"(Early Checking)"**. | `getScanMessage` |
| **after `08:00`** | Daily status becomes **late**, the timeline badge shows **Late**, and the client reason picker starts requiring a written reason. | `getStatusForCheckIn` → `"late"`; `EVENT_TIMING_NORMAL_BANDS.morningIn.normalEnd`; `requiresAttendanceReason` |
| **`08:00` – `08:15`** | Scan result message reads **"(On Time)"** — still inside the schedule grace period, so no reason is demanded. | `getScanMessage` + `lateAfter` |
| **after `08:15`** | Server **requires a reason** before the scan is accepted; the scan message reads **"(Late)"**. | `lateAfter` in the company schedule (default `08:15`); `determineEventForScan` |
| **after `09:00`** | Past the absent-detection cutoff — the day is treated as **absent** if no check-in exists at all. | `absentDetectionTime` (default `09:00`) |

**Short answer:** a morning check-in counts as an **early check-in** when it is scanned **before `07:55`** (daily status) or **before `08:00`** (timeline badge). The earliest scan the system accepts at all is **`07:00`**.

> The `checkInWindow` value in `WORK_RULES` (`07:30` – `11:59`) is a **display constant** used by the UI copy. The server's real morning window is `earlyCheckInStartTime` → `lunchCheckOutTime` (`07:00` → `12:00`), so a `07:10` scan is accepted even though the display constant says `07:30`.

### 6.2 Daily statuses

The **daily** status is the single summary shown in tables, reports, and exports:

| Status | Meaning |
|---|---|
| `present` | All required scans present and on time |
| `late` | At least one scan was recorded after its scheduled minute |
| `early_leave` | Left before the end of the working day |
| `incomplete` | Missing one or more required scans |
| `absent` | No attendance recorded on a working day |
| `on_leave` | Covered by an approved leave request |
| `half_day` | Half-day leave / half-day attendance |
| `holiday` | Khmer public holiday |
| `day_off` | Weekend |
| `joined_event` | Excused because the employee joined an approved event |

#### 6.2.1 Per-session statuses (stored on every record)

Each of the four sessions is also evaluated **on its own** and persisted, so a missed morning can never overwrite a valid afternoon. The columns are `morningStatus`, `lunchStatus`, `afternoonStatus`, and `eveningStatus`, typed by the `AttendanceSessionStatus` enum:

| Session status | Meaning |
|---|---|
| `PRESENT` | The scan exists and is inside the session's window |
| `COMPLETED` | The session is finished (a check-out was recorded) |
| `PENDING` | The window is still open and no scan has been recorded yet |
| `MISSED` | The window closed with no scan |
| `NOT_ELIGIBLE` | The session does not apply — e.g. no morning check-in means the lunch session is not eligible |
| `ABSENT` | The employee did not work at all that day |
| `AUTO_CHECKOUT_REQUIRED` | The day is still open past the auto-checkout threshold |

The evaluation itself lives in [`attendance-evaluation.ts`](src/server/modules/attendance/attendance-evaluation.ts) as a pure function, and [`session-status.ts`](src/server/modules/attendance/session-status.ts) is the single place that turns that decision into a Prisma payload (`derivedAttendanceUpdate`). **Every** code path that writes a scan timestamp also writes the derived columns, so the four statuses and the 8-hour calculation can never drift from the times they describe:

| Writer | Path |
|---|---|
| QR scan | [`attendance.service.ts`](src/server/modules/attendance/attendance.service.ts) |
| Quick attendance | [`quick-attendance.service.ts`](src/server/modules/attendance/quick-attendance.service.ts) |
| GPS mobile attendance | [`mobile-attendance.service.ts`](src/server/modules/attendance/mobile-attendance.service.ts) |
| Face attendance | [`face-attendance.service.ts`](src/server/modules/attendance/face-attendance.service.ts) |
| Telegram attendance | [`telegram-attendance.service.ts`](src/server/modules/attendance/telegram-attendance.service.ts) |
| Early check-out (lunch + end of day) | [`early-checkout.service.ts`](src/server/modules/attendance/early-checkout.service.ts) |
| Lunch auto check-out (`14:00`) | [`lunch-auto-checkout.service.ts`](src/server/modules/attendance/lunch-auto-checkout.service.ts) |
| Evening auto check-out (`20:00`) | [`auto-checkout.service.ts`](src/server/modules/attendance/auto-checkout.service.ts) |
| Correction approval (all four branches) | [`applyCorrection.ts`](src/server/modules/attendance-corrections/applyCorrection.ts) |
| Absent detection (repair / mark / create) | [`absent-detection/route.ts`](src/app/api/v1/attendance/absent-detection/route.ts) |
| Leave approval | [`permissions/route.ts`](src/app/api/v1/permissions/route.ts) — all four sessions `NOT_ELIGIBLE` |
| Work-schedule approval | [`work-schedule/route.ts`](src/app/api/v1/attendance/work-schedule/route.ts) |
| Legacy QR POST | [`attendance/route.ts`](src/app/api/v1/attendance/route.ts) |

> The only write that deliberately skips the derived columns is the **status-only** `PATCH /api/v1/attendance` (inline status editing in Attendance history). It changes the daily status label and never touches a scan timestamp, so there is nothing to re-derive.

### 6.3 Working-hours calculation

The **business rule** is a plain 8-hour requirement, computed from the four recorded timestamps:

```
Morning   = lunchOut     − morningIn
Afternoon = endOut       − afternoonIn
Total     = Morning + Afternoon

ShortHours = max(0, 8h − Total)
Complete   = Total ≥ 8h
```

- The lunch break is excluded **implicitly** — the gap between `lunchOut` and `afternoonIn` is simply never counted, so no clamping is needed.
- `ShortHours` is the number of minutes still owed. It is `0` for a full day.
- A day is **complete** (`isWorkdayComplete = true`) when `Total ≥ 480` minutes.
- Approved leave days never accrue working hours.

**Worked example** (the reference case used by [`scripts/verify-working-hours.mjs`](scripts/verify-working-hours.mjs)):

| Scan | Time |
|---|---|
| Morning in | `09:00` |
| Lunch out | `12:00` |
| Afternoon in | `13:00` |
| End out | `18:00` |

```
Morning   = 12:00 − 09:00 = 3h
Afternoon = 18:00 − 13:00 = 5h
Total     = 8h  →  ShortHours = 0  →  isWorkdayComplete = true
```

A late arrival still counts honestly: `09:30 → 12:00` + `13:00 → 17:00` = `2.5h + 4h = 6.5h`, so `ShortHours = 1.5h` and the day is **not** complete.

**Persisted columns**

| Column | Meaning |
|---|---|
| `totalWorkedMinutes` | `Total` in whole minutes |
| `shortHoursMinutes` | `ShortHours` in whole minutes (rounded up) |
| `isWorkdayComplete` | `Total ≥ 480` (indexed, so reports can filter without recomputing) |
| `checkoutSource` | `MANUAL` or `AUTO` — whether the end-of-day stamp was recorded by the employee or by the 20:00 job |

> **Two calculators exist on purpose.** `calculateWorkingHours()` implements the rule above and is what the new columns store. The older `calculateWorkingHoursFromEvents()` clamps each half-day to the schedule (`min(lunchOut, 12:00) − max(morningIn, 08:00)`, etc.) and is still used by the existing dashboard and report views, so their historical numbers do not shift. The clamped view never credits time outside `08:00–12:00` / `13:00–17:00`; the rule view credits the real elapsed time.

### 6.4 Late / early scoring

A display-only weighted metric counts **0.5 per flagged session** (`computeLateEarlyDays`, thresholds in `LATE_EARLY_THRESHOLDS`):

- **Morning session** flagged if `morningIn > 08:00` or `lunchOut < 12:00`
- **Afternoon session** flagged if `afternoonIn > 13:30` or `endOut < 17:00`

These thresholds carry **no tolerance** either, so the score agrees with the timeline badge and the daily status.

### 6.5 Absence computation

Absences are not simply "no record". `computeAbsentDates` (shared by the client's Absent column and the server's permission balance, so the two can never drift) builds the list like this:

```
recorded system days
  − approved leave days
  − join-event / half-day days (unless the correction was rejected)
  − weekends and Khmer non-working holidays
  − days before the employee's absence-counting start date
  − today, before the cutoff
  + rejected join-event days
  + rejected leave days with no record
```

Important rules:

- **Absence start date** = the employee's **first recorded day**, falling back to `joinDate`. New hires are never retroactively marked absent.
- **Rejected join-event corrections** count as absences. Detection is by reason text: a rejected correction whose reason starts with `joined event`.
- **Rejected leave requests** count as absences, even when no attendance record exists for those days.
- **Approved leave always wins** — if a day is both approved and rejected, it is excused.
- **Explicit `absent` rows** are included, but only on eligible working days.
- **Final guard** — the result is filtered through `isEligibleWorkingDay`, so a weekend or holiday can never be counted as an absence even if an `absent` row exists.
- **Holiday scope** — `getNonWorkingHolidayKeys` covers **public, religious, and traditional/lunar** holidays (Khmer New Year, Pchum Ben, Visakha Bochea), not just public ones.

### 6.6 Work schedules

Three schedule types exist: `NORMAL`, `AFTERNOON_SHIFT`, and `EARLY`. A schedule can be assigned per employee, and **work-schedule exceptions** override it for specific dates.

---

## 7. CORE FEATURE — Attendance Scanning Methods

All six methods feed the same four-scan model and use the same timing evaluation, so a scan is judged identically no matter how it was captured.

### 7.1 QR code scanning

- The system issues **permanent check-in and check-out tokens** that never expire. The QR panel loads them once and never auto-refreshes (a manual refresh reloads the same permanent codes).
- Employees scan a printed or on-screen QR code with their phone camera (`jsqr`). The scanner reads only the centre **72%** of the frame, throttled to one decode every **180 ms** (~5.5 fps) for speed, downscales each frame to a **420 × 420** canvas, and uses `inversionAttempts: "dontInvert"` (the fast path, since the printed codes are always dark-on-light).
- **Downloadable poster:** any signed-in user (no role gate) can download both codes as a single printable poster. The poster canvas is **1400 × 1000** (`QR_POSTER_W` / `QR_POSTER_H`), and each QR is re-rendered at **1024px** for print quality instead of the 400px on-screen preview.
- **Mobile-safe saving:** the app tries the native share sheet first; if that is blocked (iOS Safari, in-app webviews), it shows a preview dialog with a real download link.
- Scan URLs are built by `buildAttendanceScanUrl`.
- **Gallery upload scanning is disabled** (`GALLERY_SCAN_ENABLED = false`) to prevent employees from scanning a photo of the code from home. The code path still exists but is not rendered.
- **Deep-link auto-submit:** opening a URL containing `attendanceToken` (and optional `category`) starts the scan flow automatically. The pending token is kept in `sessionStorage` (`ann-pending-attendance-token`) so a reload does not lose it.
- QR codes can also be **sent to Telegram** for distribution.

### 7.2 GPS geofencing (mobile)

- Attendance locations are defined in `ATTENDANCE_LOCATIONS` (multiple branches supported).
- The nearest location is chosen with `getNearestAttendanceLocation`.
- **Effective distance = measured distance − (GPS accuracy × 0.5)**, which tolerates normal GPS jitter.
- If the employee is outside every geofence, a **manual branch fallback dialog** lets them pick a branch (recorded for audit).
- The last verified location is cached in `localStorage` under `ann-last-verified-attendance-location:<userId>` for faster subsequent scans.

### 7.3 Face recognition

- Face templates are stored **encrypted with AES-256-GCM** (`FACE_TEMPLATE_ENCRYPTION_KEY`).
- Enrollment uses **MediaPipe FaceLandmarker** running locally in the browser (models in `public/models`).
- **Active liveness** checks are required: blink, turn head, smile.
- Face login and face attendance are **feature-flagged** and hidden by default. Enable with `NEXT_PUBLIC_FACE_FEATURES_ENABLED=true`.
- Known limitation: liveness detection is browser-based and can be defeated by a determined attacker with a video replay; it is a convenience layer, not a biometric security boundary.

### 7.4 Quick attendance

- A one-tap **Quick Check-In** / **Quick Check-Out** button — no QR or face scan needed.
- The employee sends only an **intent** (`"check-in"` or `"check-out"`); the server picks the event with `determineQuickEvent`.
- **The event is constrained to the current time window**, so a 10:00 quick check-in cannot record `AFTERNOON_IN` just because `MORNING_IN` is already done:

| Current time | Window event |
|---|---|
| `earlyCheckInStart` → 12:00 | `MORNING_IN` |
| 12:00 → afternoon start | `LUNCH_OUT` |
| afternoon start → end-of-day start | `AFTERNOON_IN` |
| end-of-day start → midnight | `END_OF_DAY_OUT` |
| before the morning window opens | none (rejected) |

- The window event must also match the intent category — a check-in intent during a check-out window is rejected, and vice versa.
- If the window event is already recorded, the request fails with `ALREADY_RECORDED` ("You have already checked in today.").
- **A GPS location is mandatory** — quick attendance is validated against the office geofence, so it cannot be recorded from home.
- Records the scan with method `QUICK` and the current server time.
- A **late** check-in (morning after the schedule's `lateAfter`, or afternoon after **13:30**) is rejected unless a reason is supplied; the reason is persisted on the record's `note`.

### 7.4.1 Early check-out (two distinct flows)

The single check-out button adapts to the current time:

| When | Flow |
|---|---|
| 08:00 – 12:00, no lunch scan yet | **Early lunch check-out** — records `LUNCH_OUT` with a reason |
| Before 17:00, after check-in | **Early end-of-day check-out** — records `END_OF_DAY_OUT` with a reason |
| At/after 17:00 | Normal quick check-out |

Both early flows open a dedicated modal that requires a reason, and both work from the quick, QR, and face entry points. The endpoint is `POST /api/v1/attendance/early-checkout` with `{ reason, method, session, location }`.

### 7.4.2 Attendance reasons

Some scans require a written reason before they are accepted (`requiresAttendanceReason`). The employee is prompted with a reason picker/input, and the reason is stored on the record. This applies to late check-ins and early check-outs.

### 7.5 Automatic attendance

Server-side attendance creation (method `AUTO`) for scheduled or trusted flows. Two independent jobs run on a cron, and both are **idempotent** — running them repeatedly on the same day is a no-op for anyone who already has the corresponding event.

#### 7.5.1 Lunch auto check-out — `14:00`

| Rule | Behaviour |
|---|---|
| **Eligibility** | A **valid morning check-in must exist**. No morning check-in ⇒ **no lunch check-out at all** (the lunch session stays `NOT_ELIGIBLE`). |
| **Trigger** | No `LUNCH_OUT` recorded by **`14:00`** Phnom Penh. |
| **Recorded time** | **`12:00`** — the scheduled lunch time, not 14:00. |
| **Method** | `AUTO`, with the note "Auto lunch check-out - forgot to check out (recorded 12:00)." |
| **Skipped when** | Not a working day, Khmer holiday, approved leave, a non-working status (`ON_LEAVE` / `HOLIDAY` / `DAY_OFF` / `JOINED_EVENT`), no attendance record, or a lunch scan already exists. |

Why `14:00` and not `12:00`: the lunch window closes at `13:00`, but the employee may still be at lunch. Waiting until `14:00` gives a full hour of grace after the afternoon session opens, so a late **manual** lunch scan is never overwritten by the automatic one. Why the stamp is `12:00`: the employee did work the morning — the missing scan is an administrative gap, not an absence. Stamping the scheduled `12:00` keeps the morning's worked minutes correct and prevents a phantom 2-hour lunch from inflating the day.

#### 7.5.2 Evening auto check-out — `20:00`

| Rule | Behaviour |
|---|---|
| **Eligibility** | A **valid afternoon check-in must exist**. |
| **Trigger** | No `END_OF_DAY_OUT` recorded by **`20:00`** Phnom Penh. |
| **Recorded time** | **`17:00`** — the scheduled end of day. |
| **Short hours** | Computed from the **recorded `17:00`**, not from `20:00`. An employee who started at `09:00` and is auto-closed at 20:00 still shows `7h` worked and `1h` short. |
| **Method** | `AUTO`, and `checkoutSource` is set to `AUTO` on the record. |

#### 7.5.3 Choosing the job

`POST /api/v1/attendance/auto-checkout` runs **one** of the two jobs, selected by `?phase=`:

| Request | Job |
|---|---|
| `?phase=lunch` | Lunch auto check-out |
| `?phase=evening` | Evening auto check-out |
| no `phase` | Inferred from the clock — `lunch` before `17:00`, `evening` from `17:00` |

Both jobs write the four session statuses and the 8-hour calculation through `derivedAttendanceUpdate()`, so an auto-closed day is indistinguishable in shape from a manually scanned one — only `checkoutSource` and the event `method` reveal that it was automatic.

### 7.6 Telegram attendance

- Employees can link their Telegram account and scan/record attendance through the bot.
- Method recorded as `TELEGRAM`.

### 7.7 Attendance page behaviour

The Attendance page is the primary daily screen.

- **Live Phnom Penh clock** in the header, updated every second.
- **My Attendance card** — a four-step timeline (In → Lunch → Back → Out) where each completed step shows its time and an **Early / Normal / Late** badge from `getEventTimingStatus`.
- **Status badge** — "Completed today", "Morning in at HH:MM — scan end out", or "Not checked in".
- **Late warning** — shows how many minutes late the current check-in would be.
- **Office QR codes card** — the two permanent QR codes plus the poster download.
- **Today Attendance list** (privileged roles only) — every staff member with their four scan times and timing badges, plus six clickable summary chips: **Present, Late, Absent, Joined Event, Permission, Incomplete**. Clicking a chip filters the list; clicking it again clears the filter. A filter bar appears while a chip is active, showing the filtered count and a **Clear filter** button, and your own row is highlighted with a **"You"** marker.
- **Button states follow the day's progress** — the check-in button stays enabled until **both** the morning and afternoon check-ins exist (so an afternoon check-in is still possible), the check-out button disables once `endOut` is recorded, and the camera/face buttons disable once the day is fully checked in and out.
- **Optimistic updates** — a successful scan patches the local record immediately so Today Attendance updates instantly, while the background refresh runs in parallel. Server values win once they land.
- **Sound feedback** — distinct tones synthesized with the Web Audio API (`playSound`): on-time check-in, late check-in, check-out, early check-out, permission request, permission approved, and permission rejected. Audio is unlocked on the first tap/click to satisfy mobile autoplay rules.
- **Loading dialogs** — a "Submitting…" dialog appears during the request and is replaced by a success or error dialog on every code path.

### 7.8 Supporting endpoints

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/attendance/scan` | Generic scan (QR / quick / face) |
| `POST /api/v1/attendance/quick` | Quick attendance |
| `POST /api/v1/attendance/mobile` | GPS mobile attendance |
| `GET /api/v1/attendance/qr/current` | Current QR token |
| `GET /api/v1/attendance/qr/display` | QR poster data |
| `POST /api/v1/attendance/send-qr-telegram` | Send QR to Telegram |
| `GET /api/v1/attendance/today` | Today's record for the user |
| `POST /api/v1/attendance/auto-checkout` | Auto close open days — `?phase=lunch` (14:00) or `?phase=evening` (20:00); inferred from the clock when omitted |
| `POST /api/v1/attendance/early-checkout` | Early checkout (lunch or end-of-day) with reason |
| `POST /api/v1/attendance/absent-detection` | Mark absences |
| `POST /api/v1/attendance/missed-reminder` | Remind about missed scans |
| `GET /api/v1/attendance/history` | History data |
| `POST /api/v1/attendance/work-schedule` | Assign work schedule |

---

## 8. CORE FEATURE — Leave & Permissions

The Permissions page handles leave requests and their review.

### 8.1 Leave types

| Type | Notes |
|---|---|
| `annual` | Annual leave |
| `sick` | Sick leave — **requires a supporting document** |
| `maternity` | Maternity leave |
| `unpaid` | Unpaid leave |
| `special` | Special leave |

### 8.2 Request form

- **Duration options:** `0.5, 1, 1.5, 2, 3, 4, 5` days.
- **Half-day requests** — any non-integer duration (`days % 1 !== 0`, so 0.5, 1.5, …) — require choosing a **session**: morning or afternoon. The chosen session is appended to the reason text as `(Morning)` / `(Afternoon)` so approvers can see it, and is also sent as `halfDaySession`.
- **Reply email** — prefilled from the signed-in user's email; the reviewer's Gmail draft goes to this address.
- **Auto-calculated dates** (both read-only in the form):
  - `toDate = fromDate + ceil(days) − 1` — a 0.5-day leave still occupies one calendar day, so 1.5 days spans 2 calendar days.
  - `returnDate` — for a **morning** half-day the employee returns the **same day**; for an **afternoon** half-day or a full day, the **following calendar day**. (Plain `+1 day`; weekends are not skipped.)
- **Validation:**
  - Staff member, leave type, days, and from-date are required
  - Half-day session required for fractional days
  - To-date and return-date ordering is checked (`toDate ≥ fromDate`, `returnDate ≥ fromDate`, `returnDate ≥ toDate`)
  - Requester email must be valid
  - Reason is required and must be at least 3 characters
  - Sick leave requires a document
  - Document must be ≤ 5 MB (`image/*`, `.pdf`, `.doc`, `.docx`, `.xls`, `.xlsx`)
- **Summary chips** at the top of the page: total / pending / approved / rejected, derived from the same list the table renders.
- **Search** filters by staff name, reason, leave type, status, and dates.
- **Sound feedback:** `permission-request` on a successful submit, `permission-rejected` on failure, and `permission-approved` / `permission-rejected` when a reviewer decides.

### 8.3 Sick-leave documents

- Uploaded with the request as `multipart/form-data`.
- **File signature validation** on the server (not just extension).
- Preview support:
  - Images → shown in a dialog
  - PDFs → rendered in an iframe (Cloudinary `/image/upload/` rewritten to `/raw/upload/`)
  - Other types → generic preview
- All document URLs pass through `isSafeHttpUrl` before being rendered.

### 8.4 Review workflow

- Reviewers (`boss`, `hr`, `admin`, `super_admin`) see **all** requests plus their own form.
- Regular staff see **only their own** requests.
- Actions: **Approve** or **Reject**, with an optional **manager comment**.
- Review metadata is stored: `reviewedBy`, `reviewedAt`, `managerComment`.
- **Unread indicator:** a request is "new" when it is `pending` and `readAt` is null. Reviewers can **mark as read** in bulk (`PATCH { action: "mark-read", ids }`).

### 8.5 Gmail draft reply

After reviewing, a reviewer can generate a **pre-filled Gmail draft** via a compose URL:

```
https://mail.google.com/mail/?view=cm&fs=1&to=...&su=...&body=...
```

This opens Gmail with the recipient, subject, and body already filled in — no SMTP configuration required.

### 8.6 Pagination

Requests are paginated at **10 per page**.

---

## 9. CORE FEATURE — Attendance Corrections

When a scan is missing or wrong, employees file a correction request.

### 9.1 Two correction kinds

| Kind | Purpose |
|---|---|
| `time` | Fix the four scan times for a specific date |
| `event` | Excuse a day because the employee joined an approved event |

**Event corrections** support:

- Full-day or half-day
- Morning or afternoon session
- Auto-calculated **return date**

### 9.2 Who can submit

- Any employee can submit a correction for **themselves**.
- **Privileged roles** can submit on behalf of **another staff member**.

### 9.3 Review

- Approve or reject with a **manager comment**.
- Review history is paginated at **10 per page**.
- Approved `time` corrections overwrite the four scan times.
- Approved `event` corrections mark the day as `joined_event` and exclude it from absences.
- Rejected corrections leave the day counted as an absence.

### 9.4 Draft protection

In-progress corrections are saved to `sessionStorage` under `ann-attendance-correction-draft`, so an accidental navigation or refresh does not lose the form.

### 9.5 Entry points

- The **Attendance correction** page
- Directly from a row in **Attendance history** (for `absent`, `late`, `early_leave` rows) — the row pre-fills the draft

---

## 10. CORE FEATURE — Dashboard & Analytics

The dashboard is the management overview.

### 10.1 Stat cards

Four cards — **Present**, **Late**, **Absent**, **Attendance rate**. Each card is **clickable** and opens a filtered list of the staff behind that number (the rate card lists everyone who checked in at least once in the period).

### 10.2 Filters

- **Period:** day / week / month, with ◀ ▶ steppers to move one day, one week, or one month at a time.
- **Department** — loaded live from `/api/v1/departments`, so departments with no staff or no records still appear.
- **Working-hours filter:** `all` / `full` (≥ 8h per complete day) / `under` (< 8h) / `incomplete` (day still missing scans).
- **Search** by employee name.
- **Pagination:** 10 per page; resets to page 1 whenever the date, period, department, or working-hours filter changes.

### 10.3 Charts

- **Stacked bar by department** — present / absent / late / permission / joined_event. Buckets are mutually exclusive, and `incomplete` / early-out staff are folded into **present** because they did attend.
- **Donut** — status distribution.
- **Trend line** — in day mode it plots the trailing 7 working days; in week/month mode it plots one point per working day in the period (month mode labels points by day-of-month).

Legend items are interactive: hover to highlight, click to toggle a series.

### 10.4 Detail views

- **User detail dialog** — profile information plus attendance detail.
- **Staff detail panel** — the four scan times, total working hours, lunch break, and any missing scans.
- In period mode the panel lists **every day** of the period with its status, scan times, and hours, and the row shows per-status day counts instead of single-day values.

### 10.5 Attendance rate

```
rate = checkedIn / expectedEmployees × 100
```

In period mode, the denominator becomes **expected staff-days** rather than headcount, and each staff member's expected days start at their own absence-counting start date.

### 10.6 Period working dates

`getPeriodWorkingDates` excludes weekends, Khmer public holidays, and future dates, so the rate is never diluted by non-working days.

### 10.7 Export

The dashboard exports the current view as **CSV**, **Excel**, or **PDF**:

- `buildDashboardCsvSpec` → `downloadModernCsv` / `downloadExcel` / `printStyledTablePdf`
- In period mode, per-scan columns are replaced by **per-status day counts**
- Filenames: `attendance-dashboard-<date>` in day mode, `attendance-dashboard-<from>-to-<to>` in period mode
- The PDF is a print-based A4 landscape table with a branded header, meta block, and summary totals
- The export respects the **current filters** — only the visible rows are exported

---

## 11. CORE FEATURE — Reports & Export

### 11.1 Reports page

Three tabs — **Daily Report**, **Weekly Report**, **Monthly Report**. The page opens on **Monthly** by default.

| Tab | Stat cards | Table |
|---|---|---|
| **Daily** | Total staff, present, late, absent, on leave, attendance rate | Per-staff four scans (check-in, lunch out, afternoon in, check-out), working hours, status |
| **Weekly** | Week start, total present, total late, total absent, total on leave | One row per day of the week (Mon–Sun) with present / late / absent / on-leave / total staff |
| **Monthly** | Total working days, present days, absent days, late days, total working hours, approved leave days, average attendance rate | Per-staff present / absent / late / leave days, working hours, attendance rate |

**Filters**

- **Date** (daily and weekly) or **Month** (monthly). The month list is built from months that actually have records or leave, plus every month of the current year, newest first.
- **Department** — options are derived from the staff in the snapshot.
- **Search employee** — case-insensitive name match.

**Status handling in the daily table**

- A day with no check-in becomes **On Leave** when an approved leave covers the date, otherwise **Absent** (subject to the absence start-date guard).
- `joined_event` and `half_day` are treated as **excused** days and are never overridden to absent.
- Approved leave days never accrue working hours.
- Present counts include `joined_event`; the attendance rate is `(present + late) / total staff`.

**Export modal** (opened from the Export button, `Escape` closes it)

| Format | Output |
|---|---|
| **Excel** | Real `.xlsx` via the shared writer |
| **CSV** | Rectangular, padded matrix: title, meta block, header, rows, footer |
| **PDF** | Print-based A4 **landscape** sheet with a branded gradient header, meta cards, striped table, and footer |

Filenames:

- `daily-report-<YYYY-MM-DD>.xlsx` / `.csv` / `.pdf`
- `weekly-report-<start>-to-<end>.xlsx` (PDF and CSV use the week start only)
- `monthly-report-<YYYY-MM>.xlsx` / `.csv` / `.pdf`

**Profile image modal** — clicking a staff avatar opens a large photo with the person's name and role.

### 11.2 Attendance history page

The most flexible reporting surface.

**Range modes:** day / week / month / year

- **Custom date range** overrides the mode range when both ends are set.
- **Year mode** aggregates the chart into 12 monthly buckets (365 daily bars would be unreadable).
- **"All users" mode** (boss / super_admin) shows one row per employee per day, with a larger page size (25, or 31 in year mode).
- **Status filter** is applied before pagination so page counts stay correct.
- **Inline status editing** for admin / hr / boss / super_admin (`PATCH /api/v1/attendance`).
- **Chart** — stacked bars for present / late / absent / permission, with a custom card tooltip showing totals and rate.
- **People strip** — horizontally scrollable staff selector.

**Export dialog:**

- Granularity: daily / weekly / monthly / yearly
- Scope: all users or selected user
- Format: CSV / Excel / PDF
- Filename pattern: `attendance-<granularity>-<from>-to-<to>-<scope>`

### 11.3 Report / Backup page

One page, two tabs, two different experiences depending on role (`isReportAdmin` = **boss, hr, super_admin**):

| Viewer | Reports tab | Backup tab |
|---|---|---|
| Staff / intern / not_yet_role | **My Reports** — submit and track their own reports | **My Reports** backup only |
| boss / hr / super_admin | **Intern Reports** — day-by-day tracking of every intern | All scopes (intern reports, attendance, leave, staff directory, full) |

> **Access quirk worth knowing:** `canAccessPage("report-backup")` blocks `admin`, `boss`, and `hr`, while `isReportAdmin` includes `boss` and `hr`. In practice only **super_admin** reaches the admin view through the sidebar; `admin` cannot open the page at all.

### 11.4 Intern reports

- **Categories:** `IT`, `LEGAL`, `ADMIN`, `OTHER`. **Statuses:** `SUBMITTED`, `REVIEWED`.
- **Field limits:** title 120 chars, blockers 1500, next plan 1500, admin comment 500.
- **Attachments:** up to **5 files**, **4 MB each**, restricted to `pdf`, `doc`, `docx`, `ppt`, `pptx`, `xls`, `xlsx` (kept under serverless request-body limits).
- **Look-back periods:** 7 / 14 / 30 days.
- Files are stored and served through `/api/v1/intern-reports/files/[fileId]`.
- Reviewers can leave an **admin comment** and mark a report `REVIEWED`; the intern summary shows report count, pending count, and last report date.

### 11.5 Backup

- **Scopes:** `my-reports` (everyone), plus `intern-reports`, `attendance`, `leave`, `staff-directory`, and `full` (admin only).
- **Formats:** `json` or `csv` — CSV is disabled for the `full` scope.
- **Periods:** 30 / 90 / 365 days (max 366). `staff-directory` is undated.
- **Privacy-safe by design** — a backup never contains passwords or sessions, face data, QR codes or signing secrets, GPS locations, phone numbers or emails, uploaded attachments or medical documents, or internal account IDs.
- **Device-aware saving:** on desktop the file downloads straight to Downloads; on phones/tablets the app asks for a tap and uses the share sheet ("Save to Files").
- The last backup timestamp and filename are remembered in `localStorage` under `ann-last-backup:<userId>`.

---

## 12. CORE FEATURE — Notifications (Telegram, Teams & Email)

The system delivers the same reminder through **three independent channels** — **Email**, **Telegram**, and **Microsoft Teams** — and tracks each channel separately, so a failure in one never blocks or duplicates the others.

### 12.1 Telegram

- **Bot alerts** for attendance events, reminders, and approvals.
- **Account linking** via a deep link with a one-time token (`TelegramLinkToken`).
- **Reminders toggle** per user (`telegramRemindersEnabled`).
- **Reminder log** (`AttendanceReminderLog`) prevents duplicate reminders.
- Webhook: `POST /api/v1/telegram/webhook`; linking: `POST /api/v1/telegram/connect`.
- **Telegram login** is also supported as a sign-in method.

### 12.2 Microsoft Teams

- **Adaptive Cards** posted to configured channels.
- **1:1 reminders** to individual employees.
- Gated by `TEAMS_ENABLED`.
- Webhook: `POST /api/v1/teams/webhook`; connect: `POST /api/v1/teams/connect`.
- Channel selection: `TEAMS_*_CONVERSATION_ID` (e.g. attendance, sick-leave channels).

### 12.2.1 Email

- Sent through the same SMTP transport used for OTP and password reset (`nodemailer`).
- Requires an **email address on the account**; the per-user toggle is `emailRemindersEnabled` (default `true`).
- If SMTP is not configured the app falls back to an Ethereal test account, so email reminders are logged rather than delivered — see [§19.5](#195-email-smtp--otp).

### 12.3 In-app notifications (notification bell)

The bell in the topbar is a **derived** feed — it is computed from the snapshot, not stored in a notifications table.

**What privileged users (super_admin, admin, hr, boss) see:**

- Every **pending** leave request (unread until `readAt` is set)
- Every **approved / rejected** leave decision
- Every **pending** attendance correction
- One item per **recorded scan** for every staff member today
- **Missed-scan alerts** — one per forgotten required scan, evaluated independently per slot:

| Slot | Deadline |
|---|---|
| Morning check-in | 12:00 |
| Lunch check-out | 12:30 |
| Afternoon check-in | 17:00 |
| End-of-day check-out | 17:00 |

**What regular users (staff / intern with a staff profile) see:** only their own leave status changes, their own correction status changes, and their own scans for today.

**Behaviour details:**

- Read state is stored in `localStorage` under `ann-notifications-read` (an array of notification IDs), so it survives reloads but is per-browser.
- **Mark all read** and per-item **mark as read** are available; clicking an item marks it read and navigates to the relevant page.
- The list is capped at the **30 most recent** items, with a "Showing 30 of N" footer.
- Timestamps are relative ("Just now", "12m ago", "Yesterday", "3d ago") and fall back to an absolute date after a week.
- A **sound + shake** plays when the unread count increases (not on first load).
- The feed re-derives when the tab regains focus, so a fresh scan shows up without waiting for the 30-second refresh.
- Missed-scan alerts are skipped on **weekends** and for staff on **approved leave** for that day.
- The sidebar separately shows **pending request counts** live.

**Boss late-check-in alert (dormant):** `BossLateAlertWatcher` is mounted for **boss** / **super_admin** and, on load, reads a queue from `sessionStorage` under `ann-boss-late-alerts`, shows one warning dialog listing the entries ("N Late Check-ins"), then clears the queue. In the current codebase **nothing writes that key**, so the dialog never appears — the component is a ready-made hook for a future late-scan push, not an active feature.

### 12.4 Three-channel delivery ledger

Reminders are not "send and hope". Every attempt is recorded **per channel**, so the system knows exactly which channel succeeded, which failed, and which still needs a retry.

#### 12.4.1 The two enums

| Enum | Values | Purpose |
|---|---|---|
| `ReminderChannel` | `EMAIL`, `TELEGRAM`, `TEAMS` | Which transport carried (or should carry) the message. |
| `ReminderStatus` | `PENDING`, `PROCESSING`, `SENT`, `DELIVERED`, `FAILED`, `SKIPPED` | The lifecycle of a single channel attempt. |

`ReminderStatus` in detail:

| Status | Meaning |
|---|---|
| `PENDING` | Row exists, nothing attempted yet. The default for a new row. |
| `PROCESSING` | A worker has claimed the row and is sending right now. Prevents two concurrent cron runs from double-sending. |
| `SENT` | The provider accepted the message. |
| `DELIVERED` | The provider confirmed delivery (used when a channel can report it). |
| `FAILED` | The send threw or returned false. **Retryable** — the next in-window tick will try again. |
| `SKIPPED` | Deliberately not sent (e.g. the channel became unavailable). **Terminal** — never retried. |

#### 12.4.2 One row per (user, day, event, channel)

`AttendanceReminderLog` is a **per-channel ledger**, not a single "reminded" flag:

```prisma
model AttendanceReminderLog {
  id        String              @id @default(cuid())
  userId    String
  workDate  DateTime
  eventType AttendanceEventType
  channel   ReminderChannel

  status        ReminderStatus @default(PENDING)
  sentAt        DateTime?
  deliveredAt   DateTime?
  errorMessage  String?
  attemptCount  Int            @default(0)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([userId, workDate, eventType, channel])
  @@index([workDate])
  @@index([workDate, eventType])
  @@index([userId, workDate])
  @@index([status])
}
```

The `@@unique` constraint is the idempotency guarantee: a given employee can have **at most one row** for a given day + event + channel, so a reminder can never be sent twice on the same channel for the same missed scan.

#### 12.4.3 Atomic claim — why concurrent cron runs are safe

`deliverReminder()` in [`delivery.service.ts`](src/server/modules/notifications/delivery.service.ts) claims a row with a **conditional `updateMany`**:

```ts
updateMany({
  where: { id, status: { in: [PENDING, FAILED] } },
  data: { status: PROCESSING, attemptCount: { increment: 1 }, errorMessage: null },
})
```

Only the worker whose `updateMany` reports `count === 1` owns the send. A second worker that arrives at the same moment sees `count === 0` and backs off (`CLAIM_LOST`). A row already in `SENT`, `DELIVERED`, or `SKIPPED` is **terminal** and is never re-claimed. The first attempt creates the row directly in `PROCESSING`; a `P2002` unique-constraint error is treated as "another worker won the race", not as a failure.

#### 12.4.4 Retry only the failed channel

This is the core rule of the design:

> **If Email fails, retry Email only. Do not resend Telegram and Teams.**

Because each channel has its own row, the retry logic is simply "find rows that are `FAILED` and try them again". Channels already in `SENT` / `DELIVERED` are skipped by the claim guard, so they are never re-sent.

| Scenario | Email | Telegram | Teams | Next tick does |
|---|---|---|---|---|
| All three succeed | `SENT` | `SENT` | `SENT` | Nothing — all terminal |
| Email fails, others succeed | `FAILED` | `SENT` | `SENT` | Retries **Email only** |
| Telegram not linked | `SKIPPED` | `SENT` | `SENT` | Nothing — `SKIPPED` is terminal |
| Email fails 3× | `FAILED` (attempt 3) | `SENT` | `SENT` | Gives up — `MAX_DELIVERY_ATTEMPTS` reached |

`MAX_DELIVERY_ATTEMPTS = 3`. After the third failed attempt the row stays `FAILED` with the last `errorMessage` recorded, and the delivery service stops claiming it. The failure is visible in the ledger for an administrator to inspect.

#### 12.4.5 `enabled` vs `available` — two different questions

A channel is only used when it is **both** enabled by preference **and** actually reachable. [`notification-preferences.ts`](src/server/modules/notifications/notification-preferences.ts) resolves each channel into four flags:

| Flag | Question it answers |
|---|---|
| `enabled` | Did the admin (or the user) turn this channel on? |
| `available` | Can this channel physically reach the person right now? |
| `active` | `enabled && available` — the only state in which a send is attempted. |
| `reason` | Why the channel is not active, as a machine-readable code. |

The five reason codes:

| Reason code | Meaning |
|---|---|
| `DISABLED_BY_PREFERENCE` | The per-user toggle is off. |
| `NO_EMAIL_ADDRESS` | Email is enabled but the account has no email address. |
| `TELEGRAM_NOT_CONNECTED` | Telegram is enabled but no `telegramChatId` / `telegramId` is stored. |
| `TEAMS_NOT_CONNECTED` | Teams is enabled but no `teamsConversationId` / `teamsServiceUrl` is stored. |
| `TEAMS_INTEGRATION_DISABLED` | `TEAMS_ENABLED` is `0`, so every Teams send is a no-op. |

`describeBlockReason()` turns a code into a human-readable label for the admin UI. If **no** channel is active for an employee, the reminder job records them in the `unlinked` list and moves on — it does not create ledger rows for channels that could never have been sent.

#### 12.4.6 Admin-configurable preferences

Each employee has three independent toggles, **all ON by default**:

| Column | Default | Channel |
|---|---|---|
| `emailRemindersEnabled` | `true` | Email |
| `telegramRemindersEnabled` | `true` | Telegram |
| `teamsRemindersEnabled` | `true` | Teams |

The design decision: **the Admin chooses which channels each employee receives reminders through, and all three are enabled by default when available.** A channel that is enabled but unreachable simply resolves to `active: false` with a reason code — it never causes an error.

Administrators manage these through:

```
GET   /api/v1/staff/:id/notification-preferences
PATCH /api/v1/staff/:id/notification-preferences
```

- **`GET`** returns the resolved state of all three channels: `{ channel, enabled, available, active, reason, reasonLabel }`.
- **`PATCH`** accepts `{ email?, telegram?, teams? }` as booleans. An **omitted key is left unchanged**, so a UI can send only the toggle that moved. Non-boolean values and an empty body are rejected.
- Restricted to **hr, admin, boss, super_admin**.
- Every change is written to the security log as a `ROLE_CHANGED` event with `reason: "notification_preferences_updated"`, so preference changes are auditable.

#### 12.4.7 How the cron uses all of this

`GET|POST /api/v1/attendance/missed-reminder` is **channel-agnostic** — it does not know or care which channels exist. For each employee with a missed event it:

1. Builds a `deliveredByEvent` map from existing ledger rows, counting only `SENT` and `DELIVERED` as "already done".
2. Resolves `activeReminderChannels(user)` once per employee.
3. Skips the employee entirely (and records them as unlinked) when no channel is active.
4. Loops over the active channels and calls `deliverReminder()` for each, passing a `send` closure that switches on the channel.

Adding a fourth channel therefore means adding an enum value, a `send` branch, and a preference column — the cron loop itself does not change.

---

## 13. Management — Staff, Departments, Users

### 13.1 Staff

The staff page is a directory for privileged roles, and a **"My Profile"** summary for `staff` / `intern` (the page title switches automatically).

**Directory features**

- **Tabs:** All / Staff / Interns, each with a live count.
- **View toggle:** grid cards or a list table (the table has one column per attendance status plus a permission column).
- **Search** by name (also accepts a `?search=` query param) and a **month filter** that scopes the per-staff statistics.
- **Pagination:** 10 per page, shared by both views.
- **Inline employment-status change** — a select in each row/card saves immediately (`savingStatusId` guards double submits).
- **Row actions menu** (⋮):
  - **Edit / Sign contract** — opens the profile dialog
  - **Send QR** — sends the check-in or check-out QR to the employee's Telegram (or email); disabled with an explanatory tooltip when the employee has neither channel
  - **Remove** — confirmation dialog, then deletes the staff record
- **Detail dialog** — profile fields plus six stat tiles: **Present, Late, Absent, Early, Join event, Late/Early score**.

**Profile dialog fields**

- Photo (upload / change / remove, with a hint line), email, phone, gender, date of birth
- **Work role** — read-only (roles are managed in User management)
- **Start date / end date** — validated so the range is coherent (`invalidDateRange` dialog on failure)
- **Employment status** — from `EMPLOYMENT_STATUSES`
- **Department** — dropdown loaded live from `/api/v1/departments` (shows a load-failed hint if the request fails)
- Address (hidden in the restricted "core" variant of the dialog)

**Permission allowance**

Every employee gets a fixed **18 days per calendar year** (`ANNUAL_PERMISSION_DAYS`). The rules live in [`src/server/modules/permissions/leaveBalance.ts`](src/server/modules/permissions/leaveBalance.ts:17) as pure functions, so the same numbers are used everywhere.

| Category | How it is counted |
|---|---|
| **Approved leave** | One day per **unique eligible working day** covered by the request. Overlapping requests are de-duplicated, and only days inside the current year count. |
| **Rejected leave** | A flat **1 day per request** — but only **24 hours after `reviewedAt`** (`REJECTED_PENALTY_MS`), and only if the request contains at least one eligible working day. A weekend-only request never deducts. |
| **Absent** | Taken from `computeAbsentDates` (see [§6.5](#65-absence-computation)), so the Absent column and the balance can never disagree. |

- **Eligible working day** = Monday–Friday **and** not a Khmer non-working holiday (`isEligibleWorkingDay`).
- `used = min(18, approved + rejected + absent)` and `remaining = max(0, 18 − used)`.
- The **breakdown** line keeps the real approved / rejected / absent numbers even when the total exceeds 18 — only `used` is clamped, so an over-quota employee still sees the true figures.
- **Exempt roles** — `super_admin`, `admin`, and `boss` never consume days (`isPermissionExemptRole`); their card shows "not counted" instead of a balance.
- The detail view shows `remaining / total`, `used`, the allowance label, and the breakdown.
- Range iteration is guarded at **3660 days** (~10 years) so a malformed range can never hang the request.

### 13.2 Departments

- **Table columns:** name, description, sort order, member count, actions.
- **Search** matches both name and description.
- **Create / edit dialog** with three fields:
  - **Name** (required)
  - **Description** (optional, shown as `—` when empty)
  - **Sort order** — a numeric string with a hint line; lower numbers sort first
- **Delete** with a confirmation dialog.
- **Responsive:** the table collapses into mobile cards that show the name, description, sort-order badge, and member count.
- Department membership drives dashboard filters and report grouping.

### 13.3 User management

Visible to **super_admin, boss, admin** only (`MANAGEABLE_ROLES`). Anyone else sees an "only super admin" empty state.

**User list**

- Columns: avatar, name (with a **"You"** marker on your own row), contact (email + phone), department + position, role pill (colour-coded per role), action.
- **Search** across name, email, phone, role label, department, and position.
- **Pagination:** 10 per page, resetting when the filtered list length changes.
- **Auto-refresh every 30 s** (toggleable) plus a manual **Refresh now** button and a "last updated" timestamp. Background refreshes are silent — the full-page loader only appears on the first load.
- **Responsive:** the table becomes mobile cards with the same information.
- Clicking a row (or pressing Enter / Space) opens the detail modal.

**Detail / assign-role modal**

- User picker (pre-selects the clicked user) and a read-only info block: photo or initial avatar, name, department · position, email, phone, department, position, current role, joined date.
- **Assigned role** dropdown — options come from `creatableRoles(actorRole)`, so you can only grant roles your own role is allowed to create. Labels are translated and fall back to the `Role` table label.
- Choosing `not_yet_role` shows an inline warning.
- **Self-demotion guard** — you cannot change your own role away from `super_admin` (`cannotDemote` dialog).
- The submit button is disabled when the role is unchanged and reads "Role unchanged".
- **Delete** appears only for `staff`, `intern`, and `not_yet_role` (`DELETABLE_ROLES`) and never for your own account. Boss, HR, and Super Admin are protected from deletion here.

**Related endpoints**

- `GET/PATCH/DELETE /api/v1/super-admin/roles` — list users + roles, assign a role, delete a user
- `GET/POST /api/v1/admin/roles` — role administration
- `POST /api/v1/auth/users/[id]/approve` — approve a pending registration
- `POST /api/v1/admin/reset-password` — reset a user's password
- `GET/POST /api/v1/admin/office-locations` — manage office locations used by GPS attendance

### 13.4 Activity feed

A unified, chronological feed of:

- **Attendance** records
- **Permission** (leave) requests
- **Correction** requests

Features:

- Filter chips per kind (click again to clear)
- Search across title, detail, staff name, and status
- Capped at the **40 most recent** events
- Click any item for a **detail modal** with all fields (including document links)

---

## 14. Management — Schedules & Khmer Calendar

### 14.1 Schedule page

Four views:

| View | Contents |
|---|---|
| **Weekly** | Seven day cards with working time 08:00–17:00, permission and correction boxes, holiday badges, day-off markers |
| **Monthly** | Calendar grid with holiday / weekend / workday status and permission/correction dots |
| **Daily** | All staff rows (privileged) or own row, with permission and correction columns; 10 per page |
| **Requests** | Merged permission + correction list with status filters (pending / approved / rejected / all), search, auto-refresh every 30s, manual refresh, 10 per page |

The page also shows an **attendance-rules card** summarizing the morning and afternoon scan windows.

### 14.2 Khmer calendar

A read-only Cambodian calendar view (`KhmerCalendar`) built on `khmer-chhankitek-calendar`.

- **Header** — the current month and year rendered in Khmer (`km-KH-u-ca-buddhist`), with ◀ ▶ month navigation.
- **Grid** — seven Khmer weekday headers (`អា ច អ ព ព្រ សុ ស`), one cell per day showing the Gregorian day number, the lunar day (`moonDayKhmer` + `moonStatus`), and a moon-phase icon.
- **Cell states** — `weekend`, `holiday`, `today`, and `selected` are styled independently, so a holiday that falls on a weekend is still visible.
- **Legend** — weekend, public holiday, ថ្ងៃសីល, and full moon.
- **Selected-date panel** — Gregorian date text, lunar date text, moon phase, a status pill (**holiday name** / **Weekend** / **Work day**), plus pills for ថ្ងៃសីល, full moon, and dark moon, and the observance text when present.
- **Holiday list** — scrollable, with past holidays dimmed and the current month highlighted. Clicking a row selects that date and jumps the calendar to its month.
- **Khmer numerals** throughout (`toKhmerNumber`).

**Important:** all Khmer public holidays are treated as **non-working** and are **never counted as absences**.

---

## 15. Account — Profile, Appearance, Language

### 15.1 Profile

- Edit name, email, phone, gender, date of birth, address, and bio.
- **Photo upload** up to **10 MB**.
- Employment status pill.
- Start/end dates and employment status.
- Instant re-render on remount via `sessionStorage` key `profile-loaded-<userId>`.

### 15.2 Appearance

The `AppearanceCard` on the Profile page exposes a full theming system (`ThemeProvider` in [`src/app/lib/theme-context.tsx`](src/app/lib/theme-context.tsx)).

| Setting | Options | Storage key |
|---|---|---|
| **Theme** | `light` / `dark` | `attendance-theme` |
| **Accent** | green, blue, purple, rose, orange, teal | `attendance-accent` |
| **Custom accent** | any `#RRGGBB` hex, overrides the preset | `attendance-custom-accent` |
| **Background** | mint, slate, sand, lavender, rose, rumduol, shield | `attendance-background` |
| **Custom background** | any `#RRGGBB` hex | `attendance-custom-background` |
| **Pattern opacity** | 0–100 % for the rumduol / shield patterns | `attendance-background-opacity` |

- A **pre-hydration inline script** in [`src/app/layout.tsx`](src/app/layout.tsx:68) applies the stored theme, accent, and background to `<html>` before React mounts, so there is no flash of the wrong theme.
- If no theme is stored, the app follows the OS `prefers-color-scheme` and keeps following it until the user picks one explicitly.
- A custom accent derives `--company-dark`, `--company-light`, `--company-glow`, and `--company-subtle` from the chosen hex, so the whole UI re-tints consistently.
- A quick **theme toggle** is also available in the topbar (`ThemeToggleButton`).

### 15.3 Language

- **English / Khmer** via `useLanguage()` and [`src/app/lib/i18n/translations.ts`](src/app/lib/i18n/translations.ts).
- The choice is persisted in `localStorage` under `attendance-language` and mirrored onto `<html lang>` so the Khmer font rules and screen readers follow it.
- `t(key)` falls back to the default language when a key is missing, so a partially translated screen never renders a raw key.
- Toggle available on the login screen and in the app header (`LanguageToggleButton`).

### 15.4 Integrations

- **Telegram connect card** — link/unlink the Telegram account, toggle reminders.
- **Teams connect card** — link the Microsoft Teams identity.

---

## 16. Small Features & Quality-of-Life Details

These are the details that are easy to miss but matter in daily use.

### 16.1 Authentication & account

- **Remember me** — persists the session in `localStorage` (`ann-attendance-session`, `REMEMBER_KEY`).
- **Prefilled identifier** on the login screen from the last remembered session.
- **Forgot password** flow with reset tokens (`PasswordResetToken`).
- **Email verification** with 6-digit OTP and **resend** support.
- **Google login** (`/api/v1/auth/google` + callback).
- **Telegram login** (`/api/v1/auth/telegram/callback`).
- **Face login** (feature-flagged).
- **Safe error handling** — social-login errors are mapped from a fixed allow-list of codes, never reflected from the URL (prevents reflected XSS), and the query params are stripped after display.
- **Strong password policy** — 8+ chars with lowercase, uppercase, digit, and symbol.
- **Cambodian phone auto-formatting** as the user types (`096 xxx xxx`, `+855 96 xxx xxx`).
- **Account blocked** state for deactivated users.

### 16.2 UI & interaction

- **Global loading overlay** driven by the session `loading` flag (no per-page spinners for large fetches).
- **Dialog manager** (`dialog.show`) for success/error toasts with optional auto-dismiss timer and progress bar.
- **Reusable `DataTable`** component.
- **Escape key** closes modals (export dialog, detail dialogs).
- **Click-outside backdrop** closes dialogs.
- **Accessible markup** — `role="dialog"`, `aria-modal`, `aria-label`, `aria-pressed` on filter chips.
- **Responsive layouts** — two-column grids collapse to one column under 640px.
- **PWA manifest** ([`src/app/manifest.ts`](src/app/manifest.ts)) for installable app behavior.
- **Sound effects** — synthesized Web Audio tones for check-in, late check-in, check-out, early check-out, and permission outcomes (no audio files to download).
- **Starfield background** on the login screen.
- **Branded loading logo** (`public/loading-logo.png`).

### 16.3 Data & performance

- **Snapshot scopes** — `startup` (current month only) vs `full` (everything). `FULL_SNAPSHOT_PAGES` in [`src/shared/types/index.ts`](src/shared/types/index.ts:235) is exactly `activity`, `attendance-history`, `staff`, `report`, `user-management`; navigating to one of those upgrades the snapshot to `full` with the global loader.
- **Stale-response guard** — a late `startup` response is discarded if a `full` snapshot has already landed, so the scope can never silently downgrade and lose the history a year report needs.
- **Snapshot cache** — the snapshot and its scope are written to `sessionStorage` and rehydrated on mount, so a reload does not refetch everything.
- **30-second snapshot refresh** in the dashboard layout.
- **In-flight guards** — `inFlightRefreshes` is a `Map<SnapshotScope, Promise>` so rapid clicks cannot fire duplicate fetches.
- **O(1) lookups** — records and permissions are indexed into `Map`s before per-day loops, so a full year × all staff stays fast.
- **Startup performance indexes** migration for common queries.
- **Draft restore** for corrections (`sessionStorage`).
- **Last verified GPS location** cached in `localStorage`.
- **Mark-as-read** for leave requests.
- **Pagination everywhere** — 10 per page by default; 25 for all-users history and 31 in year mode.

### 16.4 Attendance edge cases handled

- **New hires** are not marked absent before their first recorded day.
- **Rejected** leave or join-event requests correctly become absences.
- **Half-days** are supported in both leave and corrections.
- **Missing `lunchOut`** is auto-filled to `12:00` at `14:00` — but **only** when a valid morning check-in exists.
- **Missing `endOut`** is auto-filled to `17:00` at `20:00` — but **only** when a valid afternoon check-in exists.
- **Approved leave** never accrues working hours.
- **Weekends and Khmer holidays** are excluded from expected working days.
- **Future dates** are shown as "upcoming", not absent.
- **Early checkout** and **auto-checkout** close open days.
- **A concurrent manual scan always wins** — both auto jobs re-check inside the transaction and treat a `P2002` unique-constraint error as "already done".
- **Missed-scan reminders** are logged to avoid duplicates.

### 16.5 Audit & logging

- **Audit logs** for administrative actions.
- **Security logging** for auth events.
- **Reminder logs** for notification deduplication.
- **Reviewer metadata** on every leave and correction decision.

---

## 17. Security Model

| Area | Implementation |
|---|---|
| Passwords | `bcryptjs` hashing |
| Sessions | JWT via `jose`, HTTP-only cookies |
| Authorization | Role-based checks in `rbac.ts` + `canAccessPage` |
| Rate limiting | Applied to auth and sensitive endpoints |
| File uploads | Size limits + **file signature validation** (not extension-only) |
| URL safety | `isSafeHttpUrl` before rendering any user-supplied link |
| HTML escaping | `escapeAttribute` for attribute injection |
| Face templates | **AES-256-GCM** encryption at rest |
| XSS prevention | Fixed error-code allow-list; no URL reflection |
| Data scoping | Staff see only their own records; privileged roles see all |

---

## 18. API Surface

All endpoints live under `/api/v1`. Every route file is a Next.js App Router `route.ts`; the table lists the paths that exist in the repository.

### Auth
```
POST   /auth                          login / register / verify-email / resend-verification
POST   /auth/face/identify            face identification (returns a candidate)
POST   /auth/face/complete            complete face login
GET    /auth/google                   start Google OAuth
GET    /auth/google/callback          Google callback
GET    /auth/telegram/callback        Telegram login callback
POST   /auth/users/[id]/approve       approve a pending registration
```

### Attendance
```
GET/PATCH  /attendance                read records / update a record status
POST       /attendance/scan           generic scan (QR / quick / face)
POST       /attendance/quick          quick attendance
POST       /attendance/mobile         GPS mobile attendance
GET        /attendance/today          today's record for the user
GET        /attendance/history        history data
GET        /attendance/qr/current     current QR token
GET        /attendance/qr/display     QR poster data
POST       /attendance/send-qr-telegram  send QR to Telegram
POST       /attendance/auto-checkout  auto close open days (`?phase=lunch|evening`)
POST       /attendance/early-checkout early checkout (lunch or end-of-day) with reason
POST       /attendance/absent-detection  mark absences
GET|POST   /attendance/missed-reminder   missed-scan reminders (cron, `CRON_SECRET`)
POST       /attendance/work-schedule  assign a work schedule
GET        /attendance-token          resolve an attendance token from a deep link
```

### Requests
```
GET/POST/PATCH  /permissions             leave requests + review + mark-read
GET/POST/PATCH  /attendance-corrections  corrections + review
```

### People & org
```
GET/POST/PATCH  /staff
GET/PATCH       /staff/[id]/notification-preferences   per-employee reminder channel toggles
GET/POST/PATCH  /staff-profile
GET/POST/PATCH  /profiles
GET/POST/PATCH  /departments
GET/POST        /admin/roles
GET/POST        /super-admin/roles
POST            /admin/reset-password
GET/POST        /admin/office-locations
```

### Reports & integrations
```
GET/POST  /intern-reports
GET       /intern-reports/files/[fileId]
GET/POST  /backup
POST      /telegram/connect
POST      /telegram/webhook
POST      /teams/connect
POST      /teams/webhook
POST      /face/enroll
POST      /face/attendance
```

---

## 19. Environment Variables

The authoritative list is [`.env.example`](.env.example). The table below groups the variables by concern.

### 19.1 Database

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | ✅ | **Pooled** PostgreSQL connection used at runtime. Must include `?pgbouncer=true` on pooled hosts, otherwise Prisma's named prepared statements collide (`42P05: prepared statement "s0" already exists`). [`src/server/database/prisma.ts`](src/server/database/prisma.ts) adds the flag automatically for pooled hosts. |
| `DIRECT_URL` | ✅ | **Direct** (non-pooled) connection used by Prisma Migrate. The host must **not** contain `-pooler` — migrations take a session-level `pg_advisory_lock` that a transaction pooler cannot hold (`P1002 ... pg_advisory_lock`). |

### 19.2 App URLs

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_APP_URL` | ✅ | Public, **phone-reachable** base URL. It is encoded into the attendance QR codes, so it must not be `localhost` or an internal-only host. |
| `NEXTAUTH_URL` | ✅ | Server-side base URL (kept for compatibility with the auth helpers). |
| `ALLOWED_DEV_ORIGINS` | No | Comma-separated extra origins allowed to reach the dev server (tunnels such as ngrok / cloudflared). `*.ngrok-free.app` is already allowed by [`next.config.ts`](next.config.ts). |

### 19.3 Secrets & encryption

| Variable | Required | Purpose |
|---|---|---|
| `ATTENDANCE_QR_SECRET` | ✅ | Signing secret for attendance QR tokens. |
| `FACE_TEMPLATE_ENCRYPTION_KEY` | For face | 32-byte key (64 hex chars or base64) for AES-256-GCM face templates. Generate with `openssl rand -base64 32`. |
| `DEPARTMENT_ID_ENCRYPTION_KEY` | ✅ | 32-byte key used to deterministically encrypt `Department.id` at rest. **Must stay stable** — changing it makes previously stored ids undecryptable. |
| `CRON_SECRET` | For reminders | Protects `GET|POST /api/v1/attendance/missed-reminder` via `Authorization: Bearer <secret>`. When unset the endpoint is open (dev only). |
| `TEAMS_WEBHOOK_SECRET` | No | Optional shared secret accepted via the `x-teams-webhook-secret` header, for local/manual testing only. |

### 19.4 Cloudinary (file storage)

| Variable | Required | Purpose |
|---|---|---|
| `CLOUDINARY_CLOUD_NAME` | ✅ | Cloud name for uploads (profile photos, sick-leave documents, report attachments). |
| `CLOUDINARY_API_KEY` | ✅ | API key. |
| `CLOUDINARY_API_SECRET` | ✅ | API secret. |

### 19.5 Email (SMTP) & OTP

| Variable | Required | Purpose |
|---|---|---|
| `SMTP_HOST` / `SMTP_PORT` | For email | SMTP server (e.g. `smtp.gmail.com:587`). |
| `SMTP_USER` / `SMTP_PASS` | For email | Credentials (Gmail requires an app password). |
| `SMTP_FROM` | No | From header, e.g. `Attendance System <you@gmail.com>`. |
| `OTP_LENGTH` | No | OTP digit count (default `6`). |
| `OTP_EXPIRES_IN_MINUTES` | No | OTP lifetime (default `10`). |
| `OTP_MAX_ATTEMPTS` | No | Verification attempts before the code is invalidated (default `5`). |

> If SMTP is not configured, the app falls back to an **Ethereal test account** and the OTP / reset codes are only logged to the server console (with a preview URL) — they are not delivered.

### 19.6 Telegram

Each notification type is delivered by its **own bot and chat**:

| Variable | Purpose |
|---|---|
| `TELEGRAM_ATTENDANCE_BOT_TOKEN` / `_CHAT_ID` | Check-in / check-out event alerts. |
| `TELEGRAM_CORRECTION_BOT_TOKEN` / `_CHAT_ID` | Correction requests, with Approve / Reject inline buttons. |
| `TELEGRAM_PERMISSION_BOT_TOKEN` / `_CHAT_ID` | Leave requests, with Approve / Reject inline buttons. |
| `TELEGRAM_REMINDER_TOKEN` / `_CHAT_ID` | 1:1 "you forgot to check in / out" direct messages (text + QR). |
| `TELEGRAM_REMINDER_USERNAME` | Username of the reminder bot, used to build the `https://t.me/<bot>?start=<token>` linking deep link. Falls back to `TELEGRAM_ATTENDANCE_BOT_USERNAME` / `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`. |
| `TELEGRAM_WEBHOOK_SECRET` | Verifies the single shared webhook that handles Approve / Reject buttons **and** `/start <token>` linking. Register it for **each** bot. |
| `NEXT_PUBLIC_TELEGRAM_CLIENT_ID` | Public numeric bot id for the Telegram Login Widget. |
| `TELEGRAM_REDIRECT_URI` | HTTPS callback for Telegram login (must match exactly). |
| `TELEGRAM_LOGIN_BOT_TOKEN` | Bot token whose login hash is verified server-side. **Separate** from the notification bots. |

### 19.7 Microsoft Teams (optional)

| Variable | Purpose |
|---|---|
| `TEAMS_ENABLED` | `0` = disabled (Telegram only), `1` = enabled. Every Teams send is a no-op while `0`. |
| `MICROSOFT_APP_ID` | Entra application (client) ID. |
| `MICROSOFT_APP_PASSWORD` | Client secret **value**. |
| `MICROSOFT_APP_TENANT_ID` | Directory (tenant) ID. |
| `TEAMS_ATTENDANCE_CONVERSATION_ID` | Bot Framework conversation id for the attendance channel. |
| `TEAMS_CORRECTION_CONVERSATION_ID` | Conversation id for the correction channel. |
| `TEAMS_PERMISSION_CONVERSATION_ID` | Conversation id for the permission channel. |
| `TEAMS_SERVICE_URL` | Bot Framework service URL (e.g. `https://smba.trafficmanager.net/apac/`). Per-channel overrides: `TEAMS_ATTENDANCE_SERVICE_URL`, `TEAMS_CORRECTION_SERVICE_URL`, `TEAMS_PERMISSION_SERVICE_URL`. |

> These conversation ids are **not** Teams channel ids — they look like `a:1...` or `19:...` and are shown in the setup card / server logs after the bot is added to the channel.

### 19.8 Google login (optional)

| Variable | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | OAuth 2.0 Web application credentials. |
| `GOOGLE_CALLBACK_URL` | Must be listed under "Authorized redirect URIs" in Google Cloud Console. |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Public client id used by the browser button. |

### 19.9 Feature flags, branding & automation timing

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_FACE_FEATURES_ENABLED` | Show face enrollment / face login in the UI. Default `false` (see [`src/config/features.ts`](src/config/features.ts)). |
| `ATTENDANCE_LOGO_URL` | Logo used in notification headers. Defaults to `/Law_Firm_Logo.png` relative to `NEXT_PUBLIC_APP_URL`. |
| `LUNCH_AUTO_CHECKOUT_AT_TIME` | Phnom Penh time (`HH:mm`) from which a forgotten lunch scan becomes automatic. Default **`14:00`**. |
| `AUTO_CHECKOUT_AT_TIME` | Phnom Penh time (`HH:mm`) from which a forgotten end-of-day scan becomes automatic. Default **`20:00`**. |

### 19.10 Missed-scan reminder cron

`GET|POST /api/v1/attendance/missed-reminder` finds required events whose deadline has passed without a record and pushes a reminder by **email**, **Telegram**, and **Microsoft Teams**. Each staff member is reminded **once per missed event per channel per day** (tracked in `AttendanceReminderLog`).

**Per-channel delivery and retry.** Each channel gets its own ledger row with its own `ReminderStatus`, so a failure is isolated: if Email fails while Telegram and Teams succeed, the next tick retries **Email only** — the successful channels are already `SENT` and are never re-sent. A channel is attempted only when it is both **enabled** by preference and **available** (reachable); otherwise it is recorded as `SKIPPED` with a reason code. See [§12.4](#124-three-channel-delivery-ledger) for the full model, the atomic claim, and the `MAX_DELIVERY_ATTEMPTS = 3` cap.

**Reminder window: `08:00` – `20:00` (Asia/Phnom_Penh).** The route checks the window **before any database work** and returns `"Outside the reminder window (08:00–20:00). Skipping."` for any tick outside it, so an early or late scheduler run can never deliver an after-hours reminder. The window is inclusive of both ends.

**Per-event reminder start times** (the nudge fires from this minute onward, not only after the deadline):

| Event | Reminder starts | Why |
|---|---|---|
| Morning check-in | **`08:15`** | `08:00`–`08:14` is still on time, so nobody is told they forgot. `08:15` is also the `lateAfter` threshold, so the reminder and the late rule fire together. |
| Lunch check-out | `12:00` | The lunch window opens at noon. |
| Afternoon check-in | `13:30` | The scheduled afternoon check-in is `13:30`, so the reminder fires at the same minute the scan becomes late. |
| End-of-day check-out | `17:00` | The end-of-day window opens at `17:00`. |

**The full cron schedule** ([`vercel.json`](vercel.json)) — 10 reminder ticks plus the two auto-check-out jobs, all Mon–Fri:

| UTC | Phnom Penh | Job |
|---|---|---|
| `15 1` | `08:15` | Reminder — morning check-in |
| `0 2` | `09:00` | Reminder |
| `15 2` | `09:15` | Reminder |
| `15 5` | `12:15` | Reminder — lunch check-out |
| `0 6` | `13:00` | Reminder |
| `30 6` | `13:30` | Reminder — afternoon check-in |
| `15 10` | `17:15` | Reminder — end-of-day check-out |
| `30 10` | `17:30` | Reminder |
| `0 11` | `18:00` | Reminder |
| `30 11` | `18:30` | Reminder |
| `0 7` | **`14:00`** | **Lunch auto check-out** (`?phase=lunch`) |
| `0 13` | **`20:00`** | **Evening auto check-out** (`?phase=evening`) |

```cron
# Self-hosted equivalent (Asia/Phnom_Penh), Mon-Fri
15 8,9,12,13,17,18 * * 1-5  curl -s -H "Authorization: Bearer <CRON_SECRET>" https://your-domain/api/v1/attendance/missed-reminder
0 14 * * 1-5                curl -s -H "Authorization: Bearer <CRON_SECRET>" "https://your-domain/api/v1/attendance/auto-checkout?phase=lunch"
0 20 * * 1-5                curl -s -H "Authorization: Bearer <CRON_SECRET>" "https://your-domain/api/v1/attendance/auto-checkout?phase=evening"
```

> **Vercel Cron runs in UTC.** Phnom Penh is UTC+7, so every local time above is shifted back 7 hours in [`vercel.json`](vercel.json). A tick that lands outside `08:00`–`20:00` local is rejected by the window guard — that is expected, not a bug.

> Telegram reminders require the staff member to have linked Telegram **and** pressed Start on the bot at least once — Telegram blocks bots from messaging users who never started a conversation. Email reminders require an email on the account.

> **Local vs Vercel data:** local development and the Vercel deployment can point at different databases. Confirm `DATABASE_URL` before running migrations or seeding.

---

## 20. Troubleshooting & FAQ

**Camera doesn't open on my phone.**
Camera access requires HTTPS. Use the deployed HTTPS URL, or `localhost` on a desktop. Plain `http://<LAN-IP>` is blocked by the browser.

**What time does a morning check-in count as "early"?**
Before **`07:55`** for the daily status, and before **`08:00`** for the timeline badge. The earliest accepted scan is **`07:00`**; `07:55`–`08:00` is on time, after `08:00` is late, and after `08:15` a written reason is mandatory. See [§6.1.1](#611-morning-check-in--every-threshold-in-one-place) for the full table.

**I scanned but my status is "incomplete".**
A complete day needs `morningIn`, `afternoonIn`, and `endOut`. If you missed a scan, file an **attendance correction**.

**I forgot to scan out at lunch — will the system fix it?**
Yes, but only if you checked in that morning. At **`14:00`** the system records a lunch check-out at **`12:00`** for anyone with a valid morning check-in and no lunch scan. If you never checked in at all, no lunch check-out is created. See [§7.5.1](#751-lunch-auto-check-out--1400).

**I forgot to scan out at the end of the day.**
At **`20:00`** the system records an end-of-day check-out at **`17:00`** for anyone with a valid afternoon check-in, and marks `checkoutSource = AUTO`. Your short hours are calculated from `17:00`, not from `20:00`. See [§7.5.2](#752-evening-auto-check-out--2000).

**Why does my day say "short hours" when I worked all day?**
The requirement is **8 hours** of actual work: `(lunchOut − morningIn) + (endOut − afternoonIn)`. A `09:00` start with a `17:00` finish is `3h + 4h = 7h`, so `1h` is short. The lunch break itself is never counted. See [§6.3](#63-working-hours-calculation).

**I was on approved leave but I'm marked absent.**
Check that the leave request is **approved** and that its date range covers the day. Rejected requests count as absences by design.

**Why is my attendance rate lower than I expect?**
The rate is `checkedIn / expected staff-days`. Weekends, Khmer public holidays, and future dates are excluded, but missing scans and unapproved absences are not.

**I can't see the Dashboard / Staff / Reports.**
Those pages require a privileged role (boss, hr, admin, super_admin). Ask an administrator to assign the role.

**I registered but can't log in.**
Your email must be verified with the 6-digit OTP. If your account also requires admin approval, an administrator must approve it first.

**Face login is missing.**
Face features are disabled by default. They appear only when `NEXT_PUBLIC_FACE_FEATURES_ENABLED=true`.

**The QR code doesn't work from a screenshot.**
Gallery scanning is intentionally disabled. You must scan the physical or on-screen code with the live camera.

**My correction form was lost.**
Corrections auto-save a draft in `sessionStorage` (`ann-attendance-correction-draft`) and restore it when you return to the page.

**GPS says I'm outside the office but I'm inside.**
GPS accuracy is factored in (`distance − accuracy × 0.5`), but indoor accuracy can still be poor. Use the manual branch fallback dialog, or scan the QR code instead.

**Telegram reminders aren't arriving.**
Confirm the Telegram account is linked in **Profile → Telegram**, and that reminders are enabled for your account. Telegram also blocks bots from messaging users who never pressed **Start** on the bot, so open the bot once and press Start.

**I get reminders by email but not on Telegram — is that a bug?**
No. Each channel is delivered and tracked independently. A channel that is enabled but unreachable resolves to `active: false` with a reason code (`TELEGRAM_NOT_CONNECTED`, `NO_EMAIL_ADDRESS`, `TEAMS_NOT_CONNECTED`, `TEAMS_INTEGRATION_DISABLED`, or `DISABLED_BY_PREFERENCE`). An administrator can see the exact reason for each employee at `GET /api/v1/staff/:id/notification-preferences`. See [§12.4.5](#1245-enabled-vs-available--two-different-questions).

**Email reminders failed — will Telegram and Teams be sent again?**
No. Retries are **per channel**. If Email fails while Telegram and Teams succeeded, only Email is retried on the next tick; the successful channels are already `SENT` and are never re-sent. After **3** failed attempts the Email row stops retrying and keeps the last error message. See [§12.4.4](#1244-retry-only-the-failed-channel).

**How do I turn off reminders for one employee on one channel?**
An administrator can `PATCH /api/v1/staff/:id/notification-preferences` with `{ "email": false }` (or `telegram` / `teams`). Omitted keys are left unchanged. All three channels are **ON by default** when available.

---

## Appendix — Feature Checklist

**Core**
- [x] Four-scan attendance (morning in, lunch out, afternoon in, end out)
- [x] Six scanning methods (QR, GPS, face, quick, auto, Telegram)
- [x] Independent per-session early/late evaluation
- [x] Four persisted session statuses (`morningStatus`, `lunchStatus`, `afternoonStatus`, `eveningStatus`)
- [x] 8-hour working rule with `totalWorkedMinutes`, `shortHoursMinutes`, `isWorkdayComplete`
- [x] Lunch auto check-out at `14:00` (requires a morning check-in, records `12:00`)
- [x] Evening auto check-out at `20:00` (requires an afternoon check-in, records `17:00`, `checkoutSource = AUTO`)
- [x] Absence computation with leave, events, holidays, and start-date guards
- [x] Leave requests with half-days, sick documents, and review workflow
- [x] Attendance corrections (time and event) with review workflow
- [x] Dashboard with charts, filters, and export
- [x] Reports (daily / weekly / monthly) with Excel, CSV, PDF export
- [x] Attendance history (day / week / month / year, all-users mode)
- [x] Three-channel notifications (Email, Telegram, Microsoft Teams)
- [x] Per-channel delivery ledger with isolated retry (`ReminderStatus`, `MAX_DELIVERY_ATTEMPTS = 3`)
- [x] Admin-configurable per-employee channel preferences (all three ON by default)

**Management**
- [x] Staff directory and employment status
- [x] Departments with descriptions and sort order
- [x] User and role management, pending approvals, password resets
- [x] Work schedules and exceptions
- [x] Khmer lunar calendar with holidays and observance days
- [x] Activity feed across attendance, permissions, and corrections
- [x] Intern reports with file attachments
- [x] Backup export

**Account & polish**
- [x] Profile editing with photo upload
- [x] Full theming system (light/dark, accent, custom accent, background, pattern opacity)
- [x] English/Khmer language toggle
- [x] Telegram and Teams account linking
- [x] Email OTP verification, Google login, Telegram login, face login
- [x] Remember me, forgot password, strong password policy
- [x] PWA manifest, sound effects, global loading overlay
- [x] Audit logs, security logs, reminder logs
