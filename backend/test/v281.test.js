// v2.8.1 환승 구간 실시간 버그(2026-11-30 월요일 등교 중 발견) 재현 · 방지 점검 — 서버 코드(transitLive → midLive → seoulSubway) 그대로 ·
//   화면 계산(planTransit · midHint · lockPins · 30초마다 요청 · 받은 뒤 흐른 시간만큼 줄이기)도 앱과 같은 순서로 등교 한 번을 5초씩 따라감.
//   가짜 서울시 실시간 지하철은 '절대 시각' 시간표(시간이 지나면 지나간 열차가 목록에서 빠짐 · 목록에 n대만)로 답함 — 실제 호출 없음.
//   경로는 실제 사용자 경로 모양(버스 81-1 → 공항철도 계양 → 4호선 서울역 → 버스 163)이고 정류장 · 역 이름 · 열차 · 버스는 모두 예시입니다.
//   v2.8.0 코드로 같은 등교를 돌린 결과는 각 테스트 주석에 적었습니다(배포 중인 v2.8.0 코드로 확인).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubwayService } from '../src/transit/seoulSubway.js';
import { transitLive } from '../src/transit/transitLive.js';
import { SAMPLE_ODSAY_RESPONSE } from '../../shared/samples/odsaySample.js';
import { exampleSubwayJson } from '../../shared/subwayArrivals.js';
import { TRANSIT, departProgress, lockPins, midHint, parseOdsayResult, planTransit } from '../../shared/transitPlan.js';

const quiet = { warn() {}, info() {}, error() {} };
const kst = (s) => new Date(`${s}+09:00`).getTime();
const R0 = parseOdsayResult(SAMPLE_ODSAY_RESPONSE).paths[0], L = R0.legs;
const CLS = { id: 'c1', name: '자료구조', day: 0, start: '10:00', end: '11:15', building: '미래관', room: '301' }; // 2026-11-30 월요일
const DEP = 7 * 60; // 07:00 '출발했어요!'
const minOf = (ms) => { const d = new Date(ms + 9 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60; };
const hms = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}:${String(Math.round((m % 1) * 60) % 60).padStart(2, '0')}`;

/** 화면이 받은 뒤 흐른 시간만큼 줄이기(frontend useTransitLive의 shift와 같은 규칙) */
function shift(live, sec) {
  if (!live || !sec) return live;
  const s = (a) => (a || []).map((v) => v - sec).filter((v) => v > -30);
  const mid = live.mid && { ...live.mid, ...(Array.isArray(live.mid.trains) ? { trains: live.mid.trains.map((t) => ({ ...t, etaSec: t.etaSec - sec })).filter((t) => t.etaSec > -30) } : {}) };
  return { ...live, first: live.first && { ...live.first, trains: (live.first.trains || []).map((t) => ({ ...t, etaSec: t.etaSec - sec })).filter((t) => t.etaSec > -30), buses: (live.first.buses || []).map((b) => ({ ...b, etasSec: s(b.etasSec) })) }, mid };
}

/**
 * 등교 한 번(07:00 ~ 08:40, 5초마다 화면 계산 · 30초마다 요청 · 다음 탈 환승 구간이 바뀌면 바로 한 번 더)
 * @param {{ busIv, arexIv, arexOff, nTrain, busAt }} o  첫 버스 배차 · 공항철도 배차 · 공항철도 첫 열차(07:00 + 분) · 목록에 보이는 열차 수 · 첫 버스 도착 시각(분)
 */
async function commute({ busIv, arexIv, arexOff, nTrain, busAt }) {
  const ROUTE = { ...R0, legs: [
    L[0], { ...L[5], no: '81-1', buses: ['81-1'], intervalMin: busIv, from: { ...L[5].from, name: '당곡고개', arsId: '11111' } }, L[2],
    { ...L[1], line: '공항철도', lineName: '공항철도', subwayId: '1065', intervalMin: arexIv, from: { ...L[1].from, name: '계양' }, to: { ...L[1].to, name: '서울역' } }, L[2],
    { ...L[3], from: { ...L[3].from, name: '서울역' } }, L[4], { ...L[5], no: '163' }, L[6],
  ] };
  const clock = { t: kst('2026-11-30T07:00:00') };
  const AREX = Array.from({ length: 20 }, (_, k) => DEP + arexOff + k * arexIv);
  const LINE4 = Array.from({ length: 40 }, (_, k) => DEP + 1 + k * 4); // 4호선 07:01부터 4분마다
  const etas = (sched, now) => sched.map((m) => Math.round((m - now) * 60)).filter((s) => s >= 0).slice(0, nTrain);
  const fetchImpl = async (url) => {
    const st = new URL(url).pathname.split('/').map(decodeURIComponent)[8], now = minOf(clock.t);
    const mk = (o) => ({ ok: true, status: 200, text: async () => JSON.stringify(exampleSubwayJson({ ...o, station: st, recptnMs: clock.t })) });
    if (st === '계양') return mk({ subwayId: '1065', next: '신촌', dest: '서울역', etasSec: etas(AREX, now) });
    if (st === '서울') return mk({ subwayId: '1004', next: '동대문', dest: '불암산', etasSec: etas(LINE4, now) }); // 역 이름은 '역'을 빼고 물음
    return { ok: true, status: 200, text: async () => JSON.stringify({ status: 500, code: 'INFO-200', message: '해당하는 데이터가 없습니다.', total: 0 }) };
  };
  const subway = createSubwayService({ env: { SEOUL_SUBWAY_KEY: 'K' }, fetchImpl, clock: () => clock.t, log: quiet });
  const provider = {
    stopArrivals: async () => ({ arrivals: [{ no: '81-1', etasSec: etas(busAt, minOf(clock.t)).slice(0, 2), termMin: busIv, msgs: [] }] }),
    stopTrips: async () => ({ source: 'unavailable', reason: 'mock', trips: [] }),
  };
  const replies = [], screen = [];
  let rt = null, fetchedAt = 0, lastReq = -1e12, reqLeg, hint = null, pins = null;
  for (let t = clock.t; t <= kst('2026-11-30T08:40:00'); t += 5000) {
    clock.t = t;
    const now = minOf(t);
    const legChanged = reqLeg !== undefined && hint?.i != null && hint.i !== reqLeg;
    if (t - lastReq >= 30000 || legChanged) {
      rt = await transitLive({ route: ROUTE, provider, subway, nowDate: new Date(t), cls: CLS, walkTable: {}, departedMin: DEP, midHint: hint });
      fetchedAt = t; if (t - lastReq >= 30000) lastReq = t; reqLeg = hint?.i ?? null;
      if (hint) replies.push({ now, i: hint.i, source: rt.mid?.source, reason: rt.mid?.reason || null });
    }
    const rec = planTransit({ route: ROUTE, cls: CLS, nowMin: now, rt: shift(rt, (t - fetchedAt) / 1000), walkTable: {}, marginMin: 5, personalOffsetMin: 0, departedMin: DEP, pins });
    const h = rec?.departed ? midHint(rec, ROUTE, now) : null;
    if (!(hint?.i === h?.i && hint?.at === h?.at)) hint = h;
    pins = lockPins(rec, now, pins);
    const nx = departProgress(rec, now)?.next;
    if (nx) screen.push({ now, i: nx.i, board: nx.board, src: nx.src });
  }
  return { replies, screen, pins, health: subway.health().mid };
}
/** 같은 값이 이어지면 하나로 */
const runs = (xs) => xs.filter((x, k) => k === 0 || x !== xs[k - 1]);

test('v2.8.0 재현 → v2.8.1 고침(①): 앞 구간 차가 빨리 온 등교(첫 버스 배차 25분 · 공항철도 12분) — 4호선 창이 화면 탑승 07:53:30의 20분 전(07:33:30)에 열리고 탈 때까지 열려 있음 · 실시간 전까지 예상 하나', async () => {
  // v2.8.0 코드로 같은 등교: 서버가 기준을 표준값 08:09로 바꿔(clamped) 07:54에야 열림 → 07:53:30까지 not-yet → 4호선은 실시간 없이 07:53:30 예상으로 '탔음' 고정
  const { replies, screen, pins, health } = await commute({ busIv: 25, arexIv: 12, arexOff: 1.5, nTrain: 2, busAt: [425.5, 445.5, 465.5] });
  const four = screen.filter((s) => s.i === 5);
  assert.equal(hms(four[0].now), '07:25:30', '공항철도(07:25:30 실시간)를 탄 뒤 다음은 4호선');
  assert.deepEqual([four[0].board, four[0].src], [473.5, 'std'], "화면: 4호선 07:53:30 탑승 '예상'");
  const r5 = replies.filter((r) => r.i === 5);
  const open = r5.find((r) => r.source === 'seoul');
  assert.equal(hms(open.now), '07:33:30', '20분 전에 열림(v2.8.0: 07:54)');
  assert.ok(r5.every((r) => (r.now < 473.5 - TRANSIT.midWindowBeforeMin ? r.source === 'skip' && r.reason === 'not-yet' : r.source === 'seoul')), JSON.stringify(r5.filter((r) => r.source !== 'seoul').slice(-3)));
  assert.deepEqual(runs(four.map((s) => s.src)), ['std', 'live'], '예상 → 실시간(사이에 배차 간격 예상 없음)');
  assert.ok(four.filter((s) => s.src === 'std').every((s) => s.board === 473.5), '실시간 전까지 시각도 그대로');
  assert.deepEqual([hms(four.find((s) => s.src === 'live').now), pins[5].src, pins[5].board], ['07:45:30', 'live', 473], '탈 수 있는 열차(07:53)가 목록에 들어온 07:45:30부터 실시간 · 그 열차로 탔음 고정');
  assert.equal(health.clamped, 0, '기기 값을 바꾸지 않음');
  assert.equal(health.skipped.notYet, r5.filter((r) => r.source === 'skip').length + replies.filter((r) => r.i === 3 && r.source === 'skip').length);
});

test('v2.8.0 재현 → v2.8.1 고침(②): 서울역 목록에 열차가 한 대씩만 보여 사이사이 비는 등교 — v2.8.0은 예상 ↔ 배차 간격 예상이 번갈아 → 이제 실시간 전까지 예상 하나 · 시각도 그대로', async () => {
  // v2.8.0 코드로 같은 등교(4호선이 다음일 때 화면): 07:34 예상 08:02 → 07:47 배차 간격 예상 08:01 → 07:49:30 예상 08:02 → 07:50 배차 간격 예상 08:05
  //   → 07:53:30 예상 → 07:54 배차 간격 예상 08:03 → 07:57:30 예상 → 07:58 실시간 08:01(탈 열차가 목록에 들어온 때)
  const { replies, screen, health } = await commute({ busIv: 14, arexIv: 15, arexOff: 4, nTrain: 1, busAt: [423, 450.5, 470.5] });
  const four = screen.filter((s) => s.i === 5);
  const r5 = replies.filter((r) => r.i === 5);
  assert.equal(hms(r5.find((r) => r.source === 'seoul').now), '07:42:00', '창은 화면 탑승 08:02의 20분 전에 열림');
  assert.ok(r5.some((r) => r.source === 'nodata') && r5.some((r) => r.source === 'seoul'), '목록이 왔다 비었다 함(v2.8.0이 왔다 갔다 하던 조건)');
  assert.ok(health.empty >= 1);
  assert.ok(four.every((s) => s.src !== 'term'), '환승 구간에 배차 간격 예상 없음');
  assert.deepEqual(runs(four.map((s) => s.src)), ['std', 'live']);
  assert.deepEqual(runs(four.filter((s) => s.src === 'std').map((s) => hms(s.board))), ['08:02:00']);
  assert.equal(hms(four.find((s) => s.src === 'live').now), '07:58:00', '실시간은 탈 수 있는 열차(08:01)가 목록에 들어온 때부터(목록이 짧으면 탑승 몇 분 전)');
});
