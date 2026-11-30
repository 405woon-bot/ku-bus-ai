// v2.8.1 환승 구간 실시간 버그(2026-11-30 월요일 등교 중 발견) 재현 · 방지 점검(공용 계산):
//   ① 조회 창이 화면의 탑승 시각보다 늦게 열림 — 서버는 기기가 알려 준 기준(at + 표준 기다림 = 화면의 '예상' 탑승 시각)을 쓰지만,
//      서버 표준값 S(출발 기록 + 표준 기다림만 · 앞 구간 실시간 · 이미 탄 구간 고정값 없음)보다 15분 넘게 앞서면 S로 바꿨음(midCheck)
//      → 앞 구간 차가 빨리 온 날에는 창(S −15분)이 화면의 탑승 시각 뒤에 열림. 이제 −45 ~ +30분 안이면 기기 값 그대로 · 밖이면 가까운 끝 · 창은 20분 전 ~ 15분 뒤
//   ② '예상' ↔ '배차 간격 예상' 왕복 — 환승 구간 탑승 시각을 '받은 열차 + 배차간격으로 이어 붙인 예상' 중에서 골라,
//      목록이 오면(탈 수 있는 열차는 목록 밖) '배차 간격 예상', 목록이 비면(정보 없음 · 오류 · 창 전) '예상'이 번갈아 나왔음(simulate)
//      → 이제 환승 구간은 받은 열차 · 버스만: 목록 안에 탈 수 있는 차가 있으면 실시간, 없으면 표준 기다림('예상') 하나로
//   하차 시각 · 수업 시각 역산은 쓰지 않음(기준 = 그 역 · 정류장 도착 + 표준 기다림). 첫 구간 · 마지막 국민대행 버스(서버 출발 알림과 같은 계산)는 바꾸지 않음.
//   v2.8.0 규칙은 재현용으로 아래에 그대로 옮겨 두었습니다(배포 중인 v2.8.0 코드에 같은 값을 넣어 같은 결과인지 확인함). 경로 · 열차 · 버스는 모두 예시입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_ODSAY_RESPONSE, SAMPLE_ODSAY_MIDBUS } from './samples/odsaySample.js';
import { TRANSIT, departProgress, midCheck, midHint, parseOdsayResult, planTransit, stdWait } from './transitPlan.js';

const R = parseOdsayResult(SAMPLE_ODSAY_RESPONSE).paths[0], L = R.legs;
// 실제 사용자 경로 모양(버스 → 공항철도 → 4호선 → 버스) · 배차가 긴 첫 버스(25분 → 표준 기다림 12분) · 공항철도(12분 → 7분)
const SLOW = { ...R, legs: [
  L[0], { ...L[5], no: '81-1', buses: ['81-1'], intervalMin: 25, from: { ...L[5].from, name: '당곡고개', arsId: '11111' } }, L[2],
  { ...L[1], line: '공항철도', lineName: '공항철도', subwayId: '1065', intervalMin: 12, from: { ...L[1].from, name: '계양' }, to: { ...L[1].to, name: '서울역' } }, L[2],
  { ...L[3], from: { ...L[3].from, name: '서울역' } }, L[4], { ...L[5], no: '163' }, L[6],
] };
const CLS = { id: 'c1', name: '자료구조', day: 0, start: '10:00', end: '11:15', building: '미래관', room: '301' };
const DEP = 7 * 60; // 07:00 '출발했어요!'
const plan = (route, nowMin, o = {}) => planTransit({ route, cls: CLS, nowMin, walkTable: {}, departedMin: DEP, ...o });
const legOf = (p, i) => p.pick.legs.find((l) => l.i === i && l.kind !== 'walk');

// ── v2.8.0 규칙(재현용으로 그대로 옮김 — 지금 코드에는 없음) ──
const v280T = (want, S) => (want >= S - 15 && want <= S + 30 ? want : S); // 기기 값이 S −15 ~ +30분 밖이면 S
const V280_WINDOW = 15; // 창 ±15분
/** v2.8.0 환승 지하철 탑승 시각의 출처: 받은 열차 뒤를 배차간격으로 이어 붙인 목록에서 승강장 2분 뒤 첫 열차 — 목록이 비면 표준 기다림 */
function v280Src(trains, arrive, leg, nowMin) {
  if (!trains?.length) return 'std';
  const t = trains.map((x) => ({ at: nowMin + x.etaSec / 60, live: true }));
  const head = leg.intervalMin > 0 ? leg.intervalMin : 5;
  while (t.length < 40) t.push({ at: t[t.length - 1].at + head, live: false });
  const c = t.find((x) => x.at >= arrive + TRANSIT.platformMin - 1e-9);
  return c.live ? 'live' : 'term';
}

/** 앞 구간 차가 빨리 온 기기: 81-1은 정류장 도착 1.5분 뒤 · 공항철도는 승강장 시간(2분) 바로 뒤 열차를 탐(이미 탄 구간 고정값) */
function fastPhone() {
  const std = plan(SLOW, DEP + 1);
  const b = legOf(std, 1);
  const pins1 = { 1: { board: b.arrive + 1.5, ride: b.ride, src: 'live' } };
  const a = legOf(plan(SLOW, b.arrive + 2, { pins: pins1 }), 3);
  const pins = { ...pins1, 3: { board: a.arrive + 2, ride: a.ride, src: 'live' } };
  return { std, pins, now: pins[3].board + 1 };
}

test('v2.8.0 재현(①): 앞 구간 차가 빨리 와 화면(4호선 07:53:30 탑승 예상)이 서버 표준값(08:09)보다 15.5분 앞서면 기준이 08:09로 바뀌어 창이 07:54(화면 탑승 뒤)에 열렸음', () => {
  const { std, pins, now } = fastPhone();
  assert.deepEqual([1, 3, 5].map((i) => legOf(std, i).board), [436, 461, 489], '서버 표준값: 81-1 07:16 · 공항철도 07:41 · 4호선 08:09(표준 기다림 12 · 7 · 4분)');
  const rec = plan(SLOW, now, { pins });
  const h = midHint(rec, SLOW, now), nx = departProgress(rec, now).next;
  assert.deepEqual(h, { i: 5, at: 469.5 }, '다음 탈 환승 구간 = 4호선 · 서울역 도착 07:49:30(하차 시각이 아님)');
  assert.deepEqual([nx.i, nx.board, nx.src], [5, 473.5, 'std'], "화면: 4호선 07:53:30 탑승 '예상'");
  const S = legOf(std, 5).board, want = h.at + stdWait(SLOW.legs[5]);
  assert.equal(want, nx.board, '기기가 알려 준 기준 = 화면의 탑승 예정 시각');
  assert.equal(S - want, 15.5, '화면이 서버 표준값보다 15.5분 앞섬(앞 구간 표준 기다림 12 + 7분 중 15.5분을 덜 기다림)');
  const oldT = v280T(want, S);
  assert.equal(oldT, S, 'v2.8.0: 15분 넘게 앞서면 S로 바꿈');
  assert.ok(oldT - V280_WINDOW > nx.board, `v2.8.0 창 시작 ${oldT - V280_WINDOW}(07:54) > 화면 탑승 ${nx.board}(07:53:30) — 탈 때까지 계속 not-yet`);
});

test('v2.8.1 고침(①): 같은 기기 값이면 기준 = 화면 탑승 07:53:30 그대로(clamped 아님) → 07:33:30(20분 전)부터 08:08:30까지 계속 열림', () => {
  const { pins, now } = fastPhone();
  const rec = plan(SLOW, now, { pins }), h = midHint(rec, SLOW, now), board = departProgress(rec, now).next.board;
  const chk = (t) => midCheck(SLOW, plan(SLOW, t), h, t);
  assert.deepEqual(chk(453.5), { ok: true, i: 5, kind: 'subway', T: 473.5, S: 489, clamped: false });
  assert.equal(chk(453.4).reason, 'not-yet');
  for (let t = board - TRANSIT.midWindowBeforeMin; t <= board + TRANSIT.midWindowAfterMin + 1e-9; t += 0.5) assert.equal(chk(t).ok, true, `t=${t}`);
  assert.equal(chk(488.6).reason, 'passed');
});

test('기준 시각 = 화면의 예상 탑승 시각(그 역 · 정류장 도착 + 표준 기다림) — 하차 시각 · 수업 시각 역산이 아님(여러 경로 · 기기 상태 · 수업 시각)', () => {
  const MIDBUS = parseOdsayResult(SAMPLE_ODSAY_MIDBUS).paths[0];
  let n = 0;
  for (const route of [R, SLOW, MIDBUS]) {
    for (const start of ['09:00', '10:00', '11:30']) {
      const cls = { ...CLS, start, end: '12:45' };
      const std = planTransit({ route, cls, nowMin: DEP + 1, walkTable: {}, departedMin: DEP });
      const first = std.pick.legs.find((l) => l.kind !== 'walk');
      for (const early of [0, 1, 3, 6]) {
        const pins = { [first.i]: { board: first.arrive + early, ride: first.ride, src: 'live' } };
        for (let now = first.arrive + early + 1; now < first.arrive + early + 60; now += 2) {
          const rec = planTransit({ route, cls, nowMin: now, walkTable: {}, departedMin: DEP, pins });
          const h = midHint(rec, route, now);
          if (!h) continue;
          const nx = departProgress(rec, now).next, c = midCheck(route, planTransit({ route, cls, nowMin: now, walkTable: {}, departedMin: DEP }), h, now);
          assert.equal(c.clamped, false);
          assert.ok(Math.abs(c.T - nx.board) < 0.051, `T ${c.T} = 화면 탑승 ${nx.board}`);
          assert.ok(c.T < nx.end - 1, `T ${c.T}는 하차 ${nx.end}가 아님`);
          n++;
        }
      }
    }
  }
  assert.ok(n > 100, String(n));
  // 수업 시각을 바꿔도(출발한 뒤) 기준은 그대로
  const { pins, now } = fastPhone();
  const T = (start) => { const cls = { ...CLS, start }; const rec = planTransit({ route: SLOW, cls, nowMin: now, walkTable: {}, departedMin: DEP, pins }); return midCheck(SLOW, planTransit({ route: SLOW, cls, nowMin: now, walkTable: {}, departedMin: DEP }), midHint(rec, SLOW, now), now).T; };
  assert.deepEqual([T('09:00'), T('10:00'), T('12:00')], [473.5, 473.5, 473.5]);
});

test('창 안에 화면의 탑승 시각이 늘 들어감(기기가 서버 표준값보다 65분 앞서거나 45분 늦어도) · −45 ~ +30분 안이면 시작은 정확히 20분 전 · 기준은 범위 밖으로 나가지 않음 — 1,101가지', () => {
  const route = R, std = plan(route, 8 * 60 + 5), S = legOf(std, 3).board, w = stdWait(route.legs[3]);
  let n = 0;
  for (let k = -650; k <= 450; k++) {
    const want = S + k / 10, h = { i: 3, at: want - w };
    const c = midCheck(route, std, h, want);
    assert.equal(c.ok, true, `화면 탑승 ${want}에 열려 있음`);
    assert.ok(c.T >= S - TRANSIT.midHintEarlyMin - 1e-9 && c.T <= S + TRANSIT.midHintLateMin + 1e-9);
    if (want >= S - 45 && want <= S + 30) {
      assert.equal(midCheck(route, std, h, want - 20).ok, true);
      assert.equal(midCheck(route, std, h, want - 20.1).reason, 'not-yet');
      assert.equal(c.clamped, false);
    } else assert.equal(c.clamped, true);
    n++;
  }
  assert.equal(n, 1101);
});

test('v2.8.0 재현 → v2.8.1 고침(②): 목록이 왔다(탈 수 없는 열차만) 비었다(창 전 · 정보 없음 · 오류 · 몫 다 씀) 해도 환승 지하철은 늘 07:53:30 예상 — v2.8.0은 예상 ↔ 배차 간격 예상', () => {
  const { pins } = fastPhone();
  const now = 455; // 07:35(창 안) · 승강장 도착 07:51:30
  const M = (o) => ({ mid: { i: 5, kind: 'subway', station: '서울역', line: '4호선', ...o } });
  const seq = [
    M({ source: 'skip', reason: 'not-yet', trains: [] }),
    M({ source: 'seoul', trains: [{ etaSec: 120 }, { etaSec: 360 }] }), // 07:37 · 07:41(못 탐)
    M({ source: 'nodata', reason: 'no-train', trains: [] }),
    M({ source: 'seoul', trains: [{ etaSec: 60 }] }), // 07:36(못 탐)
    M({ source: 'error', reason: 'api', trains: [] }),
    M({ source: 'seoul', trains: [{ etaSec: 600 }] }), // 07:45(못 탐)
    M({ source: 'cap', reason: 'mid-cap', trains: [] }),
  ];
  const leg = SLOW.legs[5];
  const now281 = seq.map((rt) => { const l = legOf(plan(SLOW, now, { pins, rt }), 5); return [l.src, l.board]; });
  assert.deepEqual(now281, seq.map(() => ['std', 473.5]), 'v2.8.1: 모두 예상 · 같은 시각');
  const arrive = legOf(plan(SLOW, now, { pins }), 5).arrive;
  assert.deepEqual(seq.map((rt) => v280Src(rt.mid.trains, arrive, leg, now)), ['std', 'term', 'std', 'term', 'std', 'term', 'std'], 'v2.8.0: 예상 ↔ 배차 간격 예상');
  // 탈 수 있는 열차(07:52)가 목록에 들어오면 그때 실시간
  const live = legOf(plan(SLOW, now, { pins, rt: M({ source: 'seoul', trains: [{ etaSec: 120 }, { etaSec: 1020 }] }) }), 5);
  assert.deepEqual([live.src, live.board], ['live', 472]);
});

test('환승 버스도 같은 규칙(서울시 모양 · 경기도 모양): 목록 안에 탈 수 있는 차가 없으면 예상(표준 기다림) · 있으면 실시간 — 번호가 여럿이면 받은 차 중 먼저 오는 차', () => {
  const MB = parseOdsayResult(SAMPLE_ODSAY_MIDBUS).paths[0];
  const dep = 7 * 60 + 40, now = 8 * 60 + 5, cls = { ...CLS, start: '09:30' };
  const p = (rt) => legOf(planTransit({ route: MB, cls, nowMin: now, walkTable: {}, departedMin: dep, rt }), 3);
  const B = (buses, o = {}) => ({ mid: { i: 3, kind: 'bus', source: 'seoul', region: 'seoul', buses, ...o } });
  const std = p(null);
  assert.deepEqual([std.arrive, std.board, std.src], [490, 494, 'std'], '150 시청앞.덕수궁 08:10 도착 · 08:14 예상');
  for (const rt of [
    B([{ no: '150', etasSec: [180], termMin: 6, msgs: ['3분후', ''] }]), // 08:08(못 탐) — v2.8.0은 +6분 08:14 term
    B([{ no: '150', etasSec: [60], termMin: 6, msgs: [] }], { source: 'gyeonggi', region: 'gyeonggi' }), // 경기도 모양 08:06(못 탐)
    B([], { source: 'nodata', reason: 'no-bus' }),
    B([], { source: 'skip', reason: 'not-yet' }),
  ]) assert.deepEqual([p(rt).src, p(rt).board], ['std', 494], JSON.stringify(rt.mid).slice(0, 80));
  const live = p(B([{ no: '150', etasSec: [180, 9 * 60], termMin: 6, msgs: ['', ''] }])); // 둘째 차 08:14 탈 수 있음
  assert.deepEqual([live.src, live.board, live.vehicle], ['live', 494, '150']);
  const multi = p(B([{ no: '150', etasSec: [60], termMin: 6, msgs: ['', ''] }, { no: '402', etasSec: [12 * 60], termMin: 7, msgs: ['', ''] }]));
  assert.deepEqual([multi.src, multi.board, multi.vehicle], ['live', 497, '402'], '150은 이어 붙인 예상(08:12)만 탈 수 있음 → 받은 차 402(08:17)');
});

test('바꾸지 않은 것: 첫 구간 · 마지막 국민대행 버스(서버 출발 알림과 같은 계산)는 예전처럼 배차 간격 예상(term) · 환승 구간 값은 출발 전에 쓰지 않음', () => {
  // 첫 지하철(2호선 07:48 표준): 받은 열차가 모두 승강장 도착보다 이르면 이어 붙인 예상(term) 그대로
  const before = planTransit({ route: R, cls: { ...CLS, start: '09:00' }, nowMin: 7 * 60 + 30, walkTable: {}, rt: { first: { i: 1, kind: 'subway', source: 'seoul', trains: [{ etaSec: 30 }] } } });
  assert.equal(legOf(before, 1).src, 'term');
  // 마지막 국민대행 버스: 받은 차 뒤 배차로 이어 붙인 예상(term) 그대로
  const fin = plan(R, 8 * 60, { cls: { ...CLS, start: '09:00' }, departedMin: 7 * 60 + 40, rt: { final: { i: 5, trips: [{ no: '1213', etasSec: [60], termMin: 9, msgs: ['', ''], inVehicleMin: 18, gate: '정문' }] } } });
  assert.deepEqual([legOf(fin, 5).arrive, legOf(fin, 5).src], [511, 'term'], '정류장 08:31 도착 · 08:01 차 뒤 배차 9분씩 이어 붙인 예상');
  // 출발 기록이 없으면 환승 구간 값은 쓰지 않음(v2.6.0 그대로)
  const rt = { mid: { i: 3, kind: 'subway', source: 'seoul', trains: [{ etaSec: 2700 }] } };
  const a = planTransit({ route: R, cls: { ...CLS, start: '09:00' }, nowMin: 7 * 60 + 30, walkTable: {}, rt });
  assert.equal(legOf(a, 3).src, 'std');
});
