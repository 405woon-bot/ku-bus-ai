import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { afterLinked, afterUnlinked, applyClearLocal, pendingCode } from '../lib/linkLocal.js';
import { LINK, LINK_TEXT, SAMPLE_CODE, cleanKind, deviceName, deviceNames, linkErrorText, normalizeCode, recordSummary, sampleLink } from '@shared/deviceLink.js';

// 서버 오류 kind → 화면 문구(승인한 미리보기 9 그대로 — shared/deviceLink.js). 인터넷 오류는 그 안내, 그 밖에는 하던 일에 맞는 한 줄
const KNOWN = new Set(['format', 'wrong', 'expired', 'used', 'locked', 'empty', 'already-linked', 'same', 'full', 'shared']);
function errOf(e, fallback = null) {
  if (KNOWN.has(e?.kind)) return linkErrorText(e.kind, e.data || {});
  if ((e?.kind === 'network' || e?.kind === 'halted') && e.message) return { text: e.message };
  return fallback ? { text: fallback } : linkErrorText(null);
}
const CLEAR = new Set(['removed', 'deleted']);
const UNLINKED = Object.freeze({ linked: false, max: LINK.maxDevices, code: null, devices: [] });
// 체험판: 예시 연결 상태를 이 화면 메모리에(설정 탭을 오가도 그대로 · 새로 고치면 처음으로)
let sampleMemory = null;

/**
 * v2.8.2 설정 › 기기 연결(승인한 설계안 4장 그대로): 연결 상태 · 연결 코드(5초마다 확인) · 코드 입력 · 연결 · 빼기 · 연결 끊기.
 *   체험판(서버 없음)은 같은 화면을 이 기기 안에서만 흉내 냄 — 코드는 늘 ABCD-2345(예시) · 연결된 기기 목록은 예시
 * @param {{ mode: 'api'|'sample', info: { label: string, standalone: boolean }, state: object }} p state: 체험판의 '이 기기 기록' 요약용
 */
export function useDeviceLink({ mode, info, state }) {
  const sample = mode !== 'api';
  const device = useMemo(() => ({ kind: cleanKind(info?.label), app: info?.standalone ? 'app' : 'browser' }), [info?.label, info?.standalone]);
  const [link, setLinkState] = useState(sample ? (sampleMemory || UNLINKED) : null);
  const setLink = useCallback((v) => setLinkState((prev) => {
    const next = typeof v === 'function' ? v(prev) : v;
    if (sample) sampleMemory = next?.linked ? next : null;
    return next;
  }), [sample]);
  const [loadError, setLoadError] = useState(null);
  const [code, setCode] = useState(() => pendingCode.get());
  const [joined, setJoined] = useState(null); // { text, here } — 이 화면에서 연결이 끝났을 때 한 줄
  const linkRef = useRef(link);
  linkRef.current = link;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const stateRef = useRef(state);
  stateRef.current = state;

  // 서버 응답 반영: 빼졌거나 모두 지워졌으면 먼저 정리 · 코드를 보여 주는 중이면 새로 연결된 기기가 있는지
  const apply = useCallback((r, startedAt) => {
    if (CLEAR.has(r?.clearLocal)) { applyClearLocal(r.clearLocal); return; }
    const li = r?.link;
    if (!li || !alive.current) return;
    setLinkState(li); setLoadError(null);
    const p = pendingCode.get();
    if (!p) return;
    const names = deviceNames(li.devices || []);
    const fresh = (li.devices || []).map((d, i) => ({ d, name: names[i] })).filter(({ d }) => !d.me && !p.known.includes(d.handle));
    if (li.linked && fresh.length) {
      fresh.sort((a, b) => String(a.d.linkedAt).localeCompare(String(b.d.linkedAt)));
      pendingCode.set(null); setCode(null);
      setJoined({ text: LINK_TEXT.joinedHere(fresh[fresh.length - 1].name), here: true });
    } else if (!li.code && startedAt >= p.createdAt) {
      pendingCode.set(null); setCode(null); // 코드가 더는 없음(다른 창에서 취소 · 시간 지남)
    }
  }, []);

  const refresh = useCallback((withDevice = false) => {
    if (sample) return Promise.resolve();
    const startedAt = Date.now();
    return api.linkInfo(withDevice ? device : null).then((r) => apply(r, startedAt)).catch((e) => {
      if (e?.status === 409 && CLEAR.has(e.data?.clearLocal)) { applyClearLocal(e.data.clearLocal); return; }
      if (alive.current && !linkRef.current) setLoadError(errOf(e, '연결 상태를 불러오지 못했어요.'));
    });
  }, [sample, device, apply]);

  // 설정을 열 때 한 번(이 기기 종류 · 앱도 서버에 알려 줌 — 연결된 기기 목록의 '아이폰 · 홈 화면 앱')
  useEffect(() => { refresh(true); }, [refresh]);
  // 코드를 보여 주는 동안 5초마다: 다른 기기가 넣으면 '아이패드와 연결했어요'로 바뀜(화면이 가려져 있으면 쉼)
  useEffect(() => {
    if (sample || !code) return undefined;
    const id = setInterval(() => {
      let visible = true;
      try { visible = document.visibilityState !== 'hidden'; } catch { /* 알 수 없으면 확인 */ }
      if (visible) refresh();
    }, LINK.pollMs);
    return () => clearInterval(id);
  }, [sample, code, refresh]);

  /** [연결 코드 만들기] — 새로 만들면 예전 코드는 취소(서버) */
  const makeCode = useCallback(async () => {
    const t = Date.now();
    if (sample) {
      const p = { code: SAMPLE_CODE, until: t + LINK.codeTtlMs, createdAt: t, known: [], sample: true };
      pendingCode.set(p); setCode(p); setJoined(null);
      return { ok: true };
    }
    try {
      const r = await api.linkCode(device);
      const at = Date.now(); // 이 뒤에 시작한 확인부터 '코드가 없음'을 믿음(먼저 보낸 확인이 늦게 와도 코드를 지우지 않게)
      const p = { code: r.code, until: at + LINK.codeTtlMs, createdAt: at, known: (linkRef.current?.devices || []).map((d) => d.handle) };
      pendingCode.set(p); setCode(p); setJoined(null);
      return { ok: true };
    } catch (e) {
      if (e?.status === 409 && CLEAR.has(e.data?.clearLocal)) applyClearLocal(e.data.clearLocal);
      return { ok: false, error: errOf(e, '코드를 만들지 못했어요. 잠시 뒤 다시 해 주세요.') };
    }
  }, [sample, device]);

  /** [코드 취소] · 시간이 지남 */
  const cancelCode = useCallback(() => {
    pendingCode.set(null); setCode(null);
    if (!sample) api.linkCancel().catch(() => { /* 10분 뒤 저절로 못 씀 */ });
  }, [sample]);
  const expire = useCallback(() => { pendingCode.set(null); setCode(null); }, []);

  /** [확인] — 코드를 쓰지 않고 두 기록 요약만(확인 창). 형식이 아니면 서버에 묻지 않음(잘못 넣은 횟수에 세지 않음) */
  const check = useCallback(async (text) => {
    const c = normalizeCode(text);
    if (!c) return { ok: false, error: linkErrorText('format') };
    if (sample) {
      const ex = sampleLink(device.kind, device.app, Date.now());
      return { ok: true, code: c, from: ex.from, mine: { kind: device.kind, app: device.app, ...recordSummary(stateRef.current) }, sample: true };
    }
    try {
      const r = await api.linkCheck(c, device);
      return { ok: true, code: c, from: r.from, mine: r.mine };
    } catch (e) {
      if (e?.status === 409 && CLEAR.has(e.data?.clearLocal)) applyClearLocal(e.data.clearLocal);
      return { ok: false, error: errOf(e) };
    }
  }, [sample, device]);

  /** [연결하기] — 성공하면 이 기기 저장값을 비우고 같이 쓰는 기록으로 새로 엶(체험판은 예시 목록으로) */
  const confirmLink = useCallback(async (c) => {
    if (sample) {
      const ex = sampleLink(device.kind, device.app, Date.now());
      setLink({ linked: true, max: LINK.maxDevices, code: null, devices: ex.devices, own: recordSummary(stateRef.current), sample: true });
      pendingCode.set(null); setCode(null);
      setJoined({ text: LINK_TEXT.joined(deviceName(ex.from.kind)), here: false });
      return { ok: true };
    }
    try {
      const r = await api.link(c, device);
      afterLinked(r?.from?.kind);
      return { ok: true, reloading: true };
    } catch (e) {
      if (e?.status === 409 && CLEAR.has(e.data?.clearLocal)) { applyClearLocal(e.data.clearLocal); return { ok: true, reloading: true }; }
      return { ok: false, error: errOf(e), retry: !KNOWN.has(e?.kind) }; // retry: 인터넷 · 서버 오류(코드는 아직 쓸 수 있을 수 있음)
    }
  }, [sample, device]);

  /** [빼기](다른 기기) — 그 기기는 바로 이 기록을 못 보고, 다음에 열 때 복사본을 비움 */
  const remove = useCallback(async (handle) => {
    if (sample) {
      setLink((li) => ({ ...li, devices: (li?.devices || []).filter((d) => d.handle !== handle) }));
      return { ok: true };
    }
    try {
      const r = await api.removeDevice(handle);
      if (r?.link && alive.current) setLink(r.link);
      return { ok: true };
    } catch (e) {
      if (e?.status === 409 && CLEAR.has(e.data?.clearLocal)) { applyClearLocal(e.data.clearLocal); return { ok: true }; }
      if (e?.kind === 'no-device' || e?.kind === 'not-linked') { await refresh(); return { ok: true }; } // 이미 빠졌음
      return { ok: false, error: errOf(e, '빼지 못했어요. 잠시 뒤 다시 해 주세요.') };
    }
  }, [sample, refresh]);

  /** [이 기기 연결 끊기] — 성공하면 이 기기 저장값을 비우고 연결 전 기록으로 새로 엶 */
  const unlink = useCallback(async () => {
    if (sample) { setLink(UNLINKED); setJoined(null); return { ok: true }; }
    try {
      await api.unlink();
      afterUnlinked();
      return { ok: true, reloading: true };
    } catch (e) {
      if (e?.status === 409 && CLEAR.has(e.data?.clearLocal)) { applyClearLocal(e.data.clearLocal); return { ok: true, reloading: true }; }
      if (e?.kind === 'not-linked') { afterUnlinked(); return { ok: true, reloading: true }; } // 이미 끊겼음 — 연결 전 기록으로 새로 엶
      return { ok: false, error: errOf(e, '연결을 끊지 못했어요. 잠시 뒤 다시 해 주세요.') };
    }
  }, [sample]);

  // 내 데이터 모두 삭제 확인 창(연결됐을 때): 연결한 순서대로 기기 이름
  const linkedNames = useMemo(() => {
    if (!link?.linked) return null;
    const byLinked = [...(link.devices || [])].sort((a, b) => String(a.linkedAt).localeCompare(String(b.linkedAt)));
    return deviceNames(byLinked);
  }, [link]);

  return { sample, device, link, loadError, code, joined, linkedNames, refresh, makeCode, cancelCode, expire, check, confirmLink, remove, unlink };
}
