// v2.8.2 기기 연결(승인한 설계안 그대로 — 설계 미리보기 4장): 아이폰 · 아이패드 · 노트북이 같은 시간표 · 경로 · 출발 기록을 쓰고,
//   서버는 공유 기록 하나만 계산(1명분). 사용자 번호 대신 한 번만 쓰는 8자 연결 코드(10분) — 서버(backend/src/link.js)와 화면이 같은 규칙 · 같은 문구를 씀.
//   · 코드: 헷갈리는 0 · O · 1 · I · L을 뺀 31자 중 8자 · 화면에는 4자-4자(K7QM-4XPA) · 소문자 · 띄어쓰기 · 하이픈은 알아서 맞춤
//   · 서버에는 코드가 아니라 해시(sha256)만 · 기기마다 1개만 살아 있음 · 잘못 넣으면 기기마다 10분에 5번 · 서버 전체 10분에 30번이 넘으면 10분 동안 받지 않음
//   · 한 기록에 6대까지 · 연결은 한 단계만 · 'demo'는 연결 안 됨 · 공유 기록 번호(k + 32자)는 화면으로 가지 않고, 그 번호로 온 요청은 거절

export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // 31자(0 · O · 1 · I · L 없음)
export const CODE_LEN = 8;
export const LINK = Object.freeze({
  codeTtlMs: 10 * 60_000,   // 연결 코드 10분
  maxDevices: 6,            // 한 기록에 6대까지
  triesPerDevice: 5,        // 잘못 넣은 횟수: 기기마다 10분에 5번
  triesGlobal: 30,          // 서버 전체 10분에 30번이 넘으면
  windowMs: 10 * 60_000,    //   (횟수를 세는 시간)
  lockMs: 10 * 60_000,      //   10분 동안 받지 않음
  pollMs: 5_000,            // 코드를 보여 주는 동안 5초마다 연결됐는지 확인(화면)
  openStepMs: 60 * 60_000,  // 연결된 기기의 '열었어요' 시각은 1시간에 한 번만 기록
});
/** 공유 기록 번호: 'k' + 16진수 32자(서버만 앎 — 화면 · 이어받기로 가지 않음) */
export const SHARED_ACCOUNT_RE = /^k[0-9a-f]{32}$/;

/** 입력한 코드 → 8자(대문자 · 띄어쓰기 · 하이픈 · 밑줄 · 점 뺌). 형식이 아니면 null */
export function normalizeCode(text) {
  const s = String(text ?? '').normalize('NFKC').toUpperCase().replace(/[\s\-_.·]/g, '');
  if (s.length !== CODE_LEN) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}
/** 화면에 보여 줄 모양 K7QM-4XPA(8자가 아니면 그대로) */
export function formatCode(code) {
  const s = String(code ?? '');
  return s.length === CODE_LEN ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
}
/** 입력칸에서 치는 대로 맞추기(대문자 · 쓸 수 있는 글자만 · 4자 뒤 하이픈) — 최대 8자 */
export function typingCode(text) {
  const s = String(text ?? '').normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, CODE_LEN);
  return s.length > 4 ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
}

/** 기기 종류(화면이 알려 줌: lib/device.js의 label) → 이름 · 아이콘 글자. 모르는 값은 'PC' */
const KINDS = { iPhone: ['아이폰', '폰'], iPad: ['아이패드', '패드'], Android: ['안드로이드', '폰'], PC: ['PC', 'PC'] };
export const cleanKind = (k) => (Object.prototype.hasOwnProperty.call(KINDS, k) ? k : 'PC');
export const cleanApp = (a) => (a === 'app' ? 'app' : 'browser');
export const deviceName = (kind) => KINDS[cleanKind(kind)][0];
export const deviceIcon = (kind) => KINDS[cleanKind(kind)][1];
export const appLabel = (app) => (cleanApp(app) === 'app' ? '홈 화면 앱' : '브라우저');

/** 마지막 글자에 받침이 있는지: 한글은 글자로, 숫자는 읽는 소리로(영 · 일 · 삼 · 육 · 칠 · 팔 — '아이폰 3을' · '아이폰 2를'), 영문은 없음(PC → 'PC와') */
function batchim(name) {
  const s = String(name ?? ''), last = s.slice(-1), ch = s.charCodeAt(s.length - 1);
  if (ch >= 0xac00 && ch <= 0xd7a3) return (ch - 0xac00) % 28 !== 0;
  if (/[0-9]/.test(last)) return '013678'.includes(last);
  return false;
}
/** 받침이 있으면 '과', 없으면 '와'(아이폰과 · 아이패드와 · PC와) */
export const withWa = (name) => `${String(name ?? '')}${batchim(name) ? '과' : '와'}`;
/** 받침이 있으면 '을', 없으면 '를'(아이폰을 · 아이패드를 · PC를) */
export const withEul = (name) => `${String(name ?? '')}${batchim(name) ? '을' : '를'}`;
/** 받침이 있으면 '은', 없으면 '는'(아이폰은 · PC는) */
export const withEun = (name) => `${String(name ?? '')}${batchim(name) ? '은' : '는'}`;

/** 같은 종류가 여럿이면 연결한 순서대로 번호(아이폰 · 아이폰 2) — devices: [{ kind, linkedAt }] → 이름 배열(같은 순서) */
export function deviceNames(devices) {
  const order = devices.map((d, i) => [d, i]).sort((a, b) => String(a[0].linkedAt || '').localeCompare(String(b[0].linkedAt || '')) || a[1] - b[1]);
  const seen = {}, names = new Array(devices.length);
  for (const [d, i] of order) { const n = deviceName(d.kind); seen[n] = (seen[n] || 0) + 1; names[i] = seen[n] > 1 ? `${n} ${seen[n]}` : n; }
  return names;
}

const kstDay = (ms) => Math.floor((ms + 9 * 3600_000) / 86_400_000);
const hhmmKst = (ms) => { const d = new Date(ms + 9 * 3600_000); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
/** '오늘 열었어요' · '어제 열었어요' · '2일 전 열었어요'(서울 날짜 기준) · 기록이 없으면 '아직 안 열었어요' */
export function openedText(at, nowMs) {
  const t = typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(t) || t <= 0) return '아직 안 열었어요';
  const d = kstDay(nowMs) - kstDay(t);
  return d <= 0 ? '오늘 열었어요' : d === 1 ? '어제 열었어요' : `${d}일 전 열었어요`;
}
/** '오늘 08:12' · '어제 08:12' · '11월 28일'(서울 시각) */
export function whenText(at, nowMs) {
  const t = typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(t) || t <= 0) return '기록 없음';
  const d = kstDay(nowMs) - kstDay(t);
  if (d <= 0) return `오늘 ${hhmmKst(t)}`;
  if (d === 1) return `어제 ${hhmmKst(t)}`;
  const x = new Date(t + 9 * 3600_000);
  return `${x.getUTCMonth() + 1}월 ${x.getUTCDate()}일`;
}

/** 연결 확인 창 요약(서버가 만듦): 과목 수 · 경로 이름 또는 정류장 이름만 — 출발지 좌표 · 수업 이름은 넣지 않음 */
export function recordSummary(u) {
  const classes = Array.isArray(u?.classes) ? u.classes : [];
  const courses = new Set(classes.map((c) => String(c?.courseId || c?.name || ''))).size;
  const route = u?.transit?.mode === 'transit' && u.transit.route?.legs?.length ? String(u.transit.route.title || '').slice(0, 60) : '';
  const stop = u?.stop?.name ? String(u.stop.name).slice(0, 40) : '';
  return { courses, ...(route ? { route } : stop ? { stop } : {}) };
}
/** 요약 한 줄: '시간표 6과목 · 경로 2호선 → 150 → 1213' · '시간표 5과목 · 정류장 정릉시장' */
export function summaryLine(s) {
  const parts = [`시간표 ${Number(s?.courses) || 0}과목`];
  if (s?.route) parts.push(`경로 ${s.route}`);
  else if (s?.stop) parts.push(`정류장 ${s.stop}`);
  return parts.join(' · ');
}
/** 연결할 수 있는 기록인지(시간표 · 정류장 · 환승 경로 중 하나라도) — 비어 있으면 코드를 넣은 기기 쪽에서 만들어 달라고 안내 */
export const hasRecordData = (u) => Boolean((u?.classes || []).length || u?.stop || u?.transit?.route?.legs?.length);

/**
 * 오류 문구(승인한 미리보기 9 그대로) — 서버 kind → 화면 문구. hint는 두 번째 줄
 * @returns {{ text: string, hint?: string }}
 */
export function linkErrorText(kind, data = {}) {
  switch (kind) {
    case 'format': return { text: '코드는 영문 대문자와 숫자 8자예요.' };
    case 'wrong': return { text: `코드가 맞지 않아요. 다시 확인해 주세요. (남은 횟수 ${Math.max(0, Number(data.left) || 0)}번)` };
    case 'expired': return { text: '코드 시간이 지났어요. 그 기기에서 새로 만들어 주세요.' };
    case 'used': return { text: '이미 쓴 코드예요. 그 기기에서 새로 만들어 주세요.' };
    case 'locked': return { text: '잘못 넣은 횟수가 많아 10분 뒤에 다시 할 수 있어요.' };
    case 'empty': return { text: '연결할 기록이 비어 있어요.', hint: '반대로, 이 기기에서 코드를 만들어 그 기기에 입력해 주세요.' };
    case 'already-linked': return { text: '이 기기는 이미 다른 기록과 연결돼 있어요.', hint: '먼저 [이 기기 연결 끊기]를 해 주세요.' };
    case 'same': return { text: '이미 같은 기록을 쓰고 있어요.' };
    case 'full': return { text: `한 기록에는 기기를 ${LINK.maxDevices}대까지 연결할 수 있어요.` };
    case 'shared': return { text: "여러 기기가 같이 쓰던 기록('demo')은 연결할 수 없어요." };
    default: return { text: data.message || '연결하지 못했어요. 잠시 뒤 다시 해 주세요.' };
  }
}

/** 안내 문구(승인한 미리보기 5 · 8 그대로) */
export const LINK_TEXT = Object.freeze({
  joined: (name) => `${withWa(name)} 연결했어요 · 같은 시간표 · 경로를 써요`,
  joinedHere: (name) => `${withWa(name)} 연결했어요`,
  removed: '다른 기기에서 이 기기를 뺐어요. 연결 전 기록으로 돌아왔어요.',
  deleted: '다른 기기에서 내 데이터를 모두 지웠어요. 이 기기도 처음 상태로 바꿨어요.',
});

/**
 * 안내 문구에 쓰는 '다른 기기' — 승인한 미리보기(아이폰 화면)는 '아이패드 · 노트북'.
 *   이 기기가 아이패드면 '아이폰 · 노트북', PC면 '휴대폰 · 아이패드'(자기 기기 이름을 다시 말하지 않게)
 */
export function otherDevicesText(kind) {
  const k = cleanKind(kind);
  return k === 'iPad' ? '아이폰 · 노트북' : k === 'PC' ? '휴대폰 · 아이패드' : '아이패드 · 노트북';
}
/** 짧은 요약(연결 끊기 확인 창의 '연결 전 기록(…)'): '시간표 5과목 · 정릉시장' · '시간표 6과목 · 2호선 → 150 → 1213' */
export function shortSummary(s) {
  const parts = [`시간표 ${Number(s?.courses) || 0}과목`];
  if (s?.route) parts.push(s.route);
  else if (s?.stop) parts.push(s.stop);
  return parts.join(' · ');
}
/** 연결 코드 남은 시간: '9:42 남음 · 한 번만 쓸 수 있어요' */
export function codeLeftText(ms) {
  const sec = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} 남음 · 한 번만 쓸 수 있어요`;
}

/** 설정 › 기기 연결 화면 문구(승인한 미리보기 4-3의 1~7 그대로) — 화면(DeviceLink.jsx) · 테스트가 같이 씀 */
export const LINK_UI = Object.freeze({
  group: '기기 연결',
  thisDevice: '이 기기',
  notLinked: '연결 안 됨',
  linked: '연결됨',
  thisSub: (kind, app) => `${deviceName(kind)} · ${appLabel(app)} · 이 기기의 기록을 써요`,
  intro: (kind) => `${otherDevicesText(kind)}에서 같은 시간표 · 경로를 쓰려면, 여기서 코드를 만들어 그 기기에 입력해요.`,
  makeCode: '연결 코드 만들기',
  enterCode: '코드 입력해서 연결',
  codeTitle: '연결 코드',
  copy: '복사',
  copied: '복사했어요',
  steps: (kind) => [`${otherDevicesText(kind)}에서 KU BUS AI를 열고`, '설정 › 기기 연결 › [코드 입력해서 연결]', '이 코드를 넣어요'],
  codeWarn: '이 코드는 사용자 번호가 아니에요. 그래도 다른 사람에게 보내지 마세요. 코드를 넣은 기기는 내 시간표 · 경로 · 출발 기록을 같이 봐요.',
  cancelCode: '코드 취소',
  placeholder: '예: K7QM-4XPA',
  enterDesc: '코드를 만든 기기의 시간표 · 경로를 같이 써요. 이 기기 기록은 지우지 않고 보관해요.',
  enterHint: '영문 대문자 · 숫자 8자. 헷갈리는 0 · O · 1 · I · L은 쓰지 않아요. 소문자 · 띄어쓰기 · 하이픈은 알아서 맞춰요.',
  check: '확인',
  close: '닫기',
  confirmTitle: (name) => `${name}의 기록과 연결할까요?`,
  sharedLabel: (name) => `같이 쓸 기록 · ${name}`,
  sharedMeta: (when, n) => `마지막 수정 ${when} · 연결된 기기 ${n}대`,
  mineLabel: (name) => `이 기기 기록 · ${name}`,
  mineMeta: '지우지 않고 보관해요. 연결을 끊으면 이 기록으로 돌아가요.',
  confirmNotes: Object.freeze(['이 기기에서 켠 출발 알림은 같이 쓰는 기록의 알림으로 받아요(기기마다 따로 끌 수 있어요).', 'K•CARD+ 캡처는 기기마다 따로예요.']),
  doLink: '연결하기',
  cancel: '취소',
  groupHead: (n) => `같은 기록을 쓰는 기기 ${n}대`,
  groupSub: '서버는 이 기록 하나로 출발 알림을 계산해요',
  lostHint: '잃어버린 기기는 다른 기기에서 [빼기]를 누르면 바로 이 기록을 못 봐요.',
  remove: '빼기',
  unlinkThis: '이 기기 연결 끊기',
  removeTitle: (name) => `${withEul(name)} 뺄까요?`,
  removeBody: (name) => `${withEun(name)} 연결 전 기록으로 돌아가요. 같이 쓰는 시간표 · 경로는 그대로예요. ${name}에 남은 복사본은 ${withEul(name)} 다음에 열 때 지워요.`,
  unlinkTitle: '이 기기 연결을 끊을까요?',
  unlinkBody: (own) => `이 기기는 연결 전 기록(${shortSummary(own)})으로 돌아가요. 같이 쓰던 기록은 다른 기기에 그대로 있어요. 이 기기의 출발 알림은 다시 켜 주세요.`,
  unlinkBtn: '연결 끊기',
  /** 내 데이터 모두 삭제(연결됐을 때 더하는 문구): lead는 굵게 */
  deleteLinked: (names) => ({ lead: `연결된 기기 ${names.length}대`, rest: `(${names.join(' · ')})가 같이 쓰는 기록과, 각 기기의 연결 전 기록이 모두 지워져요. 이 기기만 빼려면 [이 기기 연결 끊기]를 눌러 주세요.` }),
});

/** 체험판(서버 없음) 예시 코드 — 늘 ABCD-2345 */
export const SAMPLE_CODE = 'ABCD2345';
/**
 * 체험판 예시: 이 기기 + 다른 두 기기(아이폰 · 아이패드 · PC 중 이 기기 종류가 아닌 것) — 화면에 '예시 데이터 · 실시간 아님'으로 표시.
 *   첫 번째 다른 기기가 코드를 만든 기기(홈 화면 앱 · 오늘), 두 번째는 브라우저 · 2일 전
 */
export function sampleLink(kind, app, nowMs) {
  const me = cleanKind(kind);
  const others = ['iPhone', 'iPad', 'PC'].filter((k) => k !== me).slice(0, 2);
  const at = (ms) => new Date(ms).toISOString();
  const devices = [
    { handle: 'sample-me', kind: me, app: cleanApp(app), linkedAt: at(nowMs - 60_000), lastOpenAt: at(nowMs), me: true },
    { handle: 'sample-a', kind: others[0], app: 'app', linkedAt: at(nowMs - 3 * 86_400_000), lastOpenAt: at(nowMs - 30 * 60_000), me: false },
    { handle: 'sample-b', kind: others[1], app: 'browser', linkedAt: at(nowMs - 2 * 86_400_000), lastOpenAt: at(nowMs - 2 * 86_400_000), me: false },
  ];
  const from = { kind: others[0], app: 'app', courses: 6, route: '2호선 → 150 → 1213', updatedAt: at(nowMs - 30 * 60_000), devices: 1 };
  return { from, devices };
}
