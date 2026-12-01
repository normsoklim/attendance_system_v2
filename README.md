# attendance_tracking

## Telegram Attendance Alerts

1. Open Telegram and message `@BotFather`.
2. Run `/newbot`, choose a name and username, then copy the bot token.
3. Add the bot to your office attendance group.
4. Make the bot an admin in that group so it can post attendance alerts reliably.
5. Find the group chat id. The easiest test path is:
   - Send any message in the group.
   - Open `https://api.telegram.org/botYOUR_TOKEN/getUpdates`.
   - Copy the group `chat.id` value, usually starting with `-100`.
6. Add these values to your production environment:

```env
TELEGRAM_BOT_TOKEN="YOUR_TOKEN"
TELEGRAM_CHAT_ID="-1001234567890"
```

After deployment, every successful check-in and check-out sends an alert to the group.

## Local vs Vercel Data

Keep production and localhost on different environment values.

- Vercel production should use the real production `DATABASE_URL`, `DIRECT_URL`, `NEXT_PUBLIC_APP_URL`, `FACE_TEMPLATE_ENCRYPTION_KEY`, and Telegram values in the Vercel dashboard.
- Localhost testing should use a separate test Neon database or local Postgres database in `.env`.

### Face template encryption key

Face enrollment encrypts the employee's face template with AES-256-GCM before
storing it. The key must be set in **every** environment that runs the app,
including Vercel. If it is missing, enrollment returns HTTP 503 and no face is
stored.

Generate a 32-byte key:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Add it to `.env` locally and to the Vercel project settings:

```env
FACE_TEMPLATE_ENCRYPTION_KEY="<paste-the-generated-base64-key>"
```
- `.env` and `.env.local` are ignored by git, so local testing secrets are not pushed.
- `.env.example` is only a template. Do not put real tokens, database passwords, or Cloudinary secrets there.

Deploying this app runs `prisma migrate deploy`, which applies pending migrations. It does not reset or delete deployed data. Avoid `prisma migrate reset` on production.

For production QR codes, set:

```env
NEXT_PUBLIC_APP_URL="https://aa-attendance.vercel.app"
```

Set this value in the Vercel project that serves staff attendance and redeploy.
After deployment, regenerate both check-in and check-out QR codes and replace
printed or shared copies pointing to `attendance-tracking-dkar.vercel.app`.
The old host redirects to the current host only if it serves this updated app;
if it belongs to a separate Vercel project, configure its domain redirect there.

For local testing, set it to your local test host, for example:

```env
NEXT_PUBLIC_APP_URL="http://localhost:3000"
```

## Mobile testing (camera + face recognition)

Phone browsers only expose the camera on a **secure origin** (HTTPS or
`localhost`). Opening the development server at `http://<lan-ip>:3000` from a
phone will not start the camera, so face enrollment and face check-in cannot
run.

Use the HTTPS development server instead:

```bash
npm run dev:https
```

Then open `https://<your-computer-ip>:3000` on the phone and accept the
self-signed certificate warning. The camera, face enrollment and face check-in
will work. For a public HTTPS URL, use a tunnel such as ngrok or cloudflared
(both are already allowed in `next.config.ts`).

## Face liveness check (anti-spoofing prototype)

Face check-in runs a short **active-liveness** challenge before it will capture a
face: the employee is asked to perform three randomly ordered actions (blink,
turn left, turn right, smile) and must complete them before the **Capture face**
button is enabled. The check reuses the MediaPipe FaceLandmarker
(`public/models/face_landmarker.task`, self-hosted) for blendshape and landmark
signals, alongside the existing face detector — there is no second camera stream
or second animation loop.

Enrolment is unchanged: it captures three samples and does not require liveness.

**Important limitation:** blink / head-turn / smile checks are basic
active-liveness signals, not proof against a determined attacker. A video replay
or real-time deepfake may still pass. This client-side flag is a prototype
workflow only — it can be bypassed by calling `/api/v1/face/attendance` directly.
Production anti-spoofing must be enforced server-side with a validated
presentation-attack-detection (PAD) model and a short-lived, single-use challenge
session; never trust a client-submitted `livenessPassed` value.

## Project Structure

```
attendance_tracking/
├── .env.example
├── .gitignore
├── AGENTS.md
├── CLAUDE.md
├── datatest.txt
├── eslint.config.mjs
├── git
├── next.config.ts
├── package-lock.json
├── package.json
├── postcss.config.mjs
├── README.md
├── tsconfig.json
├── app/
│   ├── favicon.ico
│   ├── globals.css
│   ├── layout.tsx
│   ├── manifest.ts
│   ├── page.tsx
│   ├── api/
│   │   ├── admin/
│   │   │   ├── reset-password/
│   │   │   │   └── route.ts
│   │   │   └── roles/
│   │   │       └── route.ts
│   │   ├── attendance/
│   │   │   ├── route.ts
│   │   │   └── reset/
│   │   │       └── route.ts
│   │   ├── attendance-corrections/
│   │   │   └── route.ts
│   │   ├── attendance-token/
│   │   │   └── route.ts
│   │   ├── auth/
│   │   │   ├── route.ts
│   │   │   └── route.ts.bak
│   │   ├── permission-count/
│   │   │   └── route.ts
│   │   ├── permissions/
│   │   │   └── route.ts
│   │   ├── staff-profile/
│   │   │   └── route.ts
│   │   ├── super-admin/
│   │   │   ├── route.ts
│   │   │   └── [userId]/
│   │   │       └── route.ts
│   │   └── user-profile/
│   │       └── route.ts
│   ├── components/
│   │   ├── activityPage.tsx
│   │   ├── adminRolesPage.tsx
│   │   ├── attendanceCorrectionPage.tsx
│   │   ├── attendanceHistoryPage.tsx
│   │   ├── attendancePage.tsx
│   │   ├── BossLateAlertWatcher.tsx
│   │   ├── dashboard.tsx
│   │   ├── khmerCalender.tsx
│   │   ├── loginPage.tsx
│   │   ├── NotificationBell.tsx
│   │   ├── permissionPage.tsx
│   │   ├── profilePage.tsx
│   │   ├── reportPage.tsx
│   │   ├── resetPasswordPage.tsx
│   │   ├── schedulePage.tsx
│   │   ├── sidebar.tsx
│   │   └── staffPage.tsx
│   └── lib/
│       ├── attendanceData.ts
│       ├── attendanceLocations.ts
│       ├── attendanceReason.module.css
│       ├── attendanceReason.ts
│       ├── authData.ts
│       ├── checkOutStatus.ts
│       ├── correctionData.ts
│       ├── db.ts
│       ├── permissionData.ts
│       ├── prisma.ts
│       ├── promptAttendanceReason.ts
│       ├── qrToken.ts
│       ├── rbac.ts
│       ├── sounds.ts
│       ├── telegram.ts
│       └── types.ts
├── data/
│   └── attendance-db.json
├── prisma/
│   ├── schema.prisma
│   ├── seed.ts
│   └── migrations/
│       ├── migration_lock.toml
│       ├── 20260605013257_add_hr_role/
│       │   └── migration.sql
│       ├── 20260605023243_make_phone_optional/
│       │   └── migration.sql
│       ├── 20260629090034_mealea/
│       │   └── migration.sql
│       ├── 20260703000000_permissions_hosting/
│       │   └── migration.sql
│       ├── 20260703010000_profile_employee_type/
│       │   └── migration.sql
│       ├── 20260713090000_attendance_corrections/
│       │   └── migration.sql
│       ├── 20260813090000_startup_performance_indexes/
│       │   └── migration.sql
│       ├── 20260813100000_joined_event_attendance_status/
│       │   └── migration.sql
│       ├── 20261118073800_add_role_and_user_role_tables/
│       │   └── migration.sql
│       ├── 20261118080922_add_boss_and_internship_roles/
│       │   └── migration.sql
│       ├── 20261118083000_remove_role_from_user/
│       │   └── migration.sql
│       └── 20261118090000_add_super_admin_role/
│           └── migration.sql
├── public/
│   ├── file.svg
│   ├── globe.svg
│   ├── Law_Firm_Logo.png
│   ├── loading-logo.png
│   ├── next.svg
│   ├── vercel.svg
│   └── window.svg
└── tests/
    └── attendance-reasons.cjs
```
