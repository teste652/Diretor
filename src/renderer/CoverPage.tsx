// Tela Título e thumb: o tema vira títulos, o título vira ideias de thumb, e a thumb fica em camadas que a pessoa arrasta
// e ajusta. A ordem é a do trabalho: primeiro o título, depois a imagem dele, e só então o vídeo.

import { type PointerEvent as RPointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { COVER_H, COVER_W, TIME_BOX, TITLE_GOOD, TITLE_MAX, type Cover, type CoverImage, type CoverLayer, type CoverPerson, type CoverText, coverNotes, youtubeId } from '../core/cover';
import { fontWeight } from '../core/fonts';
import { coverImage, coverImages, drawCover, layerAt, layerBox } from './coverDraw';
import { answeredByText } from '../shared/aiModels';
import { AskModel } from './AskModel';
import { type CoverJob, setCover, studio } from './coverStudio';
import { fontsReady } from './fonts';
import { useSession } from './store';
import { FontPicker } from './TextTemplates';
import { ColorField, Icon, showToast, TextField } from './ui';
import { mediaUrl } from './video';
import './cover.css';

const JOB_TEXT: Record<CoverJob, string> = {
  titulos: 'Pensando em títulos…',
  ideias: 'Pensando em ideias de thumb…',
  cena: 'O Codex está criando o cenário…',
  pessoa: 'O Codex está criando a pessoa…',
  recorte: 'Recortando a pessoa…',
};

const useStudio = () => useSyncExternalStore(studio.subscribe, studio.get);

/** Segundos desde que o trabalho começou: uma imagem leva perto de um minuto, e sem isso parece travado. */
function JobLine() {
  const { job } = useStudio();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!job) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [job]);
  if (!job) return null;
  return (
    <div className="cv-job" role="status" data-testid="cover-job">
      <span className="cv-spin" aria-hidden="true" />
      <span>
        {JOB_TEXT[job.what]} <small>{Math.floor((Date.now() - job.since) / 1000)} s</small>
      </span>
      {job.what !== 'recorte' && (
        <button className="btn small" onClick={() => studio.stop()} data-testid="cover-stop">
          Parar
        </button>
      )}
    </div>
  );
}

function ErrorLine() {
  const { error } = useStudio();
  if (!error) return null;
  const name = error.kind === 'codex' ? 'Codex' : 'Claude';
  const fix = error.missing ? (['install', `Instalar o ${name}`] as const) : error.fix === 'update_codex' ? (['update', 'Atualizar o Codex'] as const) : error.fix === 'git' ? (['git', 'Instalar o Git'] as const) : error.login ? (['login', 'Entrar na conta'] as const) : null;
  return (
    <div className="cv-error" role="alert" data-testid="cover-error">
      <p>{error.message}</p>
      <div className="row">
        {fix && (
          <button
            className="btn small primary"
            onClick={() =>
              void window.diretor?.aiTerminal(error.kind, fix[0]).then((r) => (r.error ? showToast(r.error, true) : showToast('Siga a janela que abriu e depois tente de novo aqui.', false, { ms: 6000 })))
            }
            data-testid="cover-fix"
          >
            {fix[1]}
          </button>
        )}
        <button className="btn small" onClick={studio.clearError}>
          Fechar
        </button>
      </div>
    </div>
  );
}

/** O que a IA trouxe chega abaixo do que se vê: a lista rola até lá. */
const reveal = (step: string) => (ok: boolean) => ok && requestAnimationFrame(() => document.querySelector(`[data-testid=${step}]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));

export function CoverPage() {
  const s = useSession();
  const c: Cover = s.project.cover ?? {};
  useEffect(() => void studio.check(), []);
  return (
    <div className="cover-page">
      <section className="panel cv-steps">
        <div className="scroll">
          <h2>Título e thumb</h2>
          <p className="hint cv-why">Faça antes de gravar. É por eles que a pessoa decide clicar, e o vídeo é feito para cumprir o que os dois prometem.</p>
          <TitleSteps c={c} />
          <ThumbSteps c={c} />
        </div>
      </section>
      <ThumbStudio key={s.loads} c={c} hasVideo={s.project.clips.length > 0} />
    </div>
  );
}

/** Qual modelo escreveu o que acabou de chegar. */
function Answered({ what }: { what: CoverJob }) {
  const { answered } = useStudio();
  const { loads } = useSession();
  if (answered?.what !== what || answered.loads !== loads) return null;
  return (
    <p className="hint" data-testid="cover-by">
      Sugestões do {answeredByText(answered.by)}
    </p>
  );
}

// ---------- 1 e 2: tema e título ----------
function TitleSteps({ c }: { c: Cover }) {
  const { job, writer, cli } = useStudio();
  const title = c.title ?? '';
  const titles = c.titles ?? [];
  return (
    <>
      <div className="cv-step">
        <h3>
          <b>1</b> Sobre o que é o vídeo?
        </h3>
        <TextField multiline value={c.theme ?? ''} placeholder="Ex.: vou comprar todos os salgados de uma padaria e ver quanto custa" onCommit={(v) => setCover({ theme: v }, 'Tema do vídeo')} testId="cover-theme" />
        <div className="row cv-ask">
          <button className="btn primary" disabled={!c.theme || !!job} onClick={() => void studio.suggestTitles().then(reveal('cover-step-title'))} data-testid="cover-titles">
            {Icon.spark} {titles.length ? 'Mais 5 títulos' : 'Sugerir 5 títulos'}
          </button>
          {cli?.claude && cli.codex && (
            <select className="input cv-writer" value={writer} title="Quem escreve os títulos e as ideias. As imagens são sempre do Codex." aria-label="Quem escreve" onChange={(e) => studio.setWriter(e.target.value as 'claude' | 'codex')} data-testid="cover-writer">
              <option value="claude">com o Claude</option>
              <option value="codex">com o Codex</option>
            </select>
          )}
        </div>
        {(cli?.claude || cli?.codex) && <AskModel screen="capa" disabled={!!job} />}
      </div>
      <div className="cv-step" data-testid="cover-step-title">
        <h3>
          <b>2</b> Título
        </h3>
        {titles.length > 0 && (
          <Answered what="titulos" />
        )}
        {titles.length > 0 && (
          <div className="cv-titles" role="radiogroup" aria-label="Títulos sugeridos">
            {titles.map((t, i) => (
              <button key={`${i}${t.text}`} role="radio" aria-checked={title === t.text} className={`cv-title ${title === t.text ? 'on' : ''}`} onClick={() => setCover({ title: t.text }, 'Título do vídeo')} data-testid={`cover-title-${i}`}>
                <strong>{t.text}</strong>
                {(t.base || t.hook) && (
                  <span>
                    {t.base && (
                      <>
                        <i>Base:</i> {t.base}
                      </>
                    )}
                    {t.base && t.hook && <br />}
                    {t.hook && (
                      <>
                        <i>Curiosidade:</i> {t.hook}
                      </>
                    )}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        <div className="row">
          <TextField value={title} placeholder="Escolha um acima ou escreva o seu" onCommit={(v) => setCover({ title: v.slice(0, TITLE_MAX) }, 'Título do vídeo')} testId="cover-title" />
          <button
            className="btn icon"
            disabled={!title}
            title="Copiar o título"
            aria-label="Copiar o título"
            onClick={() => void navigator.clipboard.writeText(title).then(() => showToast('Título copiado.'), () => showToast('Não consegui copiar.', true))}
          >
            {Icon.copy}
          </button>
        </div>
        {title && (
          <p className={`hint ${title.length > TITLE_GOOD ? 'cv-warn' : ''}`}>
            {title.length} letras{title.length > TITLE_GOOD ? `: acima de ${TITLE_GOOD}, pode aparecer cortado` : ''}
          </p>
        )}
      </div>
    </>
  );
}

// ---------- 3: as ideias ----------
const PEOPLE: { id: CoverPerson; label: string; hint: string }[] = [
  { id: 'foto', label: 'Foto minha', hint: 'Você escolhe uma foto e o Diretor recorta. A melhor escolha se você aparece no vídeo.' },
  { id: 'ia', label: 'Pessoa da IA', hint: 'O Codex cria uma pessoa que não existe.' },
  { id: 'sem', label: 'Ninguém', hint: 'Só o cenário e os objetos.' },
];

function Reference({ c }: { c: Cover }) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const fromLink = async (v: string) => {
    if (!youtubeId(v) || busy) return;
    setBusy(true);
    if (await studio.referenceFromLink(v)) setLink('');
    setBusy(false);
  };
  if (c.reference)
    return (
      <div className="cv-ref">
        <img src={mediaUrl(c.reference)} alt="Thumb de referência" />
        <span className="hint">A IA aproveita o jeito desta thumb, sem copiar.</span>
        <button className="btn small" onClick={() => setCover({ reference: null }, 'Tirar a referência')} data-testid="cover-ref-clear">
          Tirar
        </button>
      </div>
    );
  return (
    <div className="row">
      <input
        className="input"
        value={link}
        disabled={busy}
        placeholder="Link de um vídeo do YouTube que deu certo"
        onChange={(e) => {
          setLink(e.target.value);
          void fromLink(e.target.value);
        }}
        aria-label="Link da thumb de referência"
        data-testid="cover-ref-link"
      />
      <button className="btn" title="Uma imagem do computador" onClick={() => void window.diretor?.coverPick('Escolher a thumb de referência').then((p) => p && setCover({ reference: p }, 'Thumb de referência'))}>
        {Icon.image} Imagem
      </button>
    </div>
  );
}

function ThumbSteps({ c }: { c: Cover }) {
  const { job } = useStudio();
  const person = c.person ?? 'ia';
  const ideas = c.ideas ?? [];
  return (
    <div className="cv-step">
      <h3>
        <b>3</b> Thumb
      </h3>
      <label className="cv-label">Quem aparece?</label>
      <div className="seg" role="radiogroup" aria-label="Quem aparece na thumb">
        {PEOPLE.map((p) => (
          <button key={p.id} role="radio" aria-checked={person === p.id} className={person === p.id ? 'on' : ''} title={p.hint} onClick={() => person !== p.id && setCover({ person: p.id }, 'Quem aparece na thumb')} data-testid={`cover-person-${p.id}`}>
            {p.label}
          </button>
        ))}
      </div>
      <label className="cv-label">Inspirar numa thumb que deu certo (opcional)</label>
      <Reference c={c} />
      <button className="btn primary cv-wide" disabled={!c.title || !!job} title={c.title ? undefined : 'Escolha o título antes: a thumb é a imagem dele.'} onClick={() => void studio.suggestIdeas().then(reveal('cover-ideas'))} data-testid="cover-ideas">
        {Icon.spark} {ideas.length ? 'Outras 3 ideias' : 'Sugerir 3 ideias de thumb'}
      </button>
      {!c.title && <p className="hint">Escolha o título antes: a thumb é a imagem dele.</p>}
      {ideas.length > 0 && <Answered what="ideias" />}
      {ideas.map((i, n) => (
        <div key={`${n}${i.name}`} className={`cv-idea ${c.pick === n ? 'on' : ''}`} data-testid={`cover-idea-${n}`}>
          <div className="cv-idea-head">
            <strong>{i.name}</strong>
            <span className="cv-colors" aria-hidden="true">
              {i.colors.map((k) => (
                <i key={k} style={{ background: k }} />
              ))}
            </span>
          </div>
          {i.why && <p>{i.why}</p>}
          <p className="hint">{i.scene}</p>
          {i.person && (
            <p className="hint">
              <b>{person === 'foto' ? 'Foto ideal' : 'Pessoa'}:</b> {i.person.look}
            </p>
          )}
          {i.texts.length > 0 && (
            <p className="hint">
              <b>Texto:</b> {i.texts.map((t) => t.text).join(' · ')}
            </p>
          )}
          <button
            className={`btn small ${c.pick === n ? '' : 'primary'}`}
            disabled={!!job}
            title="Troca a thumb de agora por esta (Ctrl+Z volta)"
            onClick={() => void studio.build(n)}
            data-testid={`cover-build-${n}`}
          >
            {c.pick === n ? 'Criar de novo' : 'Criar esta thumb'}
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------- a thumb ----------
const SNAP = 14;
const LINES_X = [COVER_W / 4, COVER_W / 2, (COVER_W * 3) / 4];

const layerName = (l: CoverLayer): string => (l.kind === 'text' ? l.text.split('\n')[0].slice(0, 18) : l.role === 'scene' ? 'Cenário' : l.role === 'person' ? 'Pessoa' : 'Imagem');

function ThumbStudio({ c, hasVideo }: { c: Cover; hasVideo: boolean }) {
  const { job } = useStudio();
  useSyncExternalStore(coverImages.subscribe, coverImages.version);
  const [sel, setSel] = useState<string | null>(null);
  const [grid, setGrid] = useState(false);
  /** A camada enquanto é arrastada ou ajustada: só vai para o projeto (e para o Ctrl+Z) ao soltar. */
  const [live, setLive] = useState<CoverLayer | null>(null);
  const [fonts, setFonts] = useState(false);
  useEffect(() => void fontsReady().then(() => setFonts(true)), []);
  const saved = c.layers ?? [];
  const layers = live ? saved.map((l) => (l.id === live.id ? live : l)) : saved;
  const cur = layers.find((l) => l.id === sel) ?? null;
  const canvas = useRef<HTMLCanvasElement>(null);
  const phone = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const g = canvas.current?.getContext('2d');
    if (!g) return;
    drawCover(g, c.bg, layers);
    const p = phone.current?.getContext('2d');
    if (!p) return;
    p.imageSmoothingQuality = 'high';
    p.drawImage(canvas.current!, 0, 0, p.canvas.width, p.canvas.height);
  });
  void fonts;

  const commit = (next: CoverLayer[], label: string) => {
    setLive(null);
    setCover({ layers: next }, label);
  };
  const change = (l: CoverLayer, label: string) => commit(saved.map((x) => (x.id === l.id ? l : x)), label);
  const remove = (id: string) => {
    setSel(null);
    commit(saved.filter((l) => l.id !== id), 'Tirar da thumb');
  };
  const move = (id: string, dir: 1 | -1) => {
    const i = saved.findIndex((l) => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= saved.length) return;
    const next = [...saved];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next, dir > 0 ? 'Trazer para a frente' : 'Levar para trás');
  };
  const addText = () => {
    const l: CoverText = { id: `txt${Date.now().toString(36)}`, kind: 'text', text: 'TEXTO', font: 'Montserrat', weight: 900, size: 200, color: '#ffffff', stroke: 17, strokeColor: '#000000', x: 960, y: 180, rot: 0 };
    setSel(l.id);
    commit([...saved, l], 'Texto na thumb');
  };

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * COVER_W, y: ((e.clientY - r.top) / r.height) * COVER_H };
  };
  /** Segue o mouse até soltar; `step` devolve a camada para cada posição. */
  const drag = (e: RPointerEvent, step: (p: { x: number; y: number }) => CoverLayer, label: string) => {
    e.preventDefault();
    const el = box.current!;
    el.setPointerCapture(e.pointerId);
    let last: CoverLayer | null = null;
    const onMove = (ev: PointerEvent) => setLive((last = step(at(ev))));
    const end = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (last) change(last, label);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const onDown = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    box.current?.focus();
    const p = at(e);
    const hit = layerAt(saved, p.x, p.y);
    setSel(hit?.id ?? null);
    // O cenário só anda depois de escolhido: um clique no fundo não tira a imagem do lugar.
    if (!hit || (hit.kind === 'image' && hit.role === 'scene' && sel !== hit.id)) return;
    drag(
      e,
      (q) => {
        let x = hit.x + q.x - p.x;
        const y = hit.y + q.y - p.y;
        const line = LINES_X.find((v) => Math.abs(v - x) < SNAP);
        if (line !== undefined) x = line;
        return { ...hit, x: Math.round(x), y: Math.round(Math.abs(y - COVER_H / 2) < SNAP ? COVER_H / 2 : y) };
      },
      'Mover na thumb',
    );
  };
  const onCorner = (e: RPointerEvent, l: CoverLayer) => {
    e.stopPropagation();
    const from = Math.max(20, Math.hypot(at(e).x - l.x, at(e).y - l.y));
    drag(e, (q) => scaled(l, Math.hypot(q.x - l.x, q.y - l.y) / from), 'Tamanho na thumb');
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return setSel(null);
    if (!cur || (e.target as HTMLElement) !== box.current) return;
    if (e.key === 'Delete' || e.key === 'Backspace') return e.preventDefault(), remove(cur.id);
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (!d) return;
    e.preventDefault();
    const k = e.shiftKey ? 40 : 6;
    change({ ...cur, x: cur.x + d[0] * k, y: cur.y + d[1] * k }, 'Mover na thumb');
  };

  const notes = coverNotes({ ...c, layers });
  const idea = c.pick !== undefined ? c.ideas?.[c.pick] : undefined;
  const size = cur && layerBox(cur);
  const gone = layers.filter((l): l is CoverImage => l.kind === 'image' && coverImage(l.path).failed);
  return (
    <section className="panel cv-studio">
      <div className="scroll">
        <JobLine />
        <ErrorLine />
        <div className="cv-bar">
          <button className="btn small" onClick={addText} data-testid="cover-add-text">
            {Icon.text} Texto
          </button>
          <button className="btn small" onClick={() => void studio.bring('extra')} disabled={!!job}>
            {Icon.image} Imagem
          </button>
          <button className="btn small" onClick={() => void studio.fromVideo()} disabled={!hasVideo || !!job} title={hasVideo ? 'O quadro onde a agulha está vira o cenário da thumb' : 'Vale quando o projeto já tem vídeo na linha do tempo'} data-testid="cover-from-video">
            {Icon.snapshot} Quadro do vídeo
          </button>
          <button className={`btn small ${grid ? 'on' : ''}`} aria-pressed={grid} onClick={() => setGrid(!grid)} title="Mostra a grade 3x3: um elemento grande em cada terço" data-testid="cover-grid">
            Grade
          </button>
          <span className="spacer" />
          <button className="btn primary" disabled={!layers.length || !!job} onClick={() => void studio.save()} data-testid="cover-save">
            {Icon.export} Salvar thumb
          </button>
        </div>
        <div className="cv-canvas" ref={box} tabIndex={0} aria-label="Thumb" onPointerDown={onDown} onKeyDown={onKey} data-testid="cover-canvas">
          <canvas ref={canvas} width={COVER_W} height={COVER_H} />
          {!layers.length && (
            <div className="cv-empty">
              <strong>A thumb aparece aqui</strong>
              <span>Escolha o título e peça 3 ideias, ou monte a sua com Texto e Imagem.</span>
            </div>
          )}
          {grid && <div className="cv-grid" aria-hidden="true" />}
          {grid && (
            <div className="cv-time" style={{ left: pct(TIME_BOX.x, COVER_W), top: pct(TIME_BOX.y, COVER_H), width: pct(TIME_BOX.w, COVER_W), height: pct(TIME_BOX.h, COVER_H) }}>
              duração
            </div>
          )}
          {cur && size && !cur.hidden && (
            <div className="cv-sel" style={{ left: pct(cur.x - size.w / 2, COVER_W), top: pct(cur.y - size.h / 2, COVER_H), width: pct(size.w, COVER_W), height: pct(size.h, COVER_H), transform: `rotate(${cur.rot}deg)` }}>
              {['tl', 'tr', 'bl', 'br'].map((k) => (
                <i key={k} className={k} onPointerDown={(e) => onCorner(e, cur)} data-testid={`cover-corner-${k}`} />
              ))}
            </div>
          )}
        </div>
        {gone.map((l) => (
          <p key={l.id} className="hint cv-warn">
            Não encontrei a imagem “{layerName(l)}” no computador: {l.path}
          </p>
        ))}
        <div className="cv-under">
          <div className="cv-edit">
            <div className="cv-chips" role="group" aria-label="Camadas da thumb">
              {[...layers].reverse().map((l) => (
                <button key={l.id} className={`cv-chip ${sel === l.id ? 'on' : ''} ${l.hidden ? 'off' : ''}`} onClick={() => setSel(sel === l.id ? null : l.id)} data-testid={`cover-layer-${l.id}`}>
                  {l.kind === 'text' ? Icon.text : Icon.image} {layerName(l)}
                </button>
              ))}
            </div>
            {idea && (
              <>
                <Piece role="scene" label="Cenário" has={layers.some((l) => l.id === 'cena')} />
                {idea.person && <Piece role="person" label="Pessoa" has={layers.some((l) => l.id === 'pessoa')} />}
              </>
            )}
            {cur ? (
              <LayerProps l={cur} live={setLive} change={change} remove={() => remove(cur.id)} move={(d) => move(cur.id, d)} />
            ) : (
              layers.length > 0 && <p className="hint">Clique numa parte da thumb para mover ou ajustar.</p>
            )}
          </div>
          <div className="cv-side">
            <div className="cv-phone" title="Do tamanho que aparece no celular">
              <div className="cv-phone-img">
                <canvas ref={phone} width={504} height={284} />
                <span>10:24</span>
              </div>
              <strong>{c.title || 'O título aparece aqui'}</strong>
              <small>No celular fica deste tamanho</small>
            </div>
            <ul className="cv-notes" data-testid="cover-notes">
              {notes.map((n) => (
                <li key={n.text} className={n.ok ? 'ok' : 'warn'}>
                  {n.ok ? '✓' : '!'} {n.text}
                </li>
              ))}
            </ul>
            {!!idea?.opening.length && (
              <div className="cv-opening" data-testid="cover-opening">
                <strong>Mostre nos primeiros segundos do vídeo</strong>
                <ul>
                  {idea.opening.map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/** A camada `k` vezes maior, com o meio no lugar. */
function scaled(l: CoverLayer, k: number): CoverLayer {
  if (l.kind === 'image') return { ...l, w: Math.min(COVER_W * 4, Math.max(40, Math.round(l.w * k))) };
  const size = Math.min(700, Math.max(20, Math.round(l.size * k)));
  return { ...l, size, stroke: Math.min(60, Math.round((l.stroke * size) / l.size)) };
}

/** Uma imagem da ideia: criar com o Codex, trazer do computador ou levar o pedido para o ChatGPT. */
function Piece({ role, label, has }: { role: 'scene' | 'person'; label: string; has: boolean }) {
  const { job, cli } = useStudio();
  return (
    <div className="cv-piece" data-testid={`cover-piece-${role}`}>
      <span>{label}</span>
      <button className="btn small" disabled={!!job || !cli?.codex} title={cli?.codex ? 'Usa um pouco do limite do seu plano do ChatGPT' : 'Precisa do Codex instalado e de um plano pago do ChatGPT'} onClick={() => void (role === 'scene' ? studio.makeScene() : studio.makePerson())} data-testid={`cover-make-${role}`}>
        {Icon.spark} {has ? 'Criar outra' : 'Criar'}
      </button>
      <button className="btn small" disabled={!!job} title={role === 'person' ? 'Uma foto do computador: o Diretor recorta a pessoa' : 'Uma imagem do computador'} onClick={() => void studio.bring(role)}>
        {role === 'person' ? 'Trazer foto' : 'Trazer'}
      </button>
      <button className="btn small ghost" title="Para criar no site do ChatGPT e trazer depois" onClick={() => studio.copyPrompt(role)}>
        Copiar pedido
      </button>
    </div>
  );
}

function Slide(props: { label: string; value: number; min: number; max: number; unit?: string; onLive: (v: number) => void; onDone: (v: number) => void; testId?: string }) {
  const [v, setV] = useState<number | null>(null);
  const shown = v ?? props.value;
  const done = () => {
    if (v !== null && v !== props.value) props.onDone(v);
    setV(null);
  };
  return (
    <label className="cv-slide">
      <span>{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        value={shown}
        onChange={(e) => {
          const n = Number(e.target.value);
          setV(n);
          props.onLive(n);
        }}
        onPointerUp={done}
        onKeyUp={done}
        onBlur={done}
        data-testid={props.testId}
      />
      <em>
        {Math.round(shown)}
        {props.unit}
      </em>
    </label>
  );
}

function LayerProps({ l, live, change, remove, move }: { l: CoverLayer; live: (l: CoverLayer) => void; change: (l: CoverLayer, label: string) => void; remove: () => void; move: (d: 1 | -1) => void }) {
  const slide = <K extends string>(label: string, key: K, min: number, max: number, unit = '', testId?: string): ReactNode => (
    <Slide label={label} value={(l as unknown as Record<K, number>)[key]} min={min} max={max} unit={unit} testId={testId} onLive={(v) => live({ ...l, [key]: v } as CoverLayer)} onDone={(v) => change({ ...l, [key]: v } as CoverLayer, `${label} na thumb`)} />
  );
  return (
    <div className="cv-props" key={l.id} data-testid="cover-props">
      {l.kind === 'text' ? (
        <>
          <TextField multiline value={l.text} onCommit={(v) => v.trim() && change({ ...l, text: v }, 'Texto da thumb')} testId="cover-text" />
          <div className="row">
            <FontPicker value={l.font} onPick={(font) => change({ ...l, font, weight: fontWeight(font, l.weight) }, 'Fonte da thumb')} />
            <ColorField title="Cor da letra" value={l.color} onCommit={(color) => change({ ...l, color }, 'Cor do texto')} />
            <ColorField title="Cor do contorno" value={l.strokeColor} onCommit={(strokeColor) => change({ ...l, strokeColor }, 'Cor do contorno')} />
          </div>
          <Slide label="Tamanho" value={l.size} min={60} max={500} onLive={(v) => live(scaled(l, v / l.size))} onDone={(v) => change(scaled(l, v / l.size), 'Tamanho do texto')} testId="cover-size" />
          {slide('Contorno', 'stroke', 0, 60)}
          {slide('Giro', 'rot', -45, 45, '°')}
        </>
      ) : (
        <>
          <Slide label="Tamanho" value={Math.round((l.w / COVER_W) * 100)} min={5} max={250} unit="%" onLive={(v) => live({ ...l, w: (v / 100) * COVER_W })} onDone={(v) => change({ ...l, w: (v / 100) * COVER_W }, 'Tamanho da imagem')} testId="cover-size" />
          {slide('Cores', 'sat', 0, 200, '%')}
          {slide('Luz', 'light', 40, 180, '%')}
          {l.role !== 'scene' && (
            <>
              {slide('Sombra', 'shadow', 0, 100)}
              <div className="row">
                {slide('Contorno', 'outline', 0, 40)}
                {l.outline > 0 && <ColorField title="Cor do contorno" value={l.outlineColor} onCommit={(outlineColor) => change({ ...l, outlineColor }, 'Cor do contorno')} />}
              </div>
              {slide('Giro', 'rot', -45, 45, '°')}
            </>
          )}
        </>
      )}
      <div className="row wrap">
        {l.kind === 'image' && (
          <button className="btn small" onClick={() => change({ ...l, flip: !l.flip }, 'Espelhar')}>
            Espelhar
          </button>
        )}
        <button className="btn small" onClick={() => move(1)}>
          Para a frente
        </button>
        <button className="btn small" onClick={() => move(-1)}>
          Para trás
        </button>
        <button className="btn small" onClick={() => change({ ...l, hidden: !l.hidden }, l.hidden ? 'Mostrar na thumb' : 'Esconder na thumb')}>
          {l.hidden ? 'Mostrar' : 'Esconder'}
        </button>
        <button className="btn small danger" onClick={remove} data-testid="cover-remove">
          {Icon.trash} Tirar
        </button>
      </div>
    </div>
  );
}
