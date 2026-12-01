// Run with: node --test tests/attendance-reasons.cjs
// All database calls and Telegram requests are isolated in memory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loader(mocks = {}) {
  const cache = {};
  function load(file) {
    file = path.resolve(file);
    if (cache[file]) return cache[file].exports;
    const module = { exports: {} };
    cache[file] = module;
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    new Function('require', 'module', 'exports', js)((name) => {
      if (name in mocks) return mocks[name];
      if (name.endsWith('.module.css')) return { default: new Proxy({}, { get: (_, key) => key }) };
      if (name.startsWith('@/')) return load(name.slice(2) + '.ts');
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name + '.ts'));
      return require(name);
    }, module, module.exports);
    return module.exports;
  }
  return load;
}

test('permission creation sends an alert only after a valid request is saved', async () => {
  const events = [];
  const prisma = {
    user: {
      findUnique: async (query) => {
        assert.equal(query.include.profile, true);
        return { id: 'test', name: 'Philen', profile: { name: 'Nheik Philen' }, role: 'STAFF' };
      },
      findMany: async () => [],
    },
    attendance: { findMany: async () => [] },
    leaveRequest: {
      create: async ({ data }) => { events.push('saved'); return { id: 'leave', ...data }; },
      findMany: async () => [],
    },
  };
  const { POST } = loader({
    cloudinary: { v2: { config() {} } },
    '@/app/lib/prisma': { prisma },
    '@/app/lib/correctionData': { listCorrections: async () => [] },
    '@/app/lib/permissionData': {
      VALID_PERMISSION_DAYS: [0.5, 1, 2], VALID_LEAVE_TYPES: ['annual'],
      dateInCambodia: value => new Date(value),
      addDaysIso: value => value,
      toPrismaLeaveType: value => value,
      publicPermission: value => value,
    },
    '@/app/lib/telegram': { sendPermissionTelegramAlert: async message => events.push(message) },
  })('app/api/permissions/route.ts');
  const post = reason => POST(new Request('http://localhost/api/permissions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ staffId: 'test', days: 1, leaveType: 'annual', fromDate: '2026-10-07', reason }),
  }));
  assert.equal((await post('')).status, 400);
  assert.deepEqual(events, []);
  assert.equal((await post('Family appointment')).status, 200);
  assert.equal(events[0], 'saved');
  assert.deepEqual(events[1], {
    staffName: 'Nheik Philen', leaveType: 'annual', days: 1,
    fromDate: '2026-10-07', toDate: '2026-10-07', returnDate: undefined,
    reason: 'Family appointment',
  });
});

test('old attendance URLs redirect with scan parameters and current URLs do not loop', () => {
  // Next's testing helpers patch globals; isolate them from route and fetch mocks.
  const result = require('node:child_process').spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    (async () => {
  const { unstable_getResponseFromNextConfig } = require('next/experimental/testing/server');
  const ts = require('typescript');
  const fs = require('node:fs');
  const compiled = ts.transpileModule(fs.readFileSync('next.config.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const configModule = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(require, configModule, configModule.exports);
  const nextConfig = configModule.exports.default;
  for (const action of ['check-in', 'check-out']) {
    const incoming = new URL('https://attendance-tracking-dkar.vercel.app/');
    incoming.searchParams.set('attendanceToken', \`\${action}.forever.test\`);
    incoming.searchParams.set('attendanceAction', action);
    const response = await unstable_getResponseFromNextConfig({ url: incoming.href, nextConfig });
    assert.equal(response.status, 307);
    const redirected = new URL(response.headers.get('location'));
    assert.equal(redirected.origin, 'https://aa-attendance.vercel.app');
    assert.equal(redirected.pathname, incoming.pathname);
    assert.equal(redirected.searchParams.get('attendanceToken'), incoming.searchParams.get('attendanceToken'));
    assert.equal(redirected.searchParams.get('attendanceAction'), action);
    const current = await unstable_getResponseFromNextConfig({ url: redirected.href, nextConfig });
    assert.equal(current.headers.get('location'), null);
  }

    })().catch(error => { console.error(error); process.exitCode = 1; });
  `], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('QR links use the current production host and preserve local configuration', async () => {
  const oldUrl = process.env.NEXT_PUBLIC_APP_URL;
  const oldVercelEnv = process.env.VERCEL_ENV;
  const { GET } = loader({
    '@/app/lib/qrToken': { createAttendanceToken: action => `${action}.forever.test` },
  })('app/api/attendance-token/route.ts');
  try {
    for (const [configured, environment, expected] of [
      ['https://attendance-tracking-dkar.vercel.app', 'production', 'https://aa-attendance.vercel.app'],
      [undefined, 'production', 'https://aa-attendance.vercel.app'],
      ['http://localhost:3000', 'production', 'https://aa-attendance.vercel.app'],
      ['http://localhost:3000', 'development', 'http://localhost:3000'],
      [undefined, 'development', 'http://localhost:3000'],
    ]) {
      if (configured === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = configured;
      process.env.VERCEL_ENV = environment;
      const payload = await (await GET(new Request('http://localhost:3000/api/attendance-token'))).json();
      for (const key of ['checkIn', 'checkOut']) {
        const url = new URL(payload[key].scanUrl);
        assert.equal(url.origin, expected);
        assert.equal(url.searchParams.get('attendanceToken'), payload[key].token);
        assert.equal(url.searchParams.get('attendanceAction'), payload[key].action);
      }
    }
  } finally {
    if (oldUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = oldUrl;
    if (oldVercelEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = oldVercelEnv;
  }
});

test('time and event corrections save before notifying Telegram with the profile name', async () => {
  const events = [];
  const { POST } = loader({
    '@/app/lib/prisma': { prisma: {
      user: { findUnique: async query => {
        assert.equal(query.include.profile, true);
        return { id: 'staff', name: 'Philen', profile: { name: 'Nheik Philen' }, role: 'HR' };
      } },
      $executeRaw: async () => { events.push('saved'); },
    } },
    '@/app/lib/correctionData': {
      dateTimeInCambodia: (date, time = '00:00') => new Date(`${date}T${time}:00+07:00`),
      listCorrections: async () => [],
    },
    '@/app/lib/db': { readDb: async () => ({}) },
    '@/app/lib/telegram': { sendCorrectionTelegramAlert: async message => events.push(message) },
  })('app/api/attendance-corrections/route.ts');
  for (const correctionKind of ['time', 'event']) {
    events.length = 0;
    const response = await POST(new Request('http://localhost/api/attendance-corrections', {
      method: 'POST', body: JSON.stringify({
        staffId: 'staff', date: '2026-10-08', correctionKind,
        requestedCheckIn: correctionKind === 'time' ? '08:10' : undefined,
        reason: 'Official work event',
      }),
    }));
    assert.equal(response.status, 201);
    assert.equal(events[0], 'saved');
    assert.equal(events[1].staffName, 'Nheik Philen');
    assert.equal(events[1].date, '2026-10-08');
    assert.ok(events[1].reason.includes('Official work event'));
  }
});

test('reason popup uses the Phnom Penh work-time boundaries', () => {
  const { requiresAttendanceReason } = loader()('app/lib/attendanceReason.ts');
  assert.equal(requiresAttendanceReason('check-in', '08:00'), false);
  assert.equal(requiresAttendanceReason('check-in', '08:01'), true);
  assert.equal(requiresAttendanceReason('check-out', '16:59'), true);
  assert.equal(requiresAttendanceReason('check-out', '17:00'), false);
  assert.equal(requiresAttendanceReason('check-out', '17:01'), false);
});

test('API validates reasons, preserves both reasons in history, and passes them to Telegram', async () => {
  let record = null;
  const alerts = [];
  const prisma = {
    user: { findUnique: async () => ({ id: 'test', name: 'Test', role: 'STAFF' }), findMany: async () => [] },
    attendance: {
      findFirst: async () => record,
      findMany: async () => record ? [record] : [],
      create: async ({ data }) => (record = { id: 'test-record', checkOut: null, createdAt: new Date(), ...data }),
      update: async ({ data }) => (record = { ...record, ...data }),
    },
    leaveRequest: { findMany: async () => [] },
  };
  const load = loader({
    '@/app/lib/prisma': { prisma },
    '@/app/lib/db': { readDb: async () => ({ staff: [], profiles: [] }) },
    '@/app/lib/qrToken': { createAttendanceToken: action => action, verifyAttendanceToken: () => true },
    '@/app/lib/correctionData': { listCorrections: async () => [] },
    '@/app/lib/permissionData': { publicPermission: value => value },
    '@/app/lib/telegram': { sendAttendanceTelegramAlert: async value => alerts.push(value) },
  });
  // Keep this test independent of the weekday on which it runs.
  load('app/lib/attendanceData.ts').WORK_RULES.dayOff = [];
  const { POST } = load('app/api/attendance/route.ts');
  const post = (action, time, reason) => POST(new Request('http://localhost/api/attendance', {
    method: 'POST', body: JSON.stringify({ userId: 'test', action, time, reason, qrToken: action }),
  }));
  for (const reason of [undefined, '', '   ', 123, 'x'.repeat(501)]) {
    assert.equal((await post('check-in', '08:01', reason)).status, 400);
    assert.equal(record, null);
    assert.equal(alerts.length, 0);
  }
  const incoming = await post('check-in', '08:01', '  Traffic & <rain>  ');
  assert.equal(incoming.status, 200);
  const checkIn = await incoming.json();
  assert.equal(checkIn.record.status, 'late');
  assert.ok(checkIn.record.note.includes('Check-in reason: Traffic & <rain>'));
  assert.equal(checkIn.snapshot.records[0].note, record.note);
  assert.equal(alerts[0].reason, 'Traffic & <rain>');
  assert.equal((await post('check-out', '16:00', '')).status, 400);
  assert.equal(record.checkOut, null);
  const outgoing = await post('check-out', '16:00', 'Family Matter');
  assert.equal(outgoing.status, 200);
  const checkOut = await outgoing.json();
  assert.ok(checkOut.record.note.includes('Check-in reason: Traffic & <rain>'));
  assert.ok(checkOut.record.note.includes('Check-out reason: Family Matter'));
  assert.ok(checkOut.record.note.includes('out-Early'));
  assert.equal(alerts[1].reason, 'Family Matter');
  assert.equal((await post('check-out', '17:00', 'Different reason')).status, 409);
  assert.equal(alerts.length, 2);
  record = null;
  assert.equal((await post('check-in', '08:00', '')).status, 200);
  assert.equal(record.status, 'PRESENT');
  assert.equal((await post('check-out', '17:00', '')).status, 200);
  assert.ok(!record.note.includes('out-Early'));
  assert.ok(!record.note.includes('Check-out reason:'));
  record = null;
  assert.equal((await post('check-in', '08:01', 'Traffic jam')).status, 200);
  assert.equal((await post('check-out', '18:00', '')).status, 200);
  assert.ok(record.note.includes('Check-in reason: Traffic jam'));
  assert.ok(!record.note.includes('Check-out reason:'));
});

test('dialog suggestions fill editable text, blank reasons fail, and cancel returns null', async () => {
  const previousDocument = global.document;
  const element = () => ({ children: [], value: '', append(...items) { this.children.push(...items); },
    setAttribute() {}, focus() {}, addEventListener(event, fn) { this[event] = fn; } });
  global.document = { createElement: element };
  let cancel = false;
  let expectedCount = 9;
  let validation = '';
  const Swal = {
    resetValidationMessage() {}, showValidationMessage(message) { validation = message; },
    async fire(options) {
      const [, input, suggestions] = options.html.children;
      assert.equal(suggestions.children.length, expectedCount);
      assert.equal(input.maxLength, 500);
      assert.equal(options.preConfirm(), false);
      assert.ok(validation);
      suggestions.children[0].click();
      assert.equal(input.value, suggestions.children[0].textContent);
      input.value += ' - additional details';
      return cancel ? { isConfirmed: false } : { isConfirmed: true, value: options.preConfirm() };
    },
  };
  try {
    const { promptAttendanceReason } = loader({ sweetalert2: { default: Swal } })('app/lib/promptAttendanceReason.ts');
    assert.equal(await promptAttendanceReason('check-in'), 'Sorry I am late - additional details');
    expectedCount = 4;
    assert.equal(await promptAttendanceReason('check-out'), 'Personal Emergency - additional details');
    cancel = true;
    assert.equal(await promptAttendanceReason('check-out'), null);
  } finally { global.document = previousDocument; }
});

test('Telegram includes escaped reason text for both actions without making network requests', async () => {
  const previousFetch = global.fetch;
  const oldToken = process.env.TELEGRAM_BOT_TOKEN;
  const oldChat = process.env.TELEGRAM_CHAT_ID;
  const sent = [];
  process.env.TELEGRAM_BOT_TOKEN = 'test';
  process.env.TELEGRAM_CHAT_ID = 'test';
  global.fetch = async (_, options) => { sent.push(JSON.parse(options.body)); return { ok: true }; };
  try {
    const { sendAttendanceTelegramAlert, sendPermissionTelegramAlert } = loader()('app/lib/telegram.ts');
    for (const action of ['check-in', 'check-out']) {
      await sendAttendanceTelegramAlert({ action, staffName: 'Test', time: '08:01', reason: 'Traffic & <rain>\nInternet issue' });
    }
    assert.equal(sent.length, 2);
    assert.ok(sent[1].text.includes('- Check Out : <b>08:01</b>\n- Status : Early Check out\n- Note : Early Departure'));
    assert.ok(!sent[1].text.includes('Checked Out at'));
    sent.forEach(message => {
      assert.equal(message.parse_mode, 'HTML');
      assert.ok(message.text.includes('- Reason : Traffic &amp; &lt;rain&gt;\nInternet issue'));
    });
    await sendPermissionTelegramAlert({
      staffName: 'Test <Staff>', leaveType: 'annual', days: 0.5,
      fromDate: '2026-10-07', toDate: '2026-10-07', reason: 'Family & appointment',
    });
    assert.equal(sent.length, 3);
    assert.ok(sent[2].text.includes('Test &lt;Staff&gt;'));
    assert.ok(sent[2].text.includes('Annual Leave (AL)'));
    assert.ok(sent[2].text.includes('Family &amp; appointment'));
  } finally {
    global.fetch = previousFetch;
    if (oldToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = oldToken;
    if (oldChat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = oldChat;
  }
});

test('Telegram trims settings and reports missing configuration and connection failures safely', async () => {
  const oldFetch = global.fetch;
  const oldWarn = console.warn;
  const oldToken = process.env.TELEGRAM_BOT_TOKEN;
  const oldChat = process.env.TELEGRAM_CHAT_ID;
  const warnings = [];
  const requests = [];
  console.warn = (...args) => warnings.push(args);
  try {
    const { sendAttendanceTelegramAlert } = loader()('app/lib/telegram.ts');
    const message = { action: 'check-in', staffName: 'Test', time: '08:00' };
    process.env.TELEGRAM_BOT_TOKEN = '  secret-test-token  ';
    process.env.TELEGRAM_CHAT_ID = '  -123  ';
    global.fetch = async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return { ok: true };
    };
    await sendAttendanceTelegramAlert(message);
    assert.equal(requests[0].url, 'https://api.telegram.org/botsecret-test-token/sendMessage');
    assert.equal(requests[0].body.chat_id, '-123');
    process.env.TELEGRAM_CHAT_ID = '   ';
    await sendAttendanceTelegramAlert(message);
    assert.equal(requests.length, 1);
    assert.match(warnings[0][0], /skipped: missing/);
    process.env.TELEGRAM_CHAT_ID = '-123';
    global.fetch = async () => {
      throw Object.assign(new Error('request URL contains secret-test-token'), { cause: { code: 'ENOTFOUND' } });
    };
    await sendAttendanceTelegramAlert({ ...message, action: 'check-out' });
    assert.equal(warnings[1][1].code, 'ENOTFOUND');
    assert.ok(!JSON.stringify(warnings).includes('secret-test-token'));
  } finally {
    global.fetch = oldFetch;
    console.warn = oldWarn;
    if (oldToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = oldToken;
    if (oldChat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = oldChat;
  }
});
