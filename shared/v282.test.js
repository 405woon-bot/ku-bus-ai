// v2.8.2 기기 연결(공용 규칙 · 문구) 점검: 연결 코드 글자(31자 — 0 · O · 1 · I · L 없음) · 입력 맞추기(소문자 · 띄어쓰기 · 하이픈) ·
//   보여 주는 모양(4자-4자) · 기기 이름(같은 종류는 번호) · 조사(와/과 · 을/를) · '오늘 열었어요' · 요약(과목 수 · 경로 이름 · 정류장 — 수업 이름 · 좌표 없음) ·
//   오류 · 안내 문구(승인한 미리보기 그대로). 예시 값만 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_ALPHABET, CODE_LEN, LINK, LINK_TEXT, LINK_UI, SAMPLE_CODE, SHARED_ACCOUNT_RE, appLabel, cleanApp, cleanKind, codeLeftText, deviceIcon, deviceName, deviceNames,
  formatCode, hasRecordData, linkErrorText, normalizeCode, openedText, otherDevicesText, recordSummary, sampleLink, shortSummary, summaryLine, typingCode, whenText,
  withEul, withEun, withWa,
} from './deviceLink.js';

test('연결 코드 글자: 31자(숫자 2~9 · 영문 대문자에서 I · L · O 뺌) · 8자 · 규칙 값(10분 · 6대 · 기기 5번 · 전체 30번 · 10분 잠금 · 5초 확인)', () => {
  assert.equal(CODE_ALPHABET, '23456789ABCDEFGHJKMNPQRSTUVWXYZ');
  assert.equal(new Set(CODE_ALPHABET).size, 31);
  assert.equal(CODE_LEN, 8);
  assert.deepEqual([LINK.codeTtlMs, LINK.maxDevices, LINK.triesPerDevice, LINK.triesGlobal, LINK.windowMs, LINK.lockMs, LINK.pollMs], [600000, 6, 5, 30, 600000, 600000, 5000]);
  assert.ok(Object.isFrozen(LINK));
  assert.equal(SHARED_ACCOUNT_RE.test(`k${'a'.repeat(32)}`), true);
  for (const id of [`u${'a'.repeat(32)}`, 'demo', `k${'a'.repeat(31)}`, `k${'g'.repeat(32)}`, 'kim123']) assert.equal(SHARED_ACCOUNT_RE.test(id), false, id);
});

test('입력 맞추기: 소문자 · 띄어쓰기 · 하이픈 · 전각은 알아서 · 0 · O · 1 · I · L · 길이가 다르면 형식 오류 · 보여 주기 K7QM-4XPA · 치는 대로 4자 뒤 하이픈', () => {
  for (const s of ['K7QM4XPA', 'k7qm-4xpa', ' K7QM 4XPA ', 'k7qm_4xpa', 'Ｋ７ＱＭ－４ＸＰＡ', 'K7QM·4XPA']) assert.equal(normalizeCode(s), 'K7QM4XPA', s);
  for (const s of ['', 'K7QM4XP', 'K7QM4XPAA', 'K7QM4XP0', 'K7QM4XPO', 'K7QM4XP1', 'K7QM4XPI', 'K7QM4XPL', 'K7QM4XP!', null, undefined]) assert.equal(normalizeCode(s), null, String(s));
  assert.deepEqual([formatCode('K7QM4XPA'), formatCode('ABC')], ['K7QM-4XPA', 'ABC']);
  assert.deepEqual(['k', 'k7qm', 'k7qm4', 'k7qm-4xpa', 'k7qm4xpa99', 'k7 qm 4x'].map(typingCode), ['K', 'K7QM', 'K7QM-4', 'K7QM-4XPA', 'K7QM-4XPA', 'K7QM-4X']);
});

test('기기 이름 · 아이콘 · 앱: 아이폰(폰) · 아이패드(패드) · 안드로이드(폰) · PC · 모르는 값은 PC · 같은 종류는 연결한 순서대로 번호', () => {
  assert.deepEqual(['iPhone', 'iPad', 'Android', 'PC', 'Mac', undefined].map(deviceName), ['아이폰', '아이패드', '안드로이드', 'PC', 'PC', 'PC']);
  assert.deepEqual(['iPhone', 'iPad', 'Android', 'PC'].map(deviceIcon), ['폰', '패드', '폰', 'PC']);
  assert.deepEqual([cleanKind('iPad'), cleanKind('toString'), cleanApp('app'), cleanApp('x'), appLabel('app'), appLabel('browser')], ['iPad', 'PC', 'app', 'browser', '홈 화면 앱', '브라우저']);
  const devices = [{ kind: 'iPhone', linkedAt: '2026-11-30T00:02:00Z' }, { kind: 'iPad', linkedAt: '2026-11-30T00:01:00Z' }, { kind: 'iPhone', linkedAt: '2026-11-30T00:00:00Z' }, { kind: 'PC', linkedAt: '2026-11-30T00:03:00Z' }];
  assert.deepEqual(deviceNames(devices), ['아이폰 2', '아이패드', '아이폰', 'PC']);
});

test("조사: 아이폰과 · 아이패드와 · PC와 · 안드로이드와 / 아이폰을 · 아이패드를 · PC를 — 안내 문구(승인한 미리보기 그대로)", () => {
  assert.deepEqual(['아이폰', '아이패드', 'PC', '안드로이드'].map(withWa), ['아이폰과', '아이패드와', 'PC와', '안드로이드와']);
  assert.deepEqual(['아이폰', '아이패드', 'PC'].map(withEul), ['아이폰을', '아이패드를', 'PC를']);
  // 같은 종류 번호(읽는 소리): 2 이 · 4 사 · 5 오 → 를/와/는, 3 삼 · 6 육 → 을/과/은
  assert.deepEqual(['아이폰 2', '아이폰 3', 'PC 4', '아이패드 5', '아이폰 6'].map(withEul), ['아이폰 2를', '아이폰 3을', 'PC 4를', '아이패드 5를', '아이폰 6을']);
  assert.deepEqual(['아이폰 2', '아이폰 3', 'PC'].map(withWa), ['아이폰 2와', '아이폰 3과', 'PC와']);
  assert.deepEqual(['아이폰', '아이패드', 'PC', 'PC 3'].map(withEun), ['아이폰은', '아이패드는', 'PC는', 'PC 3은']);
  assert.equal(LINK_TEXT.joined('아이폰'), '아이폰과 연결했어요 · 같은 시간표 · 경로를 써요');
  assert.equal(LINK_TEXT.joinedHere('아이패드'), '아이패드와 연결했어요');
  assert.equal(LINK_TEXT.removed, '다른 기기에서 이 기기를 뺐어요. 연결 전 기록으로 돌아왔어요.');
  assert.equal(LINK_TEXT.deleted, '다른 기기에서 내 데이터를 모두 지웠어요. 이 기기도 처음 상태로 바꿨어요.');
});

test("'오늘 열었어요' · '어제' · 'N일 전'(서울 날짜) · 마지막 수정 '오늘 08:12' · '어제 08:12' · '11월 28일'", () => {
  const now = Date.parse('2026-11-30T09:00:00+09:00');
  assert.deepEqual([
    openedText(Date.parse('2026-11-30T00:10:00+09:00'), now), openedText(Date.parse('2026-11-29T23:59:00+09:00'), now),
    openedText(Date.parse('2026-11-28T08:00:00+09:00'), now), openedText(null, now), openedText('2026-11-30T00:00:00Z', now),
  ], ['오늘 열었어요', '어제 열었어요', '2일 전 열었어요', '아직 안 열었어요', '오늘 열었어요']);
  assert.deepEqual([
    whenText(Date.parse('2026-11-30T08:12:00+09:00'), now), whenText('2026-11-29T08:12:00+09:00', now), whenText(Date.parse('2026-11-28T08:12:00+09:00'), now), whenText(null, now),
  ], ['오늘 08:12', '어제 08:12', '11월 28일', '기록 없음']);
});

test('요약: 과목 수(같은 과목 요일 여러 개는 하나) · 환승 경로면 경로 이름, 아니면 정류장 이름 — 수업 이름 · 좌표는 넣지 않음 · 빈 기록', () => {
  const classes = [{ name: '자료구조', courseId: 'A1' }, { name: '자료구조', courseId: 'A1' }, { name: '운영체제' }, { name: '선형대수' }];
  const transit = { mode: 'transit', origin: { name: '홍대입구역', lat: 37.5, lon: 126.9 }, route: { title: '2호선 → 150 → 1213', legs: [{}] } };
  assert.deepEqual(recordSummary({ classes, transit, stop: { name: '정릉시장' } }), { courses: 3, route: '2호선 → 150 → 1213' });
  assert.deepEqual(recordSummary({ classes, transit: { ...transit, mode: 'direct' }, stop: { name: '정릉시장', arsId: '08901' } }), { courses: 3, stop: '정릉시장' });
  assert.deepEqual(recordSummary({}), { courses: 0 });
  assert.ok(!JSON.stringify(recordSummary({ classes, transit })).includes('자료구조') && !JSON.stringify(recordSummary({ classes, transit })).includes('37.5'));
  assert.deepEqual([summaryLine({ courses: 6, route: '2호선 → 150 → 1213' }), summaryLine({ courses: 5, stop: '정릉시장' }), summaryLine({})], ['시간표 6과목 · 경로 2호선 → 150 → 1213', '시간표 5과목 · 정류장 정릉시장', '시간표 0과목']);
  assert.deepEqual([hasRecordData({}), hasRecordData({ classes: [{}] }), hasRecordData({ stop: { name: 'x' } }), hasRecordData({ transit: { route: { legs: [{}] } } })], [false, true, true, true]);
});

test('오류 문구(승인한 미리보기 9 그대로)', () => {
  const t = (k, d) => { const e = linkErrorText(k, d); return e.hint ? `${e.text} / ${e.hint}` : e.text; };
  assert.deepEqual([
    t('format'), t('wrong', { left: 4 }), t('expired'), t('used'), t('locked'), t('empty'), t('already-linked'), t('same'), t('full'),
  ], [
    '코드는 영문 대문자와 숫자 8자예요.', '코드가 맞지 않아요. 다시 확인해 주세요. (남은 횟수 4번)', '코드 시간이 지났어요. 그 기기에서 새로 만들어 주세요.',
    '이미 쓴 코드예요. 그 기기에서 새로 만들어 주세요.', '잘못 넣은 횟수가 많아 10분 뒤에 다시 할 수 있어요.',
    '연결할 기록이 비어 있어요. / 반대로, 이 기기에서 코드를 만들어 그 기기에 입력해 주세요.',
    '이 기기는 이미 다른 기록과 연결돼 있어요. / 먼저 [이 기기 연결 끊기]를 해 주세요.', '이미 같은 기록을 쓰고 있어요.', '한 기록에는 기기를 6대까지 연결할 수 있어요.',
  ]);
  assert.equal(t('network', { message: '인터넷 연결을 확인해 주세요' }), '인터넷 연결을 확인해 주세요');
});

test('설정 › 기기 연결 화면 문구(승인한 미리보기 4-3의 1~7 그대로 — 아이폰 화면 기준)', () => {
  // 1 처음
  assert.deepEqual([LINK_UI.group, LINK_UI.thisDevice, LINK_UI.thisSub('iPhone', 'app'), LINK_UI.notLinked, LINK_UI.intro('iPhone'), LINK_UI.makeCode, LINK_UI.enterCode], [
    '기기 연결', '이 기기', '아이폰 · 홈 화면 앱 · 이 기기의 기록을 써요', '연결 안 됨', '아이패드 · 노트북에서 같은 시간표 · 경로를 쓰려면, 여기서 코드를 만들어 그 기기에 입력해요.',
    '연결 코드 만들기', '코드 입력해서 연결',
  ]);
  // 아이패드 · PC에서는 자기 기기 이름을 다시 말하지 않게(안드로이드는 휴대폰과 같음)
  assert.deepEqual(['iPhone', 'Android', 'iPad', 'PC', 'x'].map(otherDevicesText), ['아이패드 · 노트북', '아이패드 · 노트북', '아이폰 · 노트북', '휴대폰 · 아이패드', '휴대폰 · 아이패드']);
  // 2 연결 코드
  assert.deepEqual([LINK_UI.codeTitle, formatCode('K7QM4XPA'), codeLeftText(582_000), LINK_UI.copy, ...LINK_UI.steps('iPhone'), LINK_UI.codeWarn, LINK_UI.cancelCode], [
    '연결 코드', 'K7QM-4XPA', '9:42 남음 · 한 번만 쓸 수 있어요', '복사', '아이패드 · 노트북에서 KU BUS AI를 열고', '설정 › 기기 연결 › [코드 입력해서 연결]', '이 코드를 넣어요',
    '이 코드는 사용자 번호가 아니에요. 그래도 다른 사람에게 보내지 마세요. 코드를 넣은 기기는 내 시간표 · 경로 · 출발 기록을 같이 봐요.', '코드 취소',
  ]);
  assert.deepEqual([codeLeftText(600_000), codeLeftText(59_001), codeLeftText(0), codeLeftText(-5)], ['10:00 남음 · 한 번만 쓸 수 있어요', '1:00 남음 · 한 번만 쓸 수 있어요', '0:00 남음 · 한 번만 쓸 수 있어요', '0:00 남음 · 한 번만 쓸 수 있어요']);
  // 3 코드 입력
  assert.deepEqual([LINK_UI.placeholder, LINK_UI.enterDesc, LINK_UI.enterHint, LINK_UI.check, LINK_UI.close], [
    '예: K7QM-4XPA', '코드를 만든 기기의 시간표 · 경로를 같이 써요. 이 기기 기록은 지우지 않고 보관해요.',
    '영문 대문자 · 숫자 8자. 헷갈리는 0 · O · 1 · I · L은 쓰지 않아요. 소문자 · 띄어쓰기 · 하이픈은 알아서 맞춰요.', '확인', '닫기',
  ]);
  // 4 확인 창
  assert.deepEqual([LINK_UI.confirmTitle('아이폰'), LINK_UI.sharedLabel('아이폰'), LINK_UI.sharedMeta('오늘 08:12', 1), LINK_UI.mineLabel('아이패드'), summaryLine({ courses: 5, stop: '정릉시장' }), LINK_UI.mineMeta, ...LINK_UI.confirmNotes, LINK_UI.doLink, LINK_UI.cancel], [
    '아이폰의 기록과 연결할까요?', '같이 쓸 기록 · 아이폰', '마지막 수정 오늘 08:12 · 연결된 기기 1대', '이 기기 기록 · 아이패드', '시간표 5과목 · 정류장 정릉시장',
    '지우지 않고 보관해요. 연결을 끊으면 이 기록으로 돌아가요.', '이 기기에서 켠 출발 알림은 같이 쓰는 기록의 알림으로 받아요(기기마다 따로 끌 수 있어요).', 'K•CARD+ 캡처는 기기마다 따로예요.', '연결하기', '취소',
  ]);
  // 5 연결한 뒤
  assert.deepEqual([LINK_UI.groupHead(3), LINK_UI.groupSub, LINK_UI.linked, LINK_UI.lostHint, LINK_UI.remove, LINK_UI.unlinkThis], [
    '같은 기록을 쓰는 기기 3대', '서버는 이 기록 하나로 출발 알림을 계산해요', '연결됨', '잃어버린 기기는 다른 기기에서 [빼기]를 누르면 바로 이 기록을 못 봐요.', '빼기', '이 기기 연결 끊기',
  ]);
  // 6 빼기 · 연결 끊기 확인
  assert.deepEqual([LINK_UI.removeTitle('PC'), LINK_UI.removeBody('PC'), LINK_UI.unlinkTitle, LINK_UI.unlinkBody({ courses: 5, stop: '정릉시장' }), LINK_UI.unlinkBtn], [
    'PC를 뺄까요?', 'PC는 연결 전 기록으로 돌아가요. 같이 쓰는 시간표 · 경로는 그대로예요. PC에 남은 복사본은 PC를 다음에 열 때 지워요.',
    '이 기기 연결을 끊을까요?', '이 기기는 연결 전 기록(시간표 5과목 · 정릉시장)으로 돌아가요. 같이 쓰던 기록은 다른 기기에 그대로 있어요. 이 기기의 출발 알림은 다시 켜 주세요.', '연결 끊기',
  ]);
  assert.deepEqual([LINK_UI.removeTitle('아이폰'), LINK_UI.removeBody('아이폰 2')], ['아이폰을 뺄까요?', '아이폰 2는 연결 전 기록으로 돌아가요. 같이 쓰는 시간표 · 경로는 그대로예요. 아이폰 2에 남은 복사본은 아이폰 2를 다음에 열 때 지워요.']);
  assert.deepEqual([shortSummary({ courses: 6, route: '2호선 → 150 → 1213' }), shortSummary({ courses: 0 }), shortSummary(null)], ['시간표 6과목 · 2호선 → 150 → 1213', '시간표 0과목', '시간표 0과목']);
  // 7 내 데이터 모두 삭제(연결됐을 때)
  assert.deepEqual(LINK_UI.deleteLinked(['아이폰', '아이패드', 'PC']), {
    lead: '연결된 기기 3대', rest: '(아이폰 · 아이패드 · PC)가 같이 쓰는 기록과, 각 기기의 연결 전 기록이 모두 지워져요. 이 기기만 빼려면 [이 기기 연결 끊기]를 눌러 주세요.',
  });
  assert.ok(Object.isFrozen(LINK_UI) && Object.isFrozen(LINK_UI.confirmNotes));
});

test("체험판 예시: 코드는 늘 ABCD-2345 · 이 기기 + 다른 두 기기(이 기기 종류 빼고) · 첫 번째 다른 기기가 코드를 만든 기기 · 이름 번호 없음", () => {
  assert.equal(formatCode(SAMPLE_CODE), 'ABCD-2345');
  assert.equal(normalizeCode(SAMPLE_CODE), SAMPLE_CODE, '예시 코드도 코드 규칙(31자) 그대로');
  const now = Date.parse('2026-11-30T09:00:00+09:00');
  const pc = sampleLink('PC', 'browser', now), pad = sampleLink('iPad', 'app', now), phone = sampleLink('iPhone', 'app', now);
  assert.deepEqual(pc.devices.map((d) => [d.kind, d.app, d.me]), [['PC', 'browser', true], ['iPhone', 'app', false], ['iPad', 'browser', false]]);
  assert.deepEqual([pad.devices.map((d) => d.kind), phone.devices.map((d) => d.kind)], [['iPad', 'iPhone', 'PC'], ['iPhone', 'iPad', 'PC']]);
  assert.deepEqual([pc.from.kind, pc.from.courses, pc.from.route, pc.from.devices, whenText(pc.from.updatedAt, now)], ['iPhone', 6, '2호선 → 150 → 1213', 1, '오늘 08:30']);
  assert.deepEqual(pc.devices.map((d) => openedText(d.lastOpenAt, now)), ['오늘 열었어요', '오늘 열었어요', '2일 전 열었어요']);
  const byLinked = [...pc.devices].sort((a, b) => a.linkedAt.localeCompare(b.linkedAt));
  assert.deepEqual(deviceNames(byLinked), ['아이폰', '아이패드', 'PC'], '모두 삭제 문구의 순서(연결한 순서)');
});
