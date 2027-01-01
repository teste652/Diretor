// Tela Título e thumb: o tema vira títulos, o título vira ideias de thumb, e a thumb fica em camadas que a pessoa arrasta
// e ajusta. A ordem é a do trabalho: primeiro o título, depois a imagem dele, e só então o vídeo.

import { type PointerEvent as RPointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { COVER_H, COVER_W, coverTall, type CoverSize, PROFILE_CROP, sizeOf, TIME_BOX, TITLE_GOOD, TITLE_MAX, type Cover, type CoverImage, type CoverLayer, type CoverPerson, type CoverText, coverNotes, youtubeId } from '../core/cover';
import { fontWeight } from '../core/fonts';
import { coverImage, coverImages, drawCover, layerAt, layerBox } from './coverDraw';
import { answeredByText } from '../shared/aiModels';
import { AskModel } from './AskModel';
import { type CoverJob, setCover, studio } from './coverStudio';
import { titlesAt } from '../core/coverPicks';
import { CoverPicks } from './CoverPicks';
import { ErrorLine, JobLine, useStudio } from './CoverStatus';
import { fontsReady } from './fonts';
import { useSession } from './store';
import { FontPicker } from './TextTemplates';
import { ColorField, Icon, showToast, TextField } from './ui';
import { mediaUrl } from './video';
import './cover.css';

/** O que a IA trouxe chega abaixo do que se vê: a lista rola até lá. */
const reveal = (step: string) => (ok: boolean) => ok && requestAnimationFrame(() => document.querySelector(`[data-testid=${step}]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));

export function CoverPage() {
  const s = useSession();
  const c: Cover = s.project.cover ?? {};
  const tall = coverTall(c, s.project.settings);
  useEffect(() => void studio.check(), []);
  const scratch = (
    <>
      <TitleSteps c={c} />
      <ThumbSteps c={c} tall={tall} />
    </>
  );
  return (
    <div className="cover-page">
      <section className="panel cv-steps">
        <div className="scroll">
          <h2>{tall ? 'Título e capa' : 'Título e thumb'}</h2>
          <div className="seg cv-turn" role="radiogroup" aria-label="Formato da capa">
            <button role="radio" aria-checked={tall} className={tall ? 'on' : ''} title="Capa de Reels, TikTok e Shorts (1080×1920)" onClick={() => studio.turn(true)} data-testid="cover-tall">
              Em pé
            </button>
            <button role="radio" aria-checked={!tall} className={tall ? '' : 'on'} title="Thumb do YouTube (1920×1080)" onClick={() => studio.turn(false)} data-testid="cover-wide">
              Deitada
            </button>
          </div>
          {tall ? (
            <>
              <CoverPicks />
              <details className="cv-scratch">
                <summary data-testid="cover-scratch">Criar do zero com a IA</summary>
                <p className="hint">Para quando o vídeo não tem uma imagem boa, ou ainda nem foi gravado.</p>
                {scratch}
              </details>
            </>
          ) : (
            <>
              <p className="hint cv-why">Faça antes de gravar. É por eles que a pessoa decide clicar, e o vídeo é feito para cumprir o que os dois prometem.</p>
              {scratch}
            </>
          )}
        </div>
      </section>
      <ThumbStudio key={s.loads} c={c} tall={tall} hasVideo={s.project.clips.length > 0} />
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

function ThumbSteps({ c, tall }: { c: Cover; tall: boolean }) {
  const { job } = useStudio();
  const person = c.person ?? 'ia';
  const ideas = c.ideas ?? [];
  return (
    <div className="cv-step">
      <h3>
        <b>3</b> {tall ? 'Capa' : 'Thumb'}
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
        {Icon.spark} {ideas.length ? 'Outras 3 ideias' : `Sugerir 3 ideias de ${tall ? 'capa' : 'thumb'}`}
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
            {c.pick === n ? 'Criar de novo' : `Criar esta ${tall ? 'capa' : 'thumb'}`}
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------- a thumb ----------
const SNAP = 14;

const layerName = (l: CoverLayer): string => (l.kind === 'text' ? l.text.split('\n')[0].slice(0, 18) : l.role === 'scene' ? 'Cenário' : l.role === 'person' ? 'Pessoa' : 'Imagem');

function ThumbStudio({ c, tall, hasVideo }: { c: Cover; tall: boolean; hasVideo: boolean }) {
  const size = sizeOf(tall);
  const { w: W, h: H } = size;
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
    drawCover(g, c.bg, layers, size);
    const p = phone.current?.getContext('2d');
    if (!p) return;
    p.imageSmoothingQuality = 'high';
    // Em pé, o que aparece no perfil: o meio da capa, em 3:4.
    if (tall) p.drawImage(canvas.current!, 0, PROFILE_CROP.y, W, PROFILE_CROP.h, 0, 0, p.canvas.width, p.canvas.height);
    else p.drawImage(canvas.current!, 0, 0, p.canvas.width, p.canvas.height);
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
    const l: CoverText = { id: `txt${Date.now().toString(36)}`, kind: 'text', text: 'TEXTO', font: 'Montserrat', weight: 900, size: 200, color: '#ffffff', stroke: tall ? 14 : 17, strokeColor: '#000000', x: W / 2, y: tall ? 1440 : 180, rot: 0, ...(tall ? { band: 55 } : {}) };
    setSel(l.id);
    commit([...saved, l], tall ? 'Texto na capa' : 'Texto na thumb');
  };

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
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
        const line = [W / 4, W / 2, (W * 3) / 4].find((v) => Math.abs(v - x) < SNAP);
        if (line !== undefined) x = line;
        return { ...hit, x: Math.round(x), y: Math.round(Math.abs(y - H / 2) < SNAP ? H / 2 : y) };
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

  const notes = coverNotes({ ...c, layers }, tall);
  const idea = c.pick !== undefined ? c.ideas?.[c.pick] : undefined;
  const box2 = cur && layerBox(cur);
  const word = tall ? 'capa' : 'thumb';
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
          <button className="btn small" onClick={() => void studio.fromVideo()} disabled={!hasVideo || !!job} title={hasVideo ? 'O quadro onde a agulha está vira o fundo da capa' : 'Vale quando o projeto já tem vídeo na linha do tempo'} data-testid="cover-from-video">
            {Icon.snapshot} Quadro do vídeo
          </button>
          <button
            className={`btn small ${grid ? 'on' : ''}`}
            aria-pressed={grid}
            onClick={() => setGrid(!grid)}
            title={tall ? 'O perfil do Instagram corta a capa em 3:4: mostra o que some lá' : 'Mostra a grade 3x3: um elemento grande em cada terço'}
            data-testid="cover-grid"
          >
            {tall ? 'Corte do perfil' : 'Grade'}
          </button>
          <span className="spacer" />
          <button className="btn primary" disabled={!layers.length || !!job} onClick={() => void studio.save()} data-testid="cover-save">
            {Icon.export} {tall ? 'Baixar capa' : 'Salvar thumb'}
          </button>
        </div>
        <div className={`cv-body ${tall ? 'tall' : ''}`}>
        <div className={`cv-canvas ${tall ? 'tall' : ''}`} ref={box} tabIndex={0} aria-label={tall ? 'Capa' : 'Thumb'} onPointerDown={onDown} onKeyDown={onKey} data-testid="cover-canvas">
          <canvas ref={canvas} width={W} height={H} />
          {!layers.length && (
            <div className="cv-empty">
              <strong>A {word} aparece aqui</strong>
              <span>{tall ? 'Escolha um momento do vídeo ao lado, ou monte a sua com Texto e Imagem.' : 'Escolha o título e peça 3 ideias, ou monte a sua com Texto e Imagem.'}</span>
            </div>
          )}
          {grid && !tall && <div className="cv-grid" aria-hidden="true" />}
          {grid && tall && (
            <>
              <div className="cv-cut" style={{ top: 0, height: pct(PROFILE_CROP.y, H) }}>
                some no perfil
              </div>
              <div className="cv-cut" style={{ bottom: 0, height: pct(H - PROFILE_CROP.y - PROFILE_CROP.h, H) }}>
                some no perfil
              </div>
            </>
          )}
          {grid && !tall && (
            <div className="cv-time" style={{ left: pct(TIME_BOX.x, COVER_W), top: pct(TIME_BOX.y, COVER_H), width: pct(TIME_BOX.w, COVER_W), height: pct(TIME_BOX.h, COVER_H) }}>
              duração
            </div>
          )}
          {cur && box2 && !cur.hidden && (
            <div className="cv-sel" style={{ left: pct(cur.x - box2.w / 2, W), top: pct(cur.y - box2.h / 2, H), width: pct(box2.w, W), height: pct(box2.h, H), transform: `rotate(${cur.rot}deg)` }}>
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
            <div className="cv-chips" role="group" aria-label={`Camadas da ${word}`}>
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
              <LayerProps key={cur.id} l={cur} W={W} live={setLive} change={change} remove={() => remove(cur.id)} move={(d) => move(cur.id, d)} />
            ) : (
              layers.length > 0 && <p className="hint">Clique numa parte da {word} para mover ou ajustar.</p>
            )}
          </div>
          <div className="cv-side">
            {tall ? (
              <div className="cv-profile" title="No perfil do Instagram a capa aparece deste jeito, entre as outras">
                <div>
                  <i />
                  <canvas ref={phone} width={264} height={352} />
                  <i />
                </div>
                <small>No perfil fica deste tamanho</small>
              </div>
            ) : (
              <div className="cv-phone" title="Do tamanho que aparece no celular">
                <div className="cv-phone-img">
                  <canvas ref={phone} width={504} height={284} />
                  <span>10:24</span>
                </div>
                <strong>{c.title || 'O título aparece aqui'}</strong>
                <small>No celular fica deste tamanho</small>
              </div>
            )}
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

/** Os textos do próprio vídeo que aparecem no quadro: dá para tirar um (ele briga com a frase) ou trazer a legenda de volta. */
function StillTexts({ l }: { l: CoverImage }) {
  const s = useSession();
  const { job } = useStudio();
  const [busy, setBusy] = useState(false);
  const still = l.still!;
  const texts = titlesAt(s.project, still.at);
  if (!texts.length) return null;
  const toggle = async (id: string) => {
    setBusy(true);
    await studio.still(still.at, still.hide.includes(id) ? still.hide.filter((h) => h !== id) : [...still.hide, id]);
    setBusy(false);
  };
  return (
    <div>
      <label className="cv-label">Textos do vídeo neste quadro</label>
      <div className="cv-chips">
        {texts.map((t) => {
          const on = !still.hide.includes(t.id);
          return (
            <button key={t.id} className={`cv-chip ${on ? 'on' : 'off'}`} aria-pressed={on} disabled={busy || !!job} title={on ? 'Clique para tirar da capa' : 'Clique para mostrar na capa'} onClick={() => void toggle(t.id)} data-testid={`cover-still-${t.id}`}>
              {t.text}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LayerProps({ l, W, live, change, remove, move }: { l: CoverLayer; W: number; live: (l: CoverLayer) => void; change: (l: CoverLayer, label: string) => void; remove: () => void; move: (d: 1 | -1) => void }) {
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
          <Slide label="Fundo" value={l.band ?? 0} min={0} max={100} onLive={(v) => live({ ...l, band: v })} onDone={(v) => change({ ...l, band: v }, 'Fundo escuro do texto')} testId="cover-band" />
          {slide('Giro', 'rot', -45, 45, '°')}
        </>
      ) : (
        <>
          {l.still && <StillTexts l={l} />}
          <Slide label="Tamanho" value={Math.round((l.w / W) * 100)} min={5} max={250} unit="%" onLive={(v) => live({ ...l, w: (v / 100) * W })} onDone={(v) => change({ ...l, w: (v / 100) * W }, 'Tamanho da imagem')} testId="cover-size" />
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
