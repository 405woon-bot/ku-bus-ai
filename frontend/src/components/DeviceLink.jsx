// v2.8.2 설정 › 기기 연결(승인한 설계 미리보기 4-3의 1~6 그대로) — 자리: 데이터 · 서버 연결 아래, 내 데이터 위.
//   1 처음: 이 기기(연결 안 됨) · [연결 코드 만들기] · [코드 입력해서 연결]
//   2 연결 코드: K7QM-4XPA · 남은 시간 · [복사] · 넣는 순서 · 주의 · [코드 취소] — 5초마다 확인해 다른 기기가 넣으면 '아이패드와 연결했어요'
//   3 코드 입력 · 4 확인 창(두 기록 요약 — 개수 · 경로 이름 · 시각만) · 5 연결한 뒤(같은 기록을 쓰는 기기 목록 · [빼기]) · 6 빼기 · 연결 끊기 확인
//   체험판은 같은 모양(코드는 늘 ABCD-2345 '예시' · 연결된 기기 목록은 '예시 데이터 · 실시간 아님')
import { useEffect, useId, useState } from 'react';
import { Button, Chip, IconCheck, Modal, SampleTag } from './ui.jsx';
import {
  LINK_UI, appLabel, codeLeftText, deviceIcon, deviceName, deviceNames, formatCode, openedText, summaryLine, typingCode, whenText,
} from '@shared/deviceLink.js';

const SAMPLE_LABEL = '예시 데이터 · 실시간 아님';
const half = 'flex-[1_1_140px]';

function DevIcon({ kind }) {
  return <span aria-hidden="true" className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] bg-primary-soft text-[11px] font-extrabold text-primary-active">{deviceIcon(kind)}</span>;
}
function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div role="alert" data-testid="link-error" className="rounded-[10px] bg-danger-soft px-2.5 py-2 text-[13px] font-semibold leading-snug text-danger">
      {error.text}
      {error.hint && <span className="mt-0.5 block text-xs font-medium text-ink-muted">{error.hint}</span>}
    </div>
  );
}
const Spinner = () => <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />;

/** 복사: 클립보드 → (막힌 브라우저) 숨긴 입력칸으로 복사 */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 아래로 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

/** 2 연결 코드(남은 시간은 1초마다 · 0이 되면 처음 화면으로) */
function CodeBox({ dl }) {
  const { code } = dl;
  const [now, setNow] = useState(Date.now);
  const [copied, setCopied] = useState(false);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const left = code.until - now;
  useEffect(() => { if (left <= 0) dl.expire(); }, [left, dl]);
  useEffect(() => { if (!copied) return undefined; const t = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(t); }, [copied]);
  return (
    <div className="grid gap-2 px-4 py-3.5" data-testid="link-code-box">
      <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">{LINK_UI.codeTitle}{code.sample && <SampleTag>예시</SampleTag>}</p>
      <p data-testid="link-code" className="select-all rounded-[14px] border border-dashed border-primary-line bg-surface px-2 py-4 text-center font-mono text-[30px] font-extrabold leading-[1.1] tracking-[3px]">{formatCode(code.code)}</p>
      <div className="flex items-center justify-between gap-2 text-[12.5px] text-ink-muted">
        <span data-testid="link-code-left">{codeLeftText(left)}</span>
        <Button size="sm" data-testid="link-copy" onClick={async () => setCopied(await copyText(formatCode(code.code)))}>{copied ? LINK_UI.copied : LINK_UI.copy}</Button>
      </div>
      <ol className="list-decimal pl-[18px] text-[13px] text-ink" data-testid="link-steps">
        {LINK_UI.steps(dl.device.kind).map((s) => <li key={s} className="my-[3px]">{s}</li>)}
      </ol>
      <p className="text-xs leading-relaxed text-ink-muted">{LINK_UI.codeWarn}</p>
      <div className="flex flex-wrap gap-2">
        <Button className={half} onClick={dl.cancelCode} data-testid="link-cancel-code">{LINK_UI.cancelCode}</Button>
      </div>
    </div>
  );
}

/** 3 코드 입력 → [확인] → 4 확인 창 → [연결하기] */
function EnterBox({ dl, onClose }) {
  const inputId = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [summary, setSummary] = useState(null); // 확인 창
  async function submit() {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await dl.check(text);
    setBusy(false);
    if (r.ok) setSummary(r); else setErr(r.error);
  }
  return (
    <>
      <form className="grid gap-2.5 px-4 py-3.5" data-testid="link-enter" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label htmlFor={inputId} className="text-[15px] font-semibold">{LINK_UI.enterCode}</label>
        <input id={inputId} data-testid="link-input" value={text} disabled={busy}
          onChange={(e) => { setText(typingCode(e.target.value)); setErr(null); }}
          placeholder={LINK_UI.placeholder} autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go"
          aria-invalid={err ? 'true' : undefined}
          className={`h-12 w-full rounded-xl border-[1.5px] bg-panel px-3 font-mono text-[21px] font-bold tracking-[3px] text-ink outline-none transition placeholder:font-sans placeholder:text-[15px] placeholder:font-medium placeholder:tracking-normal placeholder:text-ink-muted focus:ring-[3px] focus:ring-primary-soft ${err ? 'border-danger' : 'border-primary'}`} />
        <p className="text-xs leading-relaxed text-ink-muted">{LINK_UI.enterDesc}</p>
        <p className="text-xs leading-relaxed text-ink-muted" data-testid="link-hint">{LINK_UI.enterHint}</p>
        <ErrorBox error={err} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" className={half} disabled={busy || !text} data-testid="link-check">{busy && <Spinner />}{LINK_UI.check}</Button>
          <Button className={half} onClick={onClose} disabled={busy} data-testid="link-enter-close">{LINK_UI.close}</Button>
        </div>
      </form>
      {summary && <ConfirmDialog dl={dl} summary={summary} onClose={(e, done) => { setSummary(null); if (e) setErr(e); if (done) onClose(); }} />}
    </>
  );
}

/** 4 확인 창: 같이 쓸 기록(코드를 만든 기기) · 이 기기 기록 — 개수 · 경로 이름 · 정류장 · 시각만(좌표 · 수업 이름 없음) */
function ConfirmDialog({ dl, summary, onClose }) {
  const { from, mine } = summary;
  const fromName = deviceName(from.kind), mineName = deviceName(mine.kind);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function go() {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await dl.confirmLink(summary.code);
    if (r.reloading) return; // 새로 여는 중
    setBusy(false);
    if (r.ok) onClose(null, true); // 체험판: 연결한 뒤 화면으로
    else if (r.retry) setErr(r.error); // 인터넷 · 서버 오류: 창을 그대로 두고 다시 누를 수 있게
    else onClose(r.error); // 코드를 더 쓸 수 없음(이미 씀 · 시간 지남 · 잠금 등): 창을 닫고 입력칸 아래에 안내
  }
  return (
    <Modal title={LINK_UI.confirmTitle(fromName)} onClose={() => !busy && onClose(null)} focusFirst={false} canClose={!busy}
      footer={<>
        <Button variant="primary" className="flex-1 sm:flex-none" onClick={go} disabled={busy} data-testid="link-confirm">{busy && <Spinner />}{LINK_UI.doLink}</Button>
        <Button className="flex-1 sm:flex-none" onClick={() => onClose(null)} disabled={busy} data-testid="link-confirm-cancel">{LINK_UI.cancel}</Button>
      </>}>
      <div className="grid gap-2.5" data-testid="link-confirm-dialog">
        {summary.sample && <span className="justify-self-start"><SampleTag>{SAMPLE_LABEL}</SampleTag></span>}
        <div data-testid="link-from" className="rounded-xl border border-primary-line bg-primary-soft px-3 py-2.5 text-[13.5px] leading-relaxed">
          <p className="mb-0.5 text-xs font-bold text-primary-active">{LINK_UI.sharedLabel(fromName)}</p>
          <p>시간표 <b>{Number(from.courses) || 0}과목</b>{from.route ? <> · 경로 <b>{from.route}</b></> : from.stop ? <> · 정류장 <b>{from.stop}</b></> : null}</p>
          <p className="text-[12.5px] text-ink-muted">{LINK_UI.sharedMeta(whenText(from.updatedAt, Date.now()), Number(from.devices) || 1)}</p>
        </div>
        <div data-testid="link-mine" className="rounded-xl border border-line bg-surface px-3 py-2.5 text-[13.5px] leading-relaxed">
          <p className="mb-0.5 text-xs font-bold text-ink-muted">{LINK_UI.mineLabel(mineName)}</p>
          <p>{summaryLine(mine)}</p>
          <p className="text-[12.5px] text-ink-muted">{LINK_UI.mineMeta}</p>
        </div>
        <ul className="list-disc pl-[18px] text-[13px] leading-relaxed text-ink-muted">
          {LINK_UI.confirmNotes.map((s) => <li key={s} className="my-[3px]">{s}</li>)}
        </ul>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** 6 빼기 · 연결 끊기 확인 */
function ActionSheet({ title, body, action, onRun, onClose, testId }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function go() {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await onRun();
    if (r.reloading) return;
    setBusy(false);
    if (r.ok) onClose(); else setErr(r.error);
  }
  return (
    <Modal title={title} onClose={() => !busy && onClose()} focusFirst={false} canClose={!busy}
      footer={<>
        <Button variant="dangerFill" className="flex-1 sm:flex-none" onClick={go} disabled={busy} data-testid={`${testId}-run`}>{busy && <Spinner />}{action}</Button>
        <Button className="flex-1 sm:flex-none" onClick={onClose} disabled={busy} data-testid={`${testId}-cancel`}>{LINK_UI.cancel}</Button>
      </>}>
      <div className="grid gap-2.5" data-testid={testId}>
        <p className="text-[13.5px] leading-relaxed text-ink">{body}</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** 설정 › 기기 연결 */
export default function DeviceLinkGroup({ dl }) {
  const hid = useId();
  const [enter, setEnter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [sheet, setSheet] = useState(null); // { type: 'remove', d, name } | { type: 'unlink' }
  const { link, device, code, joined } = dl;
  const linked = Boolean(link?.linked);
  const devices = link?.devices || [];
  const names = deviceNames(devices);

  async function make() {
    if (busy) return;
    setBusy(true); setErr(null);
    const r = await dl.makeCode();
    setBusy(false);
    if (r.ok) setEnter(false); else setErr(r.error);
  }

  let body;
  if (!link) {
    // 처음 불러오는 중 · 못 불러옴
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <DevIcon kind={device.kind} />
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">{LINK_UI.thisDevice}</p>
            <p className="text-xs leading-relaxed text-ink-muted">{dl.loadError ? dl.loadError.text : `${deviceName(device.kind)} · ${appLabel(device.app)}`}</p>
          </div>
        </div>
        {dl.loadError ? <Button size="sm" onClick={() => dl.refresh(true)}>다시 시도</Button> : <Chip>확인 중</Chip>}
      </div>
    );
  } else if (code) {
    body = <CodeBox dl={dl} />;
  } else if (enter) {
    body = <EnterBox dl={dl} onClose={() => setEnter(false)} />;
  } else if (!linked) {
    // 1 처음
    body = (
      <>
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <DevIcon kind={device.kind} />
            <div className="min-w-0">
              <p className="text-[15px] font-semibold">{LINK_UI.thisDevice}</p>
              <p className="text-xs leading-relaxed text-ink-muted" data-testid="link-this-sub">{LINK_UI.thisSub(device.kind, device.app)}</p>
            </div>
          </div>
          <Chip>{LINK_UI.notLinked}</Chip>
        </div>
        <div className="grid gap-2.5 px-4 py-3.5">
          <p className="text-xs leading-relaxed text-ink-muted">{LINK_UI.intro(device.kind)}</p>
          <ErrorBox error={err} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" className={half} onClick={make} disabled={busy} data-testid="link-make">{busy && <Spinner />}{LINK_UI.makeCode}</Button>
            <Button className={half} onClick={() => { setErr(null); setEnter(true); }} disabled={busy} data-testid="link-enter-open">{LINK_UI.enterCode}</Button>
          </div>
        </div>
      </>
    );
  } else {
    // 5 연결한 뒤
    body = (
      <>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3.5">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold" data-testid="link-head">{LINK_UI.groupHead(devices.length)}</p>
            <p className="text-xs leading-relaxed text-ink-muted">{LINK_UI.groupSub}</p>
          </div>
          <span className="flex shrink-0 flex-wrap items-center gap-1.5">{link.sample && <SampleTag>{SAMPLE_LABEL}</SampleTag>}<Chip level="ok">{LINK_UI.linked}</Chip></span>
        </div>
        {devices.map((d, i) => (
          <div key={d.handle} className="flex items-center justify-between gap-3 px-4 py-3" data-testid="link-device" data-me={d.me ? 'true' : 'false'}>
            <div className="flex min-w-0 items-center gap-2.5">
              <DevIcon kind={d.kind} />
              <div className="min-w-0">
                <p className="text-[15px] font-semibold">{names[i]}{d.me && <>{' '}<span data-testid="link-me" className="whitespace-nowrap rounded bg-primary-soft px-[5px] text-[11px] font-bold text-primary-active">{LINK_UI.thisDevice}</span></>}</p>
                <p className="text-xs text-ink-muted">{appLabel(d.app)} · {openedText(d.lastOpenAt, Date.now())}</p>
              </div>
            </div>
            {!d.me && <Button size="sm" onClick={() => setSheet({ type: 'remove', d, name: names[i] })} data-testid="link-remove">{LINK_UI.remove}</Button>}
          </div>
        ))}
        <div className="grid gap-2.5 px-4 py-3.5">
          <p className="text-xs leading-relaxed text-ink-muted">{LINK_UI.lostHint}</p>
          <ErrorBox error={err} />
          <div className="flex flex-wrap gap-2">
            <Button className={half} onClick={make} disabled={busy} data-testid="link-make">{busy && <Spinner />}{LINK_UI.makeCode}</Button>
            <Button className={half} onClick={() => { setErr(null); setSheet({ type: 'unlink' }); }} disabled={busy} data-testid="link-unlink">{LINK_UI.unlinkThis}</Button>
          </div>
        </div>
      </>
    );
  }

  const state = !link ? (dl.loadError ? 'error' : 'loading') : code ? 'code' : enter ? 'enter' : linked ? 'linked' : 'single';
  return (
    <section aria-labelledby={hid} id="device-link" className="grid scroll-mt-20 grid-cols-1 gap-2" data-testid="device-link" data-state={state}>
      <h2 id={hid} className="px-1 text-[13px] font-bold text-ink-muted">{LINK_UI.group}</h2>
      <div className="divide-y divide-line rounded-2xl border border-line bg-panel shadow-card">
        {joined && (
          <p role="status" data-testid="link-joined" className="flex items-center gap-2 rounded-t-2xl bg-ok-soft px-4 py-3 text-[13.5px] font-semibold text-ok">
            <IconCheck className="h-4 w-4 shrink-0" />{joined.text}
          </p>
        )}
        {body}
      </div>
      {sheet?.type === 'remove' && (
        <ActionSheet testId="link-remove-sheet" title={LINK_UI.removeTitle(sheet.name)} body={LINK_UI.removeBody(sheet.name)} action={LINK_UI.remove}
          onRun={() => dl.remove(sheet.d.handle)} onClose={() => setSheet(null)} />
      )}
      {sheet?.type === 'unlink' && (
        <ActionSheet testId="link-unlink-sheet" title={LINK_UI.unlinkTitle} body={LINK_UI.unlinkBody(link?.own)} action={LINK_UI.unlinkBtn}
          onRun={dl.unlink} onClose={() => setSheet(null)} />
      )}
    </section>
  );
}
