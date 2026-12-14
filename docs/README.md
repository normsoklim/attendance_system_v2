# Documentation

Guides for the ANN & Associates QR Scan Attendance System.

| Document | Description |
|---|---|
| [System Guide](./SYSTEM_GUIDE.md) | Complete feature reference — core features in detail, plus every small feature, roles, security, API surface, environment variables, and troubleshooting. |

## Where to start

- **New to the project?** Read [System Guide → What This System Is](./SYSTEM_GUIDE.md#1-what-this-system-is) and [Getting Started](./SYSTEM_GUIDE.md#3-getting-started).
- **Using the app day to day?** Jump to [Four-Scan Attendance](./SYSTEM_GUIDE.md#6-core-feature--four-scan-attendance) and [Scanning Methods](./SYSTEM_GUIDE.md#7-core-feature--attendance-scanning-methods).
- **Confused about early vs. late?** See [Morning check-in — every threshold in one place](./SYSTEM_GUIDE.md#611-morning-check-in--every-threshold-in-one-place) — early is before `07:55` (status) / `08:00` (badge), and the earliest accepted scan is `07:00`.
- **Wondering how hours are counted?** See [Working-hours calculation](./SYSTEM_GUIDE.md#63-working-hours-calculation) — the rule is **8 hours** of real work, `(lunchOut − morningIn) + (endOut − afternoonIn)`, with `ShortHours = max(0, 8h − total)`.
- **Forgot to scan out?** See [Automatic attendance](./SYSTEM_GUIDE.md#75-automatic-attendance) — lunch is auto-closed at `14:00` (records `12:00`, needs a morning check-in) and the day at `20:00` (records `17:00`, needs an afternoon check-in).
- **Managing people?** See [Roles & Access Control](./SYSTEM_GUIDE.md#4-roles--access-control) and [Staff, Departments, Users](./SYSTEM_GUIDE.md#13-management--staff-departments-users).
- **Reviewing requests?** See [Leave & Permissions](./SYSTEM_GUIDE.md#8-core-feature--leave--permissions) and [Attendance Corrections](./SYSTEM_GUIDE.md#9-core-feature--attendance-corrections).
- **Reminders not arriving?** See [Three-channel delivery ledger](./SYSTEM_GUIDE.md#124-three-channel-delivery-ledger) — Email, Telegram, and Teams are tracked separately, retries are per channel, and an admin can toggle each channel per employee at `GET|PATCH /api/v1/staff/:id/notification-preferences`.
- **Deploying?** See [Environment Variables](./SYSTEM_GUIDE.md#19-environment-variables) and [Security Model](./SYSTEM_GUIDE.md#17-security-model).
- **Something broken?** See [Troubleshooting & FAQ](./SYSTEM_GUIDE.md#20-troubleshooting--faq).

## Feature summary

**Core features**
1. Four-scan attendance model (morning in, lunch out, afternoon in, end out)
2. Six scanning methods — QR, GPS, face, quick, automatic, Telegram
3. Per-session statuses and the 8-hour working rule (`totalWorkedMinutes`, `shortHoursMinutes`, `isWorkdayComplete`)
4. Automatic check-out — lunch at `14:00` and end-of-day at `20:00`, both gated on a valid check-in
5. Leave & permission requests with review workflow
6. Attendance corrections (time fixes and event excuses)
7. Dashboard with charts, filters, and export
8. Reports (daily / weekly / monthly) and attendance history (day / week / month / year)
9. Three-channel notifications — Email, Telegram, and Microsoft Teams — with a per-channel delivery ledger, isolated retry, and admin-configurable per-employee preferences

**Supporting features**
- Staff directory, departments, user & role management
- Work schedules and exceptions
- Khmer lunar calendar with public holidays and observance days
- Activity feed across attendance, permissions, and corrections
- Intern reports with file attachments
- Profile, appearance (theme, accent, background, pattern opacity), and language (English/Khmer)
- Email OTP verification, Google login, Telegram login, face login
- Audit logs, security logs, reminder logs
