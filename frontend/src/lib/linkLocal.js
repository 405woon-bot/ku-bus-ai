// v2.8.2 기기 연결(승인한 설계안 4-4 그대로): 이 기기 안 복사본(화면 저장값) 정리 · 새로 열기 · 주소 표시.
//   · 코드를 넣어 연결한 기기 · 이 기기 연결 끊기: 앱 저장값만 비우고 새로 엶 → 서버에서 같이 쓰는 기록(또는 연결 전 기록)을 새로 받음
//     (사용자 번호 · K•CARD+ 캡처 · 백그라운드 알림을 켰다는 표시 · 설치 안내 닫음은 기기마다 따로라 그대로)
//   · 다른 기기가 이 기기를 뺐을 때(removed): 앱 저장값을 비우고 → 서버에 '비웠어요' → 새로 엶(연결 전 기록으로)
//   · 다른 기기가 내 데이터를 모두 지웠을 때(deleted): 서버에 '비웠어요'(내용 없는 표시까지 지움) → 이 기기도 처음 상태로(모두 삭제와 같은 정리)
//   순서: 비우기 전에 다른 요청을 멈추고 앱 상태를 다시 저장하지 않음 — 예전 복사본이 서버로 다시 올라가지 않게
import { api, haltRequests } from './api.js';
import { freezeState } from './platform.js';
import { wipeDevice } from './wipe.js';
import { cleanKind } from '@shared/deviceLink.js';

/** 연결 · 끊기 · 빼짐 때 비우는 저장값: 앱 상태(시간표 · 설정 · 경로 · 출발 기록 복사본) · 아직 못 보낸 도착 기록 */
export const COPY_KEYS = Object.freeze(['kubusai:v1', 'kubusai:arrival:pending']);
export function clearLocalCopy() {
  for (const k of COPY_KEYS) { try { localStorage.removeItem(k); } catch { /* 저장 공간이 막힌 기기 — 원래 남은 값이 없음 */ } }
}

const PARAM = 'link';
const defaultReload = (url) => window.location.replace(url);
function reopen(query, hash, reload) {
  const url = `${window.location.pathname}?${query}#${hash}`;
  try { reload(url); } catch { try { window.location.href = url; } catch { /* 다음에 열 때 */ } }
}

let clearing = false;
/**
 * 서버가 알려 준 clearLocal('removed' | 'deleted')을 처리(GET /api/me · GET /api/me/link · 쓰기 409 { kind: 'clear-local' })
 * @returns {Promise<boolean>} 처리를 시작했는지(이미 하는 중이거나 모르는 값이면 false)
 */
export async function applyClearLocal(reason, { reload = defaultReload } = {}) {
  if (clearing || (reason !== 'removed' && reason !== 'deleted')) return false;
  clearing = true;
  haltRequests(true);
  freezeState();
  if (reason === 'removed') {
    clearLocalCopy(); // 먼저 비우고 서버에 알림(알림이 실패해도 다음에 열 때 다시)
    try { await api.linkCleared(); } catch { /* 다음에 열 때 다시 */ }
    reopen(`${PARAM}=removed`, 'home', reload);
  } else {
    try { await api.linkCleared(); } catch { /* 서버에는 내용 없는 표시만 남음 — 90일 뒤 자동 삭제 */ }
    try { await wipeDevice(); } catch { /* 단계마다 스스로 처리함 */ }
    reopen('deleted=other', 'home', reload);
  }
  return true;
}

/** [연결하기] 성공(코드를 넣은 기기): 앱 저장값을 비우고 같이 쓰는 기록으로 새로 엶 — '아이폰과 연결했어요' 안내 */
export function afterLinked(fromKind, { reload = defaultReload } = {}) {
  haltRequests(true); freezeState(); clearLocalCopy();
  reopen(`${PARAM}=joined&from=${encodeURIComponent(cleanKind(fromKind))}`, 'settings', reload);
}
/** [이 기기 연결 끊기] 성공: 앱 저장값을 비우고 연결 전 기록으로 새로 엶 */
export function afterUnlinked({ reload = defaultReload } = {}) {
  haltRequests(true); freezeState(); clearLocalCopy();
  reopen(`${PARAM}=unlinked`, 'settings', reload);
}

/**
 * 앱을 열 때: 주소의 ?link=joined&from=iPhone · removed · unlinked — 읽고 주소에서 지움
 * @returns {null | { type: 'joined', from: string } | { type: 'removed' } | { type: 'unlinked' }}
 */
export function consumeLinkFlag() {
  let url;
  try { url = new URL(window.location.href); } catch { return null; }
  const v = url.searchParams.get(PARAM);
  if (!v) return null;
  const from = url.searchParams.get('from');
  try {
    url.searchParams.delete(PARAM); url.searchParams.delete('from');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  } catch { /* 주소를 바꿀 수 없는 환경 — 새로 고치면 안내가 한 번 더 보일 뿐 */ }
  if (v === 'joined') return { type: 'joined', from: cleanKind(from) };
  if (v === 'removed' || v === 'unlinked') return { type: v };
  return null;
}

/**
 * 보여 주는 중인 연결 코드(이 화면 메모리에만 — 서버에는 해시만 있어 새로 고치면 다시 보여 줄 수 없음).
 *   설정 탭을 오가도 그대로 · { code, until(이 기기 시계), createdAt, known(만들 때 이미 연결돼 있던 기기 손잡이) }
 */
let pending = null;
export const pendingCode = {
  get: (now = Date.now()) => { if (pending && !(pending.until > now)) pending = null; return pending; },
  set: (v) => { pending = v || null; },
};
