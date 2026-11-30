// v2.8.2 기기 연결(승인한 설계안 그대로 — 설계 미리보기 4장, 권장안): 합치지 않고 복사해서 함께 쓰기.
//   · 처음 연결할 때 코드를 만든 기기의 기록을 복사해 '공유 기록'(번호 k + 32자 — 서버만 앎)을 만들고, 연결된 기기의 요청은 모두 공유 기록으로.
//     각 기기의 연결 전 기록은 지우지도 바꾸지도 않고 보관(연결 표시 link · 알림 구독만 옮김) → 연결을 끊으면 그 기록으로 돌아감
//   · 같이 쓰는 것: 시간표 · 출발지 · 경로 · 설정 · 출발 · 도착 기록 · 내 걸음 반영 · 출발 알림(보낸 기록 포함)
//     기기마다 따로: K•CARD+(서버로 안 감) · 앱을 연 동안 알림 권한 · 백그라운드 알림을 켤지(구독은 공유 기록에 기기 표시 dev와 함께)
//   · 안전하게 실패: 공유 기록이 없거나 그 기기가 목록에 없으면 자기 기록(연결 전 기록)을 씀 — 데이터를 잃지 않는 쪽
//   · 반만 저장되는 일 없음: 공유 기록 · 기기 기록을 같은 순간에 바꾸고, 저장소는 바뀐 기록을 한 명령(HSET)으로 같이 저장
//   · 연결 코드: 31자 중 8자 · 10분 · 한 번만 · 기기마다 1개 · 서버에는 sha256 해시만 · 잘못 넣으면 기기마다 10분에 5번 ·
//     서버 전체 10분에 30번이 넘으면 10분 동안 받지 않음(횟수는 서버 메모리에만 — 다시 켜지면 처음부터)
//   · 빼기: 뺀 기기는 바로 이 기록을 못 봄(요청이 자기 기록으로) · 다음에 열 때 기기 안 복사본을 비우도록 표시(clearLocal: removed)
//   · 내 데이터 모두 삭제(연결됨): 공유 기록 + 연결된 기기들의 연결 전 기록까지 지움 — 누른 기기 말고 다른 기기에는 내용 없는
//     '지워졌음' 표시(clearLocal: deleted)만 남겨, 그 기기가 열 때 복사본을 비우고 서버로 다시 올리지 않게 함
import crypto from 'node:crypto';
import { CODE_ALPHABET, CODE_LEN, LINK, SHARED_ACCOUNT_RE, cleanApp, cleanKind, hasRecordData, normalizeCode, recordSummary } from '../../shared/deviceLink.js';
import { SHARED_ID } from '../../shared/userId.js';
import { PUSH_MAX, defaultUser } from './store.js';

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
/** 기기 번호 → 화면에 보여 줄 손잡이(해시 12자 — 기기 번호 자체는 화면으로 가지 않음) */
export const handleOf = (id) => sha256(`kubusai-device:${id}`).slice(0, 12);
/** 공유 기록 번호(서버만 앎) */
export const newAccountId = () => `k${crypto.randomBytes(16).toString('hex')}`;
/** 31자 중 8자(고르게) */
export function newCode() {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}
export const isAccountId = (id) => SHARED_ACCOUNT_RE.test(String(id ?? ''));
// 공유 기록에 옮기지 않는 칸(기기마다 따로 · 서버 관리용)
const DEVICE_ONLY = ['handoff', 'link', 'linkCode', 'clearLocal', 'device', 'devices', 'sleepNotice'];
const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);
const fail = (status, kind, extra = {}) => ({ ok: false, status, kind, ...extra });
const capPush = (list) => (list.length > PUSH_MAX ? list.slice(-PUSH_MAX) : list);

/**
 * @param {{ store, clock?: () => number, log? }} o
 */
export function createLinks({ store, clock = () => Date.now(), log = console }) {
  const tries = new Map();   // 기기 번호 → 잘못 넣은 시각들(10분)
  let globalTries = [];      // 서버 전체 잘못 넣은 시각들(10분)
  let lockedUntil = 0;       // 서버 전체 잠금
  const st = { linked: 0, unlinked: 0, removed: 0, failedTries: 0, locks: 0, deletedGroups: 0 };

  /** 요청이 쓸 기록: 연결된 기기면 공유 기록, 아니면(공유 기록이 없거나 목록에 없어도) 자기 기록 */
  function resolve(id) {
    const u = store.peek(id);
    const to = u?.link?.to;
    if (!to || !isAccountId(to)) return { accountId: id, linked: false };
    const s = store.peek(to);
    const me = Array.isArray(s?.devices) ? s.devices.find((d) => d.id === id) : null;
    if (!me) return { accountId: id, linked: false, broken: true };
    return { accountId: to, linked: true, shared: s, me };
  }
  /** 스케줄러 · 보관 기간: 지금 공유 기록에 연결된 기기의 기록인지(그 기기 기록은 계산하지 않음) */
  const isLinkedDevice = (id, u = store.peek(id)) => Boolean(u?.link?.to) && resolve(id).linked;

  /** 이 기기의 살아 있는 코드(쓰지 않았고 10분 안) */
  function liveCode(u, t = clock()) {
    const c = u?.linkCode;
    return c && !c.usedAt && Number(c.exp) > t ? c : null;
  }

  /**
   * 화면에 보여 줄 연결 상태(손잡이 · 종류 · 앱 · 시각만 — 기기 번호 · 공유 기록 번호는 넣지 않음)
   *   연결됐으면 own: 이 기기의 연결 전 기록 요약(과목 수 · 경로 이름 또는 정류장 이름만) — [이 기기 연결 끊기] 확인 창의 '연결 전 기록(…)'
   */
  function info(id, t = clock()) {
    const r = resolve(id), u = store.peek(id);
    const code = liveCode(u, t);
    const base = { linked: r.linked, max: LINK.maxDevices, code: code ? { expiresAt: iso(code.exp) } : null };
    if (!r.linked) return { ...base, devices: [] };
    const devices = r.shared.devices
      .map((d) => ({ handle: d.handle, kind: cleanKind(d.kind), app: cleanApp(d.app), linkedAt: iso(d.linkedAt), lastOpenAt: iso(d.openAt), me: d.id === id }))
      .sort((a, b) => Number(b.me) - Number(a.me) || String(a.linkedAt).localeCompare(String(b.linkedAt)));
    return { ...base, devices, own: recordSummary(u || {}) };
  }

  /** 화면 요청이 끝난 뒤: 연결된 기기의 '열었어요' 시각(1시간에 한 번 · 마지막으로 바뀐 시각은 그대로) · 종류 · 앱이 바뀌었으면 함께 */
  function touch(id, at = clock(), device = null) {
    const r = resolve(id);
    if (!r.linked) return false;
    const kind = device ? cleanKind(device.kind) : null, app = device ? cleanApp(device.app) : null;
    const stale = !(Number(r.me.openAt) > 0) || at - Number(r.me.openAt) >= LINK.openStepMs || at < Number(r.me.openAt);
    const changed = device && (kind !== r.me.kind || app !== r.me.app);
    if (!stale && !changed) return false;
    store.update(r.accountId, (s) => {
      const d = (s.devices || []).find((x) => x.id === id);
      if (!d) return;
      if (stale) d.openAt = at;
      if (changed) { d.kind = kind; d.app = app; }
    }, { touch: false });
    return true;
  }

  // ── 잘못 넣은 횟수(무작위로 맞히기 막기) ──
  const prune = (list, t) => list.filter((x) => t - x < LINK.windowMs);
  function triesLeft(id, t) {
    const mine = prune(tries.get(id) || [], t);
    if (mine.length) tries.set(id, mine); else tries.delete(id); // 10분이 지난 기기는 서버 메모리에서 지움
    return LINK.triesPerDevice - mine.length;
  }
  function locked(id, t) {
    if (lockedUntil > t) return true;
    return triesLeft(id, t) <= 0;
  }
  function wrong(id, t) {
    const mine = [...prune(tries.get(id) || [], t), t];
    tries.set(id, mine);
    if (tries.size > 1000) { // 많은 기기 번호로 잘못 넣어도 서버 메모리가 늘지 않게: 10분이 지난 기록을 한꺼번에 지움
      for (const [k, v] of tries) { const m = prune(v, t); if (m.length) tries.set(k, m); else tries.delete(k); }
    }
    globalTries = [...prune(globalTries, t), t];
    st.failedTries++;
    if (globalTries.length > LINK.triesGlobal && lockedUntil <= t) {
      lockedUntil = t + LINK.lockMs; st.locks++;
      log.warn?.(`[link] 10분 동안 잘못 넣은 연결 코드가 ${globalTries.length}번이라 10분 동안 받지 않아요`);
    }
    return Math.max(0, LINK.triesPerDevice - mine.length);
  }

  /** 연결 코드 만들기: 이 기기 · 10분 · 한 번만 — 새로 만들면 예전 코드는 취소. 응답에만 코드가 있고 서버에는 해시만 */
  function createCode(id, device = null, t = clock()) {
    if (!id || id === SHARED_ID) return fail(400, 'shared');
    const r = resolve(id);
    if (r.linked && r.shared.devices.length >= LINK.maxDevices) return fail(409, 'full');
    let code, hash;
    for (let i = 0; i < 5; i++) { // 아주 드물게 살아 있는 다른 코드와 같으면 다시
      code = newCode(); hash = sha256(code);
      if (!store.users().some(([, u]) => u?.linkCode?.hash === hash && liveCode(u, t))) break;
    }
    store.update(id, (u) => {
      u.linkCode = { hash, exp: t + LINK.codeTtlMs, createdAt: t, usedAt: null, usedBy: null };
      if (device) u.device = { kind: cleanKind(device.kind), app: cleanApp(device.app) };
    }, { touch: false });
    return { ok: true, code, expiresAt: iso(t + LINK.codeTtlMs) };
  }
  function cancelCode(id) {
    const u = store.peek(id);
    if (!u?.linkCode) return { ok: true, cancelled: false };
    store.update(id, (x) => { x.linkCode = null; }, { touch: false });
    return { ok: true, cancelled: true };
  }

  /** 코드 확인(확인 창 · 연결 공통): 형식 · 잠금 · 찾기 · 시간 · 이미 씀 · 같은 기록 · 이미 다른 기록 · 6대 · 빈 기록 */
  function findCode(id, text, t) {
    if (!id || id === SHARED_ID) return fail(400, 'shared');
    const code = normalizeCode(text);
    if (!code) return fail(400, 'format');
    if (locked(id, t)) return fail(429, 'locked');
    const hash = sha256(code);
    const hit = store.users().find(([, u]) => u?.linkCode?.hash === hash);
    if (!hit) {
      const left = wrong(id, t);
      return left > 0 && lockedUntil <= t ? fail(404, 'wrong', { left }) : fail(429, 'locked');
    }
    const [owner, ou] = hit;
    if (ou.linkCode.usedAt) return fail(410, 'used');
    if (!(Number(ou.linkCode.exp) > t)) return fail(410, 'expired');
    const ro = resolve(owner), rm = resolve(id);
    if (owner === id || (rm.linked && ro.accountId === rm.accountId)) return fail(409, 'same');
    if (rm.linked) return fail(409, 'already-linked');
    if (ro.linked && ro.shared.devices.length >= LINK.maxDevices) return fail(409, 'full');
    const from = store.peek(ro.accountId);
    if (!hasRecordData(from)) return fail(422, 'empty');
    return { ok: true, owner, ownerRec: ou, ro, from };
  }

  /** 확인 창 요약(코드는 쓰지 않음 — 잘못 넣은 횟수에는 셈) */
  function check(id, text, device = null, t = clock()) {
    const f = findCode(id, text, t);
    if (!f.ok) return f;
    const mine = store.peek(id) || defaultUser();
    const fromKind = f.ro.linked ? f.ro.me.kind : f.ownerRec.device?.kind;
    const fromApp = f.ro.linked ? f.ro.me.app : f.ownerRec.device?.app;
    return {
      ok: true,
      from: { kind: cleanKind(fromKind), app: cleanApp(fromApp), ...recordSummary(f.from), updatedAt: iso(Number(f.from.updatedAt) || null), devices: f.ro.linked ? f.ro.shared.devices.length : 1 },
      mine: { kind: cleanKind(device?.kind ?? mine.device?.kind), app: cleanApp(device?.app ?? mine.device?.app), ...recordSummary(mine) },
    };
  }

  const entry = (id, kind, app, t) => ({ id, handle: handleOf(id), kind: cleanKind(kind), app: cleanApp(app), linkedAt: t, openAt: t });
  /** 기기 기록의 알림 구독 → 공유 기록으로(그 기기 표시 dev와 함께) */
  const tagged = (list, id) => (Array.isArray(list) ? list : []).map((p) => ({ ...p, dev: handleOf(id) }));

  /** 연결하기({ code, confirm: true }) — 처음이면 코드를 만든 기기 기록을 복사해 공유 기록을 만듦 */
  function link(id, text, device = null, t = clock()) {
    const f = findCode(id, text, t);
    if (!f.ok) return f;
    const { owner, ownerRec, ro } = f;
    const kind = cleanKind(device?.kind), app = cleanApp(device?.app);
    let accountId = ro.accountId;
    if (!ro.linked) {
      // 처음 연결: 코드를 만든 기기 기록을 복사(옮기기 · 합치기 없음) — 기기마다 따로인 칸은 빼고, 알림 구독은 기기 표시와 함께 옮김
      accountId = newAccountId();
      const copy = JSON.parse(JSON.stringify(ownerRec));
      for (const k of DEVICE_ONLY) delete copy[k];
      const ownerDev = ownerRec.device || {};
      const minePush = store.peek(id)?.push || [];
      store.update(accountId, (s) => {
        Object.assign(s, copy);
        s.devices = [entry(owner, ownerDev.kind, ownerDev.app, t), entry(id, kind, app, t)];
        s.push = capPush([...tagged(ownerRec.push, owner), ...tagged(minePush, id)]);
        s.lastSeen = t; s.lastOpenAt = t; s.sleepNotice = null;
      });
      store.update(owner, (u) => { u.link = { to: accountId, at: t }; u.push = []; u.linkCode = { ...u.linkCode, usedAt: t, usedBy: handleOf(id) }; });
    } else {
      const minePush = store.peek(id)?.push || [];
      store.update(accountId, (s) => {
        s.devices = [...(s.devices || []).filter((d) => d.id !== id), entry(id, kind, app, t)];
        s.push = capPush([...(s.push || []).filter((p) => !minePush.some((m) => m.endpoint === p.endpoint)), ...tagged(minePush, id)]);
      });
      store.update(owner, (u) => { u.linkCode = { ...u.linkCode, usedAt: t, usedBy: handleOf(id) }; }, { touch: false });
    }
    store.update(id, (u) => { u.link = { to: accountId, at: t }; u.push = []; u.device = { kind, app }; u.linkCode = null; u.clearLocal = null; });
    st.linked++;
    const s = store.peek(accountId), me = s.devices.find((d) => d.id === id), from = ro.linked ? ro.me : s.devices.find((d) => d.id === owner);
    return { ok: true, devices: s.devices.length, from: { kind: cleanKind(from?.kind), app: cleanApp(from?.app) }, me: { handle: me.handle } };
  }

  /** 공유 기록에서 한 기기를 떼어 냄(구독은 그 기기 기록으로 돌려놓음) — mark면 다음에 열 때 기기 안 복사본을 비우도록 표시 */
  function detach(accountId, deviceId, { mark = null, t = clock() } = {}) {
    const h = handleOf(deviceId);
    let back = [];
    store.update(accountId, (s) => {
      s.devices = (s.devices || []).filter((d) => d.id !== deviceId);
      back = (s.push || []).filter((p) => p.dev === h);
      s.push = (s.push || []).filter((p) => p.dev !== h);
    });
    store.update(deviceId, (u) => {
      u.link = null;
      const mine = back.map(({ dev, ...p }) => p);
      u.push = capPush([...(u.push || []).filter((p) => !mine.some((m) => m.endpoint === p.endpoint)), ...mine]);
      if (mark) u.clearLocal = { reason: mark, at: t };
    });
  }

  /** 이 기기 연결 끊기 → 연결 전 기록으로 */
  function unlink(id, t = clock()) {
    const r = resolve(id);
    if (!r.linked) return fail(409, 'not-linked');
    detach(r.accountId, id, { t });
    st.unlinked++;
    return { ok: true, left: store.peek(r.accountId)?.devices?.length || 0 };
  }

  /** 다른 기기 빼기(손잡이로) — 뺀 기기는 바로 이 기록을 못 보고, 다음에 열 때 복사본을 비움 */
  function remove(id, handle, t = clock()) {
    const r = resolve(id);
    if (!r.linked) return fail(409, 'not-linked');
    const target = r.shared.devices.find((d) => d.handle === String(handle || ''));
    if (!target) return fail(404, 'no-device');
    if (target.id === id) return fail(409, 'self');
    detach(r.accountId, target.id, { mark: 'removed', t });
    st.removed++;
    return { ok: true, left: store.peek(r.accountId)?.devices?.length || 0 };
  }

  /**
   * 내 데이터 모두 삭제(연결된 기기에서): 공유 기록 + 연결된 기기들의 연결 전 기록까지.
   *   누른 기기 기록은 지우고(remove), 다른 기기는 내용 없는 '지워졌음' 표시만 남김(그 기기가 열면 비우고 표시도 지움)
   * @returns {{ linked: false } | { linked: true, removed: string[], marked: string[], devices: number }}
   */
  function deleteAll(id, t = clock()) {
    const r = resolve(id);
    if (!r.linked) return { linked: false };
    const others = r.shared.devices.map((d) => d.id).filter((x) => x !== id);
    const removed = [];
    if (store.remove(r.accountId)) removed.push(r.accountId);
    if (store.peek(id) !== undefined && store.remove(id)) removed.push(id);
    for (const x of others) {
      if (store.peek(x) === undefined) continue;
      store.update(x, (u) => { for (const k of Object.keys(u)) delete u[k]; Object.assign(u, defaultUser(), { clearLocal: { reason: 'deleted', at: t }, lastSeen: t }); });
    }
    st.deletedGroups++;
    return { linked: true, removed, marked: others, devices: others.length + 1 };
  }

  /** 기기 안 복사본을 비웠다는 알림: 빼진 기기는 표시만 지우고, '지워졌음' 표시만 남은 기록은 지움 */
  function cleared(id) {
    const u = store.peek(id);
    if (!u?.clearLocal) return { ok: true, cleared: false };
    const reason = u.clearLocal.reason;
    if (reason === 'deleted') { store.remove(id); return { ok: true, cleared: true, reason }; }
    store.update(id, (x) => { x.clearLocal = null; }, { touch: false });
    return { ok: true, cleared: true, reason };
  }

  return {
    resolve,
    isLinkedDevice,
    info,
    touch,
    createCode,
    cancelCode,
    check,
    link,
    unlink,
    remove,
    deleteAll,
    cleared,
    handleOf,
    /** /api/health용(개수만 — 기기 번호 · 공유 기록 번호 · 코드 없음) */
    health(t = clock()) {
      let accounts = 0, linkedDevices = 0, codesActive = 0, pending = 0;
      for (const [id, u] of store.users()) {
        if (isAccountId(id)) { accounts++; continue; }
        if (liveCode(u, t)) codesActive++;
        if (u?.clearLocal) pending++;
        if (u?.link?.to && resolve(id).linked) linkedDevices++;
      }
      return {
        accounts, linkedDevices, codesActive, clearPending: pending, maxDevices: LINK.maxDevices,
        linked: st.linked, unlinked: st.unlinked, removed: st.removed, deletedGroups: st.deletedGroups,
        failedTries: st.failedTries, locks: st.locks, locked: lockedUntil > t, lockedUntil: lockedUntil > t ? iso(lockedUntil) : null,
      };
    },
  };
}
