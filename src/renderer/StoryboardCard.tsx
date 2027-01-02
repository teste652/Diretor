// Roteiro em quadros (no chat) e ajuste por trecho (acima da caixa do chat).
//
// O roteiro: a IA mostra o plano do vídeo como uma faixa de quadros, cada um do tamanho da
// sua duração, com miniatura, tempo e descrição. A pessoa ajusta e aprova antes da montagem.
// Depois de montado, cada trecho vira um atalho para "ajustar só este pedaço".
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addScene,
  adjustPrompt,
  appliedPrompt,
  approvedPrompt,
  clipsInRange,
  ENERGY_LABEL,
  fmtClock,
  fmtSeconds,
  momentTime,
  moveScene,
  previewFresh,
  printsStep,
  readyPrompt,
  readyWarnings,
  redoPrompt,
  removeScene,
  SCENE_ENERGIES,
  type SceneEnergy,
  sceneForRange,
  sceneMedia,
  scenesToAdjust,
  sceneWarnings,
  SEGMENT_INTENTS,
  segmentDisplay,
  segmentPrompt,
  segmentsPrompt,
  setSceneDuration,
  storyDuration,
  type Storyboard,
  type StoryDone,
  type StoryScene,
  updateScene,
} from '../core/storyboard';
import { type Project, projectDuration } from '../core/model';
import { type ExportSettings, fmtFps, outputFormat, presetFor } from '../core/exportSettings';
import type { ProposeInput } from '../core/session';
import { openDraftNote } from '../core/stepChange';
import { ZOOM_STEP, ZoomControls, useFrameZoom, zoomKeyOf } from './frameZoom';
import { PartViewer, type ViewerPart } from './PartViewer';
import { isTextEntry } from './timelineLogic';
import { AI_APP, AI_LABEL, type AiKind, chat } from './chat';
import { renderStill } from './frameImage';
import { getDefaultDir, queueExport, shortDir } from './ExportPage';
import { exportQueue, useExportQueue } from './exportQueue';
import { marks, playback, session, useMarks, useSession } from './store';
import { renderStoryShots } from './storyboardShots';
import { storyboards, useStoryboards } from './storyboards';
import { clock, outside, useOutside } from './outside';
import { proxies } from './proxies';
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
  // O mesmo instante do print do momento (sem print escolhido: o meio do trecho).
  if (live && scene.start < projectDuration(project)) src = liveThumb(project, Math.min(momentTime(scene), projectDuration(project) - 0.05));
  // O print do momento (a edição que a IA mandou com o roteiro, montada numa cópia).
  if (!src) src = storyboards.shot(sb.id, scene.id) || null;
  if (!src) {
    const m = sceneMedia(project, scene.media);
    if (m?.still) src = mediaUrl(m.path);
    else if (m) {
      const c = thumbFor(proxies.fallbackPath(m), Math.min(scene.mediaTime ?? Math.min(1, m.duration / 2), Math.max(0, m.duration - 0.1)));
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
export function canvasUrl(c: HTMLCanvasElement): string {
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

function Strip({ sb, scenes, live, open, onOpen, warnings, asked }: { sb: Storyboard; scenes: StoryScene[]; live: boolean; open: string | null; onOpen: (sc: StoryScene) => void; warnings: Record<string, string>; asked?: Set<string> }) {
  return (
    <div className="sb-strip" data-testid="sb-strip">
      {scenes.map((sc, i) => (
        <button
          type="button"
          key={sc.id}
          className={`sb-frame ${open === sc.id ? 'on' : ''} ${warnings[sc.id] ? 'warn' : ''} ${asked?.has(sc.id) ? 'asked' : ''}`}
          style={{ flexGrow: Math.max(0.2, sc.end - sc.start) }}
          title={`${fmtClock(sc.start)}–${fmtClock(sc.end)} · ${sc.title}${sc.what ? `\n${sc.what}` : ''}${warnings[sc.id] ? `\n⚠ ${warnings[sc.id]}` : ''}${live ? '\nClique para ver este trecho tocando e escrever o ajuste.' : ''}${sc.note?.trim() && live ? `\n✎ ${sc.note.trim()}` : ''}`}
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

/**
 * O print de um momento, grande: abre por cima de tudo; ← → passam de um momento para outro. Roda, pinça ou + − dão
 * zoom dentro do quadro (o formato não muda); arrastar move o print aproximado.
 */
function ShotZoom({ sb, scenes, id, onPick, onNote }: { sb: Storyboard; scenes: StoryScene[]; id: string; onPick: (id: string | null) => void; onNote: (id: string, text: string) => void }) {
  const i = Math.max(0, scenes.findIndex((s) => s.id === id));
  const sc = scenes[i];
  // O print no tamanho do vídeo (nítido no zoom); depois de reiniciar, o guardado.
  const src = sc ? (storyboards.sharpShot(sb.id, sc.id) ?? storyboards.shot(sb.id, sc.id)) : undefined;
  const frameRef = useRef<HTMLDivElement>(null);
  const z = useFrameZoom(frameRef);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onPick(null);
      // Escrevendo o ajuste: as setas andam no texto (Enter guarda e vai para o próximo print).
      else if (isTextEntry(e.target as HTMLElement | null)) {
        if (e.key !== 'Enter' || !(e.target as HTMLElement).classList.contains('sb-zoom-note')) return;
        onPick(i < scenes.length - 1 ? scenes[i + 1].id : null);
      } else if (e.key === 'ArrowLeft' && i > 0) onPick(scenes[i - 1].id);
      else if (e.key === 'ArrowRight' && i < scenes.length - 1) onPick(scenes[i + 1].id);
      else if (zoomKeyOf(e)) z.key(zoomKeyOf(e)!);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [i, scenes, onPick, z.key]);
  if (!sc || !src) return null;
  return createPortal(
    <div className="sb-zoom" role="dialog" aria-modal="true" aria-label={`Print ${i + 1} de ${scenes.length}: ${sc.title}`} onClick={() => onPick(null)} data-testid="sb-zoom">
      <figure className="sb-zoom-print" onClick={(e) => e.stopPropagation()} style={{ ['--ar' as string]: String(sb.width / sb.height) }}>
        <div
          ref={frameRef}
          className={`zoom-frame sb-zoom-frame ${z.zoom.s > 1 ? 'zoomed' : ''}`}
          onPointerDown={z.onPointerDown}
          onDoubleClick={z.onDoubleClick}
          title={z.zoom.s > 1 ? 'Arraste para mover · duplo clique volta ao inteiro' : 'Roda do mouse ou pinça: zoom'}
          data-testid="sb-zoom-frame"
        >
          <img src={src} alt={sc.title} draggable={false} style={{ transform: z.transform }} />
          <ZoomControls zoom={z.zoom} onIn={() => z.by(ZOOM_STEP)} onOut={() => z.by(1 / ZOOM_STEP)} onReset={z.reset} />
        </div>
        <figcaption>
          <button className="btn ghost icon small" disabled={i === 0} onClick={() => onPick(scenes[i - 1].id)} title="Momento anterior (←)">
            ←
          </button>
          <span>
            <b>
              {i + 1}. {sc.title}
            </b>{' '}
            <span className="hint">
              · {fmtClock(momentTime(sc))} · {i + 1} de {scenes.length}
            </span>
          </span>
          <button className="btn ghost icon small" disabled={i === scenes.length - 1} onClick={() => onPick(scenes[i + 1].id)} title="Próximo momento (→)">
            →
          </button>
          <button className="btn ghost small" onClick={() => onPick(null)} data-testid="sb-zoom-close">
            Fechar
          </button>
        </figcaption>
        <input
          className={`input sb-zoom-note ${sc.note?.trim() ? 'asked' : ''}`}
          placeholder="Não é isso? Escreva o ajuste deste momento"
          value={sc.note ?? ''}
          onChange={(e) => onNote(sc.id, e.target.value)}
          title="Enter guarda e passa para o próximo print"
          data-testid="sb-zoom-note"
        />
      </figure>
    </div>,
    document.body,
  );
}

/** Nome, texto, movimento, duração e ordem de um trecho do roteiro. */
function SceneEditor({ scenes, sel, warnings, edit, onOpen }: { scenes: StoryScene[]; sel: StoryScene; warnings: Record<string, string>; edit: (next: StoryScene[]) => void; onOpen: (id: string | null) => void }) {
  const selIndex = scenes.findIndex((s) => s.id === sel.id);
  return (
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
            onOpen(r.id);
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
            onOpen(null);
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
  );
}

/** Os prints dos momentos, um embaixo do outro, cada um com o pedido de ajuste. */
function Moments({ sb, scenes, open, onOpen, onZoom, edit, warnings }: { sb: Storyboard; scenes: StoryScene[]; open: string | null; onOpen: (id: string | null) => void; onZoom: (id: string) => void; edit: (next: StoryScene[]) => void; warnings: Record<string, string> }) {
  const rendering = storyboards.rendering(sb.id);
  const tall = sb.height > sb.width * 1.05;
  return (
    <ol className={`sb-moments ${tall ? 'tall' : ''}`} data-testid="sb-moments">
      {scenes.map((sc, i) => {
        const src = storyboards.shot(sb.id, sc.id);
        return (
          <li key={sc.id} className={`sb-moment ${sc.note?.trim() ? 'asked' : ''}`} data-testid="sb-moment">
            <button type="button" className="sb-shot" style={{ aspectRatio: `${sb.width} / ${sb.height}` }} onClick={() => src && onZoom(sc.id)} title={src ? 'Ver grande' : undefined} data-testid="sb-shot">
              {src ? (
                <img src={src} alt={sc.title} />
              ) : rendering ? (
                <span className="sb-shot-wait">Tirando o print…</span>
              ) : (
                <SceneThumb scene={sc} index={i} sb={sb} live={false} />
              )}
            </button>
            <div className="sb-moment-head">
              <b>
                {i + 1}. {sc.title}
              </b>
              <span className="hint">{fmtClock(momentTime(sc))}</span>
              <button className={`btn ghost icon small ${open === sc.id ? 'on' : ''}`} title="Mudar o texto, a duração ou a ordem deste trecho" onClick={() => onOpen(open === sc.id ? null : sc.id)} data-testid="sb-moment-edit">
                {Icon.pencil}
              </button>
            </div>
            {open === sc.id && <SceneEditor scenes={scenes} sel={sc} warnings={warnings} edit={edit} onOpen={onOpen} />}
            <input
              className="input sb-moment-note"
              placeholder="Não é isso? Escreva o ajuste deste momento"
              value={sc.note ?? ''}
              onChange={(e) => edit(updateScene(scenes, sc.id, { note: e.target.value }))}
              data-testid="sb-moment-note"
            />
          </li>
        );
      })}
    </ol>
  );
}

function PendingBoard({ sb, kind }: { sb: Storyboard; kind: AiKind }) {
  useStoryboards();
  const [scenes, setScenes] = useState(sb.scenes);
  // Fechado no começo: o cartão cabe na tela com os quadros e o botão de aprovar; clicar num quadro abre o ajuste.
  const [open, setOpen] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const warnings = sceneWarnings(scenes);
  const owner = sb.owner;
  const preview = sb.preview;
  const fresh = previewFresh(sb, scenes);
  const asks = scenesToAdjust(scenes);
  // Cada ajuste fica guardado (fechar o Diretor no meio não perde o que a pessoa mexeu).
  const edit = (next: StoryScene[]) => {
    setScenes(next);
    storyboards.update(sb.id, { scenes: next });
  };
  const final = { ...sb, scenes };
  const busy = !!owner && chat.running(owner);
  // Os prints que não estão guardados (o Diretor fechou no meio, ou não coube no armazenamento): tira de novo.
  useEffect(() => {
    if (preview && !preview.failed && !storyboards.hasShots(sb.id) && !storyboards.rendering(sb.id)) void renderStoryShots(sb);
  }, [sb, preview]);

  const approve = async () => {
    if (!scenes.length) return showToast('O roteiro ficou sem trechos: ponha pelo menos um.', true);
    if (owner && busy) return showToast(`Espere o ${AI_LABEL[owner]} terminar a resposta.`);
    if (owner && !chat.get().cli[owner]) return showToast(`Instale o ${AI_APP[owner]} primeiro.`, true);
    // Os prints aprovados sem mudança: monta na hora exatamente o que a pessoa viu (a IA só confere depois).
    if (preview && fresh && !asks.length) {
      // A hora da aprovação vem antes da montagem: o guia do chat conta as etapas aplicadas a partir dela.
      const approvedAt = Date.now();
      const base = { baseRevision: preview.baseRevision, title: sb.title, summary: sb.summary ?? '' };
      // Numa etapa só: o rascunho já começa com o vídeo inteiro que a pessoa aprovou nos prints.
      const joined = preview.steps.length > 1;
      let r = session.propose({ ...base, steps: [printsStep(preview.steps)] as unknown as ProposeInput['steps'] });
      // Raro: juntas, as operações não valem (uma etapa contava com a limpeza que o Diretor faz ao fim de cada uma).
      if (!r.ok && r.code === 'invalid_ops' && joined) r = session.propose({ ...base, steps: preview.steps as unknown as ProposeInput['steps'] });
      if (r.ok) {
        if (owner) chat.markProposal(r.proposal.id, owner);
        // As etapas já viraram proposta: não precisam mais ficar guardadas (os prints ficam, como miniatura).
        storyboards.update(sb.id, { status: 'approved', approvedAt, scenes, preview: undefined });
        const msg = appliedPrompt(final, r.proposal.id, note, joined && r.proposal.steps.length === 1);
        const shown = `Prints aprovados: ${sb.title} (${scenes.length} momentos). Pode conferir.`;
        // Roteiro do Claude de fora: ele recebe o aviso pela caixa dele (sem copiar e colar).
        if (!owner) {
          outside.markProposal(r.proposal.id);
          outside.tell('prints_approved', msg, { storyboardId: sb.id, proposalId: r.proposal.id }, shown);
          return;
        }
        await chat.send(owner, msg, [], shown);
        return;
      }
      // Não deu para montar direto (o projeto mudou depois dos prints, ou há outra edição esperando): a IA monta pelo roteiro.
    }
    const prompt = approvedPrompt(final, note);
    const shown = `Roteiro aprovado: ${sb.title} (${scenes.length} trechos, ${fmtSeconds(storyDuration(scenes))}). Pode montar.`;
    if (!owner) {
      storyboards.update(sb.id, { status: 'approved', approvedAt: Date.now(), scenes });
      outside.tell('storyboard_approved', prompt, { storyboardId: sb.id }, shown);
      return;
    }
    const ok = await chat.send(owner, prompt, [], shown);
    if (ok) storyboards.update(sb.id, { status: 'approved', approvedAt: Date.now(), scenes });
  };
  const send = async (what: 'adjust' | 'redo', prompt: string, shown: string) => {
    // Roteiro do Claude de fora: o pedido vai para a caixa dele e o cartão fica (com os prints), esperando os novos.
    if (!owner) {
      const ev = outside.tell(what === 'adjust' ? 'prints_adjust' : 'storyboard_redo', prompt, { storyboardId: sb.id }, shown);
      storyboards.update(sb.id, { scenes, sent: { what, at: ev.time, eventId: ev.id } });
      return;
    }
    if (busy) return showToast(`Espere o ${AI_LABEL[owner]} terminar a resposta.`);
    const ok = await chat.send(owner, prompt, [], shown);
    if (ok) storyboards.update(sb.id, { status: 'discarded' });
  };
  const redo = () => send('redo', redoPrompt(final, note), `Outro roteiro, por favor${note.trim() ? `: ${note.trim()}` : '.'}`);
  const adjust = () =>
    send(
      'adjust',
      adjustPrompt(final, note),
      `Ajustar ${asks.length === 1 ? 'o print' : `${asks.length} prints`}: ${asks.map((s) => `${scenes.indexOf(s) + 1}. ${s.note!.trim()}`).join(' · ')}`,
    );
  const discard = () => {
    storyboards.update(sb.id, { status: 'discarded' });
    if (!owner) outside.tell('storyboard_discarded', `O usuário descartou o roteiro ${sb.id} ("${sb.title}") no Diretor: não monte esse roteiro.`, { storyboardId: sb.id });
  };

  const sel = scenes.find((s) => s.id === open);
  return (
    <div className={`card sb-card ${preview ? 'with-shots' : ''}`} data-testid="storyboard-card" data-flow-target="storyboard">
      <div className="row">
        <span style={{ color: 'var(--accent)' }}>{Icon.video}</span>
        <span className="badge">{preview ? 'Prints' : 'Roteiro'}</span>
        <span className="hint" style={{ marginLeft: 'auto' }} data-testid="sb-total">
          {fmtSeconds(storyDuration(scenes))} · {scenes.length} {preview ? (scenes.length === 1 ? 'momento' : 'momentos') : scenes.length === 1 ? 'trecho' : 'trechos'}
        </span>
      </div>
      <h3>{sb.title}</h3>
      {sb.summary && <p>{sb.summary}</p>}
      {preview ? (
        <>
          <p className="hint">Antes de montar, veja como cada momento vai ficar. Se algum não for o que você imagina, escreva o ajuste embaixo dele.</p>
          {preview.failed && <p className="sb-warn" data-testid="sb-shots-failed">⚠ Os prints não saíram: {preview.failed}</p>}
          {!fresh && !preview.failed && (
            <p className="sb-warn" data-testid="sb-shots-old">
              Você mudou o roteiro: os prints são do plano anterior. Ao aprovar, a IA monta com as suas mudanças.
            </p>
          )}
          <Moments sb={sb} scenes={scenes} open={open} onOpen={setOpen} onZoom={setZoom} edit={edit} warnings={warnings} />
          {zoom && <ShotZoom sb={sb} scenes={scenes} id={zoom} onPick={setZoom} onNote={(id, text) => edit(updateScene(scenes, id, { note: text }))} />}
        </>
      ) : (
        <>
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
          {sel && <SceneEditor scenes={scenes} sel={sel} warnings={warnings} edit={edit} onOpen={setOpen} />}
        </>
      )}
      <input className="input" placeholder="Observação para a IA (opcional)" value={note} onChange={(e) => setNote(e.target.value)} data-testid="sb-note" />
      {sb.sent && <SentNote sent={sb.sent} />}
      <div className="card-actions">
        {asks.length > 0 && (
          <button className="btn primary next-action" onClick={() => void adjust()} disabled={busy} title="A IA refaz só os momentos em que você escreveu um ajuste e mostra os prints de novo" data-testid="sb-adjust">
            Refazer {asks.length === 1 ? 'o print' : `os ${asks.length} prints`} com o ajuste {Icon.next}
          </button>
        )}
        <button className={`btn ${asks.length ? 'small ghost' : 'primary next-action'}`} onClick={() => void approve()} disabled={busy} data-testid="sb-approve">
          Aprovar e montar {!asks.length && Icon.next}
        </button>
        <button className="btn small ghost" onClick={() => void redo()} disabled={busy} title="Pede outro roteiro à IA, com os seus ajustes e a observação" data-testid="sb-redo">
          Pedir outro roteiro
        </button>
        <button className="btn small ghost" onClick={discard} title="Tira o roteiro (a IA não monta)" data-testid="sb-discard">
          Descartar
        </button>
      </div>
    </div>
  );
}

/** Roteiro do Claude de fora: o pedido já foi para ele. Mostra se ele já leu (os prints novos chegam no lugar deste cartão). */
function SentNote({ sent }: { sent: NonNullable<Storyboard['sent']> }) {
  useOutside();
  const ev = outside.inbox.get(sent.eventId);
  const what = sent.what === 'adjust' ? 'O ajuste foi' : 'O pedido de outro roteiro foi';
  return (
    <p className="sb-sent" data-testid="sb-sent" data-read={ev?.readAt ? 'yes' : 'no'}>
      {ev?.readAt
        ? `${what} para o Claude Desktop, e ele leu às ${clock(ev.readAt)}. Os prints novos aparecem aqui.`
        : `${what} para o Claude Desktop às ${clock(sent.at)}. Ele recebe na hora em que consultar o Diretor.`}
    </p>
  );
}

/** Os trechos do roteiro no vídeo montado, para ver tocando (só os que existem na linha do tempo). */
function boardParts(scenes: StoryScene[], total: number): ViewerPart[] {
  return scenes
    .map((sc, i) => ({ id: sc.id, title: `${i + 1}. ${sc.title}`, start: sc.start, end: Math.min(sc.end, total) }))
    .filter((pt) => pt.start < total - 0.05);
}

function ApprovedBoard({ sb, kind }: { sb: Storyboard; kind: AiKind }) {
  const s = useSession();
  const range = markedRange(useMarks());
  const [collapsed, setCollapsed] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  // "Tudo pronto": a confirmação aberta (com a pasta onde o vídeo vai ficar).
  const [confirm, setConfirm] = useState<{ where: string } | null>(null);
  const q = useExportQueue();
  const owner = sb.owner ?? kind;
  const building = chat.running(owner);
  // O vídeo de verdade nos quadros só no projeto em que o roteiro foi feito.
  const live = !building && s.project.clips.length > 0 && (!sb.projectId || sb.projectId === s.project.id);
  const open = range ? (sceneForRange(sb, range.start, range.end)?.id ?? null) : null;
  const parts = live ? boardParts(sb.scenes, projectDuration(s.view)) : [];
  // O ajuste escrito embaixo de cada trecho (na tela grande) fica no próprio roteiro, como o dos prints.
  const asks = parts.map((pt) => ({ pt, sc: sb.scenes.find((x) => x.id === pt.id)! })).filter((a) => a.sc.note?.trim());
  const toOutside = !sb.owner || (owner === 'claude' && outside.goesOutside());
  const busy = !toOutside && chat.running(owner);
  const setNote = (id: string, text: string) => storyboards.update(sb.id, { scenes: updateScene(sb.scenes, id, { note: text }) });
  const pick = (id: string | null) => {
    setViewing(id);
    // O trecho à vista fica marcado na linha do tempo (os pedidos rápidos e a caixa do chat valem para ele).
    const pt = parts.find((x) => x.id === id);
    if (pt) marks.set({ in: pt.start, out: pt.end });
  };
  const adjust = async () => {
    if (!asks.length) return;
    const base = segmentsPrompt(asks.map(({ pt, sc }) => ({ start: pt.start, end: pt.end, ask: sc.note!, clips: clipsInRange(s.project, pt.start, pt.end), scene: sc })));
    const draft = openDraftNote(session.openProposal);
    const prompt = draft ? `${base}\n${draft}` : base;
    const shown = `Ajustar ${asks.length === 1 ? 'o trecho' : `${asks.length} trechos`}: ${asks.map(({ pt, sc }) => `${fmtClock(pt.start)} ${sc.note!.trim()}`).join(' · ')}`;
    // Pediu mudança: o vídeo final de antes (se já tinha clicado em "Tudo pronto") deixa de ser o pronto.
    const clear = () => storyboards.update(sb.id, { scenes: sb.scenes.map((x) => (x.note ? { ...x, note: undefined } : x)), done: undefined });
    if (toOutside) {
      outside.tell('message', prompt, { storyboardId: sb.id }, shown);
      return clear();
    }
    if (!chat.get().cli[owner]) return showToast(`Instale o ${AI_APP[owner]} primeiro.`, true);
    if (busy) return showToast(`Espere o ${AI_LABEL[owner]} terminar a resposta.`);
    if (await chat.send(owner, prompt, [], shown)) clear();
  };
  // O vídeo final do "Tudo pronto" na fila de exportação: fazendo, pronto ou (não saiu / cancelado) de novo o botão.
  const doneItem = sb.done ? q.items().find((x) => x.outPath === sb.done!.file) : undefined;
  const making = doneItem?.state === 'running' || doneItem?.state === 'waiting';
  useEffect(() => {
    if (doneItem?.state === 'failed' || doneItem?.state === 'cancelled') storyboards.update(sb.id, { done: undefined });
  }, [doneItem?.state, sb.id]);
  const finished = !!sb.done && !making && doneItem?.state !== 'failed' && doneItem?.state !== 'cancelled';
  const canFinish = live && parts.length > 0;
  const askReady = async () => {
    if (!canFinish) return;
    setViewing(null);
    const dir = exportQueue.prefs().dir || (await getDefaultDir());
    setConfirm({ where: dir ? shortDir(dir) : '' });
  };
  const finish = async () => {
    setConfirm(null);
    // Acabou: o trecho marcado ao ver as partes sai (a caixa do chat volta a valer para o vídeo todo).
    marks.set({ in: null, out: null });
    const p = session.project;
    const prefs = exportQueue.prefs();
    // O vídeo final: o vídeo com o som, no formato do projeto e com os ajustes da tela Exportar (qualidade, pasta, volume).
    const settings: ExportSettings = { ...prefs, content: 'both', preset: presetFor(p) };
    const r = await queueExport({ project: p, settings, platform: prefs.platform, name: p.name || sb.title });
    if ('error' in r) return showToast(r.error, true);
    storyboards.update(sb.id, { done: { at: Date.now(), file: r.item.outPath } });
    // Roteiro do Claude Desktop: ele fica sabendo que acabou (e para de esperar ajuste).
    if (!sb.owner) outside.tell('message', readyPrompt(sb, r.item.outPath), { storyboardId: sb.id }, `Tudo pronto: ${sb.title}. Fazendo o vídeo final.`);
    showToast('Fazendo o vídeo final. O andamento aparece aqui no roteiro e na tela Exportar.');
  };
  const p0 = s.project;
  const fmt = outputFormat(p0, { ...exportQueue.prefs(), content: 'both', preset: presetFor(p0) });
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
          <Strip
            sb={sb}
            scenes={sb.scenes}
            live={live}
            open={open}
            warnings={{}}
            asked={new Set(asks.map((a) => a.sc.id))}
            onOpen={(sc) => {
              const total = projectDuration(s.project);
              const end = total > sc.start + 0.1 ? Math.min(sc.end, total) : sc.end;
              pickRange(sc.start, end);
              if (parts.some((x) => x.id === sc.id)) setViewing(sc.id);
            }}
          />
          <p className="hint" style={{ margin: '6px 0 0' }}>
            {building ? 'A IA está montando seguindo este roteiro.' : parts.length ? 'Clique num trecho para ver ele tocando e escrever o ajuste.' : 'Clique num trecho para ajustar só ele (ex.: mais energia).'}
          </p>
          {asks.length > 0 && (
            <ul className="sb-parts-asks" data-testid="sb-parts-asks">
              {asks.map(({ pt, sc }) => (
                <li key={sc.id} title={sc.note}>
                  ✎ {pt.title}: {sc.note}
                </li>
              ))}
            </ul>
          )}
          {sb.done && (making || finished) && <ReadyStatus done={sb.done} />}
          {(asks.length > 0 || (canFinish && !making)) && (
            <div className="card-actions">
              {asks.length > 0 && (
                <button className="btn primary next-action" onClick={() => void adjust()} disabled={busy} title="A IA refaz só os trechos em que você escreveu um ajuste" data-testid="sb-parts-adjust">
                  Refazer {asks.length === 1 ? 'o trecho' : `os ${asks.length} trechos`} com o ajuste {Icon.next}
                </button>
              )}
              {canFinish && !making && (
                <button
                  className={`btn ${asks.length || finished ? 'small ghost' : 'primary next-action'}`}
                  onClick={() => void askReady()}
                  title="O vídeo está como você quer: faz o vídeo final (pergunta antes)"
                  data-testid="sb-ready"
                >
                  {finished ? 'Fazer o vídeo de novo' : <>{Icon.check} Tudo pronto</>}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {confirm && (
        <ReadyDialog
          where={confirm.where}
          format={`${fmt.width}×${fmt.height}, ${fmtFps(fmt.fps)} fps`}
          warnings={readyWarnings({ notes: asks.length, draft: session.openProposal?.status === 'active' })}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void finish()}
        />
      )}
      {viewing && (
        <PartViewer
          parts={parts}
          id={viewing}
          ratio={s.view.settings.width / s.view.settings.height}
          label="Trecho"
          placeholder="Não é isso? Escreva o ajuste deste trecho"
          note={(id) => sb.scenes.find((x) => x.id === id)?.note ?? ''}
          onNote={setNote}
          onPick={pick}
          onDone={canFinish && !making ? () => void askReady() : undefined}
        />
      )}
    </div>
  );
}

/** O vídeo final do "Tudo pronto": fazendo (com a porcentagem) ou pronto, com o atalho para a pasta. */
function ReadyStatus({ done }: { done: StoryDone }) {
  const q = useExportQueue();
  const it = q.items().find((x) => x.outPath === done.file);
  const name = done.file.split(/[\\/]/).pop();
  if (it?.state === 'waiting')
    return (
      <p className="sb-ready-status" data-testid="sb-ready-status" data-state="waiting">
        Tudo pronto. O vídeo final está na fila da tela Exportar…
      </p>
    );
  if (it?.state === 'running')
    return (
      <p className="sb-ready-status" data-testid="sb-ready-status" data-state="running">
        Tudo pronto. Fazendo o vídeo final… {Math.floor((it.frame / Math.max(1, it.total)) * 100)}%
      </p>
    );
  return (
    <p className="sb-ready-status done" data-testid="sb-ready-status" data-state="done">
      {Icon.check} Vídeo pronto ({clock(done.at)}):{' '}
      <button type="button" className="link" title={`Mostrar na pasta: ${done.file}`} onClick={() => void window.diretor?.showItem(done.file)}>
        {name}
      </button>
    </p>
  );
}

/** "Tem certeza? Está tudo certo?": o segundo clique do "Tudo pronto", que faz o vídeo final. */
function ReadyDialog({ where, format, warnings, onCancel, onConfirm }: { where: string; format: string; warnings: string[]; onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    openedAt.current = performance.now();
    el.showModal();
    el.querySelector<HTMLButtonElement>('[data-testid=sb-ready-ok]')?.focus();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="ph-confirm sb-ready-dialog"
      aria-labelledby="sb-ready-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      // Fora da caixa fecha, mas não o segundo clique de um clique duplo no "Tudo pronto".
      onPointerDown={(e) => e.target === e.currentTarget && performance.now() - openedAt.current > 400 && onCancel()}
      data-testid="sb-ready-dialog"
    >
      <div className="ph-confirm-box">
        <strong id="sb-ready-title" className="ph-confirm-title">
          Tem certeza? Está tudo certo?
        </strong>
        <p>
          O Diretor faz o vídeo final com o que está na linha do tempo agora ({format}){where ? ` e salva em ${where}` : ''}.
        </p>
        {warnings.map((w) => (
          <p key={w} className="sb-ready-warn" data-testid="sb-ready-warn">
            ⚠ {w}
          </p>
        ))}
        <div className="ph-confirm-actions">
          <button type="button" className="btn lg" onClick={onCancel} data-testid="sb-ready-cancel">
            Ainda não
          </button>
          <button
            type="button"
            className="btn lg primary"
            onClick={() => {
              // Enter segurado ou clique duplo: a confirmação precisa de um clique de verdade, não do mesmo do botão.
              if (performance.now() - openedAt.current > 250) onConfirm();
            }}
            data-testid="sb-ready-ok"
          >
            {Icon.check} Sim, fazer o vídeo
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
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
    const prompt = withOpenDraft(segmentPrompt({ start: range.start, end: range.end, ask, clips: clipsInRange(s.project, range.start, range.end), scene }));
    // O chat está falando com o Claude de fora: o pedido do trecho vai para a caixa dele.
    if (kind === 'claude' && outside.goesOutside()) return void outside.tell('message', prompt, {}, segmentDisplay(range.start, range.end, label));
    if (disabled) return showToast(`Espere o ${AI_LABEL[kind]} terminar a resposta.`);
    if (!chat.get().cli[kind]) return showToast(`Instale o ${AI_APP[kind]} primeiro (botão acima).`, true);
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
      {scoped && <p className="segment-write">Escreva na caixa abaixo como quer este trecho, ou escolha:</p>}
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
    text: withOpenDraft(segmentPrompt({ start: range.start, end: range.end, ask: text, clips: clipsInRange(session.project, range.start, range.end), scene })),
    shown: segmentDisplay(range.start, range.end, text),
  };
}

/** Com um rascunho esperando decisão, o pedido do trecho diz à IA como mandar os dois juntos (senão um apaga o outro). */
function withOpenDraft(prompt: string): string {
  const note = openDraftNote(session.openProposal);
  return note ? `${prompt}\n${note}` : prompt;
}
