<div align="center">

# 📋 Attendance Tracking

**QR & face-recognition attendance system for the office — built with Next.js, Prisma, and Telegram alerts.**

![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?logo=prisma&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-336791?logo=postgresql&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Deploy](https://img.shields.io/badge/Deploy-Vercel-black?logo=vercel)

</div>

---

## 📑 Table of Contents

- [✨ Features](#-features)
- [🚀 Getting Started](#-getting-started)
- [🔐 Environment Setup](#-environment-setup)
- [📱 Mobile Testing](#-mobile-testing)
- [🛡️ Face Liveness](#️-face-liveness)
- [📁 Project Structure](#-project-structure)
- [🧭 Data: Local vs Vercel](#-data-local-vs-vercel)

---

## ✨ Features

- 📷 **QR check-in / check-out** with regenerating codes
- 🧑‍💼 **Face recognition** enrollment & check-in (AES-256-GCM encrypted templates)
- 🛡️ **Active-liveness** anti-spoofing prototype (blink / turn / smile)
- 🔔 **Telegram alerts** for every check-in and check-out
- 💬 **Microsoft Teams notifications** (optional): office alerts, Approve/Reject cards, and 1:1 attendance reminders
- 🗂️ Attendance corrections, permissions & role-based access control

---

## 🚀 Getting Started

```bash
npm install
npm run dev        # http://localhost:3000
npm run dev:https  # HTTPS (required for phone camera access)
```

> Deploying runs `prisma migrate deploy`, which applies pending migrations **without** resetting data.
> **Never** run `prisma migrate reset` against production.

---

## 🔐 Environment Setup

Keep production and localhost on **separate** environment values.

| Where | What to set |
|-------|-------------|
| **Vercel (production)** | Real `DATABASE_URL`, `DIRECT_URL`, `NEXT_PUBLIC_APP_URL`, `FACE_TEMPLATE_ENCRYPTION_KEY`, Telegram values, and optional Teams values |
| **Localhost** | A separate test Neon / local Postgres database in `.env` |

> `.env` and `.env.local` are git-ignored. `.env.example` is a template only — never put real tokens, passwords, or secrets there.

### 🔑 Face template encryption key

Face enrollment encrypts each template with AES-256-GCM before storing it. The key **must** be set in every environment (including Vercel) — otherwise enrollment returns `HTTP 503` and nothing is stored.

```bash
# Generate a 32-byte base64 key
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

```env
FACE_TEMPLATE_ENCRYPTION_KEY="<paste-the-generated-base64-key>"
```

### 🤖 Telegram alerts

1. Message [`@BotFather`](https://t.me/BotFather) → `/newbot` → copy the token.
2. Add the bot to your office group and make it **admin**.
3. Send a message in the group, then open `https://api.telegram.org/botYOUR_TOKEN/getUpdates` and copy the `chat.id` (usually starts with `-100`).

```env
TELEGRAM_BOT_TOKEN="YOUR_TOKEN"
TELEGRAM_CHAT_ID="-1001234567890"
```

After deployment, every successful check-in and check-out posts an alert to the group.

### 💬 Microsoft Teams (optional)

Teams runs in parallel with Telegram and is fully gated by `TEAMS_ENABLED`. While it is
`0` (the default), every Teams send is a no-op and Telegram keeps working exactly as
before.

1. In **Microsoft Entra ID → App registrations**, create an app and copy the
   **Application (client) ID**, **Directory (tenant) ID**, and a client secret **Value**
   into `MICROSOFT_APP_ID`, `MICROSOFT_APP_TENANT_ID`, and `MICROSOFT_APP_PASSWORD`.
2. In **Azure → Azure Bot**, create a bot using that app registration, set its
   **Messaging endpoint** to `https://YOUR_HOST/api/v1/teams/webhook`, and enable the
   **Microsoft Teams** channel.
3. Deploy with `TEAMS_ENABLED=1`, then install/add the bot to each office team or
   channel used for alerts. The bot posts a setup card (and logs the values) containing
   the **Bot Framework conversation ID** and **service URL**.
4. Copy those values into the matching env vars:

```env
TEAMS_ENABLED=1
MICROSOFT_APP_ID="<application-client-id>"
MICROSOFT_APP_PASSWORD="<client-secret-value>"
MICROSOFT_APP_TENANT_ID="<directory-tenant-id>"

TEAMS_ATTENDANCE_CONVERSATION_ID="<conversation-id>"
TEAMS_CORRECTION_CONVERSATION_ID="<conversation-id>"
TEAMS_PERMISSION_CONVERSATION_ID="<conversation-id>"
TEAMS_SERVICE_URL="<service-url>"   # optional; shown in the setup card
```

> The conversation ID is **not** the Teams channel ID. It looks like `a:1...` or
> `19:...` and is printed by the setup card / server logs after the bot is added.

**1:1 reminders:** each employee opens **Profile → Microsoft Teams Notifications**,
clicks **Connect Microsoft Teams**, and sends the prefilled `/start <token>` message to
the bot. The webhook stores their personal Bot Framework conversation reference so the
reminder scheduler can send private Adaptive Cards with one-tap check-in/check-out.

**Security:** inbound requests are verified with the Bot Framework JWT
(`issuer=https://api.botframework.com`, `audience=MICROSOFT_APP_ID`, matching
`serviceurl` claim). `TEAMS_WEBHOOK_SECRET` is only an optional extra header check for
local/manual testing. Rotate the client secret if it is ever exposed.

### 🌐 Public app URL (QR codes)

```env
# Production
NEXT_PUBLIC_APP_URL="https://aa-attendance.vercel.app"

# Local
NEXT_PUBLIC_APP_URL="http://localhost:3000"
```

After changing the production URL, regenerate both check-in and check-out QR codes and replace printed/shared copies. Old hosts only redirect if they serve this updated app.

---

## 📱 Mobile Testing

Phone browsers only expose the camera on a **secure origin** (HTTPS or `localhost`). A LAN IP like `http://<lan-ip>:3000` will **not** start the camera.

```bash
npm run dev:https
```

Then open `https://<your-computer-ip>:3000` on the phone and accept the self-signed certificate warning. For a public HTTPS URL, use a tunnel such as **ngrok** or **cloudflared** (already allowed in [`next.config.ts`](qr-scan-attendance-v2/next.config.ts:1)).

---

## 🛡️ Face Liveness

Face check-in runs a short **active-liveness** challenge before capture: the employee performs three randomly ordered actions (blink, turn left, turn right, smile) to enable **Capture face**. It reuses the self-hosted MediaPipe FaceLandmarker ([`face_landmarker.task`](qr-scan-attendance-v2/public/models/face_landmarker.task)) — no second camera stream. Enrollment is unchanged (three samples, no liveness).

> ⚠️ **Limitation:** These are basic active-liveness signals, **not** proof against a determined attacker. A video replay or deepfake may still pass, and the client-side flag can be bypassed by calling `/api/v1/face/attendance` directly. Production anti-spoofing must be enforced **server-side** with a validated PAD model and a short-lived, single-use challenge session — never trust a client-submitted `livenessPassed` value.

---

## 📁 Project Structure

```
qr-scan-attendance-v2/
├── prisma/              # schema, seed & migrations
├── public/              # static assets, face models, sounds
├── scripts/             # maintenance & Telegram helper scripts
├── src/
│   ├── app/             # App Router: pages, API routes, lib
│   ├── components/      # shared UI (layout, face)
│   ├── features/        # feature modules (attendance, auth, staff, ...)
│   ├── server/          # services, integrations, security
│   └── shared/          # shared types & navigation
├── next.config.ts
├── package.json
└── tsconfig.json
```

---

## 🧭 Data: Local vs Vercel

- **Production (Vercel):** real production database + secrets in the Vercel dashboard.
- **Localhost:** a separate test Neon or local Postgres database in `.env`.
- Deploy applies pending migrations only — it never resets or deletes deployed data.

---

<div align="center">
<sub>Built with ❤️ for the team · Attendance Tracking</sub>
</div>
