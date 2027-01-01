import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Op } from '../core/operations';
import { session } from './store';
import { tipOnce } from './tips';

/**
 * Campo numérico que só grava ao confirmar (Enter/sair do campo): uma entrada
 * de histórico por edição. O destino e os limites são os do momento em que você
 * entrou no campo: clicar em outro clipe enquanto digita não grava o número no
 * clipe errado nem o limita pelos valores do outro clipe.
 */
export function NumberField(props: { value: number; onCommit: (v: number) => void; step?: number; min?: number; max?: number; digits?: number; disabled?: boolean; title?: string; testId?: string }) {
  const digits = props.digits ?? 2;
  const fmt = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 10 ** digits) / 10 ** digits) : '');
  const [text, setText] = useState(fmt(props.value));
  const [focus, setFocus] = useState(false);
  const edit = useRef<{ onCommit: (v: number) => void; value: number; min?: number; max?: number; edited: boolean; cancelled: boolean } | null>(null);
  useEffect(() => {
    if (!focus) setText(fmt(props.value));
  }, [props.value, focus]);
  const finish = () => {
    const e = edit.current;
    edit.current = null;
    setFocus(false);
    if (!e || e.cancelled || !e.edited) return setText(fmt(props.value));
    const raw = text.trim().replace(',', '.');
    const v = Number(raw);
    if (!raw || !Number.isFinite(v)) return setText(fmt(e.value));
    const clamped = Math.min(e.max ?? Infinity, Math.max(e.min ?? -Infinity, v));
    if (Math.abs(clamped - e.value) > 1e-9) e.onCommit(clamped);
    else setText(fmt(e.value));
  };
  return (
    <input
      className="input"
      type="number"
      title={props.title}
      data-testid={props.testId}
      step={props.step ?? 0.1}
      min={props.min}
      max={props.max}
      value={text}
      disabled={props.disabled}
      onFocus={() => {
        edit.current = { onCommit: props.onCommit, value: props.value, min: props.min, max: props.max, edited: false, cancelled: false };
        setFocus(true);
      }}
      onBlur={finish}
      onChange={(e) => {
        if (edit.current) edit.current.edited = true;
        setText(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          if (edit.current) edit.current.cancelled = true;
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function TextField(props: { value: string; onCommit: (v: string) => void; multiline?: boolean; placeholder?: string; testId?: string }) {
  const [text, setText] = useState(props.value);
  const [focus, setFocus] = useState(false);
  const edit = useRef<{ onCommit: (v: string) => void; value: string; cancelled: boolean } | null>(null);
  useEffect(() => {
    if (!focus) setText(props.value);
  }, [props.value, focus]);
  const common = {
    className: 'input',
    value: text,
    placeholder: props.placeholder,
    'data-testid': props.testId,
    onFocus: () => {
      edit.current = { onCommit: props.onCommit, value: props.value, cancelled: false };
      setFocus(true);
    },
    onBlur: () => {
      const e = edit.current;
      edit.current = null;
      setFocus(false);
      if (!e || e.cancelled || text === e.value) return setText(props.value);
      e.onCommit(text);
    },
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key === 'Escape') {
        if (edit.current) edit.current.cancelled = true;
        (e.target as HTMLElement).blur();
      }
      // Enter aplica o texto também na caixa de várias linhas (Shift+Enter quebra a linha).
      if (e.key === 'Enter' && (!props.multiline || !e.shiftKey)) {
        e.preventDefault();
        (e.target as HTMLElement).blur();
      }
    },
  };
  return props.multiline ? <textarea {...common} title="Enter aplica o texto; Shift+Enter quebra a linha" /> : <input {...common} />;
}

/** Uma cor CSS como o seletor do navegador aceita: #rrggbb (a transparência fica de fora). */
export function toHex(color: string): string {
  if (/^#[0-9a-f]{3}$/i.test(color)) return `#${[...color.slice(1)].map((x) => x + x).join('')}`;
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) return color.slice(0, 7);
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  return m ? '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : '#000000';
}

/** Cor: mostra ao arrastar no seletor, mas grava uma vez só, quando o seletor fecha. */
export function ColorField(props: { value: string; onCommit: (v: string) => void; title?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  // A caixa de cor do sistema não conhece transparência: mostra só a cor, e a transparência que a cor tinha
  // ("#rrggbbaa") continua nela depois da troca.
  const clear = /^#[0-9a-f]{8}$/i.test(props.value) ? props.value.slice(7) : '';
  const shown = clear ? props.value.slice(0, 7) : props.value;
  const [local, setLocal] = useState(shown);
  const commitRef = useRef(props.onCommit);
  commitRef.current = props.onCommit;
  useEffect(() => setLocal(shown), [shown]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onChange = () => {
      if (el.value.toLowerCase() !== shown.toLowerCase()) commitRef.current(el.value + clear);
    };
    el.addEventListener('change', onChange);
    return () => el.removeEventListener('change', onChange);
  }, [shown, clear]);
  return <input ref={ref} className="input" type="color" title={props.title} value={local} onChange={(e) => setLocal(e.target.value)} />;
}

// ---------- avisos ----------
type Toast = { text: string; error?: boolean; tip?: boolean } | null;
let toast: Toast = null;
const toastListeners = new Set<() => void>();
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(text: string, error = false, opts: { ms?: number; tip?: boolean } = {}) {
  toast = { text, error, tip: opts.tip };
  toastListeners.forEach((f) => f());
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast = null;
    toastListeners.forEach((f) => f());
  }, opts.ms ?? 3500);
}
export function ToastHost() {
  const t = useSyncExternalStore(
    (f) => (toastListeners.add(f), () => toastListeners.delete(f)),
    () => toast,
  );
  return t ? <div className={`toast ${t.error ? 'error' : ''} ${t.tip ? 'tip' : ''}`}>{t.text}</div> : null;
}

/**
 * Envia operações pela camada única de edição e avisa se o editor recusou. Com um rascunho da IA aberto, a mudança
 * leva o rascunho junto para o projeto (ver EditorSession.dispatch): o aviso diz que ele entrou.
 */
export function run(ops: Op[], label?: string): boolean {
  const accepted = session.editAccepted;
  const r = session.dispatch(ops, label);
  if (!r.ok) showToast(r.message, true);
  else if (session.editAccepted !== accepted) showToast('Rascunho da IA aceito junto com a sua mudança. Ctrl+Z desfaz.');
  if (r.ok && ops.some((o) => o.op === 'setKeyframe')) tipOnce('primeiro-ponto', 'Você criou um ponto de animação (◆): agora o valor muda com o tempo. Mexer no número com a agulha em outro lugar cria outro ponto. Alt+K mostra todos.');
  return r.ok;
}

// ---------- ícones (traço simples) ----------
const I = (d: ReactNode, size = 18) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);
export const Icon = {
  play: I(<path d="M7 4.5v15l12-7.5z" fill="currentColor" />),
  pause: I(<><rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" /></>),
  world: I(<><path d="M9 4 3.5 6.2v13.6L9 17.6l6 2.4 5.5-2.2V4.2L15 6.4z" /><path d="M9 4v13.6M15 6.4V20" /></>),
  start: I(<><path d="M18 5v14L8 12z" fill="currentColor" /><path d="M6 5v14" /></>),
  end: I(<><path d="M6 5v14l10-7z" fill="currentColor" /><path d="M18 5v14" /></>),
  // Voltar e avançar 10 segundos: a seta em volta do número.
  back10: I(<><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 3.5v4h4" /><text x="12" y="15.6" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="currentColor" stroke="none">10</text></>, 22),
  fwd10: I(<><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 3.5v4h-4" /><text x="12" y="15.6" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="currentColor" stroke="none">10</text></>, 22),
  undo: I(<><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>),
  redo: I(<><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>),
  trash: I(<><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></>),
  plus: I(<path d="M12 5v14M5 12h14" />),
  rec: I(
    <>
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <circle cx="12" cy="10.5" r="2.5" fill="currentColor" />
      <path d="M9 21h6" />
    </>,
  ),
  export: I(<><path d="M12 15V3M7 8l5-5 5 5" /><path d="M5 13v7h14v-7" /></>),
  folder: I(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />),
  eye: I(<><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  eyeOff: I(<><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6" /></>),
  lock: I(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  unlock: I(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 7.5-2" /></>),
  send: I(<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />),
  /** Varinha com brilhos: os efeitos de vídeo (botão Efeitos). */
  fx: I(<><path d="M4 20 14.5 9.5" /><path d="m13 8 3 3" /><path d="M17.5 2.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" fill="currentColor" stroke="none" /><path d="M8 3.5v3M6.5 5h3M19.5 13.5v3M18 15h3" /></>),
  /** Onda de som com brilho: os efeitos de som (eco, robô...). */
  soundFx: I(<><path d="M3 12h1.5M6.5 9v6M10 6v12M13.5 9.5v5M17 11v2" /><path d="M19 3.2l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" fill="currentColor" stroke="none" /></>),
  spark: I(<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />),
  sliders: I(<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" />),
  chat: I(<path d="M4 5h16v11H9l-5 4z" />),
  code: I(<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" />),
  wave: I(<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M21 12h0" />),
  volume: I(<><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16.5 8.5a5 5 0 0 1 0 7" /></>),
  mute: I(<><path d="M4 9v6h4l5 4V5L8 9z" /><path d="m17 9 5 6M22 9l-5 6" /></>),
  text: I(<path d="M5 6V4h14v2M12 4v16M9 20h6" />),
  caption: I(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 13h4M13 13h4M7 16h10" /></>),
  image: I(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>),
  snapshot: I(<><path d="M4 8.5h3.2L9 6h6l1.8 2.5H20v10.5H4z" /><circle cx="12" cy="13.5" r="3.3" /></>),
  mic: I(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>),
  music: I(<><path d="M9 18V6l11-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></>),
  clip: I(<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7" />),
  stop: I(<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />),
  newChat: I(<><path d="M4 5h16v11H9l-5 4z" /><path d="M12 8v5M9.5 10.5h5" /></>),
  scissors: I(<><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M8.5 7.8 20 18M8.5 16.2 20 6" /></>),
  download: I(<><path d="M12 4v11M7 10l5 5 5-5" /><path d="M5 19h14" /></>),
  check: I(<path d="m5 12.5 4.5 4.5L19 7.5" />),
  drop: I(<path d="M12 3.5c3 3.6 6 6.9 6 10.3a6 6 0 0 1-12 0c0-3.4 3-6.7 6-10.3z" />),
  // Apagar antes / depois da agulha: a agulha no meio, o X no lado que sai e o pedaço que fica.
  trimBefore: I(<><path d="M13 3v18" /><path d="m4 9 5 6M9 9l-5 6" /><rect x="16" y="7" width="5" height="10" rx="1.5" /></>),
  trimAfter: I(<><path d="M11 3v18" /><path d="m15 9 5 6M20 9l-5 6" /><rect x="3" y="7" width="5" height="10" rx="1.5" /></>),
  // Trecho entre duas marcas, com um X: apagar o trecho marcado.
  shapes: I(<><circle cx="8" cy="8" r="5" /><path d="M12.5 12.5H21V21h-8.5z" /></>),
  cutRange: I(<><path d="M4 4v16M20 4v16" /><path d="m9 9 6 6M15 9l-6 6" /></>),
  // Etiqueta da linha do tempo: a plaquinha com o furo.
  tag: I(<><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" /><circle cx="7.5" cy="7.5" r="1.4" fill="currentColor" stroke="none" /></>),
  // Tela Motion 3D: o cubo, a câmera, a forma, o vídeo e o elo (seguir outra camada).
  cube: I(<><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" /><path d="M4 7.5 12 12l8-4.5M12 12v9" /></>),
  camera: I(<><rect x="3" y="7" width="12" height="10" rx="2" /><path d="m15 11 6-3v8l-6-3" /></>),
  shape: I(<><rect x="3.5" y="3.5" width="10" height="10" rx="2" /><circle cx="15" cy="15" r="5.5" /></>),
  // Fundo: um quadro quadriculado (os grids e as cores de fundo).
  grid: I(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" /></>),
  video: I(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m10 9 5 3-5 3z" fill="currentColor" /></>),
  link: I(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  // Congelar quadro: o floco de neve.
  freeze: I(<><path d="M12 2v20M4.2 6.5l15.6 9M4.2 17.5l15.6-9" /><path d="m9.5 3.5 2.5 2 2.5-2M9.5 20.5l2.5-2 2.5 2M3.6 9.6l3.2-.5-1-3.1M20.4 14.4l-3.2.5 1 3.1M3.6 14.4l3.2.5-1 3.1M20.4 9.6l-3.2-.5 1-3.1" /></>),
  // Atalhos: o teclado.
  keyboard: I(<><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6 10h0M9.5 10h0M13 10h0M16.5 10h0M6 13.5h0M18 13.5h0M9 14.5h6" strokeWidth="2.2" /></>),
  // Zoom da linha do tempo: a lupa.
  /** Ver tudo: o projeto inteiro entre as duas bordas. */
  fitAll: I(<><path d="M4 5v14M20 5v14" /><path d="M8 12h8" /><path d="m10.5 9.5-2.5 2.5 2.5 2.5M13.5 9.5l2.5 2.5-2.5 2.5" /></>),
  /** Faixas baixas: mais linhas na mesma altura. */
  rows: I(<path d="M4 6h16M4 10h16M4 14h16M4 18h16" />),
  /** Linha do tempo alta: a área de baixo cresce para cima. */
  map: I(<><rect x="3.5" y="14" width="17" height="6" rx="1.5" /><rect x="8" y="14" width="6" height="6" rx="1" /><path d="M4 5h16M4 9h10" /></>),
  tall: I(<><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M3.5 10h17" /><path d="m9.5 16.5 2.5-2.5 2.5 2.5" /></>),
  /** Repetir o trecho (ou o vídeo) ao tocar. */
  loop: I(<><path d="M17 3.5 20.5 7 17 10.5" /><path d="M3.5 11.5V10a3 3 0 0 1 3-3h14" /><path d="M7 20.5 3.5 17 7 13.5" /><path d="M20.5 12.5V14a3 3 0 0 1-3 3h-14" /></>),
  zoom: I(<><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5.5 5.5" /></>),
  copy: I(<><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>),
  paste: I(<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 10h6M9 14h4" /></>),
  // Chat: "é a sua vez" (seta para o cartão) e editar um item do resumo (lápis).
  next: I(<path d="M5 12h13M13 6l6 6-6 6" />),
  glass: I(<><rect x="3" y="6" width="18" height="12" rx="6" /><path d="M7 9.5h5M15.5 14.5h1" /></>),
  person: I(<><circle cx="12" cy="7" r="3.5" /><path d="M5.5 20.5 7.5 13h9l2 7.5" /></>),
  phone: I(<><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></>),
  /** A setinha de um botão que abre um menu. */
  down: (
    <svg className="tl-down" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  ),
  star: I(<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />),
  pencil: I(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>, 14),
};
