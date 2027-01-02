// O celular: o botão da tela Projetos, a janela que liga a conta, mostra o QR code, a escolha "Mudanças da IA" e o "Notebook sempre pronto", e o aviso que
// aparece enquanto um pedido está sendo feito. O site do celular é src/phone/site.
import { AiChangesChoice } from './AiChanges';
import qrcode from 'qrcode-generator';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PhoneInfo, PhoneTask } from '../main/phone';
import { phoneLabel } from '../core/phoneAsk';
import { phoneClock, type PhoneJob, PHONE_VOLUMES } from '../shared/phone';
import { phoneStudio, usePhone } from './phoneStudio';

const R2_URL = 'https://dash.cloudflare.com/?to=/:account/r2';
const SIGNUP_URL = 'https://dash.cloudflare.com/sign-up';
/** A página da Cloudflare que cria o código, já com as permissões marcadas: só o programa, os arquivos dele e ler o nome da conta. */
const TOKEN_URL = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(
  JSON.stringify([
    { key: 'workers_scripts', type: 'edit' },
    { key: 'workers_r2', type: 'edit' },
    { key: 'account_settings', type: 'read' },
  ]),
)}&accountId=*&zoneId=all&name=Diretor`;

const openUrl = (url: string) => void window.diretor?.openUrl(url);

const doing = (j: PhoneJob): string => {
  if (j.paused) return 'Pausado no celular';
  if (j.step === 'limit') return 'O uso do Claude acabou. Tenta de novo sozinho';
  if (j.step === 'opening') return j.kind === 'create' ? 'Buscando o que o celular mandou' : 'Abrindo o projeto';
  if (j.kind === 'create' && j.step === 'rendering') return `Baixando o link${j.percent ? `: ${j.percent}%` : ''}`;
  if (j.step === 'editing') return j.kind === 'quick' ? 'Cortando' : j.kind === 'covers' ? 'A IA está escolhendo as capas' : 'A IA está editando';
  if (j.step === 'rendering') return `${j.kind === 'covers' ? 'Olhando o vídeo' : j.kind === 'cover' ? 'Fazendo a capa' : j.kind === 'final' ? 'Gerando o vídeo em alta qualidade' : 'Gerando o vídeo leve'}${j.percent ? `: ${j.percent}%` : ''}`;
  if (j.step === 'sending') return 'Mandando para o celular';
  return 'Na fila';
};
const wanted = ({ request: r }: PhoneTask): string => {
  if (r.kind === 'create') return 'Criar o projeto';
  if (r.kind === 'video') return 'Gerar o vídeo';
  if (r.kind === 'quick') return phoneLabel(r);
  if (r.kind === 'restore') return `Voltar para a versão ${r.version}`;
  if (r.kind === 'cover') return `Capa do instante ${phoneClock(r.time ?? 0)}`;
  if (r.fix) return `Ajustar uma capa: ${r.general}`;
  if (r.kind === 'covers') return r.general ? `Sugerir capas: ${r.general}` : 'Sugerir capas';
  if (r.kind === 'final') return `Vídeo em alta qualidade, para baixar${r.volume ? ` · som ${PHONE_VOLUMES.find((v) => v.id === r.volume)!.label}` : ''}`;
  return r.marks?.[0]?.text ?? r.general ?? `Estilo ${r.style}`;
};

export function PhoneButton() {
  const [open, setOpen] = useState(false);
  const { info } = usePhone();
  if (!window.diretor?.phoneInfo) return null;
  const n = info?.tasks.length ?? 0;
  return (
    <>
      <button type="button" className="ph-space-btn" onClick={() => setOpen(true)} title="Ver os projetos e pedir edições pelo celular, de qualquer lugar." data-testid="phone-open">
        Celular{n ? `: ${n === 1 ? '1 pedido' : `${n} pedidos`}` : ''}
      </button>
      {open && <PhoneDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function PhoneDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { info } = usePhone();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => void window.diretor!.phonePhones().then(phoneStudio.take, () => undefined), []);
  return (
    <dialog
      ref={ref}
      className="ph-confirm phone-dialog"
      aria-labelledby="phone-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      data-testid="phone-dialog"
    >
      <div className="ph-confirm-box">
        <strong id="phone-title" className="ph-confirm-title">
          Diretor no celular
        </strong>
        {!info ? <p>Abrindo…</p> : info.connected ? <Connected info={info} onClose={onClose} /> : <Setup onClose={onClose} />}
      </div>
    </dialog>
  );
}

function Setup({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState('');
  const [accounts, setAccounts] = useState<{ id: string; name: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; fix?: 'token' | 'r2' } | null>(null);
  const connect = async (account?: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await window.diretor!.phoneConnect(token, account);
      if ('error' in r) setError({ text: r.error, fix: r.fix });
      else if ('accounts' in r) setAccounts(r.accounts);
      else phoneStudio.take(await window.diretor!.phoneInfo());
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p>Seus vídeos leves e pedidos passam por uma conta sua na Cloudflare, no plano grátis. Só se liga uma vez.</p>
      <ol className="phone-steps">
        <li>
          <span>
            Crie a conta (ou entre nela) e ative o <b>R2</b>, onde ficam os vídeos leves. A Cloudflare pede um cartão para ativar.
          </span>
          <span className="phone-links">
            <button type="button" className="btn" onClick={() => openUrl(SIGNUP_URL)} data-testid="phone-signup">
              Criar a conta
            </button>
            <button type="button" className={`btn${error?.fix === 'r2' ? ' primary' : ''}`} onClick={() => openUrl(R2_URL)} data-testid="phone-r2">
              Ativar o R2
            </button>
          </span>
        </li>
        <li>
          <span>
            Crie o código. A página já abre preenchida: desça, clique em <b>Continue to summary</b>, depois em <b>Create Token</b> e copie.
          </span>
          <span className="phone-links">
            <button type="button" className={`btn${error?.fix === 'token' ? ' primary' : ''}`} onClick={() => openUrl(TOKEN_URL)} data-testid="phone-token-link">
              Criar o código
            </button>
          </span>
        </li>
        <li>
          <label htmlFor="phone-token">Cole o código aqui.</label>
          <input id="phone-token" className="input" type="password" autoComplete="off" spellCheck={false} value={token} disabled={busy} onChange={(e) => (setToken(e.target.value), setAccounts(null))} data-testid="phone-token" />
        </li>
      </ol>
      {accounts && (
        <div className="phone-accounts" data-testid="phone-accounts">
          <span>Em qual conta?</span>
          {accounts.map((a) => (
            <button key={a.id} type="button" className="btn" disabled={busy} onClick={() => void connect(a.id)}>
              {a.name}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="phone-error" role="alert" data-testid="phone-error">
          {error.text}
        </p>
      )}
      {busy && <p>Ligando. Na primeira vez pode levar uns 3 minutos.</p>}
      <div className="ph-confirm-actions">
        <button type="button" className="btn lg" onClick={onClose}>
          Fechar
        </button>
        <button type="button" className="btn lg primary" disabled={busy || !token.trim()} onClick={() => void connect()} data-testid="phone-connect">
          {busy ? 'Ligando…' : 'Ligar'}
        </button>
      </div>
    </>
  );
}

function Qr({ text }: { text: string }) {
  const { d, size } = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let out = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) out += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { d: out, size: n + 8 };
  }, [text]);
  return (
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code para ligar o celular" shapeRendering="crispEdges" data-testid="phone-qr" data-url={text}>
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

function Connected({ info, onClose }: { info: PhoneInfo; onClose: () => void }) {
  const { current, waiting } = usePhone();
  const [pair, setPair] = useState<{ url: string; until: number; had: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  // O QR code aberto: descobre quando o celular entrou.
  useEffect(() => {
    if (!pair) return;
    const t = setInterval(() => {
      if (Date.now() > pair.until) return setPair(null);
      void window.diretor!.phonePhones().then(phoneStudio.take, () => undefined);
    }, 3000);
    return () => clearInterval(t);
  }, [pair]);
  const joined = !!pair && info.phones.some((p) => p.at > pair.had);
  useEffect(() => {
    if (joined) setPair(null);
  }, [joined]);
  const call = async <T,>(p: Promise<T | { error: string }>): Promise<T | null> => {
    setError(null);
    const r = await p;
    if (r && typeof r === 'object' && 'error' in r) {
      setError((r as { error: string }).error);
      return null;
    }
    return r as T;
  };
  const show = async () => {
    const r = await call(window.diretor!.phonePair());
    if (r) setPair({ ...r, had: Math.max(0, ...info.phones.map((p) => p.at)) });
  };
  return (
    <>
      <div className="phone-changes">
        <span>Mudanças da IA</span>
        <AiChangesChoice />
      </div>
      <div className="ex-switch phone-alone">
        <span className="ex-switch-text">
          <span id="phone-alone-label">Notebook sempre pronto</span>
          <small>Na tomada ele não dorme, e o Diretor abre junto com o Windows. Os pedidos do celular andam sem você aqui.</small>
        </span>
        <button type="button" role="switch" aria-checked={info.alone} aria-labelledby="phone-alone-label" className={`switch${info.alone ? ' on' : ''}`} onClick={() => void window.diretor!.phoneAlone(!info.alone).then(phoneStudio.take)} data-testid="phone-alone">
          <i />
        </button>
      </div>
      {info.alone && (
        <ul className="phone-notes">
          <li>Fechar a tampa ainda faz o notebook dormir. Se o Windows pedir senha, o Diretor só abre depois dela.</li>
        </ul>
      )}
      {info.tasks.length > 0 && (
        <div className="phone-queue" data-testid="phone-queue">
          {info.tasks.map((t) => {
            const on = current?.job.id === t.job.id;
            return (
              <div key={t.job.id} className="phone-task">
                <span>
                  <b>{t.projectName}</b>
                  <small className="phone-want">{wanted(t)}</small>
                  <small>{on || t.job.step === 'limit' ? doing(t.job) : info.alone || phoneStudio.free(t) ? (waiting ?? 'Na fila') : 'Esperando você'}</small>
                </span>
                {on ? (
                  <button type="button" className="btn" onClick={() => phoneStudio.stop()}>
                    Parar
                  </button>
                ) : (
                  <>
                    <button type="button" className="btn" onClick={() => void window.diretor!.phoneCancel(t.job.id)}>
                      Tirar
                    </button>
                    {!current && (
                      <button type="button" className="btn primary" onClick={() => phoneStudio.now(t.job.id)} data-testid="phone-now">
                        Fazer agora
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      {pair ? (
        <div className="phone-pair">
          <Qr text={pair.url} />
          <p>Aponte a câmera do celular para o código e abra o link. Vale uma vez, por 10 minutos.</p>
        </div>
      ) : (
        <div className="phone-row">
          <span data-testid="phone-list">{info.phones.length ? `Ligado: ${info.phones.map((p) => p.name).join(', ')}` : 'Nenhum celular ligado ainda.'}</span>
          <button type="button" className={`btn${info.phones.length ? '' : ' primary'}`} onClick={() => void show()} data-testid="phone-pair">
            {info.phones.length ? 'Ligar outro' : 'Ligar o celular'}
          </button>
          {info.phones.length > 0 && (
            <button type="button" className="btn" onClick={() => void call(window.diretor!.phoneForget())} data-testid="phone-forget">
              Desconectar
            </button>
          )}
        </div>
      )}
      {info.offline && <p className="phone-error">Sem contato com a caixa agora. O Diretor continua tentando.</p>}
      {error && (
        <p className="phone-error" role="alert">
          {error}
        </p>
      )}
      <div className="ph-confirm-actions">
        {sure ? (
          <>
            <span className="phone-sure">Apaga os vídeos e pedidos da Cloudflare e desliga o celular. Os projetos ficam.</span>
            <button type="button" className="btn lg" onClick={() => setSure(false)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn lg danger-fill"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void call(window.diretor!.phoneOff()).finally(() => setBusy(false));
              }}
              data-testid="phone-off-ok"
            >
              {busy ? 'Desligando…' : 'Desligar'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn lg phone-off" onClick={() => setSure(true)} data-testid="phone-off">
              Desligar tudo
            </button>
            <button type="button" className="btn lg primary" onClick={onClose} data-testid="phone-close">
              Fechar
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** Enquanto um pedido do celular está sendo feito (ou espera a pessoa parar de mexer): o que acontece e como parar. */
export function PhonePill() {
  const { info, current, waiting, stopping } = usePhone();
  const live = current && (info?.tasks.find((t) => t.job.id === current.job.id) ?? current);
  const next = !current && waiting ? info?.tasks.find((t) => t.job.step !== 'limit') : undefined;
  if (!live && !next) return null;
  return (
    <div className="phone-pill" role="status" data-testid="phone-pill">
      <span>
        <b>{(live ?? next)!.auto ? 'Adiantando para o celular' : 'Pedido do celular em'} “{(live ?? next)!.projectName}”</b>
        <small>{live ? (stopping ? 'Parando' : doing(live.job)) : waiting}</small>
      </span>
      {live ? (
        <button type="button" className="btn" disabled={stopping} onClick={() => phoneStudio.stop()} data-testid="phone-stop">
          Parar
        </button>
      ) : (
        <button type="button" className="btn primary" onClick={() => phoneStudio.now(next!.job.id)} data-testid="phone-pill-now">
          Fazer agora
        </button>
      )}
    </div>
  );
}
