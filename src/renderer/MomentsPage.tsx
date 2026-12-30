// Tela Melhores momentos: a pessoa cola o link de um vídeo longo do YouTube e a IA mostra os trechos que rendem um vídeo
// curto, com o motivo de cada um e de onde ele veio (gráfico, comentário com minuto, comentário ligado pela IA).

import { type KeyboardEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { clockText, humanSize } from '../core/download';
import { type ClipOrder, heatPeaks, inOrder, LENGTHS, type MomentClip, type MomentsReport, reasons } from '../core/moments';
import { answeredByText } from '../shared/aiModels';
import { AskModel } from './AskModel';
import { studio } from './coverStudio';
import { type DlItem, statusText, updateTool, useDownloads } from './downloads';
import { moments, type MomentStep, type StepState } from './momentsStudio';
import { useSession } from './store';
import { Icon, showToast } from './ui';
import './moments.css';

const useMoments = () => useSyncExternalStore(moments.subscribe, moments.get);
/** 1:05 ou 1:02:05 */
const at = (s: number) => clockText(s).replace(/^0:0?/, '');
const many = (n: number) => (n >= 1e6 ? `${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : n >= 1e4 ? `${Math.round(n / 1e3).toLocaleString('pt-BR')} mil` : n.toLocaleString('pt-BR'));
const lengthOf = (c: MomentClip) => {
  const s = Math.round(c.end - c.start);
  return s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`;
};

const STEPS: { id: MomentStep; label: string }[] = [
  { id: 'ler', label: 'Vídeo e gráfico' },
  { id: 'fala', label: 'Fala' },
  { id: 'comentarios', label: 'Comentários' },
  { id: 'escolher', label: 'Escolha dos trechos' },
  { id: 'prints', label: 'Prints e enquadramento' },
];

export function MomentsPage() {
  const s = useMoments();
  useEffect(() => {
    void moments.refresh();
    void studio.check();
  }, []);
  return (
    <div className="moments-page">
      <section className="panel mm-side">
        <div className="scroll">
          <h2>Melhores momentos</h2>
          <p className="hint">Cole um vídeo longo do YouTube e veja os trechos que rendem um vídeo curto.</p>
          <Ask />
          <Progress />
          <Recent />
        </div>
      </section>
      <section className="panel mm-main">
        <div className="scroll">{s.report ? <Report r={s.report} /> : <Empty />}</div>
      </section>
    </div>
  );
}

function Ask() {
  const s = useMoments();
  const { writer, cli } = useSyncExternalStore(studio.subscribe, studio.get);
  const [link, setLink] = useState('');
  const go = (v: string) => {
    if (v.trim()) void moments.analyze(v);
  };
  const key = (e: KeyboardEvent) => e.key === 'Enter' && go(link);
  const paste = async () => {
    const clip = ((await window.diretor?.readClipboardText()) ?? '').trim();
    if (clip) setLink(clip);
  };
  const same = !!s.report && (!link.trim() || link.trim() === s.url);
  return (
    <div className="mm-ask">
      <div className="row">
        <input className="input" value={link} disabled={!!s.busy} placeholder="Link do vídeo no YouTube" aria-label="Link do vídeo no YouTube" onChange={(e) => setLink(e.target.value)} onKeyDown={key} data-testid="moments-link" />
        <button className="btn" disabled={!!s.busy} onClick={() => void paste()}>
          Colar
        </button>
      </div>
      <label className="mm-label">Tamanho do vídeo curto</label>
      <select className="input" value={s.maxLength} disabled={!!s.busy} aria-label="Tamanho do vídeo curto" onChange={(e) => moments.setLength(Number(e.target.value))} data-testid="moments-length">
        {LENGTHS.map((l) => (
          <option key={l.s} value={l.s}>
            {l.label}
          </option>
        ))}
      </select>
      <label className="mm-label">O que você procura? (opcional)</label>
      <input className="input" value={s.wish} disabled={!!s.busy} placeholder="Ex.: histórias pessoais, dicas de dinheiro" aria-label="O que você procura" onChange={(e) => moments.setWish(e.target.value)} data-testid="moments-wish" />
      {cli?.claude && cli.codex && (
        <>
          <label className="mm-label">Quem escolhe</label>
          <select className="input" value={writer} disabled={!!s.busy} aria-label="Quem escolhe os trechos" onChange={(e) => studio.setWriter(e.target.value as 'claude' | 'codex')}>
            <option value="claude">Claude</option>
            <option value="codex">Codex</option>
          </select>
        </>
      )}
      {(cli?.claude || cli?.codex) && <AskModel screen="momentos" disabled={!!s.busy} />}
      {same && s.report && !s.needsListening && !s.busy ? (
        <button className="btn primary mm-go" onClick={() => void moments.again().then((ok) => ok || moments.get().error || showToast('Cole o link de novo para ler este vídeo.', true))} title="Usa o que já foi lido deste vídeo, com o tamanho e o pedido de agora" data-testid="moments-again">
          {Icon.spark} Escolher de novo
        </button>
      ) : (
        <button className="btn primary mm-go" disabled={!!s.busy || !link.trim()} onClick={() => go(link)} data-testid="moments-go">
          {Icon.spark} Achar os momentos
        </button>
      )}
    </div>
  );
}

function Progress() {
  const { busy, error, needsListening, report } = useMoments();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);
  const name = error?.kind === 'codex' ? 'Codex' : 'Claude';
  const fix = !error?.kind ? null : error.missing ? (['install', `Instalar o ${name}`] as const) : error.fix === 'update_codex' ? (['update', 'Atualizar o Codex'] as const) : error.fix === 'git' ? (['git', 'Instalar o Git'] as const) : error.login ? (['login', 'Entrar na conta'] as const) : null;
  return (
    <>
      {busy && (
        <div className="mm-steps" role="status" data-testid="moments-busy">
          {STEPS.map((st) => (
            <StepLine key={st.id} label={st.label} s={busy.steps[st.id]} />
          ))}
          <div className="row">
            <small>{Math.floor((Date.now() - busy.since) / 1000)} s</small>
            <button className="btn small" onClick={() => moments.stop()} data-testid="moments-stop">
              Parar
            </button>
          </div>
        </div>
      )}
      {!busy && needsListening && report && (
        <div className="mm-note" data-testid="moments-listen">
          <p>Este vídeo não tem legenda no YouTube. O Diretor pode ouvir o som aqui no computador para saber o que é falado.</p>
          <button className="btn small primary" title="Baixa só o som e apaga depois" onClick={() => void moments.listen()}>
            Ouvir o vídeo{report.duration > 1200 ? ' (demora vários minutos)' : ''}
          </button>
        </div>
      )}
      {error && (
        <div className="mm-note warn" role="alert" data-testid="moments-error">
          <p>{error.message}</p>
          <div className="row">
            {fix && error.kind && (
              <button className="btn small primary" onClick={() => void window.diretor?.aiTerminal(error.kind!, fix[0]).then((r) => (r.error ? showToast(r.error, true) : showToast('Siga a janela que abriu e depois tente de novo aqui.', false, { ms: 6000 })))}>
                {fix[1]}
              </button>
            )}
            {error.update && (
              <button className="btn small primary" onClick={() => void updateTool().then(() => showToast('Baixador atualizado. Tente de novo.'))}>
                Atualizar o baixador
              </button>
            )}
            <button className="btn small" onClick={moments.clearError}>
              Fechar
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function StepLine({ label, s }: { label: string; s: StepState }) {
  return (
    <div className={`mm-step ${s.state}`}>
      <i aria-hidden="true">{s.state === 'done' ? '✓' : s.state === 'skip' ? '–' : s.state === 'doing' ? <span className="mm-spin" /> : '○'}</i>
      <span>
        {label}
        {s.note && <small> {s.note}</small>}
      </span>
    </div>
  );
}

function Recent() {
  const { recent, report, busy } = useMoments();
  const list = recent.filter((r) => r.id !== report?.id);
  if (!list.length) return null;
  return (
    <div className="mm-recent">
      <h3>Já analisados</h3>
      {list.map((r) => (
        <div key={r.id} className="mm-old">
          <button disabled={!!busy} onClick={() => void moments.open(r.id)} title={r.title} data-testid="moments-old">
            {r.thumb ? <img src={r.thumb} alt="" /> : <span className="mm-noimg" />}
            <span>
              <strong>{r.title}</strong>
              <small>
                {r.clips} {r.clips === 1 ? 'trecho' : 'trechos'}
              </small>
            </span>
          </button>
          <button className="mm-x" disabled={!!busy} aria-label={`Tirar ${r.title} da lista`} title="Tirar da lista" onClick={() => void moments.remove(r.id)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

function Empty() {
  return (
    <div className="mm-empty">
      <strong>Os trechos aparecem aqui</strong>
      <p>O Diretor junta o que foi falado, o gráfico de partes mais revistas e os comentários, e mostra o motivo de cada escolha.</p>
    </div>
  );
}

/** O vídeo inteiro deste link: o andamento do download e, no projeto, o botão de cortar nos trechos. */
function Whole({ r }: { r: MomentsReport }) {
  useDownloads();
  useSession();
  const [busy, setBusy] = useState(false);
  const full = moments.wholeItem(r);
  const here = !!moments.wholeOf(r);
  const bad = full && !here && !going(full) && (full.error ?? full.addNote);
  if (!r.clips.length || (!here && !going(full) && !bad)) return null;
  const cut = here && moments.isCut(r);
  return (
    <div className="mm-whole" data-testid="moments-whole">
      <span>
        <b>Vídeo inteiro</b> <small className={bad ? 'mm-bad' : ''}>{bad || (here ? (cut ? 'no projeto, já cortado nestes trechos' : 'no projeto') : statusText(full!))}</small>
      </span>
      {bad && (
        <button className="btn small" onClick={() => moments.bringWhole()}>
          Tentar de novo
        </button>
      )}
      {here && !cut && (
        <button className="btn small" disabled={busy} title="Divide o vídeo no começo e no fim de cada trecho e põe uma etiqueta em cada um. Nada é apagado, e o Ctrl+Z desfaz." onClick={() => (setBusy(true), void moments.cutWhole().then((ok) => ok && moments.show(inOrder(r.clips, 'video')[0].c)).finally(() => setBusy(false)))} data-testid="moments-cut">
          {Icon.scissors} Cortar nos trechos
        </button>
      )}
    </div>
  );
}

const ORDERS: { id: ClipOrder; label: string; hint: string }[] = [
  { id: 'melhor', label: 'Mais interessantes', hint: 'Do que mais deve prender para o que menos deve, na opinião da IA. As etiquetas na linha do tempo acompanham.' },
  { id: 'video', label: 'Ordem do vídeo', hint: 'Do primeiro que aparece no vídeo para o último, numerados nessa ordem. As etiquetas na linha do tempo acompanham.' },
];

function Report({ r }: { r: MomentsReport }) {
  const [on, setOn] = useState<number | null>(null);
  const { order } = useMoments();
  const sorted = inOrder(r.clips, order);
  const list = useRef<HTMLDivElement>(null);
  /** O trecho aceso é guardado pelo começo dele: trocar a ordem muda o número, não o trecho. */
  const show = (start: number) => {
    setOn(start);
    list.current?.querySelector(`[data-start="${start}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const date = r.stats.date ? `${r.stats.date.slice(6)}/${r.stats.date.slice(4, 6)}/${r.stats.date.slice(0, 4)}` : null;
  return (
    <div data-testid="moments-report">
      <header className="mm-head">
        {r.thumb && <img src={r.thumb} alt="" />}
        <div>
          <h2>{r.title}</h2>
          <p>{[r.channel, at(r.duration), date].filter(Boolean).join(' · ')}</p>
          <p>
            {[
              r.stats.views !== null && `${many(r.stats.views)} visualizações`,
              r.stats.likes !== null && `${many(r.stats.likes)} curtidas`,
              r.stats.comments !== null && `${many(r.stats.comments)} comentários`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      </header>
      <Heat r={r} list={sorted} on={on} onPick={show} />
      {r.audience && <Audience r={r} />}
      {r.clips.length > 0 && (
        <div className="mm-title">
          <h3>
            {r.clips.length} {r.clips.length === 1 ? 'trecho para vídeo curto' : 'trechos para vídeo curto'}
          </h3>
          {r.clips.length > 1 && (
            <div className="seg" role="radiogroup" aria-label="Ordem dos trechos">
              {ORDERS.map((o) => (
                <button key={o.id} role="radio" aria-checked={order === o.id} className={order === o.id ? 'on' : ''} title={o.hint} onClick={() => moments.setOrder(o.id)} data-testid={`moments-order-${o.id}`}>
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {r.by && (
            <p data-testid="moments-by">
              Escolhidos pelo {answeredByText(r.by)}
            </p>
          )}
        </div>
      )}
      <Whole r={r} />
      <div className="mm-clips" ref={list}>
        {sorted.map(({ c, n, rank }) => (
          <Clip key={`${c.start}`} r={r} c={c} n={n} rank={order === 'video' && sorted.length > 1 ? rank : null} on={on === c.start} />
        ))}
      </div>
    </div>
  );
}

// ---------- o gráfico ----------
const W = 1000;
const H = 110;

function Heat({ r, list, on, onPick }: { r: MomentsReport; list: ReturnType<typeof inOrder>; on: number | null; onPick: (start: number) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const heat = r.heat;
  const peaks = useMemo(() => (heat ? heatPeaks(heat, 5) : []), [heat]);
  const x = (t: number) => (t / r.duration) * W;
  const y = (v: number) => H - v * (H - 6);
  const line = heat ? heat.map((p, i) => `${i ? 'L' : 'M'}${x((p.t + p.end) / 2).toFixed(1)} ${y(p.v).toFixed(1)}`).join('') : '';
  const point = hover !== null && heat ? heat.find((p) => hover >= p.t && hover < p.end) ?? heat[heat.length - 1] : null;
  const inClip = hover === null ? undefined : list.find(({ c }) => hover >= c.start && hover <= c.end);
  return (
    <div className="mm-heat" data-testid="moments-heat">
      <div className="mm-heat-head">
        <strong>{heat ? 'Partes mais revistas' : 'Onde ficam os trechos'}</strong>
        <span className="hint" title="Retenção, curtidas por trecho e o perfil do público só o dono do canal vê, no YouTube Studio. Este gráfico mostra onde as pessoas voltaram para ver de novo; o começo é sempre alto porque todo mundo passa por ele.">
          {heat ? 'Onde voltaram para ver de novo. Não é a retenção, que só o dono do canal vê.' : 'O YouTube não mostra o gráfico de mais revistos deste vídeo. A escolha usa a fala e os comentários.'}
        </span>
      </div>
      <div
        className="mm-plot"
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setHover(Math.min(r.duration - 0.01, Math.max(0, ((e.clientX - b.left) / b.width) * r.duration)));
        }}
        onPointerLeave={() => setHover(null)}
        onClick={() => inClip && onPick(inClip.c.start)}
        style={{ height: heat ? H : 26, cursor: inClip ? 'pointer' : 'default' }}
      >
        <svg viewBox={`0 0 ${W} ${heat ? H : 26}`} preserveAspectRatio="none" role="img" aria-label={heat ? `Partes mais revistas: ${peaks.map((p) => at(p.at)).join(', ') || 'nenhum pico claro'}` : 'Posição dos trechos no vídeo'}>
          {heat && (
            <>
              <path d={`${line}L${W} ${H}L0 ${H}Z`} className="area" />
              <path d={line} className="line" vectorEffect="non-scaling-stroke" />
            </>
          )}
        </svg>
        {list.map(({ c, n }) => (
          <button key={c.start} className={`mm-band${on === c.start ? ' on' : ''}`} style={{ left: `${(c.start / r.duration) * 100}%`, width: `${((c.end - c.start) / r.duration) * 100}%` }} aria-label={`Trecho ${n}, em ${at(c.start)}`} onClick={(e) => (e.stopPropagation(), onPick(c.start))} data-testid={`moments-band-${n - 1}`}>
            <b>{n}</b>
          </button>
        ))}
        {hover !== null && (
          <>
            <div className="mm-cross" style={{ left: `${(hover / r.duration) * 100}%` }} />
            <div className={`mm-tip${hover > r.duration * 0.75 ? ' left' : ''}`} style={{ left: `${(hover / r.duration) * 100}%` }}>
              <b>{at(hover)}</b>
              {point && <span>{Math.round(point.v * 100)}% da parte mais revista</span>}
              {inClip && <span>Trecho {inClip.n}</span>}
            </div>
          </>
        )}
      </div>
      <div className="mm-axis" aria-hidden="true">
        {[0, 0.25, 0.5, 0.75, 1].map((k) => (
          <span key={k}>{at(r.duration * k)}</span>
        ))}
      </div>
      {peaks.length > 0 && (
        <p className="mm-peaks">
          Picos:{' '}
          {peaks.map((p) => (
            <button key={p.at} onClick={() => watch(r, p.start)} title="Assistir no YouTube a partir daqui">
              {at(p.start)}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

const watch = (r: MomentsReport, t: number) => void window.diretor?.openUrl(`${r.url}&t=${Math.max(0, Math.floor(t))}s`);

function Audience({ r }: { r: MomentsReport }) {
  const a = r.audience!;
  const block = (title: string, items: string[]) =>
    items.length > 0 && (
      <div>
        <h4>{title}</h4>
        <ul>
          {items.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="mm-audience" data-testid="moments-audience">
      {block('Do que mais gostaram', a.liked)}
      {block('Quem parece assistir', a.who)}
      {block('O que pedem', a.wants)}
      <p className="hint">Dedução da IA por {r.commentCount} comentários lidos.</p>
    </div>
  );
}

// ---------- um trecho ----------
const REASON_ICON = { heat: '▲', cited: '◷', linked: '❝' };

const going = (d: DlItem | null) => !!d && (d.adding || ['queued', 'starting', 'downloading', 'processing'].includes(d.status));

function Clip({ r, c, n, rank, on }: { r: MomentsReport; c: MomentClip; n: number; /** A colocação, quando o número é o da ordem do vídeo. */ rank: number | null; on: boolean }) {
  useDownloads();
  useSession();
  const [all, setAll] = useState(false);
  const it = moments.itemOf(r, c);
  const here = moments.mediaOf(r, c);
  const moving = going(it);
  const full = moments.wholeItem(r);
  const fullHere = !!moments.wholeOf(r);
  const fullMoving = !fullHere && going(full);
  const { cutWhole } = useMoments();
  const [bringing, setBringing] = useState(false);
  const [asking, setAsking] = useState(false);
  const failed = it && !here && (it.status === 'error' || it.addNote);
  return (
    <article className={`mm-clip${on ? ' on' : ''}`} data-start={c.start} data-testid={`moments-clip-${n - 1}`}>
      <div className="mm-clip-head">
        <b className="mm-n">{n}</b>
        <div>
          <h4>{c.title}</h4>
          <p>
            {at(c.start)} a {at(c.end)} · {lengthOf(c)}
            {rank !== null && ` · ${rank === 1 ? 'o' : `${rank}º`} mais interessante`}
          </p>
        </div>
        <button className="btn small" onClick={() => watch(r, c.start)} title="Abre o YouTube neste minuto">
          {Icon.play} Assistir
        </button>
      </div>
      {c.prints.length > 0 && (
        <div className="mm-prints">
          {c.prints.map((p, i) => (
            <img key={i} src={p} alt={`Print ${i + 1} do trecho ${n}`} />
          ))}
        </div>
      )}
      <p className="mm-why">{c.why}</p>
      <div className="mm-reasons">
        {reasons(c).map((x) => (
          <span key={x.kind} className={x.kind} title={x.kind === 'linked' ? 'A IA ligou o comentário ao que é falado aqui' : x.kind === 'cited' ? 'A pessoa escreveu o minuto no comentário' : 'O gráfico do YouTube sobe aqui'}>
            <i aria-hidden="true">{REASON_ICON[x.kind]}</i> {x.text}
          </span>
        ))}
        {!reasons(c).length && <span title="Nem o gráfico nem os comentários apontam este trecho">Escolha da IA pela fala</span>}
      </div>
      <blockquote className={all ? 'all' : ''}>
        {c.speech}
        {c.speech.length > 220 && (
          <button onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? 'Mostrar menos' : 'Ler tudo'}
          </button>
        )}
      </blockquote>
      {c.comments.length > 0 && (
        <ul className="mm-comments">
          {c.comments.slice(0, all ? 5 : 2).map((k, i) => (
            <li key={i}>
              <span>“{k.text}”</span>
              <small>
                {many(k.likes)} {k.likes === 1 ? 'curtida' : 'curtidas'} · {k.link === 'minuto' ? 'cita o minuto' : 'ligado pela IA'}
              </small>
            </li>
          ))}
        </ul>
      )}
      {(c.edit.length > 0 || c.frame || c.context) && (
        <div className="mm-edit">
          <h5>Na edição</h5>
          <ul>
            {c.context && (
              <li>
                <b>Texto para dar contexto:</b> {c.context}
              </li>
            )}
            {c.frame && (
              <li>
                <b>Em pé:</b> {c.frame}
              </li>
            )}
            {c.edit.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="row mm-actions">
        <button className="btn primary" disabled={asking} title="Baixa só este trecho, põe no projeto e pede a edição ao Claude escolhido no chat" onClick={() => (setAsking(true), void moments.edit(c).finally(() => setAsking(false)))} data-testid={`moments-edit-${n - 1}`}>
          {Icon.spark} Editar com o Claude
        </button>
        <button className={`btn${bringing ? ' on' : ''}`} aria-expanded={bringing} title="Só este trecho ou o vídeo inteiro" onClick={() => setBringing(!bringing)} data-testid={`moments-bring-${n - 1}`}>
          {Icon.download} Levar para o projeto
        </button>
        {fullHere && (
          <button className="btn" title="Abre o Editar no começo deste trecho" onClick={() => moments.show(c)} data-testid={`moments-show-${n - 1}`}>
            {Icon.scissors} Ver no vídeo inteiro
          </button>
        )}
        {it && moving && <small data-testid={`moments-status-${n - 1}`}>{statusText(it)}</small>}
        {failed && <small className="mm-bad">{it.error ?? it.addNote}</small>}
      </div>
      {bringing && (
        <div className="mm-bring" data-testid={`moments-choice-${n - 1}`}>
          <button className="btn" disabled={moving || !!here} title="Baixa só este trecho, com 2 s de sobra de cada lado" onClick={() => (moments.bring(c), setBringing(false))} data-testid={`moments-part-${n - 1}`}>
            <b>Só o trecho</b>
            <small>{here ? 'Já está no projeto' : moving ? 'Trazendo…' : `${lengthOf(c)} · mais rápido`}</small>
          </button>
          <button className="btn" disabled={fullMoving || fullHere} title="Baixa o vídeo inteiro em até Full HD" onClick={() => (moments.bringWhole(), setBringing(false))} data-testid={`moments-whole-${n - 1}`}>
            <b>Vídeo inteiro</b>
            <small>{fullHere ? 'Já está no projeto' : fullMoving ? 'Trazendo…' : [at(r.duration), r.bytes && `cerca de ${humanSize(r.bytes)}`].filter(Boolean).join(' · ')}</small>
          </button>
          {!fullHere && !fullMoving && (
            <label title="O vídeo entra dividido no começo e no fim de cada trecho, com uma etiqueta em cada um. Nada é apagado.">
              <input type="checkbox" checked={cutWhole} onChange={(e) => moments.setCutWhole(e.target.checked)} data-testid={`moments-cut-${n - 1}`} />
              Já cortar o vídeo inteiro nos trechos
            </label>
          )}
        </div>
      )}
    </article>
  );
}

