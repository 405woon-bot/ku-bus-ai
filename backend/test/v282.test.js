// v2.8.2 기기 연결(승인한 설계안 그대로 — 설계 미리보기 4장, 권장안) 점검:
//   연결 코드(31자 중 8자 · 10분 · 한 번만 · 기기마다 1개 · 서버에는 sha256 해시만) · 확인 창 요약(코드는 쓰지 않음) ·
//   연결(처음이면 코드를 만든 기기 기록을 복사해 공유 기록 · 각 기기 기록은 그대로 보관 · 알림 구독 옮기기) · 세 번째 기기 · 6대까지 ·
//   거절(형식 · 맞지 않음(남은 횟수) · 시간 지남 · 이미 씀 · 빈 기록 · 이미 다른 기록 · 같은 기록 · demo · 공유 기록 번호) ·
//   잘못 넣은 횟수(기기마다 10분에 5번 · 서버 전체 30번 넘으면 10분 잠금) · 안전하게 실패(공유 기록이 없으면 자기 기록) ·
//   이 기기 연결 끊기(구독 돌려놓기) · 빼기(바로 못 봄 · 다음에 열 때 비움 · 그때까지 쓰기 거절) · 모두 삭제(공유 + 모든 기기 기록 · 다른 기기는 '지워졌음' 표시) ·
//   스케줄러(연결된 기기 기록은 건너뛰고 공유 기록 하나만 · 알림은 두 기기 구독으로) · 90일 보관 · 이어받기 · 외부 DB 한 번에 저장 · health 개수만.
//   메모리 저장소 · 가짜 Upstash · 예시(모의) 버스 데이터만 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../src/server.js';
import { createStore } from '../src/store.js';
import { createScheduler } from '../src/scheduler.js';
import { createRetention } from '../src/retention.js';
import { createLinks, handleOf, newCode } from '../src/link.js';
import { createUpstash, upstashUsers } from '../src/upstash.js';
import { createMockProvider } from '../src/transit/index.js';
import { UPSTASH_URL, fakeUpstashFetch } from './fixtures/upstashFixture.js';
import { CODE_ALPHABET, LINK, SHARED_ACCOUNT_RE, formatCode } from '../../shared/deviceLink.js';
import { SAMPLE_ODSAY_RESPONSE } from '../../shared/samples/odsaySample.js';
import { parseOdsayResult } from '../../shared/transitPlan.js';

const quiet = { warn() {}, info() {}, error() {} };
const MIN = 60_000, DAY = 86_400_000;
const T0 = Date.parse('2026-11-30T08:00:00+09:00'); // 월요일
const PHONE = `u${'1'.repeat(32)}`, PAD = `u${'2'.repeat(32)}`, PC = `u${'3'.repeat(32)}`, OTHER = `u${'4'.repeat(32)}`;
const CLASS = (i, name = `과목${i}`) => ({ id: `c${i}`, name, day: i % 5, start: '09:00', end: '10:15', building: '미래관', room: '301' });
const STOP = { arsId: '08901', name: '정릉시장' };
const SUB = (k) => ({ endpoint: `https://push.example.invalid/${k}`, keys: { p256dh: 'k', auth: 'a' } });
const ROUTE = parseOdsayResult(SAMPLE_ODSAY_RESPONSE).paths[0];
const IPHONE = { kind: 'iPhone', app: 'app' }, IPAD = { kind: 'iPad', app: 'browser' }, LAPTOP = { kind: 'PC', app: 'browser' };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const fakePusher = (sink) => ({ enabled: true, publicKey: 'BPUB', deliver: async (subs, p) => { sink.push({ to: subs.map((s) => s.endpoint), p }); return { results: subs.map((s) => ({ endpoint: s.endpoint, ok: true, status: 201 })) }; } });

/** 앱 + 같은 저장소 · 시계를 쓰는 연결 · 스케줄러 */
async function harness({ store: given = null, pusher = { enabled: false, publicKey: null } } = {}) {
  const clock = { t: T0 };
  const store = given || createStore(null, { clock: () => clock.t });
  const now = () => new Date(clock.t);
  const links = createLinks({ store, clock: () => clock.t, log: quiet });
  const app = createApp({ store, provider: createMockProvider('jeongneung'), pusher, now, links });
  const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const req = async (method, p, body, uid) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(uid ? { 'x-user-id': uid } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    await new Promise((x) => setTimeout(x, 5));
    return { status: r.status, body: j };
  };
  return { store, clock, links, req, close: () => new Promise((r) => srv.close(r)) };
}
/** 아이폰: 시간표 6과목(요일 여러 개인 과목 포함) · 정류장 · 환승 경로 · 알림 구독 하나 */
async function setupPhone(h) {
  const classes = [...[1, 2, 3, 4, 5, 6].map((i) => CLASS(i)), { ...CLASS(7, '과목1'), id: 'c7' }]; // 과목1이 두 번(요일 둘) → 6과목
  await h.req('PUT', '/api/me/timetable', { classes }, PHONE);
  await h.req('PATCH', '/api/me', { stop: STOP }, PHONE);
  h.store.update(PHONE, (u) => { u.transit = { mode: 'transit', origin: { name: '홍대입구역', lat: 37.557, lon: 126.924, kind: 'stop' }, route: ROUTE, savedAt: new Date(T0).toISOString(), retry: null }; });
  await h.req('POST', '/api/push/subscribe', { subscription: SUB('phone'), device: 'iPhone', standalone: true }, PHONE);
}
const accountOf = (h, id) => h.store.peek(id)?.link?.to;

test('연결 코드: 31자 중 8자 · 10분 · 응답에만 코드(서버에는 sha256 해시만) · 기기마다 1개(새로 만들면 예전 코드 취소) · demo 거절', async () => {
  assert.equal(CODE_ALPHABET.length, 31);
  for (const ch of '0O1IL') assert.equal(CODE_ALPHABET.includes(ch), false, ch);
  for (let i = 0; i < 200; i++) assert.match(newCode(), /^[2-9A-HJKMNP-Z]{8}$/);
  const h = await harness();
  try {
    await setupPhone(h);
    const a = await h.req('POST', '/api/me/link/code', { device: IPHONE }, PHONE);
    assert.equal(a.status, 200);
    assert.match(a.body.code, /^[2-9A-HJKMNP-Z]{8}$/);
    assert.equal(a.body.expiresAt, new Date(T0 + 10 * MIN).toISOString());
    const rec = h.store.peek(PHONE).linkCode;
    assert.deepEqual([rec.hash, rec.exp, JSON.stringify(h.store.peek(PHONE)).includes(a.body.code)], [sha(a.body.code), T0 + 10 * MIN, false], '저장소에는 해시만');
    const me = await h.req('GET', '/api/me', null, PHONE);
    assert.deepEqual(me.body.link, { linked: false, max: 6, code: { expiresAt: a.body.expiresAt }, devices: [] });
    assert.ok(!JSON.stringify(me.body).includes(rec.hash), '해시도 화면으로 가지 않음');
    // 새로 만들면 예전 코드는 쓸 수 없음
    const b = await h.req('POST', '/api/me/link/code', { device: IPHONE }, PHONE);
    assert.notEqual(b.body.code, a.body.code);
    assert.deepEqual([(await h.req('POST', '/api/me/link/check', { code: a.body.code }, PAD)).body.kind, (await h.req('POST', '/api/me/link/check', { code: b.body.code }, PAD)).status], ['wrong', 200]);
    // 코드 취소
    await h.req('DELETE', '/api/me/link/code', null, PHONE);
    assert.equal((await h.req('POST', '/api/me/link/check', { code: b.body.code }, PAD)).body.kind, 'wrong');
    assert.deepEqual((await h.req('POST', '/api/me/link/code', {}, 'demo')).body.kind, 'shared', "여러 기기가 같이 쓰던 'demo'는 연결 안 됨");
  } finally { await h.close(); }
});

test('확인 창(코드는 쓰지 않음): 같이 쓸 기록 · 이 기기 기록 요약 — 과목 수 · 경로 이름 · 정류장 · 시각 · 연결된 기기 수만(좌표 · 수업 이름 없음) · 형식 · 소문자 · 하이픈', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    await h.req('PUT', '/api/me/timetable', { classes: [1, 2, 3, 4, 5].map((i) => CLASS(i, `아이패드과목${i}`)) }, PAD);
    await h.req('PATCH', '/api/me', { stop: STOP }, PAD);
    const { code } = (await h.req('POST', '/api/me/link/code', { device: IPHONE }, PHONE)).body;
    assert.equal((await h.req('POST', '/api/me/link/check', { code: 'ABC' }, PAD)).body.kind, 'format');
    assert.equal((await h.req('POST', '/api/me/link/check', { code: 'K7QM-4XP0' }, PAD)).body.kind, 'format', '0은 쓰지 않는 글자');
    const typed = ` ${formatCode(code).toLowerCase().replace('-', ' - ')} `;
    const c = await h.req('POST', '/api/me/link/check', { code: typed, device: IPAD }, PAD);
    assert.equal(c.status, 200);
    assert.deepEqual(c.body.from, { kind: 'iPhone', app: 'app', courses: 6, route: ROUTE.title, updatedAt: new Date(T0).toISOString(), devices: 1 });
    assert.deepEqual(c.body.mine, { kind: 'iPad', app: 'browser', courses: 5, stop: '정릉시장' });
    const dump = JSON.stringify(c.body);
    assert.ok(!dump.includes('과목1') && !dump.includes('37.557') && !dump.includes('홍대입구역'), '수업 이름 · 출발지 좌표 · 출발지 이름 없음');
    // 확인만으로는 코드를 쓰지 않음 → 다시 확인 · 연결 가능
    assert.equal((await h.req('POST', '/api/me/link/check', { code }, PAD)).status, 200);
    assert.equal(h.store.peek(PHONE).linkCode.usedAt, null);
    assert.equal((await h.req('POST', '/api/me/link', { code }, PAD)).body.kind, 'confirm', '[연결하기](confirm: true)가 있어야 연결');
  } finally { await h.close(); }
});

test('연결하기: 코드를 만든 기기 기록을 복사해 공유 기록(번호는 서버만) · 두 기기 기록은 그대로 보관 · 알림 구독 옮기기 · 같은 시간표 · 한쪽 수정이 다른 쪽에', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(9, '아이패드 수업')] }, PAD);
    await h.req('POST', '/api/push/subscribe', { subscription: SUB('pad'), device: 'iPad' }, PAD);
    const phoneBefore = JSON.parse(JSON.stringify(h.store.peek(PHONE)));
    const padBefore = JSON.parse(JSON.stringify(h.store.peek(PAD)));
    const { code } = (await h.req('POST', '/api/me/link/code', { device: IPHONE }, PHONE)).body;
    const r = await h.req('POST', '/api/me/link', { code, confirm: true, device: IPAD }, PAD);
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.devices, r.body.from, r.body.link.linked, r.body.link.devices.length], [2, { kind: 'iPhone', app: 'app' }, true, 2]);
    const sid = accountOf(h, PAD);
    assert.match(sid, SHARED_ACCOUNT_RE);
    assert.equal(accountOf(h, PHONE), sid);
    assert.ok(!JSON.stringify(r.body).includes(sid) && !JSON.stringify(r.body).includes(PHONE), '공유 기록 번호 · 다른 기기 번호는 응답에 없음');
    // 공유 기록 = 아이폰 기록의 복사(시간표 · 정류장 · 경로 · 설정 · 버전) — 이어받기 · 코드 같은 기기 칸은 없음
    const s = h.store.peek(sid);
    assert.deepEqual([s.classes, s.stop, s.transit.route.title, s.rev], [phoneBefore.classes, STOP, ROUTE.title, phoneBefore.rev]);
    assert.deepEqual([s.handoff ?? null, s.linkCode ?? null, s.link ?? null], [null, null, null]);
    assert.deepEqual(s.devices.map((d) => [d.handle, d.kind, d.app]), [[handleOf(PHONE), 'iPhone', 'app'], [handleOf(PAD), 'iPad', 'browser']]);
    // 알림 구독: 두 기기 것이 공유 기록으로(어느 기기 것인지 표시) · 각 기기 기록에서는 빠짐
    assert.deepEqual(s.push.map((p) => [p.endpoint.split('/').pop(), p.dev]), [['phone', handleOf(PHONE)], ['pad', handleOf(PAD)]]);
    assert.deepEqual([h.store.peek(PHONE).push, h.store.peek(PAD).push], [[], []]);
    // 각 기기의 연결 전 기록은 그대로(시간표 · 정류장 — 지우지도 바꾸지도 않음)
    assert.deepEqual([h.store.peek(PHONE).classes, h.store.peek(PHONE).stop, h.store.peek(PAD).classes], [phoneBefore.classes, phoneBefore.stop, padBefore.classes]);
    // 두 기기가 같은 기록: 아이패드가 시간표를 바꾸면 아이폰에서 보임
    const a = await h.req('GET', '/api/me', null, PAD), b = await h.req('GET', '/api/me', null, PHONE);
    assert.deepEqual([a.body.classes.length, b.body.classes.length, a.body.pushSubscriptions], [7, 7, 2]);
    assert.ok(!JSON.stringify(a.body).includes(sid) && !JSON.stringify(a.body).includes(PHONE) && !('devices' in a.body), '공유 기록 번호 · 다른 기기 번호 없음');
    const w = await h.req('PUT', '/api/me/timetable', { classes: [CLASS(1)], baseRev: a.body.rev.timetable }, PAD);
    assert.equal(w.status, 200);
    assert.deepEqual([(await h.req('GET', '/api/me', null, PHONE)).body.classes.map((c) => c.id), h.store.peek(PHONE).classes.length], [['c1'], 7], '아이폰 화면은 공유 기록 · 아이폰 연결 전 기록은 그대로');
    // 연결 상태(손잡이 · 종류 · 앱 · 시각만): 이 기기가 맨 앞
    const li = (await h.req('GET', '/api/me/link', null, PHONE)).body.link;
    assert.deepEqual(li.devices.map((d) => [d.kind, d.me]), [['iPhone', true], ['iPad', false]]);
    assert.deepEqual(Object.keys(li.devices[0]).sort(), ['app', 'handle', 'kind', 'lastOpenAt', 'linkedAt', 'me']);
    // 이미 쓴 코드
    assert.equal((await h.req('POST', '/api/me/link/check', { code }, OTHER)).body.kind, 'used');
  } finally { await h.close(); }
});

test('세 번째 기기(연결된 기기가 만든 코드 → 같은 공유 기록, 복사 없음) · 6대까지 · 같은 기록 · 이미 다른 기록 · 빈 기록 · 시간 지남', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    const link = async (from, to, dev = LAPTOP) => { const { code } = (await h.req('POST', '/api/me/link/code', { device: IPHONE }, from)).body; return h.req('POST', '/api/me/link', { code, confirm: true, device: dev }, to); };
    assert.equal((await link(PHONE, PAD, IPAD)).status, 200);
    const sid = accountOf(h, PHONE);
    assert.equal((await link(PAD, PC)).body.devices, 3, '아이패드가 만든 코드로 PC → 같은 공유 기록');
    assert.equal(accountOf(h, PC), sid);
    assert.equal(h.store.users().filter(([id]) => SHARED_ACCOUNT_RE.test(id)).length, 1, '공유 기록은 하나');
    // 같은 기록 · 자기 코드
    const { code: c1 } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    assert.deepEqual([(await h.req('POST', '/api/me/link/check', { code: c1 }, PAD)).body.kind, (await h.req('POST', '/api/me/link/check', { code: c1 }, PHONE)).body.kind], ['same', 'same']);
    // 다른 기록에 연결된 기기
    const X = `u${'5'.repeat(32)}`, Y = `u${'6'.repeat(32)}`;
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(1)] }, X);
    assert.equal((await link(X, Y)).status, 200);
    assert.equal((await h.req('POST', '/api/me/link/check', { code: c1 }, Y)).body.kind, 'already-linked');
    // 6대까지(아이패드가 미리 만든 코드도 6대가 되면 받지 않음)
    const { code: cPad } = (await h.req('POST', '/api/me/link/code', {}, PAD)).body;
    const more = [7, 8, 9].map((d) => `u${String(d).repeat(32)}`);
    for (const id of more) assert.equal((await link(PHONE, id)).status, 200);
    assert.equal(h.store.peek(sid).devices.length, 6);
    assert.equal((await h.req('POST', '/api/me/link/check', { code: c1 }, OTHER)).body.kind, 'wrong', '새 코드를 만들면 예전 코드(c1)는 취소');
    assert.deepEqual([(await h.req('POST', '/api/me/link/code', {}, PHONE)).body.kind, (await h.req('POST', '/api/me/link/check', { code: cPad }, OTHER)).body.kind], ['full', 'full']);
    // 빈 기록: 코드를 만든 기기 기록이 비어 있으면(반대로 하라고 안내)
    const E = `u${'e'.repeat(32)}`;
    const { code: ce } = (await h.req('POST', '/api/me/link/code', {}, E)).body;
    assert.equal((await h.req('POST', '/api/me/link/check', { code: ce }, OTHER)).body.kind, 'empty');
    // 시간 지남(10분)
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(1)] }, E);
    h.clock.t += 10 * MIN + 1000;
    assert.deepEqual([(await h.req('POST', '/api/me/link/check', { code: ce }, OTHER)).body.kind, (await h.req('GET', '/api/me/link', null, E)).body.link.code], ['expired', null]);
  } finally { await h.close(); }
});

test('잘못 넣은 횟수: 기기마다 10분에 5번(남은 횟수 4 → 0 → 잠금) · 10분 뒤 다시 · 서버 전체 10분에 30번이 넘으면 10분 동안 아무 기기도 · health', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    const { code } = (await h.req('POST', '/api/me/link/code', { device: IPHONE }, PHONE)).body;
    const wrongCode = code.split('').reverse().join('') === code ? '22222222' : code.split('').reverse().join('');
    const lefts = [];
    for (let i = 0; i < 5; i++) { const r = await h.req('POST', '/api/me/link/check', { code: wrongCode === code ? 'ZZZZZZZZ' : wrongCode }, PAD); lefts.push(r.body.kind === 'wrong' ? r.body.left : r.body.kind); }
    assert.deepEqual(lefts, [4, 3, 2, 1, 'locked']);
    assert.equal((await h.req('POST', '/api/me/link/check', { code }, PAD)).body.kind, 'locked', '맞는 코드도 잠긴 동안은 안 됨');
    assert.equal((await h.req('POST', '/api/me/link/check', { code }, PC)).status, 200, '다른 기기는 따로 셈');
    h.clock.t += 10 * MIN; // 10분 뒤 다시(코드도 새로)
    const { code: c2 } = (await h.req('POST', '/api/me/link/code', { device: IPHONE }, PHONE)).body;
    assert.equal((await h.req('POST', '/api/me/link/check', { code: c2 }, PAD)).status, 200);
    // 서버 전체: 서로 다른 기기 31번 틀리면 10분 동안 아무도 못 넣음(맞는 코드도)
    for (let i = 0; i < 31; i++) await h.req('POST', '/api/me/link/check', { code: '22222222' }, `u${i.toString(16).padStart(32, 'a')}`);
    assert.equal((await h.req('POST', '/api/me/link/check', { code: c2 }, PC)).body.kind, 'locked');
    const hl = (await h.req('GET', '/api/health')).body.link;
    assert.deepEqual([hl.locked, hl.failedTries >= 36, hl.locks, hl.codesActive], [true, true, 1, 1]);
    h.clock.t += 10 * MIN + 1000;
    const { code: c3 } = (await h.req('POST', '/api/me/link/code', { device: IPHONE }, PHONE)).body;
    assert.equal((await h.req('POST', '/api/me/link/check', { code: c3 }, PC)).status, 200, '10분 뒤 풀림');
  } finally { await h.close(); }
});

test('공유 기록 번호(k + 32자)로 온 요청은 거절 · 어떤 응답에도 공유 기록 번호 · 다른 기기 번호가 없음 · 공유 기록이 없어지면 각 기기는 자기 기록(안전하게 실패)', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(9)] }, PAD);
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await h.req('POST', '/api/me/link', { code, confirm: true }, PAD);
    const sid = accountOf(h, PAD);
    for (const [m, p] of [['GET', '/api/me'], ['PUT', '/api/me/timetable'], ['GET', '/api/me/link']]) {
      const r = await h.req(m, p, m === 'PUT' ? { classes: [] } : null, sid);
      assert.deepEqual([r.status, r.body.kind], [403, 'shared-id'], `${m} ${p}`);
    }
    for (const [m, p] of [['GET', '/api/me'], ['GET', '/api/me/link'], ['GET', '/api/health'], ['POST', '/api/me/handoff']]) {
      const dump = JSON.stringify((await h.req(m, p, m === 'POST' ? {} : null, PAD)).body);
      assert.ok(!dump.includes(sid) && !dump.includes(PHONE), `${m} ${p}`);
    }
    // 공유 기록이 없어지면(저장소 사고 등) 자기 기록으로 — 연결 전 기록 그대로
    h.store.remove(sid);
    const a = await h.req('GET', '/api/me', null, PAD), b = await h.req('GET', '/api/me', null, PHONE);
    assert.deepEqual([a.body.classes.map((c) => c.id), a.body.link.linked, b.body.classes.length, b.body.link.linked], [['c9'], false, 7, false]);
  } finally { await h.close(); }
});

test('이 기기 연결 끊기: 연결 전 기록으로(시간표 그대로) · 알림 구독 돌려놓기 · 공유 기록은 다른 기기에 그대로 · 다시 끊으면 not-linked', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(9)] }, PAD);
    await h.req('POST', '/api/push/subscribe', { subscription: SUB('pad'), device: 'iPad' }, PAD);
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await h.req('POST', '/api/me/link', { code, confirm: true, device: IPAD }, PAD);
    const sid = accountOf(h, PAD);
    await h.req('POST', '/api/push/subscribe', { subscription: SUB('pad-app'), device: 'iPad', standalone: true }, PAD); // 연결 뒤에 켠 구독도 아이패드 것
    // 화면의 '이 기기는 연결 전 기록(시간표 1과목)으로 돌아가요': 연결된 기기에만 own(과목 수 · 경로 이름 또는 정류장 이름만)
    const [padLi, phoneLi] = [(await h.req('GET', '/api/me/link', null, PAD)).body.link, (await h.req('GET', '/api/me/link', null, PHONE)).body.link];
    assert.deepEqual([padLi.own, phoneLi.own], [{ courses: 1 }, { courses: 6, route: ROUTE.title }]);
    assert.ok(!JSON.stringify(phoneLi).includes('과목1') && !JSON.stringify(phoneLi).includes('37.557'), '수업 이름 · 좌표 없음');
    const r = await h.req('POST', '/api/me/unlink', {}, PAD);
    assert.deepEqual([r.status, r.body.left], [200, 1]);
    const me = (await h.req('GET', '/api/me', null, PAD)).body;
    assert.deepEqual([me.classes.map((c) => c.id), me.link.linked, me.clearLocal], [['c9'], false, undefined]);
    assert.deepEqual(h.store.peek(PAD).push.map((p) => [p.endpoint.split('/').pop(), p.dev]), [['pad', undefined], ['pad-app', undefined]], '아이패드 구독 둘 다 돌아옴(표시 없이)');
    assert.deepEqual(h.store.peek(sid).push.map((p) => p.endpoint.split('/').pop()), ['phone']);
    assert.deepEqual([(await h.req('GET', '/api/me', null, PHONE)).body.classes.length, (await h.req('GET', '/api/me/link', null, PHONE)).body.link.devices.length], [7, 1], '아이폰은 공유 기록 그대로');
    assert.equal((await h.req('POST', '/api/me/unlink', {}, PAD)).body.kind, 'not-linked');
  } finally { await h.close(); }
});

test('다른 기기 빼기(손잡이로): 뺀 기기는 바로 자기 기록 · 다음에 열 때 비우도록 clearLocal · 그때까지 쓰기 거절(예전 화면이 복사본을 올리지 않게) · 비웠음 → 표시 지움 · 자기 자신은 못 뺌', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await h.req('POST', '/api/me/link', { code, confirm: true, device: LAPTOP }, PC); // PC 기록은 비어 있었음
    const sid = accountOf(h, PC);
    const handle = handleOf(PC);
    assert.equal((await h.req('POST', `/api/me/devices/${handleOf(PHONE)}/unlink`, {}, PHONE)).body.kind, 'self');
    assert.equal((await h.req('POST', '/api/me/devices/abcdef123456/unlink', {}, PHONE)).body.kind, 'no-device');
    const r = await h.req('POST', `/api/me/devices/${handle}/unlink`, {}, PHONE);
    assert.deepEqual([r.status, r.body.left, r.body.link.devices.length], [200, 1, 1]);
    // 뺀 기기: 바로 자기(빈) 기록 · clearLocal 'removed'
    const me = (await h.req('GET', '/api/me', null, PC)).body;
    assert.deepEqual([me.classes.length, me.link.linked, me.clearLocal], [0, false, 'removed']);
    const li = (await h.req('GET', '/api/me/link', null, PC)).body;
    assert.deepEqual([li.link.linked, li.link.own, li.clearLocal], [false, undefined, 'removed'], '설정 › 기기 연결을 열어도 같은 안내');
    // 예전 화면처럼 복사본(공유 기록의 시간표)을 올리면 거절
    const up = await h.req('PUT', '/api/me/timetable', { classes: h.store.peek(sid).classes }, PC);
    assert.deepEqual([up.status, up.body.kind, h.store.peek(PC).classes.length], [409, 'clear-local', 0]);
    assert.equal((await h.req('POST', '/api/me/link/cleared', {}, PC)).body.reason, 'removed');
    assert.equal((await h.req('GET', '/api/me', null, PC)).body.clearLocal, undefined);
    assert.equal((await h.req('PUT', '/api/me/timetable', { classes: [CLASS(1)] }, PC)).status, 200, '비운 뒤에는 자기 기록에 저장');
    assert.equal(h.store.peek(sid).classes.length, 7, '공유 기록은 그대로');
  } finally { await h.close(); }
});

test("내 데이터 모두 삭제(연결된 기기): 공유 기록 + 누른 기기 기록 지움 · 다른 기기는 내용 없는 '지워졌음' 표시 → 열면 clearLocal 'deleted' · 쓰기 거절 · 비웠음 → 기록도 지움", async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(9)] }, PAD);
    const link = async (to) => { const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body; await h.req('POST', '/api/me/link', { code, confirm: true }, to); };
    await link(PAD); await link(PC);
    const sid = accountOf(h, PHONE);
    assert.equal((await h.req('DELETE', '/api/me', { confirm: '삭제' }, PAD)).body.devices, 3);
    assert.deepEqual([h.store.peek(sid), h.store.peek(PAD)], [undefined, undefined], '공유 기록 · 누른 기기 기록 지움');
    for (const id of [PHONE, PC]) {
      const u = h.store.peek(id);
      assert.deepEqual([u.classes, u.stop, u.transit.route, u.push, u.clearLocal.reason], [[], null, null, [], 'deleted'], '내용 없는 표시만');
      const me = (await h.req('GET', '/api/me', null, id)).body;
      assert.deepEqual([me.clearLocal, me.classes.length, me.link.linked], ['deleted', 0, false]);
      assert.equal((await h.req('PATCH', '/api/me', { stop: STOP }, id)).body.kind, 'clear-local');
      assert.equal((await h.req('POST', '/api/me/link/cleared', {}, id)).body.reason, 'deleted');
      assert.equal(h.store.peek(id), undefined, '비웠다고 알리면 표시도 지움');
    }
    assert.equal((await h.req('PUT', '/api/me/timetable', { classes: [] }, PAD)).body.kind, 'deleted', '누른 기기는 예전처럼 잠깐 쓰기 거절');
  } finally { await h.close(); }
});

test('스케줄러: 연결된 기기의 기록(연결 전 기록)은 건너뛰고 공유 기록 하나만 계산 · 출발 알림은 두 기기 구독으로 한 번씩 · health users.linked', async () => {
  const sink = [];
  const store = createStore(null);
  const h = await harness({ store, pusher: fakePusher(sink) });
  try {
    await setupPhone(h);
    store.update(PHONE, (u) => { u.transit = { mode: 'direct', origin: null, route: null, savedAt: null, retry: null }; });
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(9)] }, PAD);
    await h.req('PATCH', '/api/me', { stop: STOP }, PAD);
    await h.req('POST', '/api/push/subscribe', { subscription: SUB('pad') }, PAD);
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await h.req('POST', '/api/me/link', { code, confirm: true }, PAD);
    const calls = [];
    const base = createMockProvider('jeongneung');
    const provider = { ...base, stopTrips: async (a, d) => { calls.push(a); return base.stopTrips(a, d); } };
    const s = createScheduler({ store, provider, pusher: fakePusher(sink), now: () => new Date(h.clock.t), links: h.links, log: quiet });
    await s.tick();
    assert.deepEqual(s.status().users, { total: 3, planned: 1, noPush: 0, notifyOff: 0, asleep: 0, linked: 2 });
    // 알림이 나가는 때(월 09:00 수업 · 예시 버스): 공유 기록 하나에서 두 기기 구독으로 한 번에
    for (let m = 0; m < 70 && !sink.length; m++) { h.clock.t += MIN; await s.tick(); }
    assert.ok(sink.length >= 1, '출발 알림');
    assert.deepEqual(sink[0].to.map((e) => e.split('/').pop()).sort(), ['pad', 'phone']);
  } finally { await h.close(); }
});

test('90일 보관: 연결된 기기 기록은 공유 기록의 마지막 사용과 같이(알림만 받는 기기도 안 지워짐) · 아무 기기도 90일 안 쓰면 공유 기록과 함께', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(9)] }, PAD);
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await h.req('POST', '/api/me/link', { code, confirm: true }, PAD);
    const sid = accountOf(h, PAD);
    const r = createRetention({ store: h.store, env: {}, clock: () => h.clock.t, log: quiet });
    for (const id of [PHONE, PAD, sid]) h.store.update(id, (u) => { u.lastSeen = T0; }, { touch: false });
    // 89일 동안 아이폰만 열고(공유 기록이 쓰임) 아이패드는 안 엶 → 91일 째에도 아이패드 연결 전 기록은 남음
    h.clock.t = T0 + 89 * DAY;
    h.store.update(sid, (u) => { u.lastSeen = h.clock.t; }, { touch: false });
    h.clock.t = T0 + 91 * DAY;
    await r.run();
    assert.deepEqual([Boolean(h.store.peek(PAD)), Boolean(h.store.peek(PHONE)), Boolean(h.store.peek(sid))], [true, true, true]);
    // 그 뒤 아무도 90일 넘게 안 씀 → 셋 다(한 번에 절반 넘게라 멈춤 → 확인 뒤 진행)
    h.clock.t = T0 + 89 * DAY + 91 * DAY;
    const r2 = createRetention({ store: h.store, env: { RETENTION_BULK_OK: '1' }, clock: () => h.clock.t, log: quiet });
    assert.equal((await r2.run()).deleted, 3);
  } finally { await h.close(); }
});

test('이어받기(홈 화면 앱): 연결된 기기도 넘기는 것은 이 기기 번호 · 내용이 있는지는 같이 쓰는 기록으로', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await h.req('POST', '/api/me/link', { code, confirm: true }, PAD); // 아이패드 기록은 비어 있음
    const { token } = (await h.req('POST', '/api/me/handoff', {}, PAD)).body;
    const c = await h.req('POST', '/api/handoff/claim', { token });
    assert.deepEqual([c.body.userId, c.body.hasData], [PAD, true]);
  } finally { await h.close(); }
});

test('외부 DB(가짜 Upstash): 연결 한 번에 공유 기록 · 두 기기 기록이 HSET 한 명령으로 같이 저장(반만 저장 없음) · 다시 켜도 연결 그대로', async () => {
  const fetchImpl = fakeUpstashFetch();
  const mk = () => createStore(null, { remote: upstashUsers(createUpstash({ url: UPSTASH_URL, token: 'UPSTASH-TEST-TOKEN', fetchImpl })), log: quiet, flushMs: 10 });
  const store = mk(); await store.ready;
  const h = await harness({ store });
  try {
    await setupPhone(h);
    await h.req('PUT', '/api/me/timetable', { classes: [CLASS(9)] }, PAD);
    await store.flush();
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await store.flush();
    const before = fetchImpl.calls.length;
    await h.req('POST', '/api/me/link', { code, confirm: true }, PAD);
    await store.flush();
    const hsets = fetchImpl.calls.slice(before).filter((c) => c.body[0] === 'HSET');
    const sid = accountOf(h, PAD);
    assert.equal(hsets.length, 1, '한 명령');
    const fields = hsets[0].body.slice(2).filter((_, i) => i % 2 === 0);
    assert.deepEqual(fields.sort(), [PAD, PHONE, sid].sort());
    const again = mk(); await again.ready;
    const L2 = createLinks({ store: again, clock: () => h.clock.t });
    assert.deepEqual([L2.resolve(PAD).accountId, L2.resolve(PHONE).accountId], [sid, sid]);
  } finally { await h.close(); }
});

test('/api/health: identity.accounts · linkedDevices · link(살아 있는 코드 · 연결 · 끊기 · 빼기 · 잘못 넣은 횟수 · 잠금) · scheduler — 개수만', async () => {
  const h = await harness();
  try {
    await setupPhone(h);
    const { code } = (await h.req('POST', '/api/me/link/code', {}, PHONE)).body;
    await h.req('POST', '/api/me/link/check', { code: '22222222' }, PAD);
    await h.req('POST', '/api/me/link', { code, confirm: true }, PAD);
    await h.req('POST', '/api/me/link/code', {}, PAD);
    const res = await h.req('GET', '/api/health');
    const { identity, link } = res.body;
    assert.deepEqual([identity.accounts, identity.linkedDevices, identity.users.long], [1, 2, 2]);
    assert.deepEqual(link, { accounts: 1, linkedDevices: 2, codesActive: 1, clearPending: 0, maxDevices: LINK.maxDevices, linked: 1, unlinked: 0, removed: 0, deletedGroups: 0, failedTries: 1, locks: 0, locked: false, lockedUntil: null });
    const dump = JSON.stringify(res.body);
    assert.ok(!dump.includes(PHONE) && !dump.includes(accountOf(h, PHONE)) && !dump.includes(code), '번호 · 코드 없음');
  } finally { await h.close(); }
});
