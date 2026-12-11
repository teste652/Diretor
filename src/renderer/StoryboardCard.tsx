// Roteiro em quadros (no chat) e ajuste por trecho (acima da caixa do chat).
//
// O roteiro: a IA mostra o plano do vídeo como uma faixa de quadros, cada um do tamanho da
// sua duração, com miniatura, tempo e descrição. A pessoa ajusta e aprova antes da montagem.
// Depois de montado, cada trecho vira um atalho para "ajustar só este pedaço".
import { useEffect, useState } from 'react';
import {
  addScene,
  approvedPrompt,
  clipsInRange,
  ENERGY_LABEL,
  fmtClock,
  fmtSeconds,
  moveScene,
  redoPrompt,
  removeScene,
  SCENE_ENERGIES,
  type SceneEnergy,
  sceneForRange,
  sceneMedia,
  sceneWarnings,
  SEGMENT_INTENTS,
  segmentDisplay,
  segmentPrompt,
  setSceneDuration,
  storyDuration,
  type Storyboard,
  type StoryScene,
  updateScene,
} from '../core/storyboard';
import { type Project, projectDuration } from '../core/model';
import { AI_APP, AI_LABEL, type AiKind, chat } from './chat';
import { renderStill } from './frameImage';
import { marks, playback, session, useMarks, useSession } from './store';
import { storyboards, useStoryboards } from './storyboards';
import { thumbFor, useThumbs } from './thumbs';
import { markedRange as markedPair } from './timelineLogic';
import type { Marks } from './timelineLogic';
import { Icon, showToast } from './ui';
import { mediaUrl } from './video';

const markedRange = (m: Marks): { start: number; end: number } | null => {
  const r = markedPair(m);
  return r ? { start: r[0], end: r[1] } : null;
};

const PALETTE = ['#1d2b4f', '#3b1f47', '#173d3a', '#4a2a1a', '#20303f', '#3a3a14'];

/** Quadros do vídeo já montado (um por trecho, no meio dele), feitos um de cada vez e guardados. */
const liveCache = new Map<string, string | 'erro'>();
const liveQueue: { key: string; project: Project; t: number }[] = [];
const liveListeners = new Set<() => void>();
let liveBusy = false;
let lastQueued = 0;
/** Os quadros esperam o projeto parar de mudar e a prévia parar de tocar: não disputam a máquina com a edição. */
const LIVE_QUIET_MS = 1500;
async function pumpLive(): Promise<void> {
  if (liveBusy) return;
  liveBusy = true;
  try {
    while (liveQueue.length) {
      if (playback.get().playing || Date.now() - lastQueued < LIVE_QUIET_MS || document.hidden) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      const job = liveQueue.shift()!;
      if (liveCache.has(job.key)) continue;
      try {
        const blob = await renderStill(job.project, job.t);
        const bmp = await createImageBitmap(blob);
        const scale = 200 / Math.max(bmp.width, bmp.height);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(bmp.width * scale));
        c.height = Math.max(1, Math.round(bmp.height * scale));
        c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
        bmp.close();
        liveCache.set(job.key, c.toDataURL('image/jpeg', 0.8));
      } catch {
        liveCache.set(job.key, 'erro');
      }
      if (liveCache.size > 200) liveCache.delete(liveCache.keys().next().value!);
      for (const fn of liveListeners) fn();
    }
  } finally {
    liveBusy = false;
  }
}
function liveThumb(project: Project, t: number): string | null {
  const key = `${project.id}#${project.revision}@${t.toFixed(2)}`;
  const hit = liveCache.get(key);
  if (hit) return hit === 'erro' ? null : hit;
  // Só o projeto como está agora: os quadros de uma revisão antiga que ainda esperam saem da fila.
  const prefix = `${project.id}#${project.revision}@`;
  for (let i = liveQueue.length - 1; i >= 0; i--) if (!liveQueue[i].key.startsWith(prefix)) liveQueue.splice(i, 1);
  if (!liveQueue.some((q) => q.key === key)) {
    lastQueued = Date.now();
    liveQueue.push({ key, project, t });
    void pumpLive();
  }
  return null;
}
function useLiveThumbs(): void {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    liveListeners.add(fn);
    return () => void liveListeners.delete(fn);
  }, []);
}

/** A miniatura do trecho: o quadro do vídeo montado, ou o da mídia indicada, ou um quadro desenhado com o texto. */
function SceneThumb({ scene, index, sb, live }: { scene: StoryScene; index: number; sb: Storyboard; live: boolean }) {
  const s = useSession();
  useThumbs();
  useLiveThumbs();
  const project = s.project;
  let src: string | null = null;
  if (live && scene.start < projectDuration(project)) src = liveThumb(project, Math.min((scene.start + scene.end) / 2, projectDuration(project) - 0.05));
  if (!src) {
    const m = sceneMedia(project, scene.media);
    if (m?.still) src = mediaUrl(m.path);
    else if (m) {
      const c = thumbFor(m.path, Math.min(scene.mediaTime ?? Math.min(1, m.duration / 2), Math.max(0, m.duration - 0.1)));
      if (c) src = canvasUrl(c);
    }
  }
  const ratio = `${sb.width} / ${sb.height}`;
  return (
    <div className="sb-thumb" style={{ aspectRatio: ratio, background: scene.color ?? PALETTE[index % PALETTE.length] }}>
      {src ? <img src={src} alt="" /> : <span className="sb-thumb-text">{scene.text || scene.title}</span>}
    </div>
  );
}

const urlOf = new WeakMap<HTMLCanvasElement, string>();
function canvasUrl(c: HTMLCanvasElement): string {
  let u = urlOf.get(c);
  if (!u) {
    u = c.toDataURL('image/jpeg', 0.8);
    urlOf.set(c, u);
  }
  return u;
}

/** Marca o trecho na linha do tempo e leva a agulha até ele: a barra "Ajustar este trecho" aparece no chat. */
export function pickRange(start: number, end: number): void {
  marks.set({ in: start, out: end });
  playback.set({ playing: false });
  playback.seek(start);
}

export function StoryboardCard({ kind }: { kind: AiKind }) {
  useStoryboards();
  const sb = storyboards.forTab(kind);
  if (!sb || sb.status === 'discarded') return null;
  return sb.status === 'pending' ? <PendingBoard key={sb.id} sb={sb} kind={kind} /> : <ApprovedBoard key={sb.id} sb={sb} kind={kind} />;
}

function Strip({ sb, scenes, live, open, onOpen, warnings }: { sb: Storyboard; scenes: StoryScene[]; live: boolean; open: string | null; onOpen: (sc: StoryScene) => void; warnings: Record<string, string> }) {
  return (
    <div className="sb-strip" data-testid="sb-strip">
      {scenes.map((sc, i) => (
        <button
          type="button"
          key={sc.id}
          className={`sb-frame ${open === sc.id ? 'on' : ''} ${warnings[sc.id] ? 'warn' : ''}`}
          style={{ flexGrow: Math.max(0.2, sc.end - sc.start) }}
          title={`${fmtClock(sc.start)}–${fmtClock(sc.end)} · ${sc.title}${sc.what ? `\n${sc.what}` : ''}${warnings[sc.id] ? `\n⚠ ${warnings[sc.id]}` : ''}${live ? '\nClique para ajustar só este trecho.' : ''}`}
          onClick={() => onOpen(sc)}
          data-testid="sb-frame"
        >
          <SceneThumb scene={sc} index={i} sb={sb} live={live} />
          <span className="sb-time">{fmtClock(sc.start)}</span>
        </button>
      ))}
    </div>
  );
}

function PendingBoard({ sb, kind }: { sb: Storyboard; kind: AiKind }) {
  const [scenes, setScenes] = useState(sb.scenes);
  // Fechado no começo: o cartão cabe na tela com os quadros e o botão de aprovar; clicar num quadro abre o ajuste.
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const warnings = sceneWarnings(scenes);
  const owner = sb.owner;
  // Cada ajuste fica guardado (fechar o Diretor no meio não perde o que a pessoa mexeu).
  const edit = (next: StoryScene[]) => {
    setScenes(next);
    storyboards.update(sb.id, { scenes: next });
  };
  const final = { ...sb, scenes };
  const busy = !!owner && chat.running(owner);

  const approve = async () => {
    if (!scenes.length) return showToast('O roteiro ficou sem trechos: ponha pelo menos um.', true);
    const prompt = approvedPrompt(final, note);
    if (!owner) {
      await navigator.clipboard?.writeText(prompt).catch(() => undefined);
      storyboards.update(sb.id, { status: 'approved', approvedAt: Date.now(), scenes });
      return showToast('Roteiro aprovado e copiado: cole no Claude Desktop para ele montar.');
    }
    if (busy) return showToast(`Espere o ${AI_LABEL[owner]} terminar a resposta.`);
    if (!chat.get().cli[owner]) return showToast(`Instale o ${AI_APP[owner]} primeiro.`, true);
    const ok = await chat.send(owner, prompt, [], `Roteiro aprovado: ${sb.title} (${scenes.length} trechos, ${fmtSeconds(storyDuration(scenes))}). Pode montar.`);
    if (ok) storyboards.update(sb.id, { status: 'approved', approvedAt: Date.now(), scenes });
  };
  const redo = async () => {
    const prompt = redoPrompt(final, note);
    if (!owner) {
      await navigator.clipboard?.writeText(prompt).catch(() => undefined);
      storyboards.update(sb.id, { status: 'discarded' });
      return showToast('Pedido copiado: cole no Claude Desktop.');
    }
    if (busy) return showToast(`Espere o ${AI_LABEL[owner]} terminar a resposta.`);
    const ok = await chat.send(owner, prompt, [], `Outro roteiro, por favor${note.trim() ? `: ${note.trim()}` : '.'}`);
    if (ok) storyboards.update(sb.id, { status: 'discarded' });
  };

  const sel = scenes.find((s) => s.id === open);
  const selIndex = scenes.findIndex((s) => s.id === open);
  return (
    <div className="card sb-card" data-testid="storyboard-card" data-flow-target="storyboard">
      <div className="row">
        <span style={{ color: 'var(--accent)' }}>{Icon.video}</span>
        <span className="badge">Roteiro</span>
        <span className="hint" style={{ marginLeft: 'auto' }} data-testid="sb-total">
          {fmtSeconds(storyDuration(scenes))} · {scenes.length} {scenes.length === 1 ? 'trecho' : 'trechos'}
        </span>
      </div>
      <h3>{sb.title}</h3>
      {sb.summary && <p>{sb.summary}</p>}
      <p className="hint">Confira antes da IA montar. Clique num quadro para mudar o texto, a duração ou a ordem: corrigir aqui é bem mais rápido que no vídeo pronto.</p>
      <Strip sb={sb} scenes={scenes} live={false} open={open} onOpen={(sc) => setOpen(sc.id === open ? null : sc.id)} warnings={warnings} />
      {!sel && (
        <ol className="sb-list" data-testid="sb-list">
          {scenes.map((sc) => (
            <li key={sc.id}>
              <button type="button" onClick={() => setOpen(sc.id)} title="Clique para ajustar este trecho">
                <span className="sb-list-time">{fmtClock(sc.start)}</span>
                <b>{sc.title}</b>
                {sc.text && <span className="sb-list-text">“{sc.text}”</span>}
                {warnings[sc.id] && <span className="sb-list-warn">⚠</span>}
              </button>
            </li>
          ))}
        </ol>
      )}
      {sel && (
        <div className="sb-edit" data-testid="sb-edit">
          <div className="row">
            <b>
              {selIndex + 1}. {fmtClock(sel.start)}–{fmtClock(sel.end)}
            </b>
            <label className="sb-dur" title="Duração do trecho (os seguintes andam junto)">
              <input
                type="number"
                className="input"
                min={0.2}
                max={600}
                step={0.5}
                value={Math.round((sel.end - sel.start) * 100) / 100}
                onChange={(e) => edit(setSceneDuration(scenes, sel.id, Number(e.target.value)))}
                data-testid="sb-duration"
              />
              s
            </label>
            <span style={{ flex: 1 }} />
            <button className="btn ghost icon small" title="Para a esquerda" disabled={selIndex === 0} onClick={() => edit(moveScene(scenes, sel.id, -1))} data-testid="sb-left">
              ←
            </button>
            <button className="btn ghost icon small" title="Para a direita" disabled={selIndex === scenes.length - 1} onClick={() => edit(moveScene(scenes, sel.id, 1))} data-testid="sb-right">
              →
            </button>
            <button
              className="btn ghost icon small"
              title="Pôr um trecho novo depois deste"
              onClick={() => {
                const r = addScene(scenes, sel.id);
                edit(r.scenes);
                setOpen(r.id);
              }}
              data-testid="sb-add"
            >
              {Icon.plus}
            </button>
            <button
              className="btn ghost icon small"
              title="Tirar este trecho"
              disabled={scenes.length === 1}
              onClick={() => {
                edit(removeScene(scenes, sel.id));
                setOpen(null);
              }}
              data-testid="sb-remove"
            >
              {Icon.trash}
            </button>
          </div>
          {warnings[sel.id] && <p className="sb-warn">⚠ {warnings[sel.id]}</p>}
          <label>
            Nome
            <input className="input" value={sel.title} onChange={(e) => edit(updateScene(scenes, sel.id, { title: e.target.value }))} data-testid="sb-title" />
          </label>
          <label>
            O que acontece
            <textarea className="input" rows={2} value={sel.what} onChange={(e) => edit(updateScene(scenes, sel.id, { what: e.target.value }))} data-testid="sb-what" />
          </label>
          <label>
            Texto na tela
            <input className="input" placeholder="(nenhum)" value={sel.text ?? ''} onChange={(e) => edit(updateScene(scenes, sel.id, { text: e.target.value }))} data-testid="sb-text" />
          </label>
          <label>
            Movimento e efeito
            <input className="input" placeholder="(a IA escolhe)" value={sel.motion ?? ''} onChange={(e) => edit(updateScene(scenes, sel.id, { motion: e.target.value }))} data-testid="sb-motion" />
          </label>
          <div className="row sb-energy">
            <span className="hint">Ritmo</span>
            {SCENE_ENERGIES.map((en) => (
              <button
                key={en}
                className={`chip-btn ${sel.energy === en ? 'on' : ''}`}
                onClick={() => edit(updateScene(scenes, sel.id, { energy: sel.energy === en ? undefined : (en as SceneEnergy) }))}
              >
                {ENERGY_LABEL[en]}
              </button>
            ))}
            {sel.media && <span className="hint sb-media" title={sel.media}>· {sel.media}</span>}
          </div>
        </div>
      )}
      <input className="input" placeholder="Observação para a IA (opcional)" value={note} onChange={(e) => setNote(e.target.value)} data-testid="sb-note" />
      <div className="card-actions">
        <button className="btn primary next-action" onClick={() => void approve()} disabled={busy} data-testid="sb-approve">
          Aprovar e montar {Icon.next}
        </button>
        <button className="btn small ghost" onClick={() => void redo()} disabled={busy} title="Pede outro roteiro à IA, com os seus ajustes e a observação" data-testid="sb-redo">
          Pedir outro roteiro
        </button>
        <button className="btn small ghost" onClick={() => storyboards.update(sb.id, { status: 'discarded' })} title="Tira o roteiro (a IA não monta)" data-testid="sb-discard">
          Descartar
        </button>
      </div>
    </div>
  );
}

function ApprovedBoard({ sb, kind }: { sb: Storyboard; kind: AiKind }) {
  const s = useSession();
  const range = markedRange(useMarks());
  const [collapsed, setCollapsed] = useState(false);
  const owner = sb.owner ?? kind;
  const building = chat.running(owner);
  // O vídeo de verdade nos quadros só no projeto em que o roteiro foi feito.
  const live = !building && s.project.clips.length > 0 && (!sb.projectId || sb.projectId === s.project.id);
  const open = range ? (sceneForRange(sb, range.start, range.end)?.id ?? null) : null;
  return (
    <div className="card sb-card approved" data-testid="storyboard-approved">
      <div className="row">
        <span style={{ color: 'var(--accent)' }}>{Icon.video}</span>
        <span className="badge">{building ? 'Montando…' : 'Roteiro'}</span>
        <b className="sb-approved-title">{sb.title}</b>
        <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => setCollapsed((v) => !v)}>
          {collapsed ? 'Mostrar' : 'Esconder'}
        </button>
      </div>
      {!collapsed && (
        <>
          <Strip sb={sb} scenes={sb.scenes} live={live} open={open} warnings={{}} onOpen={(sc) => {
              const total = projectDuration(s.project);
              const end = total > sc.start + 0.1 ? Math.min(sc.end, total) : sc.end;
              pickRange(sc.start, end);
            }} />
          <p className="hint" style={{ margin: '6px 0 0' }}>
            {building ? 'A IA está montando seguindo este roteiro.' : 'Clique num trecho para ajustar só ele (ex.: mais energia).'}
          </p>
        </>
      )}
    </div>
  );
}

/**
 * Com um pedaço marcado na linha do tempo (I e O, arrastando na régua, ou clicando num trecho do
 * roteiro): pedidos rápidos que a IA faz só ali, e "Só neste trecho" para o que a pessoa escrever.
 */
export function SegmentBar({ kind, scoped, onScoped, disabled }: { kind: AiKind; scoped: boolean; onScoped: (on: boolean) => void; disabled: boolean }) {
  const s = useSession();
  useStoryboards();
  const range = markedRange(useMarks());
  if (!range) return null;
  const scene = sceneForRange(storyboards.latestApproved(), range.start, range.end);
  const send = async (ask: string, label = ask) => {
    if (disabled) return showToast(`Espere o ${AI_LABEL[kind]} terminar a resposta.`);
    if (!chat.get().cli[kind]) return showToast(`Instale o ${AI_APP[kind]} primeiro (botão acima).`, true);
    const prompt = segmentPrompt({ start: range.start, end: range.end, ask, clips: clipsInRange(s.project, range.start, range.end), scene });
    await chat.send(kind, prompt, [], segmentDisplay(range.start, range.end, label));
  };
  return (
    <div className="segment-bar" data-testid="segment-bar">
      <div className="row">
        <b>
          Trecho {fmtClock(range.start)}–{fmtClock(range.end)}
        </b>
        {scene && <span className="hint">· {scene.title}</span>}
        <label className="segment-scope" title="O que você escrever na caixa vale só para este trecho">
          <input type="checkbox" checked={scoped} onChange={(e) => onScoped(e.target.checked)} data-testid="segment-scope" /> Só neste trecho
        </label>
        <button className="btn ghost icon small" title="Tirar a marca (Esc)" onClick={() => marks.set({ in: null, out: null })} data-testid="segment-clear">
          ×
        </button>
      </div>
      <div className="segment-intents">
        {SEGMENT_INTENTS.map((it) => (
          <button key={it.id} className="chip-btn" title={`A IA faz só neste trecho: ${it.recipe}.`} disabled={disabled} onClick={() => void send(`${it.label}: ${it.recipe}.`, it.label)} data-testid={`segment-${it.id}`}>
            {it.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** O texto escrito na caixa, preso ao trecho marcado (quando "Só neste trecho" está ligado). */
export function scopedMessage(text: string): { text: string; shown: string } | null {
  const range = markedRange(marks.get());
  if (!range) return null;
  const scene = sceneForRange(storyboards.latestApproved(), range.start, range.end);
  return {
    text: segmentPrompt({ start: range.start, end: range.end, ask: text, clips: clipsInRange(session.project, range.start, range.end), scene }),
    shown: segmentDisplay(range.start, range.end, text),
  };
}
