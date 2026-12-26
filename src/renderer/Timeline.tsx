import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { isGroup, withMembers } from '../core/attach';
import { type Clip, type Project, type Track, type MediaClip, type MediaItem, type TimelineTag, type VideoClip, VIDEO_ROW_MAX, canHaveVideoFx, clipLabel, in3D, isBehind, isMediaClip, isProjectFps, isSoundTrack, newId, projectDuration, videoRow } from '../core/model';
import { liftedByPlan, plannedMove, plannedMoveOps, videoRowCount } from '../core/videoRows';
import { tagHex, tagTime, tagsByClip } from '../core/tags';
import { barGain, mixTrackOf, soundOff } from '../core/audio/plan';
import { splitCaptionText, tallCaptionY } from '../core/captions';
import { type Op, type TrimEdge, applyOps, clampTrimDelta } from '../core/operations';
import { keyframeAt, propDef } from '../core/properties';
import { isActiveAt } from '../core/render';
import { fmtFps } from '../core/exportSettings';
import { snapToFrame } from '../core/time';
import { transitionLabel, transitionSpans, videoSeams } from '../core/transitions';
import { useSettled } from './settled';
import { TimelineMap, type MapRect } from './TimelineMap';
import { timelineView } from './timelineView';
import { fmtTime, marks, playback, seamSelection, session, setCompare, useMarks, usePlayback, useSeamSelection, useSession } from './store';
import {
  type FitKey,
  anchoredScroll,
  clipAtPlayhead,
  deleteOps,
  fmtRemoved,
  followScroll,
  lockedSplitTrack,
  markedRange,
  shouldFit,
  splitTargets,
  rulerTicks,
  tickStep,
  timelineWidth,
  visibleClips,
  clipRows,
  withIn,
  withOut,
  zoomBounds,
  groupMagnet,
  trimMagnet,
  type MagnetHit,
  MAGNET_PX,
  MAGNET_STRONG_PX,
  pastClickSlop,
  closeGapOps,
  videoGaps,
  trimToPlayheadSpan,
  CLICK_SLOP_PX,
  beatEdges,
  editPoints,
  NEEDLE_GRAB_PX,
  NEEDLE_HEAD_PX,
  NEEDLE_SNAP_PX,
  NEEDLE_STRONG_PX,
  snapNeedle,
  strongEditPoints,
} from './timelineLogic';
import { type CacheRange, renderCache, useRenderCache } from './renderCache';
import { Icon, run, showToast } from './ui';
import { chooseProjectFps } from './projectFps';
import { canDetachAudio, captionToTitles, copySelection, cutSelection, detachAudio, duplicateSelection, freezeAtPlayhead, moveVideoRow, pasteAtPlayhead, pasteEffects, setVideosFront, timelineClipboard, trimHint, trimToPlayhead, groupSelection, ungroupSelection, zoomTimeline } from './editActions';
import { areaSizes } from './areaSizes';
import { shortcutsCard } from './shortcuts';
import { timelineAt, timelineCursor } from './timelineCursor';
import { fxDrag, type FxKind } from './fxDrag';
import { effectName } from '../core/effects';
import { FX_SPAN_MIN, fxSpan } from '../core/clipFx';
import { TitleGallery, titleGallery } from './TitleGallery';
import { BackgroundGallery, backgroundGallery } from './BackgroundGallery';
import { ShapeGallery, shapeGallery } from './ShapeGallery';
import { mapDialog } from './MapDialog';
import { groupFold } from './groupFold';
import { foldedAway, foldsAlone } from '../core/groupFold';
import { EffectGallery, effectGallery } from './EffectGallery';
import { SoundFxGallery } from './SoundFxGallery';
import { followTrim } from './StickPanel';
import { hasSound, soundFxGallery } from './soundFx';
import { soundFxName, soundFxPreset } from '../core/audio/soundFx';
import { kfArea } from './KeyframeArea';
import { barGrid, BarsCanvas, clipWaveGain } from './Wave';
import { useLiveVolume } from './liveVolume';
import { useWaves } from './waves';
import { useTimelinePointer } from './TimelinePointer';
import { createEdgeScroller } from './edgeScroll';
import { TimelineFilmstrip } from './TimelineFilmstrip';
import { autoCaptions, useAutoCaptions } from './autoCaptions';
import { useVoice } from './voice';
import { cursorAnchoredScroll, usePinchZoom } from './pinchZoom';
import './timeline-appearance.css';
import './timeline-map.css';
import { hasSpeedCurve, speedLabel, speedOf } from '../core/speed';
import { beatsOnTimeline, strongBeats, type TimelineMark } from '../core/beats';
import { breaths } from './breaths';
import { pages } from './pages';
import { COVERED_WHOLE, type CoveredVideo, coverageReport, noticeableCovered } from '../core/coverage';
import { imagePool } from './images';
import './auto-captions.css';
import { ClipTagPins, RulerTagPins, TagMenu, type TagLive } from './TimelineTags';
import { deleteSelectedTag, findTag, markWithTag, seekToTag, selectTag, tagMenu, updateTag, useTagSelection } from './tags';

/** Nenhum clipe andando: a agulha usa todas as batidas. */
const NONE: ReadonlySet<string> = new Set();

/**
 * Aperto em cima da agulha (num clipe, numa borda dele ou numa faixa travada): ainda não se sabe se é um clique (que
 * escolhe o clipe e leva a agulha, como sempre) ou se é para arrastar a agulha. Arrastando para o lado, vira `scrub`;
 * para cima ou para baixo, o clipe anda como sempre. `off`: a distância (s) da agulha ao aperto, para ela não pular.
 * `select`: a escolha que o aperto no clipe faria (fica para quando se sabe que é o clipe que anda).
 */
type NeedleHold = { off: number; clipId: string; select: string[] | null };

type DragState = (
  /** `moved`: o ponteiro já passou da folga do clique (CLICK_SLOP_PX); antes disso, soltar é um clique que move a agulha. */
  /** `group`: os clipes que andam juntos ao mover (o clicado e, numa escolha de vários, os outros fora de faixa travada). */
  /**
   * `y0`, `drow` e `behind`: o clipe segue o ponteiro para qualquer lado e, ao soltar, volta para a faixa dele. O vídeo
   * agarrado (`video`) cai na linha da faixa Vídeo que está debaixo do ponteiro (drow linhas acima; negativo, abaixo); a
   * imagem ou a forma agarrada (`graphic`) solta abaixo do meio da faixa Vídeo vai para o fundo (behind true) e acima,
   * para a frente dele (sem o campo, fica onde está). `stuck`: no mover e no aparar, a borda onde o ímã encaixou (a
   * agulha acende; outra ponta ganha a linha guia).
   */
  | { kind: 'move' | 'trimL' | 'trimR'; clipId: string; x0: number; y0: number; dt: number; drow: number; video: boolean; graphic: boolean; behind?: boolean; moved: boolean; group: readonly string[]; needle?: NeedleHold; stuck?: { at: number; needle: boolean } }
  | { kind: 'kf'; clipId: string; t: number; x0: number; dt: number; moved: boolean }
  | { kind: 'seek'; x0: number; needle?: NeedleHold }
  /**
   * A agulha segue o ponteiro (pela régua ou pegando a linha dela), com ímã nas pontas dos clipes (Alt solta). `off`: a
   * distância (s) da agulha ao ponteiro no aperto. Até passar da folga do clique (`moved`), nada anda.
   */
  | { kind: 'scrub'; x0: number; off: number; moved: boolean }
  /** Shift+arrastar na régua: marca o trecho entre o ponto de partida (t0) e o ponteiro. */
  | { kind: 'mark'; t0: number }
  /** A setinha de uma etiqueta: muda o quadro dela (`at0` + `dt`, sem passar de 0 nem de `max`: o fim do clipe ou do vídeo). */
  | { kind: 'tag'; tagId: string; at0: number; max: number; x0: number; dt: number; moved: boolean }
) & { pointerId: number };

/**
 * Até onde (s) chega o que está sendo arrastado para a direita: o fim do grupo que anda ou o novo fim do clipe puxado
 * pela ponta direita. Passando do fim do vídeo, a linha do tempo cresce junto (timelineWidth) e continua rolando.
 */
function dragReach(p: Project, d: DragState | null): number {
  if (!d || (d.kind !== 'move' && d.kind !== 'trimR') || !d.moved) return 0;
  if (d.kind === 'trimR') {
    const c = p.clips.find((x) => x.id === d.clipId);
    return c ? c.start + c.duration + clampTrimDelta(p, c, 'end', d.dt) : 0;
  }
  let end = 0;
  for (const c of p.clips) if (d.group.includes(c.id)) end = Math.max(end, Math.max(0, c.start + d.dt) + c.duration);
  return end;
}

/**
 * Em cima da linha da agulha, o que tem ação própria continua com ela (não pega a agulha): losangos, setinhas, alças
 * do efeito e do som, transições e o botão Renderizar.
 */
const NEEDLE_SKIP = '.kf, .tag-pin, .fx-zone, .fade-knob, .seam-add, .tr-bar, .seam-chip, .render-chip, button';

/** O quadro de uma etiqueta enquanto é arrastada. */
const tagDragAt = (d: Extract<DragState, { kind: 'tag' }>): number => Math.min(d.max, Math.max(0, d.at0 + d.dt));

/**
 * As faixas da linha do tempo. O som de cada vídeo fica dentro do próprio clipe (barrinhas no chão dele); a faixa Áudio
 * só aparece com o som separado de algum vídeo (botão direito → Separar áudio).
 */
/**
 * `back`: a faixa Fundo, embaixo da Vídeo: as imagens e formas de fundo (atrás do vídeo). Ela mostra os clipes da faixa
 * Gráficos que estão atrás do vídeo; a Gráficos (em cima da Vídeo), os que ficam na frente. De cima para baixo, a
 * ordem das faixas é a ordem na imagem: o que está mais alto aparece por cima.
 */
type Lane = { label: string; kind: Track['kind']; back?: boolean };
/**
 * De cima para baixo. A faixa Efeitos fica no alto: o bloco dela pega tudo o que está embaixo (vídeo, imagens, textos
 * e legendas). A Efeitos de som fica em cima dos sons: o bloco dela pega todos os sons do trecho.
 */
const ALL_LANES: Lane[] = [
  { label: 'Efeitos', kind: 'effects' },
  { label: 'Câmera', kind: 'camera' },
  { label: 'Legendas', kind: 'captions' },
  { label: 'Texto', kind: 'text' },
  { label: 'Gráficos', kind: 'graphics' },
  { label: 'Vídeo', kind: 'video' },
  { label: 'Fundo', kind: 'graphics', back: true },
  { label: 'Efeitos de som', kind: 'sfx' },
  { label: 'Áudio', kind: 'voice' },
  { label: 'Sons', kind: 'sounds' },
  { label: 'Música', kind: 'audio' },
];
/** O nome da faixa no data-lane (a Fundo tem o seu: as duas são da faixa Gráficos do projeto). */
const laneKey = (l: Lane): string => (l.back ? 'back' : l.kind);
/**
 * Faixas que só aparecem quando têm clipes (quem não usa o Motion 3D não vê linha a mais). As de efeitos aparecem
 * também com a galeria delas aberta (e arrastando um efeito dela): o lugar de soltar já está à vista antes do arrasto,
 * sem as faixas pularem debaixo do ponteiro.
 */
const OPTIONAL: Track['kind'][] = ['camera', 'graphics', 'effects', 'sfx', 'voice', 'sounds'];
/**
 * Faixas onde clipes sobrepostos descem para uma linha de baixo (ver clipRows), e a altura de cada linha a mais. Nas
 * de som, um áudio por cima de outro fica à vista (os dois tocam juntos).
 */
const STACKED: Lane['kind'][] = ['camera', 'captions', 'text', 'effects', 'graphics', 'sfx', 'voice', 'sounds', 'audio'];
const ROW_H = 42;
/** Faixas baixas (timelineView.dense): as de texto, legenda, imagem, forma e efeito ficam com quase metade da altura. */
const DENSE_ROW_H = 22;
const DENSE_LANE_H = 26;
/** Altura da régua dos tempos (px), igual à do CSS. */
const RULER_H = 28;
/** A faixa Vídeo é mais alta: o clipe leva a imagem em cima e as barrinhas do som embaixo. */
const VIDEO_LANE_H = 58;
/** Música e Áudio também: o nome em cima e as barrinhas embaixo (o bloco tem 40 px, ver timeline-appearance.css). */
const SOUND_LANE_H = 54;
const SOUND_ROW_H = 48;
/** O clipe aparece na faixa `l`: é da faixa do projeto dela e, na Gráficos e na Fundo, está na frente ou atrás do vídeo. */
function inLane(l: Lane, c: Clip, trackId: string | undefined, behindOf: (c: Clip) => boolean): boolean {
  return c.trackId === trackId && (l.kind !== 'graphics' || behindOf(c) === !!l.back);
}

function lanesFor(p: Project, behindOf: (c: Clip) => boolean, show: readonly Track['kind'][] = []): Lane[] {
  return ALL_LANES.filter((l) => {
    if (!OPTIONAL.includes(l.kind) || show.includes(l.kind)) return true;
    const tr = p.tracks.find((t) => t.kind === l.kind);
    return !!tr && p.clips.some((c) => inLane(l, c, tr.id, behindOf));
  });
}

/** Cria no playhead e seleciona o clipe criado (só se a criação deu certo). */
function addAtPlayhead(kind: 'caption' | 'title') {
  const t = playback.get().time;
  const id = newId(kind === 'caption' ? 'cap' : 'ttl');
  const clip = kind === 'caption' ? { kind, id, start: round(t), duration: 2, text: 'Nova legenda' } : { kind, id, start: round(t), duration: 3, text: 'EM MOVIMENTO' };
  const ops: Op[] = [{ op: 'addClip', clip }];
  // A legenda nova nasce no meio da tela (a posição normal dela é embaixo; o Y negativo sobe). Arraste para devolver.
  // No vídeo em pé, ela já nasce no lugar dela (um pouco abaixo do meio, fora do nome da conta).
  const { width, height } = session.view.settings;
  if (kind === 'caption' && !tallCaptionY(width, height)) ops.push({ op: 'setProperty', clipId: id, prop: 'y', value: -Math.round(height * 0.4) });
  if (run(ops, kind === 'caption' ? 'Adicionar legenda' : 'Adicionar título')) session.setSelection({ clipIds: [id] });
}

export function addCaptionAtPlayhead() {
  addAtPlayhead('caption');
}

export function addTitleAtPlayhead() {
  addAtPlayhead('title');
}

/**
 * Legendar pela fala: transcreve o som (o projeto ou o trecho marcado) e cria as legendas. Trabalhando, o próprio
 * botão mostra o andamento (com a barra por trás do texto) e um clique cancela.
 */
function AutoCaptionButton({ marked }: { marked: boolean }) {
  const a = useAutoCaptions();
  const v = useVoice();
  const busy = a.phase !== 'idle';
  const dl = v.download;
  let label = 'Legendar pela fala';
  let pct: number | null = null;
  if (a.phase === 'model') {
    pct = dl?.totalBytes ? Math.floor(((dl.index - 1 + dl.gotBytes / dl.totalBytes) / dl.total) * 100) : null;
    label = dl ? `Baixando a voz${pct !== null ? ` ${pct}%` : '…'}` : 'Preparando a voz…';
  } else if (a.phase === 'audio') label = 'Lendo o som…';
  else if (a.phase === 'listening') {
    // Antes da primeira parte ficar pronta não há número honesto: a faixa clara corre enquanto ouve.
    pct = a.done && a.total ? Math.floor((a.done / a.total) * 100) : null;
    label = pct === null ? 'Ouvindo a fala…' : `Legendando ${pct}%`;
  }
  const title = busy
    ? `${label} Clique para cancelar.`
    : `Ouve a fala ${marked ? 'do trecho marcado' : 'do vídeo'} e cria as legendas com os tempos certos (as que já estavam ${marked ? 'no trecho' : 'no projeto'} dão lugar às novas). Roda no computador, nada é enviado; na primeira vez baixa o modelo de voz (uns 670 MB).`;
  return (
    <button
      className={`btn auto-captions${busy ? ' on busy' : ''}${busy && pct === null ? ' indeterminate' : ''}`}
      title={title}
      aria-label={busy ? `${label}. Cancelar` : 'Legendar pela fala'}
      onClick={() => autoCaptions.toggle()}
      data-testid="auto-captions"
      data-phase={a.phase}
      style={pct !== null ? ({ '--auto-captions-progress': `${pct}%` } as CSSProperties) : undefined}
    >
      {busy ? Icon.stop : Icon.mic}
      <span className="ac-label">{label}</span>
      {/* Na janela média (entre 1001 e 1279 px), só o ícone e o número: a barra de ferramentas não ganha outra linha. */}
      {busy && <span className="ac-short">{pct !== null ? `${pct}%` : '…'}</span>}
    </button>
  );
}

/** Delete: um pedaço de vídeo sai sem deixar buraco (e as legendas vêm junto); ver deleteOps. */
export function deleteSelection() {
  const ids = session.selection.clipIds;
  const ops = deleteOps(session.view, ids);
  if (ops.length) run(ops, ids.length === 1 ? 'Remover clipe' : `Remover ${ids.length} clipes`);
}

/** Delete e o botão da lixeira: com um ponto selecionado, remove só o ponto (todas as propriedades naquele instante). */
export function deleteSelectedKeyframeOrClip() {
  // Com uma emenda selecionada, o Delete tira a transição dela.
  const seam = seamSelection.get();
  if (seam) {
    const a = session.view.clips.find((c) => c.id === seam);
    if (a?.kind === 'video' && a.transitionOut) run([{ op: 'setTransition', clipId: seam, type: null }], 'Tirar transição');
    return;
  }
  // Com uma etiqueta escolhida, o Delete tira a etiqueta (o clipe fica).
  if (deleteSelectedTag()) return;
  const sel = session.selection.keyframe;
  if (sel) {
    const c = session.view.clips.find((x) => x.id === sel.clipId);
    const k = c?.props[sel.prop]?.keyframes.find((x) => x.id === sel.keyframeId);
    if (c && k) {
      const ops: Op[] = [];
      for (const [prop, ap] of Object.entries(c.props))
        for (const x of ap.keyframes) if (Math.abs(x.t - k.t) < 1e-3) ops.push({ op: 'removeKeyframe', clipId: c.id, prop, keyframeId: x.id });
      if (run(ops, 'Remover ponto')) session.setSelection({ clipIds: [c.id] });
      return;
    }
  }
  // Com um trecho marcado, o Delete não tira o clipe inteiro: quem apaga o trecho é o Shift+Delete.
  if (markedRange(marks.get())) return showToast('Há um trecho marcado: Shift+Delete apaga o trecho, e Esc tira a marca.');
  deleteSelection();
}

/** O texto do botão Efeitos de som: o nome todo, "Som" ou só o ícone, o maior que couber na barra numa linha só. */
const SFX_LABELS = ['Efeitos de som', 'Som', ''] as const;

/**
 * Qual texto do botão Efeitos de som cabe: mede a barra com todos os botões no tamanho natural (sem encolher) e
 * troca só o texto deste botão (a letra muda de um computador para outro, então a conta é feita na hora). Quando a
 * barra quebra em duas linhas (janela estreita), o nome todo fica.
 */
function useSfxLabelTier(bar: React.RefObject<HTMLDivElement | null>, btn: React.RefObject<HTMLButtonElement | null>): number {
  const [tier, setTier] = useState(0);
  // Largura do botão sem o texto (bordas, folgas, ícone e o espaço até o texto), medida quando ele tem texto.
  const bare = useRef(50);
  useLayoutEffect(() => {
    const tb = bar.current;
    const b = btn.current;
    if (!tb || !b) return;
    const ctx = document.createElement('canvas').getContext('2d');
    const fit = () => {
      if (getComputedStyle(tb).flexWrap === 'wrap') return (tb.dataset.tight = '0'), setTier(0);
      // Tamanho natural: ninguém encolhe e o espaço vazio do meio não cresce.
      const kids = [...tb.children] as HTMLElement[];
      const prev = kids.map((k) => k.style.flex);
      for (const k of kids) k.style.flex = '0 0 auto';
      const left = tb.getBoundingClientRect().left;
      const own = b.offsetWidth;
      const span = b.querySelector('span');
      if (span) bare.current = own - span.offsetWidth;
      if (ctx) ctx.font = getComputedStyle(b).font;
      const width = (t: string) => (t && ctx ? bare.current + Math.ceil(ctx.measureText(t).width) : 32);
      const room = tb.clientWidth - parseFloat(getComputedStyle(tb).paddingRight || '0') + 1;
      // Ainda não coube com este botão só no ícone: os botões marcados (`tl-tight1`, depois `tl-tight2`) ficam só com o
      // ícone deles, em vez de o texto de um botão qualquer sair cortado.
      let next = -1;
      for (let tight = 0; tight <= 2 && next < 0; tight++) {
        tb.dataset.tight = String(tight);
        const natural = Math.max(0, ...kids.map((k) => k.getBoundingClientRect().right - left));
        next = SFX_LABELS.findIndex((t) => natural - own + width(t) <= room);
        if (next < 0 && tight === 2) next = SFX_LABELS.length - 1;
      }
      kids.forEach((k, i) => (k.style.flex = prev[i]));
      setTier(next);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(tb);
    for (const k of tb.children) if (k !== b) ro.observe(k);
    return () => ro.disconnect();
  }, [bar, btn]);
  return tier;
}

/**
 * O botão Cortar e o menu do botão direito: cortam na agulha, no quadro mais próximo, o que `splitTargets` escolhe
 * (o clipe escolhido; sem nenhum escolhido ali, todas as faixas menos o áudio separado). No "Antes", volta primeiro para o "Depois" no
 * mesmo ponto do vídeo: corta o rascunho onde a pessoa está olhando.
 */
export function splitAtPlayhead(): void {
  splitAt(null);
}

/**
 * Ctrl+B, Ctrl+D e Ctrl+K: cortam na linha que segue o mouse, com ele em cima da linha do tempo; senão, na agulha. Com
 * o mouse na faixa Áudio, só o áudio separado (o vídeo fica inteiro).
 */
export function splitAtCursor(): void {
  splitAt(timelineCursor.time(), timelineCursor.lane());
}

function splitAt(cursor: number | null, lane: string | null = null): void {
  setCompare(false);
  const view = session.view;
  const t = cursor ?? snapToFrame(playback.get().time, view.settings.fps);
  const ids = splitTargets(view, session.selection.clipIds, t, lane);
  if (!ids.length) {
    const locked = lockedSplitTrack(view, session.selection.clipIds, t, lane);
    if (locked) return showToast(`A faixa "${locked}" está travada. Destrave a faixa para cortar.`);
    return showToast(cursor === null ? 'Para cortar, coloque a agulha no meio de um clipe (longe das bordas).' : 'Para cortar, pare o mouse no meio de um clipe (longe das bordas).');
  }
  // Uma legenda dividida também parte o texto: cada pedaço fica com as palavras do seu tempo.
  const ops: Op[] = ids.flatMap((clipId): Op[] => {
    const c = view.clips.find((x) => x.id === clipId);
    const parts = c?.kind === 'caption' ? splitCaptionText(c, t - c.start) : null;
    if (!c || !parts) return [{ op: 'splitClip', clipId, at: t }];
    const pieceId = newId('cap');
    return [
      { op: 'splitClip', clipId, at: t, newId: pieceId },
      { op: 'updateClip', clipId, set: { text: parts[0] } },
      { op: 'updateClip', clipId: pieceId, set: { text: parts[1] } },
    ];
  });
  run(ops, 'Dividir');
}

/**
 * Shift+Delete e o botão Apagar trecho: tira o trecho marcado de todas as faixas e leva a agulha ao começo dele.
 * No "Antes", volta primeiro para o "Depois" (as marcas e a agulha passam a valer no rascunho).
 */
export function deleteMarkedRange(): void {
  setCompare(false);
  const r = markedRange(marks.get());
  if (!r) return showToast('Marque o trecho na régua (Shift+arrastar, ou I e O) para apagar.');
  if (!run([{ op: 'removeRanges', ranges: [r] }], 'Apagar trecho')) return;
  marks.set({ in: null, out: null });
  playback.seek(r[0]);
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Apagar antes (start) e Apagar depois (end) da agulha, ao lado do Cortar: o mesmo que Q/W e Ctrl+Q/Ctrl+P. Com o
 * mouse em cima, a linha do tempo pinta o pedaço que vai sair.
 */
function TrimButton({ side }: { side: 'start' | 'end' }) {
  const before = side === 'start';
  return (
    <button
      className="btn icon"
      title={
        before
          ? 'Apagar antes da agulha: do começo do vídeo até a agulha (todos os pedaços dele), sem deixar buraco. Pelo teclado (Ctrl+Q ou Q), até a linha do mouse.'
          : 'Apagar depois da agulha: da agulha até o fim do vídeo (todos os pedaços dele), sem deixar buraco. Pelo teclado (Ctrl+P ou W), da linha do mouse.'
      }
      aria-label={before ? 'Apagar antes da agulha' : 'Apagar depois da agulha'}
      onClick={() => trimToPlayhead(side)}
      onPointerEnter={() => trimHint.set(side)}
      onPointerLeave={() => trimHint.set(null)}
      data-testid={before ? 'trim-before' : 'trim-after'}
    >
      {before ? Icon.trimBefore : Icon.trimAfter}
    </button>
  );
}

export function Timeline() {
  const s = useSession();
  const mk = useMarks();
  const range = markedRange(mk);
  const view = s.view;
  const fps = view.settings.fps;
  const scrollRef = useRef<HTMLDivElement>(null);
  const titleBtn = useRef<HTMLButtonElement>(null);
  const titlesOpen = useSyncExternalStore(titleGallery.subscribe, titleGallery.get);
  const bgBtn = useRef<HTMLButtonElement>(null);
  const shapesOpen = useSyncExternalStore(shapeGallery.subscribe, shapeGallery.get);
  const shapesBtn = useRef<HTMLButtonElement>(null);
  const bgOpen = useSyncExternalStore(backgroundGallery.subscribe, backgroundGallery.get);
  const fxBtn = useRef<HTMLButtonElement>(null);
  const fxOpen = useSyncExternalStore(effectGallery.subscribe, effectGallery.get);
  const sfxOpen = useSyncExternalStore(soundFxGallery.subscribe, soundFxGallery.get);
  const sfxBtn = useRef<HTMLButtonElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const sfxTier = useSfxLabelTier(toolbarRef, sfxBtn);
  // Saindo da tela Editar, as galerias fecham.
  useEffect(
    () => () => {
      titleGallery.set(false);
      backgroundGallery.set(false);
      shapeGallery.set(false);
      effectGallery.set(false);
      trimHint.set(null);
    },
    [],
  );
  const [pps, setPps] = useState(80); // pixels por segundo
  const [drag, setDrag] = useState<DragState | null>(null);
  /** Rolagem e largura da área da linha do tempo (px): só o que está perto dela é desenhado. */
  const [area, setArea] = useState({ left: 0, width: 0 });
  /** Rolagem para cima e para baixo (a área das faixas inteira): para a régua ficar à vista e para o mapa. */
  const bodyRef = useRef<HTMLDivElement>(null);
  const [vert, setVert] = useState({ top: 0, height: 0 });
  const dense = useSyncExternalStore(timelineView.subscribe, timelineView.dense);
  const tall = useSyncExternalStore(timelineView.subscribe, timelineView.tall);
  // A divisória arrastada depois de aumentar: o botão volta a dizer "Aumentar".
  useSyncExternalStore(areaSizes.subscribe, () => areaSizes.get().timeline);
  const total = Math.max(projectDuration(view), 5);
  const width = timelineWidth(total, pps, area.width, dragReach(view, drag));
  const zb = zoomBounds(total, area.width);
  const draft = s.draftInfo;
  const coverage = useCoverage(view);
  /** O projeto depois de a pessoa parar de mexer: para as barras dos trechos pesados (a conta percorre o projeto todo). */
  const settledView = useSettled(view);

  // A rolagem é lida uma vez por quadro; a largura, quando a área muda de tamanho.
  const readArea = useCallback(() => {
    const el = scrollRef.current;
    if (el) setArea((a) => (a.left === el.scrollLeft && a.width === el.clientWidth ? a : { left: el.scrollLeft, width: el.clientWidth }));
    const body = bodyRef.current;
    if (body) {
      setVert((v) => (v.top === body.scrollTop && v.height === body.clientHeight ? v : { top: body.scrollTop, height: body.clientHeight }));
      // Quanto dá para rolar para baixo: a régua (e o canto dela) desce junto com a rolagem e fica sempre à vista
      // (timeline-map.css: a animação é ligada à rolagem, sem conta a cada quadro).
      body.style.setProperty('--tl-max-y', `${Math.max(0, body.scrollHeight - body.clientHeight)}px`);
    }
  }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current!;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        readArea();
      });
    };
    const ro = new ResizeObserver(readArea);
    ro.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    const body = bodyRef.current;
    if (body) ro.observe(body);
    body?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      body?.removeEventListener('scroll', onScroll);
    };
  }, [readArea]);
  // Zoom pelo controle: a agulha fica no mesmo ponto da tela (fora da área, o meio da área). A rolagem nova é
  // calculada antes de mudar o zoom: depois, o navegador já teria limitado a rolagem à largura nova.
  const pendingScroll = useRef<number | null>(null);
  const zoomTo = (next: number) => {
    const el = scrollRef.current;
    if (!el || next === pps) return;
    pendingScroll.current = anchoredScroll(el.scrollLeft, el.clientWidth, pps, next, playback.get().time);
    setPps(next);
  };
  // +, − e Shift+Z (editActions.zoomTimeline): o mesmo controle, um passo de cada vez (ou caber tudo).
  const zoomRef = useRef({ zoomTo, pps, zb });
  zoomRef.current = { zoomTo, pps, zb };
  useEffect(() => {
    const onZoom = (e: Event) => {
      const how = (e as CustomEvent<'in' | 'out' | 'fit'>).detail;
      const { zoomTo: to, pps: cur, zb: lim } = zoomRef.current;
      const next = how === 'fit' ? lim.fit : cur * (how === 'in' ? 1.5 : 1 / 1.5);
      if (how === 'fit' && scrollRef.current) scrollRef.current.scrollLeft = 0;
      to(Math.min(lim.max, Math.max(lim.min, next)));
    };
    window.addEventListener('diretor:zoom', onZoom);
    return () => window.removeEventListener('diretor:zoom', onZoom);
  }, []);
  // Pinça no touchpad (ou Ctrl + roda do mouse) em cima da linha do tempo: o tempo debaixo do cursor fica parado.
  const panelRef = useRef<HTMLDivElement>(null);
  usePinchZoom(panelRef, (factor, clientX) => {
    const el = scrollRef.current;
    const { pps: cur, zb: lim } = zoomRef.current;
    if (!el) return;
    const next = Math.min(lim.max, Math.max(lim.min, cur * factor));
    if (next === cur) return;
    const x = Math.min(el.clientWidth, Math.max(0, clientX - el.getBoundingClientRect().left));
    // Com a tela ocupada, o próximo pedaço do gesto chega antes de esta pintura sair: ele parte do zoom e da rolagem já
    // pedidos (senão, um pedaço da pinça se perde).
    pendingScroll.current = cursorAnchoredScroll(pendingScroll.current ?? el.scrollLeft, x, cur, next);
    zoomRef.current = { ...zoomRef.current, pps: next };
    setPps(next);
  });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || pendingScroll.current === null) return;
    el.scrollLeft = pendingScroll.current;
    pendingScroll.current = null;
    readArea();
  }, [pps, readArea]);
  // Outro zoom ou outra duração mudam a largura do conteúdo, e o navegador pode ter limitado a rolagem: relê antes de pintar.
  useLayoutEffect(readArea, [width, readArea]);

  // O zoom cabe o projeto inteiro só ao abrir um projeto ou quando a linha do tempo ganha o primeiro clipe:
  // cortes, desfazer e rascunhos não tiram a pessoa do ponto onde está.
  const fitFor = useRef<FitKey | null>(null);
  const empty = view.clips.length === 0;
  // Escondida (em outra tela, como Mídia e Baixar), a linha do tempo não tem largura: o ajuste fica para quando ela aparecer.
  const shown = area.width > 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || el.clientWidth === 0) return;
    const next = { loads: s.loads, empty };
    if (shouldFit(fitFor.current, next)) {
      el.scrollLeft = 0;
      setPps(zoomBounds(total, el.clientWidth).fit);
    }
    fitFor.current = next;
  }, [s.loads, empty, total, shown]);

  // Limites novos (outra duração ou outra largura): o zoom que ficou fora deles volta para dentro.
  useEffect(() => {
    setPps((p) => Math.min(zb.max, Math.max(zb.min, p)));
  }, [zb.min, zb.max]);

  const snap = (t: number) => Math.round(t * fps) / fps;
  const timeAt = (clientX: number) => {
    const r = scrollRef.current!.getBoundingClientRect();
    return Math.max(0, (clientX - r.left + scrollRef.current!.scrollLeft) / pps);
  };
  /** Posição x no conteúdo da linha do tempo (soma a rolagem): o arrasto continua certo quando ela rola. */
  const contentX = (clientX: number) => clientX + (scrollRef.current?.scrollLeft ?? 0);
  /**
   * Pegar a agulha pela linha: se o x da tela está em cima dela (até `reach` px), a distância (s) dela até ali; senão,
   * null. Lida a cada aperto (a agulha anda tocando).
   */
  const needleOffset = (clientX: number, reach = NEEDLE_GRAB_PX): number | null => {
    const el = scrollRef.current;
    if (!el) return null;
    const t = playback.get().time;
    const x = el.getBoundingClientRect().left - el.scrollLeft + t * pps;
    return Math.abs(clientX - x) <= reach ? t - timeAt(clientX) : null;
  };
  const needleAt = useRef(needleOffset);
  needleAt.current = needleOffset;
  /**
   * A agulha segue o ponteiro, com ímã nas pontas dos clipes (Alt solta o ímã). Grudada no fim do projeto
   * (`needleStuck`), a rolagem pela borda para: no zoom de caber tudo, o fim fica perto da borda e a linha do tempo
   * rolaria, levando a agulha para depois do fim.
   */
  const needleStuck = useRef(false);
  /** A agulha arrastada travou numa ponta (ou no fim): ela acende e dá uma piscada, como com o clipe que trava nela. */
  const [needleLock, setNeedleLock] = useState(false);
  const scrubTo = (clientX: number, off: number, free: boolean) => {
    const at = snapNeedle(editPoints(view), timeAt(clientX) + off, NEEDLE_SNAP_PX / pps, fps, free, strongEditPoints(view), NEEDLE_STRONG_PX / pps, beatEdges(view, NONE, pps));
    needleStuck.current = at.stuck === 'end';
    setNeedleLock(at.stuck !== null);
    playback.seek(at.t);
  };
  /** Dois cliques no vazio de uma faixa: definido mais abaixo, onde as faixas desta pintura já existem. */
  const emptyDouble = useRef<(clientX: number, clientY: number, lane: HTMLElement) => void>(() => {});
  const pointer = useTimelinePointer(
    (clientX) => playback.seek(snap(timeAt(clientX))),
    (clientX, clientY, lane) => emptyDouble.current(clientX, clientY, lane),
    {
      // Em cima da linha da agulha, na régua ou numa faixa; o que tem ação própria (losango, setinha, alças do efeito e
      // do som, transição) continua com ela.
      near: (clientX, target) =>
        target instanceof Element &&
        !!target.closest('.ruler, .lane') &&
        !target.closest(NEEDLE_SKIP) &&
        needleOffset(clientX, target.closest('.ruler') ? NEEDLE_HEAD_PX : NEEDLE_GRAB_PX) !== null,
      grab: (pointerId, clientX) => setDrag({ kind: 'scrub', x0: contentX(clientX), off: needleOffset(clientX) ?? 0, moved: true, pointerId }),
    },
  );
  // Soltar um efeito arrastado da galeria: o tempo debaixo do ponteiro (fxDrag.ts).
  const timeAtRef = useRef(timeAt);
  timeAtRef.current = timeAt;
  useEffect(() => timelineAt.register((clientX) => (scrollRef.current ? timeAtRef.current(clientX) : 0)), []);
  // Ctrl+B, Q e W agem na linha que segue o mouse (timelineCursor.ts): aqui fica como ler o tempo debaixo dela.
  useEffect(() =>
    timelineCursor.register({
      time: () => {
        const x = pointer.hoverX();
        return x === null || !scrollRef.current ? null : snap(timeAt(x));
      },
      lane: pointer.hoverLane,
    }),
  );
  // Ímã: ao mover, o clipe (ou as pontas do grupo) trava a 12 px da agulha ou da ponta de outro clipe da mesma faixa
  // (continuando a arrastar, passa; o vídeo empurrado para dentro do outro vai para cima ou para baixo dele) e encaixa
  // a 8 px do zero e das pontas das outras faixas. Alt solta o ímã. O grupo para no 0 s sem mudar a distância entre os
  // clipes.
  const magnet = (group: readonly string[], dt: number, free: boolean): MagnetHit =>
    groupMagnet(view, new Set(group), dt, playback.get().time, MAGNET_PX / pps, free, MAGNET_STRONG_PX / pps, beatEdges(view, new Set(group), pps));
  // O mesmo ímã ao esticar ou encolher pela ponta: ela trava na agulha e nas pontas dos outros clipes (as que não andam
  // junto) e, continuando a arrastar, passa.
  const trimSnap = (d: { kind: string; clipId: string }, dt: number, free: boolean): MagnetHit =>
    trimMagnet(view, d.clipId, d.kind === 'trimL' ? 'start' : 'end', dt, playback.get().time, MAGNET_PX / pps, free, MAGNET_STRONG_PX / pps, beatEdges(view, new Set([d.clipId]), pps));

  // Arrastando até a borda, a linha do tempo rola sozinha; o arrasto se refaz com o último ponto do ponteiro.
  const dragPtr = useRef<{ clientX: number; clientY: number; altKey: boolean } | null>(null);
  const dragMove = useRef<((clientX: number, altKey: boolean, clientY: number) => void) | null>(null);
  const edgeScroller = useRef(createEdgeScroller(
    () => scrollRef.current,
    () => {
      if (dragPtr.current) dragMove.current?.(dragPtr.current.clientX, dragPtr.current.altKey, dragPtr.current.clientY);
      if (needleStuck.current) edgeScroller.stop();
    },
  )).current;
  // Mover: o bloco segue o ponteiro, solto para cima e para baixo (um translate no próprio bloco, sem redesenhar a
  // faixa); na faixa fica o contorno de onde ele vai cair. Para o lado, ele vai onde vai cair (no quadro, com o ímã):
  // chegando na agulha, trava nela de verdade. Medido ao apertar: a altura de cada bloco do grupo e o ponteiro.
  const floatStart = useRef<{ y: number; at: Map<string, { top: number }> } | null>(null);
  /** O deslocamento (s) com que a faixa foi desenhada por último: o bloco já está lá; o translate cobre só a diferença. */
  const paintedDt = useRef(0);
  const floatClips = (dt: number) => {
    const root = scrollRef.current;
    const ptr = dragPtr.current;
    const f = floatStart.current;
    if (!root || !ptr || !f) return;
    // Primeiro lê a altura de cada bloco sem o translate (a faixa pode ter crescido), depois escreve: ler e escrever
    // alternados refariam o layout a cada bloco.
    const moves: { el: HTMLElement; tx: number; ty: number }[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('.clip[data-clip]')) {
      const at = f.at.get(el.dataset.clip ?? '');
      if (!at) continue;
      const tx = Math.round((dt - paintedDt.current) * pps);
      const ty = Math.round(at.top + ptr.clientY - f.y - (el.getBoundingClientRect().top - Number(el.dataset.fy ?? 0)));
      moves.push({ el, tx, ty });
    }
    for (const { el, tx, ty } of moves) {
      el.style.transform = `translate(${tx}px, ${ty}px)`;
      el.dataset.fx = String(tx);
      el.dataset.fy = String(ty);
      el.dataset.floating = '';
    }
  };
  const unfloatClips = () => {
    for (const el of scrollRef.current?.querySelectorAll<HTMLElement>('.clip[data-floating]') ?? []) {
      el.style.transform = '';
      delete el.dataset.floating;
      delete el.dataset.fx;
      delete el.dataset.fy;
    }
  };
  // Depois de cada pintura no meio do arrasto (a faixa mudou, o bloco foi para outra linha), ele volta para o ponteiro.
  useLayoutEffect(() => {
    if (drag?.kind !== 'move' || !drag.moved) return;
    paintedDt.current = drag.dt;
    floatClips(drag.dt);
  });
  /**
   * Onde o clipe agarrado cai, pela altura do ponteiro. Vídeo: a linha da faixa Vídeo debaixo dele (acima da faixa, a
   * de cima de todas; abaixo, por baixo de todas). Imagem e forma: abaixo do meio da faixa Vídeo, fundo; acima, frente.
   */
  const dropLayer = (d: Extract<DragState, { group: readonly string[] }>, clientY: number): { drow: number; behind?: boolean } => {
    const lane = scrollRef.current?.querySelector<HTMLElement>('.lane[data-lane=video]');
    const grabbed = view.clips.find((x) => x.id === d.clipId);
    if (!lane || !grabbed) return { drow: 0 };
    const r = lane.getBoundingClientRect();
    if (d.video) return { drow: laneLayout.current.videoRows - 1 - Math.floor((clientY - r.top) / VIDEO_LANE_H) - videoRow(grabbed) };
    if (!d.graphic) return { drow: 0 };
    const back = clientY > r.top + r.height / 2;
    return { drow: 0, ...(back !== isBehind(grabbed) ? { behind: back } : {}) };
  };
  useEffect(() => {
    if (!drag) {
      edgeScroller.stop();
      dragPtr.current = null;
      needleStuck.current = false;
      setNeedleLock(false);
      unfloatClips();
      return;
    }
    const apply = (clientX: number, altKey: boolean, clientY: number) => {
      if ((drag.kind === 'move' || drag.kind === 'trimL' || drag.kind === 'trimR' || drag.kind === 'seek') && drag.needle) {
        // Apertou em cima da agulha: passando da folga para o lado, ela é que anda; para cima ou para baixo (o vídeo
        // para outra linha, a imagem para o fundo), o clipe anda como sempre.
        const dx = contentX(clientX) - drag.x0;
        const dy = drag.kind === 'move' ? clientY - drag.y0 : 0;
        if (Math.hypot(dx, dy) < CLICK_SLOP_PX) return;
        if (Math.abs(dx) >= Math.abs(dy)) {
          setDrag({ kind: 'scrub', x0: drag.x0, off: drag.needle.off, moved: true, pointerId: drag.pointerId });
          return scrubTo(clientX, drag.needle.off, altKey);
        }
        if (drag.needle.select) session.setSelection({ clipIds: drag.needle.select });
        return setDrag({ ...drag, needle: undefined });
      }
      if (drag.kind === 'seek') return;
      if (drag.kind === 'scrub') {
        const moved = pastClickSlop(drag.moved, contentX(clientX) - drag.x0);
        if (!moved) return;
        if (!drag.moved) setDrag({ ...drag, moved });
        return scrubTo(clientX, drag.off, altKey);
      }
      if (drag.kind === 'mark') {
        // Para qualquer lado: a entrada é a menor das duas pontas.
        const t = snap(timeAt(clientX));
        return marks.set(withOut(withIn(marks.get(), Math.min(drag.t0, t)), Math.max(drag.t0, t)));
      }
      const dx = contentX(clientX) - drag.x0;
      // Mover: o clipe segue o ponteiro para cima e para baixo também (sem trava); a faixa mostra onde ele cai.
      const dy = drag.kind === 'move' ? clientY - drag.y0 : 0;
      // Até passar da folga do clique nada anda: um clique com a mão tremendo um pouco não apara nem move.
      const moved = pastClickSlop(drag.moved, Math.abs(dx) >= Math.abs(dy) ? dx : dy);
      if (drag.kind === 'trimL' || drag.kind === 'trimR') {
        // Esticando ou encolhendo pela ponta: o ímã do mover (agulha e pontas dos outros clipes), Alt solta.
        const hit = moved ? trimSnap(drag, snap(dx / pps), altKey) : null;
        const dt = hit?.dt ?? 0;
        const stuck = hit && hit.at !== null ? { at: hit.at, needle: hit.needle } : undefined;
        const stuckSame = stuck?.at === drag.stuck?.at && stuck?.needle === drag.stuck?.needle;
        if (dt !== drag.dt || moved !== drag.moved || !stuckSame) setDrag({ ...drag, dt, moved, stuck });
        return;
      }
      if (drag.kind !== 'move') {
        const dt = moved ? snap(dx / pps) : 0;
        if (dt !== drag.dt || moved !== drag.moved) setDrag({ ...drag, dt, moved });
        return;
      }
      const hit = moved ? magnet(drag.group, snap(dx / pps), altKey) : null;
      const dt = hit?.dt ?? 0;
      const stuck = hit && hit.at !== null ? { at: hit.at, needle: hit.needle } : undefined;
      const { drow, behind } = moved ? dropLayer(drag, clientY) : { drow: 0, behind: undefined };
      const stuckSame = stuck?.at === drag.stuck?.at && stuck?.needle === drag.stuck?.needle;
      if (dt !== drag.dt || moved !== drag.moved || drow !== drag.drow || behind !== drag.behind || !stuckSame) setDrag({ ...drag, dt, moved, drow, behind, stuck });
      if (moved) floatClips(dt);
    };
    dragMove.current = apply;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointerId) return;
      dragPtr.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      apply(e.clientX, e.altKey, e.clientY);
      if (drag.kind === 'scrub' && needleStuck.current) edgeScroller.stop();
      else if (drag.kind !== 'seek') edgeScroller.update(e.clientX);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointerId) return;
      unfloatClips();
      setDrag(null);
      if (drag.kind === 'mark') return;
      if (drag.kind === 'scrub') {
        // Um clique na cabeça da agulha não a tira do lugar; o resto da régua já a levou no aperto.
        if (drag.moved) scrubTo(e.clientX, drag.off, e.altKey);
        return;
      }
      if ((drag.kind === 'move' || drag.kind === 'trimL' || drag.kind === 'trimR' || drag.kind === 'seek') && drag.needle) {
        // Em cima da agulha, sem arrastar: o clique de sempre (escolhe o clipe e leva a agulha até ali).
        session.setSelection({ clipIds: [drag.needle.clipId] });
        return playback.seek(snap(timeAt(e.clientX)));
      }
      if (drag.kind === 'tag') {
        const tag = findTag(drag.tagId);
        if (!tag) return;
        // Um clique escolhe a etiqueta e leva a agulha ao quadro dela.
        if (!drag.moved || !drag.dt) {
          selectTag(tag.id);
          if (!drag.moved) seekToTag(tag);
          return;
        }
        updateTag(tag.id, { at: tagDragAt(drag) });
        selectTag(tag.id);
        return;
      }
      const dx = contentX(e.clientX) - drag.x0;
      // Um clique (sem arrastar) em qualquer ponto de um clipe, inclusive nas bordas de aparar, leva a agulha para lá.
      // No losango, a agulha já foi para o tempo do ponto ao apertar.
      const moved = pastClickSlop(drag.kind !== 'seek' && drag.moved, drag.kind === 'move' && drag.drow ? Infinity : dx);
      if (!moved) {
        if (drag.kind === 'kf') return;
        // Um clique (sem arrastar) num clipe de uma escolha de vários fica só com ele, como nos outros editores.
        if (drag.kind === 'move' && session.selection.clipIds.length > 1) session.setSelection({ clipIds: [drag.clipId] });
        return playback.seek(snap(timeAt(e.clientX)));
      }
      if (drag.kind === 'seek') return;
      const dt =
        drag.kind === 'move'
          ? magnet(drag.group, snap(dx / pps), e.altKey).dt
          : drag.kind === 'trimL' || drag.kind === 'trimR'
            ? trimSnap(drag, snap(dx / pps), e.altKey).dt
            : snap(dx / pps);
      const drow = drag.kind === 'move' ? drag.drow : 0;
      const behind = drag.kind === 'move' ? drag.behind : undefined;
      if (!dt && !drow && behind === undefined) return;
      const c = view.clips.find((x) => x.id === drag.clipId);
      if (!c) return;
      if (drag.kind === 'move') {
        // Vídeo: cai na linha debaixo do ponteiro. Em cima de outro, arrastado para cima (ou só para o lado), vai para a
        // primeira linha livre acima (fica por cima); arrastado para baixo, entra por baixo e o outro sobe uma linha.
        // Imagem e forma: abaixo do meio da faixa Vídeo, fundo (atrás do vídeo); acima, na frente dele.
        const ids = new Set(drag.group);
        const plan = plannedMove(view, ids, dt, drow, { behind });
        const ops = plannedMoveOps(view, plan);
        if (!ops.length) return;
        const lifted = liftedByPlan(view, ids, plan);
        const layer = ops.find((o) => o.op === 'updateClip' && o.set.behind !== undefined);
        const rowChanged = ops.some((o) => o.op === 'updateClip' && o.set.row !== undefined);
        const label = lifted.length
          ? 'Pôr o vídeo por baixo'
          : layer
            ? behind
              ? 'Mandar para o fundo (atrás do vídeo)'
              : 'Trazer para a frente do vídeo'
            : ops.length > 1
              ? `Mover ${ops.length} clipes`
              : rowChanged
                ? 'Mudar o vídeo de linha'
                : 'Mover clipe';
        if (!run(ops, label)) return;
        const left = session.selection.clipIds.length - drag.group.length;
        if (drag.group.length > 1 && left > 0) showToast(left === 1 ? 'Um clipe está numa faixa travada e ficou no lugar.' : `${left} clipes estão em faixas travadas e ficaram no lugar.`);
        else if (lifted.length) showToast(lifted.length === 1 ? 'O vídeo foi para baixo do outro: o de cima subiu uma linha.' : 'O vídeo foi para baixo dos outros: os de cima subiram uma linha.');
        else if (layer) showToast(behind ? 'Foi para o fundo: fica atrás do vídeo (faixa Fundo).' : 'Voltou para a frente do vídeo.');
        // Solto em cima de outro sem subir o ponteiro: explica por que ele foi para a linha de cima.
        else if (c.kind === 'video' && Math.abs(e.clientY - drag.y0) < VIDEO_LANE_H / 2 && (plan.get(c.id)?.row ?? 0) > videoRow(c))
          showToast('O vídeo subiu para a linha de cima: ele aparece por cima do outro.');
      }
      if (drag.kind === 'trimL' || drag.kind === 'trimR') {
        // Limitado ao arquivo e à duração mínima. Entrada fica no começo, saída no
        // fim, e o resto da animação acompanha o conteúdo (ver trimClip).
        const edge = drag.kind === 'trimL' ? 'start' : 'end';
        const d = clampTrimDelta(view, c, edge, dt);
        if (Math.abs(d) > 1e-6 && run([{ op: 'trimClip', clipId: c.id, edge, delta: d }], edge === 'start' ? 'Aparar início' : 'Aparar fim')) followTrim(c.id);
      }
      if (drag.kind === 'kf') moveKeyframesAt(c, drag.t, dt);
    };
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointerId) return;
      unfloatClips();
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [drag, fps, pps, view]);

  const beatLines = useMemo(() => beatsOnTimeline(view), [view]);
  // A janela desenhada (s): a área visível e mais 300 px de cada lado, para a rolagem não mostrar buraco.
  const t0 = (area.left - 300) / pps;
  const t1 = (area.left + area.width + 300) / pps;
  const step = tickStep(pps);
  const ticks = rulerTicks(step, t0, t1, width / pps);

  // Arrastar uma borda: a prévia é o resultado do próprio trimClip, refeito só quando o quanto a borda anda muda.
  // No vídeo o ripple vale em todas as faixas, então as legendas e os títulos também aparecem onde vão parar.
  // Se o trimClip falharia (por exemplo, numa faixa travada), nada muda até soltar.
  const trim = drag && (drag.kind === 'trimL' || drag.kind === 'trimR') ? drag : null;
  const trimEdge: TrimEdge = trim?.kind === 'trimL' ? 'start' : 'end';
  const trimmed = trim ? view.clips.find((c) => c.id === trim.clipId) : undefined;
  const trimDelta = trim && trimmed ? clampTrimDelta(view, trimmed, trimEdge, trim.dt) : 0;
  const trimId = trim?.clipId;
  /** O que as faixas desenham: a view ou, durante o arrasto de uma borda, a prévia dele. */
  const drawn = useMemo(() => {
    if (!trimId || Math.abs(trimDelta) <= 1e-6) return view;
    try {
      return applyOps(view, [{ op: 'trimClip', clipId: trimId, edge: trimEdge, delta: trimDelta }]).project;
    } catch {
      return view;
    }
  }, [view, trimId, trimEdge, trimDelta]);
  // Mover: o clipe arrastado (e, numa escolha de vários, os outros) anda junto com o ponteiro.
  const moved = drag?.kind === 'move' ? drag : null;
  /** Onde o clipe arrastado (ou a ponta esticada) travou: a agulha acende; outra borda ganha a linha guia. */
  const snapped = (drag?.kind === 'move' || drag?.kind === 'trimL' || drag?.kind === 'trimR') && drag.moved ? drag.stuck : undefined;
  const movingGroup = moved?.group;
  const moving = useMemo(() => new Set(movingGroup ?? []), [movingGroup]);
  // Onde o arrastado vai cair: a linha de cada vídeo (a pedida pelo ponteiro; ocupada, por cima ou por baixo do outro),
  // e se a imagem ou a forma vai para o fundo. As faixas já se desenham assim (o contorno tracejado é o lugar).
  const moving0 = !!moved?.moved;
  const movingDt = moving0 ? moved!.dt : 0;
  const movingDrow = moving0 ? moved!.drow : 0;
  const movingBehind = moving0 ? moved!.behind : undefined;
  const movePlan = useMemo(
    () => (moving0 ? plannedMove(view, moving, movingDt, movingDrow, { behind: movingBehind }) : null),
    [view, moving, moving0, movingDt, movingDrow, movingBehind],
  );
  /** A imagem ou a forma está (ou, no arrasto, vai ficar) atrás do vídeo: aparece na faixa Fundo. */
  const behindOf = (c: Clip) => (c.kind === 'image' || c.kind === 'shape') && (movePlan?.get(c.id)?.behind ?? c.behind === true);
  const movedStart = (c: Clip) => (moved && moving.has(c.id) ? Math.max(0, c.start + moved.dt) : c.start);
  const geom = (c: Clip) => ({ left: movedStart(c) * pps, width: Math.max(4, c.duration * pps) });
  /**
   * Só o que cai na janela desenhada. O que está sendo movido conta pelo lugar para onde vai: segurando na borda, a
   * linha do tempo rola para longe de onde ele estava e ele continua debaixo do ponteiro (antes ele sumia).
   */
  const inWindow = (list: Clip[]) => (moved ? list.filter((c) => movedStart(c) < t1 && movedStart(c) + c.duration > t0) : visibleClips(list, t0, t1));

  // Callbacks estáveis para os blocos (React.memo): leem a view atual pela ref.
  const viewRef = useRef(view);
  /** O que a última pintura desenhou (quantas linhas a faixa Vídeo tem): o arrasto acha a linha debaixo do ponteiro. */
  const laneLayout = useRef({ videoRows: 1 });
  viewRef.current = view;
  const onDown = useCallback((clipId: string, kind: 'move' | 'trimL' | 'trimR', e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || !e.isPrimary) return;
    // Ctrl (ou Shift) + clique junta ou tira o clipe da escolha, sem arrastar: para copiar, mover ou apagar vários.
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const cur = session.selection.clipIds;
      session.setSelection({ clipIds: cur.includes(clipId) ? cur.filter((x) => x !== clipId) : [...cur, clipId] });
      return;
    }
    // Arrastar um clipe que faz parte de uma escolha de vários (Ctrl+A, a caixa de seleção, Ctrl+clique) leva todos
    // juntos; os de faixa travada ficam no lugar.
    const sel = session.selection.clipIds;
    const inGroup = kind === 'move' && sel.length > 1 && sel.includes(clipId);
    // Em cima da agulha, a escolha espera: arrastando para o lado é a agulha que anda, e o clipe não é escolhido.
    const off = needleAt.current(e.clientX);
    const needle: NeedleHold | undefined = off === null ? undefined : { off, clipId, select: inGroup ? null : [clipId] };
    if (!inGroup && !needle) session.setSelection({ clipIds: [clipId] });
    const v = viewRef.current;
    const c = v.clips.find((x) => x.id === clipId);
    if (!c) return;
    const x0 = e.clientX + (scrollRef.current?.scrollLeft ?? 0);
    const locked = new Set(v.tracks.filter((tr) => tr.locked).map((tr) => tr.id));
    const chosen = new Set(sel);
    const group = kind === 'move' ? withMembers(v, inGroup ? v.clips.filter((x) => chosen.has(x.id) && !locked.has(x.trackId)).map((x) => x.id) : [clipId]) : [clipId];
    // Numa faixa travada o clipe não sai do lugar, mas o clique (até na borda) ainda leva a agulha.
    if (locked.has(c.trackId)) return setDrag({ kind: 'seek', x0, needle, pointerId: e.pointerId });
    const video = kind === 'move' && c.kind === 'video';
    const graphic = kind === 'move' && (c.kind === 'image' || c.kind === 'shape') && !isGroup(c);
    setDrag({ kind, clipId, x0, y0: e.clientY, dt: 0, drow: 0, video, graphic, moved: false, group, needle, pointerId: e.pointerId });
    if (kind !== 'move') return;
    // Onde estavam os blocos do grupo que estão na tela (os de fora da janela desenhada não flutuam).
    const at = new Map<string, { top: number }>();
    const inGroupIds = new Set(group);
    for (const el of scrollRef.current?.querySelectorAll<HTMLElement>('.clip[data-clip]') ?? []) {
      if (!inGroupIds.has(el.dataset.clip ?? '')) continue;
      at.set(el.dataset.clip!, { top: el.getBoundingClientRect().top });
    }
    floatStart.current = { y: e.clientY, at };
    paintedDt.current = 0;
  }, []);
  const onKfDown = useCallback((clipId: string, t: number, prop: string, keyframeId: string, e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || !e.isPrimary) return;
    session.setSelection({ clipIds: [clipId], keyframe: { clipId, prop, keyframeId } });
    const v = viewRef.current;
    const c = v.clips.find((x) => x.id === clipId);
    if (!c) return;
    playback.seek(c.start + t);
    if (!v.tracks.find((tr) => tr.id === c.trackId)?.locked) setDrag({ kind: 'kf', clipId, t, x0: e.clientX + (scrollRef.current?.scrollLeft ?? 0), dt: 0, moved: false, pointerId: e.pointerId });
  }, []);
  // Botão direito num losango: "Editar keyframe" abre a área de keyframes já naquele ponto.
  const [kfMenu, setKfMenu] = useState<{ x: number; y: number; clipId: string; prop: string; keyframeId: string } | null>(null);
  const onKfMenu = useCallback((clipId: string, t: number, prop: string, keyframeId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    session.setSelection({ clipIds: [clipId], keyframe: { clipId, prop, keyframeId } });
    const c = viewRef.current.clips.find((x) => x.id === clipId);
    if (c) playback.seek(c.start + t);
    setKfMenu({ x: e.clientX, y: e.clientY, clipId, prop, keyframeId });
  }, []);
  // Botão direito num clipe: as ações dele num lugar que todo mundo procura (com o atalho ao lado, para aprender).
  const [clipMenu, setClipMenu] = useState<{ x: number; y: number; clipId: string; t: number } | null>(null);
  const onClipMenu = useCallback((clipId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!session.selection.clipIds.includes(clipId)) session.setSelection({ clipIds: [clipId] });
    // O instante do clique (para "Marcar com etiqueta aqui"): pela posição dentro do bloco do clipe.
    const c = session.view.clips.find((x) => x.id === clipId);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const t = c ? c.start + Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))) * c.duration : playback.get().time;
    setClipMenu({ x: e.clientX, y: e.clientY, clipId, t });
  }, []);
  useEffect(() => {
    if (!clipMenu) return;
    const close = () => setClipMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [clipMenu]);
  useEffect(() => {
    if (!kfMenu) return;
    const close = () => setKfMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [kfMenu]);

  const trackOf = (kind: string) => view.tracks.find((t) => t.kind === kind);
  const fxDragging = useSyncExternalStore(fxDrag.subscribe, fxDrag.get);
  const showLanes: Track['kind'][] = [];
  if (fxOpen || fxDragging === 'video') showLanes.push('effects');
  if (sfxOpen || fxDragging === 'sound') showLanes.push('sfx');
  // Grupo fechado (um mapa nasce assim): uma barra só, com a seta que abre.
  const foldChosen = useSyncExternalStore(groupFold.subscribe, groupFold.get);
  const away = useMemo(() => foldedAway(drawn, foldChosen, new Set(s.selection.clipIds)), [drawn, foldChosen, s.selection.clipIds]);
  const onView = away.size ? { ...drawn, clips: drawn.clips.filter((c) => !away.has(c.id)) } : drawn;
  const LANES = lanesFor(onView, behindOf, showLanes);
  /** Os clipes de cada faixa (pelo nome dela): a Gráficos e a Fundo dividem os clipes da faixa Gráficos do projeto. */
  const laneClips = new Map<string, Clip[]>();
  for (const l of LANES) {
    const id = trackOf(l.kind)?.id;
    laneClips.set(l.label, onView.clips.filter((c) => inLane(l, c, id, behindOf)));
  }
  const laneRows = new Map<string, ReturnType<typeof clipRows>>();
  for (const l of LANES) if (STACKED.includes(l.kind)) laneRows.set(l.label, clipRows(laneClips.get(l.label) ?? []));
  // Faixa Vídeo: uma linha por camada de vídeo (vídeo por cima de vídeo), a de baixo é a 0 e as de cima ficam em cima.
  // No arrasto, a linha de cada vídeo é onde ele vai cair (e a faixa já cresce se ele for para uma linha nova).
  const videoRowsOf = new Map<string, number>();
  for (const c of drawn.clips) if (c.kind === 'video') videoRowsOf.set(c.id, movePlan?.get(c.id)?.row ?? videoRow(c));
  let videoRows = videoRowCount(drawn.clips);
  for (const r of videoRowsOf.values()) if (r + 1 > videoRows) videoRows = Math.min(VIDEO_ROW_MAX + 1, r + 1);
  laneLayout.current.videoRows = videoRows;
  /** Distância do alto da faixa Vídeo até a linha `row`. */
  const videoRowTop = (row: number) => (videoRows - 1 - row) * VIDEO_LANE_H;
  /** Faixas baixas: só nas faixas sem imagem nem onda dentro do bloco (a Vídeo e as de som continuam altas). */
  const lowLane = (l: Lane) => dense && l.kind !== 'video' && !isSoundTrack(l.kind);
  const rowH = (l: Lane) => (isSoundTrack(l.kind) ? SOUND_ROW_H : lowLane(l) ? DENSE_ROW_H : ROW_H);
  const laneH = (l: Lane) =>
    l.kind === 'video' ? VIDEO_LANE_H * videoRows : (isSoundTrack(l.kind) ? SOUND_LANE_H : lowLane(l) ? DENSE_LANE_H : 48) + ((laneRows.get(l.label)?.count ?? 1) - 1) * rowH(l);
  const rowTop = (l: Lane, clipId: string) => (l.kind === 'video' ? videoRowTop(videoRowsOf.get(clipId) ?? 0) : (laneRows.get(l.label)?.rows.get(clipId) ?? 0) * rowH(l));
  // O mapa (TimelineMap): todas as faixas, de cima para baixo, e a parte delas que está à vista.
  const lanesHeight = LANES.reduce((n, l) => n + laneH(l), 0);
  const mapRects = useRef<() => MapRect[]>(() => []);
  mapRects.current = () => {
    const out: MapRect[] = [];
    let top = 0;
    for (const l of LANES) {
      const h = l.kind === 'video' ? VIDEO_LANE_H : rowH(l);
      for (const c of laneClips.get(l.label) ?? []) out.push({ start: c.start, end: c.start + c.duration, top: top + rowTop(l, c.id), height: h, kind: c.kind });
      top += laneH(l);
    }
    return out;
  };
  const readMapRects = useCallback(() => mapRects.current(), []);
  const mapGeom = useRef({ width, lanes: lanesHeight });
  mapGeom.current = { width, lanes: lanesHeight };
  const goMap = useCallback((fx: number, fy: number) => {
    const el = scrollRef.current;
    const body = bodyRef.current;
    if (el) el.scrollLeft = fx * mapGeom.current.width - el.clientWidth / 2;
    if (body) body.scrollTop = fy * mapGeom.current.lanes - (body.clientHeight - RULER_H) / 2;
  }, []);
  // Sempre à vista enquanto a pessoa não esconder: aparecer e sumir com o zoom faria a prévia mudar de tamanho toda hora.
  // A altura da linha do tempo cresce o tamanho dele (EditorPanels.tsx), então ele não tira faixa.
  const mapOn = useSyncExternalStore(timelineView.subscribe, timelineView.map);
  /** Muda quando o desenho do mapa precisa ser refeito: o projeto parou de mudar, ou as faixas mudaram de altura. */
  const mapStamp = useMemo(() => ({}), [settledView, dense, lanesHeight, videoRows]);
  // Dois cliques no vazio de uma faixa, entre dois clipes: o de depois (e os seguintes) anda para trás e gruda no de
  // antes (closeGapOps). Na faixa Vídeo vale a linha debaixo do ponteiro. A agulha vai para a emenda nova.
  emptyDouble.current = (clientX, clientY, el) => {
    const l = LANES.find((x) => laneKey(x) === el.dataset.lane);
    if (!l) return;
    const row =
      l.kind === 'video' ? Math.max(0, Math.min(videoRows - 1, videoRows - 1 - Math.floor((clientY - el.getBoundingClientRect().top) / VIDEO_LANE_H))) : undefined;
    const id = trackOf(l.kind)?.id;
    const r = closeGapOps(view, view.clips.filter((c) => !away.has(c.id) && inLane(l, c, id, behindOf)), timeAt(clientX), row);
    if (!r) return showToast('Dois cliques num espaço vazio entre dois clipes puxam o de depois para grudar no de antes.');
    if ('error' in r) return showToast(r.error, true);
    if (run(r.ops, 'Fechar espaço vazio')) playback.seek(r.gap[0]);
  };
  const gaps = useMemo(() => (drag ? [] : videoGaps(view)), [view, drag]);
  const aiFlash = useMemo(() => {
    const a = s.lastAiChange;
    return a && Date.now() - a.at < 4000 ? { ids: new Set(a.clipIds), at: a.at } : null;
  }, [s.lastAiChange]);
  const selKf = s.selection.keyframe;
  const selectedKfExists = !!selKf && !!view.clips.find((c) => c.id === selKf.clipId)?.props[selKf.prop]?.keyframes.some((k) => k.id === selKf.keyframeId);
  const selectedIds = new Set(s.selection.clipIds);
  const selectedCount = selectedIds.size;
  // Mouse em cima de Apagar antes/depois: o pedaço do clipe que vai sair fica pintado (o mesmo que Q/W apagariam).
  const hint = useSyncExternalStore(trimHint.subscribe, trimHint.get);
  const hintSide = hint?.side;
  const trimSpan = useMemo(() => {
    if (!hint || !hintSide) return null;
    const t = snapToFrame(playback.get().time, fps);
    // O item do botão direito pinta o que sai do clipe clicado; o botão da barra, o da agulha.
    const c = (hint.clipId && view.clips.find((x) => x.id === hint.clipId)) || clipAtPlayhead(view, s.selection.clipIds, t);
    const span = c && trimToPlayheadSpan(view, c, t, hintSide);
    if (!c || !span) return null;
    // Na borda do clipe, o mesmo recuo do bloco (2 px); na agulha, bem em cima dela.
    const left = span[0] * pps + (hintSide === 'start' ? 2 : 0);
    const right = span[1] * pps - (hintSide === 'end' ? 2 : 0);
    return { clipId: c.id, left, width: Math.max(4, right - left) };
  }, [hint, hintSide, view, s.selection.clipIds, fps, pps]);
  /** Faixas com clipe escolhido (o fundo de cada uma fica um pouco mais claro). */
  const selectedLanes = new Set(LANES.filter((l) => laneClips.get(l.label)?.some((c) => selectedIds.has(c.id))).map((l) => l.label));
  const timelineGridStyle = { width, '--timeline-grid-step': `${step * pps}px` } as CSSProperties;
  // Etiquetas (setinhas num quadro): as da linha do tempo inteira ficam na régua; as presas num clipe, no alto dele.
  const tagSel = useTagSelection();
  const rulerTags = useMemo(() => (view.tags ?? []).filter((t) => !t.clipId), [view.tags]);
  const clipTags = useMemo(() => tagsByClip(view), [view.tags]);
  const tagLive: TagLive = drag?.kind === 'tag' && drag.moved ? { tagId: drag.tagId, at: tagDragAt(drag) } : null;
  /** O quadro marcado por todas as faixas: o da etiqueta sendo arrastada ou o da escolhida. */
  const frameTag = tagLive ? findTag(tagLive.tagId) : tagSel ? findTag(tagSel) : undefined;
  const frameAt = frameTag ? (tagLive ? tagTime(view, { ...frameTag, at: tagLive.at }) : tagTime(view, frameTag)) : null;
  const onTagDown = useCallback((tagId: string, e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || !e.isPrimary) return;
    const tag = findTag(tagId);
    if (!tag) return;
    const v = viewRef.current;
    const clip = tag.clipId ? v.clips.find((c) => c.id === tag.clipId) : undefined;
    if (tag.clipId && !clip) return;
    const max = clip ? clip.duration : Math.max(tag.at, projectDuration(v));
    const x0 = e.clientX + (scrollRef.current?.scrollLeft ?? 0);
    setDrag({ kind: 'tag', tagId, at0: tag.at, max, x0, dt: 0, moved: false, pointerId: e.pointerId });
  }, []);

  return (
    <div className="panel timeline" ref={panelRef}>
      <div className="tl-toolbar" ref={toolbarRef}>
        <button
          className="btn ghost icon"
          title={s.past.length ? `Desfazer: ${s.past[s.past.length - 1].label} (Ctrl+Z)` : 'Desfazer (Ctrl+Z)'}
          disabled={!s.canUndo}
          onClick={() => s.undo()}
          data-testid="undo"
        >
          {Icon.undo}
        </button>
        <button className="btn ghost icon" title="Refazer (Ctrl+Y)" disabled={!s.canRedo} onClick={() => s.redo()}>
          {Icon.redo}
        </button>
        <span className="tl-sep" />
        <button className="btn" title="Cortar na agulha. Pelo teclado (Ctrl+B ou Ctrl+D), corta onde está o mouse na linha do tempo." onClick={splitAtPlayhead} data-testid="split">
          {Icon.scissors} Cortar
        </button>
        <TrimButton side="start" />
        <TrimButton side="end" />
        <button className="btn" title="Congelar o quadro da agulha por 3 s (Shift+F)" onClick={freezeAtPlayhead} data-testid="freeze">
          {Icon.freeze} <span className="tl-tight2">Congelar</span>
        </button>
        <button
          className={`btn ghost${selectedCount > 1 ? ' tl-delete-selection' : ' icon'}`}
          title={
            selectedKfExists
              ? 'Remover ponto selecionado (Delete)'
              : selectedCount > 1
                ? `Apagar ${selectedCount} clipes selecionados (Delete)`
                : 'Remover clipe selecionado (Delete)'
          }
          aria-label={selectedKfExists ? 'Remover ponto selecionado' : selectedCount > 1 ? `Apagar ${selectedCount} clipes` : 'Remover clipe selecionado'}
          disabled={!selectedCount}
          onClick={deleteSelectedKeyframeOrClip}
          data-testid="trash"
        >
          {Icon.trash}{selectedCount > 1 && <span data-testid="timeline-selection-count">{selectedCount}</span>}
        </button>
        <button
          className="btn"
          title={range ? 'Apagar o trecho marcado em todas as faixas (Shift+Delete)' : 'Marque o trecho na régua (Shift+arrastar, ou I e O) para apagar'}
          disabled={!range}
          onClick={deleteMarkedRange}
          data-testid="delete-range"
        >
          {Icon.cutRange} <span className="tl-tight1">Apagar trecho</span>
        </button>
        <span className="tl-sep" />
        <button className="btn" title="Legenda na agulha" onClick={addCaptionAtPlayhead} data-testid="add-caption">
          {Icon.plus} Legenda
        </button>
        <AutoCaptionButton marked={!!range} />
        <button ref={titleBtn} className={`btn ${titlesOpen ? 'on' : ''}`} title="Títulos prontos (T)" onClick={() => titleGallery.toggle()} data-testid="add-title">
          {Icon.text} Título
        </button>
        <TitleGallery anchor={titleBtn} onText={addTitleAtPlayhead} />
        <button ref={shapesBtn} className={`btn ${shapesOpen ? 'on' : ''}`} title="Formas, setas, desenhos e peças prontas (cursor, botão, janela, celular...)" onClick={() => shapeGallery.toggle()} data-testid="add-shape">
          {Icon.shapes} Formas
        </button>
        <ShapeGallery anchor={shapesBtn} />
        <button className="btn" title="Mapa de um país, estado ou cidade: contorno, destaques com número, scanner, rotas e zoom do globo" onClick={() => mapDialog.set('novo')} data-testid="add-map">
          {Icon.world} <span className="tl-tight2">Mapa</span>
        </button>
        <button ref={bgBtn} className={`btn ${bgOpen ? 'on' : ''}`} title="Fundos prontos: cores, degradês, grids e fundos que se mexem" onClick={() => backgroundGallery.toggle()} data-testid="add-background">
          {Icon.grid} <span className="tl-tight2">Fundo</span>
        </button>
        <BackgroundGallery anchor={bgBtn} />
        <button ref={fxBtn} className={`btn ${fxOpen ? 'on' : ''}`} title="Efeitos de vídeo: VHS, anos 80, glitch, hacker, filme antigo, câmera e câmera atravessando" onClick={() => effectGallery.toggle()} data-testid="add-effect">
          {Icon.fx} Efeitos
        </button>
        <EffectGallery anchor={fxBtn} />
        <button
          ref={sfxBtn}
          className={`btn ${sfxOpen ? 'on' : ''} ${SFX_LABELS[sfxTier] ? '' : 'icon'}`}
          title="Efeitos de som no pedaço escolhido: eco, robô, esquilo, voz grave, telefone, distorcido..."
          aria-label="Efeitos de som"
          onClick={() => soundFxGallery.toggle()}
          data-testid="add-sound-fx"
        >
          {Icon.soundFx}
          {SFX_LABELS[sfxTier] && <span>{SFX_LABELS[sfxTier]}</span>}
        </button>
        <SoundFxGallery anchor={sfxBtn} />
        <span style={{ flex: 1 }} />
        {s.activeStep && (
          <span className="hint" title="Pode editar à vontade: o rascunho da IA entra no vídeo e a sua mudança vem por cima. Ctrl+Z desfaz.">
            Rascunho aberto
          </span>
        )}
        <select
          className="input tl-fps"
          aria-label="FPS do projeto"
          title="FPS do projeto: a prévia, a IA e a exportação usam este. Escolhido, não muda sozinho."
          data-testid="timeline-fps"
          value={s.project.fpsChosen ? s.project.settings.fps : ''}
          onChange={(e) => {
            const rate = Number(e.currentTarget.value);
            if (isProjectFps(rate)) chooseProjectFps(rate);
          }}
        >
          {!s.project.fpsChosen && <option value="" disabled>Auto · {fmtFps(s.project.settings.fps)} FPS</option>}
          <option value="30">30 FPS</option>
          <option value="60">60 FPS</option>
        </select>
        <span className="tl-zoom" title="Zoom (+ e −, Ctrl + roda do mouse ou pinça no touchpad; Shift+Z mostra tudo)">
          {Icon.zoom}
          {/* Logarítmico: cada passo multiplica o zoom pelo mesmo tanto, de caber o projeto inteiro até 400 px/s. */}
          <input
            type="range"
            data-testid="zoom"
            min={Math.log2(zb.min)}
            max={Math.log2(zb.max)}
            step={0.01}
            value={Math.min(Math.log2(zb.max), Math.max(Math.log2(zb.min), Math.log2(pps)))}
            onChange={(e) => zoomTo(2 ** Number(e.target.value))}
            style={{ accentColor: 'var(--accent)', width: 120 }}
          />
        </span>
        <button className="btn ghost icon" title="Ver tudo: o projeto inteiro na largura da linha do tempo (Shift+Z)" aria-label="Ver tudo" onClick={() => zoomTimeline('fit')} data-testid="timeline-fit">
          {Icon.fitAll}
        </button>
        <button
          className={`btn ghost icon${dense ? ' on' : ''}`}
          title={dense ? 'Faixas na altura normal' : 'Faixas baixas: cabem quase o dobro de linhas de títulos, legendas, imagens e efeitos'}
          aria-label="Faixas baixas"
          aria-pressed={dense}
          onClick={() => timelineView.toggleDense()}
          data-testid="timeline-dense"
        >
          {Icon.rows}
        </button>
        <button
          className={`btn ghost icon${tall ? ' on' : ''}`}
          title={tall ? 'Linha do tempo na altura de antes' : 'Aumentar a linha do tempo: ela cresce para cima até o máximo'}
          aria-label="Aumentar a linha do tempo"
          aria-pressed={tall}
          onClick={() => timelineView.toggleTall()}
          data-testid="timeline-tall"
        >
          {Icon.tall}
        </button>
        <button
          className={`btn ghost icon${mapOn ? ' on' : ''}`}
          title={mapOn ? 'Esconder o mapa da linha do tempo' : 'Mostrar o mapa: o projeto inteiro numa tirinha embaixo, com um clique leva até o lugar'}
          aria-label="Mapa da linha do tempo"
          aria-pressed={mapOn}
          onClick={() => timelineView.setMap(!mapOn)}
          data-testid="timeline-map-toggle"
        >
          {Icon.map}
        </button>
        <button className="btn ghost icon" title="Atalhos (?)" onClick={() => shortcutsCard.toggle()} data-testid="shortcuts">
          {Icon.keyboard}
        </button>
      </div>
      <div className="tl-body" ref={bodyRef}>
        <div className="tl-heads">
          {/* No canto da régua, ao lado de onde as etiquetas aparecem (a barra de cima já está cheia). */}
          <div className="tl-corner">
            <button
              className="btn ghost tag-add"
              title="Marcar com etiqueta (M): uma setinha no quadro da agulha, na régua ou, com um clipe escolhido, presa nele. No pedido, é só dizer “na etiqueta 1”."
              onClick={() => markWithTag()}
              data-testid="add-tag"
            >
              {Icon.tag} Etiqueta
            </button>
          </div>
          {LANES.map((l) => {
            const tr = trackOf(l.kind);
            const sound = isSoundTrack(l.kind);
            // Na faixa Vídeo, o alto-falante liga e desliga o som de todos os vídeos (os de som separado ficam mudos).
            const videoClips = l.kind === 'video' ? view.clips.filter((c): c is VideoClip => c.kind === 'video' && !c.freeze && !c.detachedAudio) : [];
            const allMuted = videoClips.length > 0 && videoClips.every((c) => c.muted);
            const trackSilent = !!tr && (tr.hidden || tr.muted);
            return (
              <div className={`tl-head${selectedLanes.has(l.label) ? ' has-selection' : ''}${lowLane(l) ? ' low' : ''}${laneH(l) > 64 ? ' multi' : ''}`} key={l.label} data-lane-head={laneKey(l)} style={{ height: laneH(l) }}>
                {sound ? (
                  <button
                    className={`mini ${trackSilent ? 'off' : ''}`}
                    title={trackSilent ? `Ativar o som da faixa ${l.label}` : `Silenciar a faixa ${l.label}`}
                    onClick={() => tr && run([{ op: 'updateTrack', trackId: tr.id, set: trackSilent ? { hidden: false, muted: false } : { muted: true } }], trackSilent ? `Ativar ${l.label.toLowerCase()}` : `Silenciar ${l.label.toLowerCase()}`)}
                    data-testid={`lane-mute-${l.kind}`}
                  >
                    {trackSilent ? Icon.mute : Icon.volume}
                  </button>
                ) : (
                  <button className={`mini ${tr?.hidden ? 'off' : ''}`} title={l.kind === 'graphics' ? 'Mostrar/ocultar (Gráficos e Fundo juntos)' : 'Mostrar/ocultar'} onClick={() => tr && run([{ op: 'updateTrack', trackId: tr.id, set: { hidden: !tr.hidden } }])}>
                    {tr?.hidden ? Icon.eyeOff : Icon.eye}
                  </button>
                )}
                <button className={`mini ${tr?.locked ? 'off' : ''}`} title={l.kind === 'graphics' ? 'Travar/destravar (Gráficos e Fundo juntos)' : 'Travar/destravar'} onClick={() => tr && run([{ op: 'updateTrack', trackId: tr.id, set: { locked: !tr.locked } }])}>
                  {tr?.locked ? Icon.lock : Icon.unlock}
                </button>
                {l.kind === 'video' && (
                  <button
                    className={`mini ${allMuted ? 'off' : ''}`}
                    title={videoClips.length ? (allMuted ? 'Ativar o som dos vídeos' : 'Silenciar o som dos vídeos') : 'Sem vídeos com som'}
                    disabled={!videoClips.length}
                    onClick={() => run(videoClips.map((c) => ({ op: 'updateClip', clipId: c.id, set: { muted: !allMuted } }) as Op), allMuted ? 'Ativar o som dos vídeos' : 'Silenciar o som dos vídeos')}
                    data-testid="lane-mute-video"
                  >
                    {allMuted ? Icon.mute : Icon.volume}
                  </button>
                )}
                <span className="name">{l.label}</span>
              </div>
            );
          })}
        </div>
        <div className="tl-scroll" ref={scrollRef} onScroll={pointer.updateGuide}>
          <div className="tl-inner" style={timelineGridStyle} {...pointer.gridProps}>
            <div
              className="ruler"
              title="Clique para mover a agulha ou arraste para ela correr junto (gruda nas pontas dos clipes; com Alt, não gruda). Shift+arrastar marca um trecho para apagar (ou use I e O)."
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return;
                const t = snap(timeAt(e.clientX));
                // Shift+arrastar marca o trecho (as duas marcas no quadro); sem Shift, arrasta a agulha.
                if (e.shiftKey) {
                  marks.set(withOut(withIn(marks.get(), t), t));
                  return setDrag({ kind: 'mark', t0: t, pointerId: e.pointerId });
                }
                // Na cabeça da agulha, ela fica onde está até arrastar; no resto da régua, vai para o clique.
                const off = needleOffset(e.clientX, NEEDLE_HEAD_PX);
                if (off === null) playback.seek(t);
                setDrag({ kind: 'scrub', x0: contentX(e.clientX), off: off ?? 0, moved: false, pointerId: e.pointerId });
              }}
            >
              {ticks.map((t) => (
                <div key={t} className="tick" style={{ left: t * pps }}>
                  {t % 1 ? '' : fmtTime(t)}
                </div>
              ))}
              <CacheBars project={settledView} pps={pps} t0={t0} t1={t1} />
              <RulerTagPins tags={rulerTags} pps={pps} t0={t0} t1={t1} live={tagLive} selected={tagSel} onTagDown={onTagDown} />
            </div>
            {LANES.map((l) => {
              const tr = trackOf(l.kind);
              const clips = inWindow(laneClips.get(l.label) ?? []);
              return (
                <div
                  className={`lane${selectedLanes.has(l.label) ? ' has-selection' : ''}${lowLane(l) ? ' low' : ''}`}
                  key={l.label}
                  data-lane={laneKey(l)}
                  style={{ height: laneH(l) }}
                  title="Clique para mover a agulha ou arraste a área vazia para selecionar vários clipes. Em cima da agulha, arraste para o lado e ela corre junto. Dois cliques num espaço vazio entre dois clipes puxam o de depois para grudar no de antes."
                >
                  {l.kind === 'video' &&
                    gaps.map(([a, b]) => (
                      // Só o aviso: o clique leva a agulha e os dois cliques fecham, como no resto do vazio (TimelinePointer).
                      <div
                        key={`gap-${a}`}
                        className="gap-mark"
                        style={{ left: a * pps, width: Math.max(6, (b - a) * pps), marginTop: videoRowTop(0) }}
                        title={`Buraco de ${(b - a).toFixed(2).replace('.', ',')} s: fica preto no vídeo. Dois cliques fecham (o que vem depois anda para trás).`}
                        data-testid="gap-mark"
                      />
                    ))}
                  {clips.map((c) => {
                    const g = geom(c);
                    const musicPath = c.kind === 'audio' ? view.media.find((m) => m.id === c.mediaId)?.path : undefined;
                    const videoMedia = c.kind === 'video' ? view.media.find((m) => m.id === c.mediaId) : undefined;
                    const top = rowTop(l, c.id);
                    return (
                      <Fragment key={c.id}>
                        {musicPath && c.kind === 'audio' && (
                          <AudioClipWave clip={c} path={musicPath} left={g.left} width={g.width} top={top} pps={pps} t0={t0} t1={t1} voice={l.kind === 'voice'} />
                        )}
                        {isMediaClip(c) && !(c.kind === 'video' && c.freeze) && <BeatMarks clip={c} beats={view.media.find((m) => m.id === c.mediaId)?.beats} force={view.media.find((m) => m.id === c.mediaId)?.beatForce} left={g.left} width={g.width} top={top} pps={pps} t0={t0} t1={t1} />}
                        {isMediaClip(c) && !(c.kind === 'video' && c.freeze) && <BeatMarks clip={c} beats={view.media.find((m) => m.id === c.mediaId)?.wordStarts} words left={g.left} width={g.width} top={top} pps={pps} t0={t0} t1={t1} />}
                        {/* Arrastando: o bloco segue o ponteiro e aqui fica o contorno de onde ele vai cair. */}
                        {moving0 && moving.has(c.id) && (
                          <div className="drop-ghost" style={{ left: g.left + (g.width > 12 ? 2 : 0), width: g.width - (g.width > 12 ? 4 : 0), marginTop: top }} data-testid="drop-ghost" aria-hidden="true" />
                        )}
                        <ClipBlock
                        clip={c}
                        left={g.left}
                        width={g.width}
                        top={top}
                        voice={l.kind === 'voice'}
                        pps={pps}
                        videoMedia={videoMedia}
                        viewportLeft={videoMedia ? area.left : 0}
                        viewportWidth={videoMedia ? area.width : 0}
                        selected={selectedIds.has(c.id)}
                        folded={isGroup(c) ? (foldChosen.get(c.id) ?? foldsAlone(drawn, c)) : undefined}
                        covered={coverage.get(c.id)}
                        isNewDraft={draft.addedClipIds.has(c.id)}
                        draftKfs={draft.keyframeIds}
                        selectedKf={selKf?.clipId === c.id ? selKf : undefined}
                        kfDrag={drag?.kind === 'kf' && drag.clipId === c.id ? drag : null}
                        onKfMenu={onKfMenu}
                        onClipMenu={onClipMenu}
                        aiFlash={aiFlash && aiFlash.ids.has(c.id) ? aiFlash.at : undefined}
                        tags={clipTags.get(c.id)}
                        tagSel={tagSel}
                        tagLive={tagLive}
                        onTagDown={onTagDown}
                        onDown={onDown}
                        onKfDown={onKfDown}
                        />
                      </Fragment>
                    );
                  })}
                  {trimSpan && clips.some((c) => c.id === trimSpan.clipId) && (
                    <div
                      className="clip removed trim-hint"
                      style={{ left: trimSpan.left, width: trimSpan.width, marginTop: rowTop(l, trimSpan.clipId) }}
                      data-testid="trim-hint"
                    >
                      <span className="label">Vai sair</span>
                    </div>
                  )}
                  {draft.range
                      .filter((r) => clips.some((c) => c.id === r.clipId) && !draft.addedClipIds.has(r.clipId))
                      .map((r) => {
                        const c = clips.find((x) => x.id === r.clipId)!;
                        const g = geom(c);
                        const left = Math.max(g.left, r.start * pps - 8);
                        const right = Math.min(g.left + g.width, Math.max(r.end * pps + 8, left + 60));
                        return (
                          <div key={`dz-${r.clipId}`} className="draft-zone" style={{ left, width: Math.max(40, right - left), marginTop: rowTop(l, r.clipId) }} title="Trecho que o rascunho do Claude muda">
                            <span className="tag">Rascunho da IA</span>
                          </div>
                        );
                      })}
                  {/* Com corte ou empurrão no rascunho, as posições do projeto não valem mais na view. */}
                  {!draft.ripple &&
                    visibleClips(s.project.clips.filter((c) => draft.removedClipIds.has(c.id) && inLane(l, c, tr?.id, behindOf)), t0, t1).map((c) => (
                      <div key={`rm-${c.id}`} className="clip removed" style={{ left: c.start * pps, width: Math.max(4, c.duration * pps) }} title="O rascunho do Claude remove este clipe">
                        <span className="label">Remoção proposta · {clipLabel(c)}</span>
                      </div>
                    ))}
                  {l.kind === 'video' &&
                    visibleClips(draft.seams.map((seam, i) => ({ ...seam, i, start: seam.at, duration: 0 })), t0, t1).map((seam) => (
                      <div
                        key={`seam-${seam.i}`}
                        className="seam-chip"
                        style={{ left: seam.at * pps, marginTop: videoRowTop(0) }}
                        title={`Corte do rascunho: ${fmtRemoved(seam.removed)}. Clique para ver o corte.`}
                        // A agulha vai 1 s antes da emenda, para tocar passando pelo corte. A emenda é um tempo do
                        // rascunho: no "Antes", a prévia volta primeiro para o "Depois".
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setCompare(false);
                          playback.seek(Math.max(0, seam.at - 1));
                        }}
                      >
                        {fmtRemoved(seam.removed)}
                      </div>
                    ))}
                  {l.kind === 'video' && <SeamMarks project={drawn} pps={pps} t0={t0} t1={t1} draftIds={draft.clipIds} topOf={(id) => rowTop(l, id)} />}
                </div>
              );
            })}
            {range ? (
              <div className="range-band" style={{ left: range[0] * pps, width: (range[1] - range[0]) * pps }} />
            ) : (
              <>
                {mk.in !== null && <div className="mark-in" style={{ left: mk.in * pps }} />}
                {mk.out !== null && <div className="mark-out" style={{ left: mk.out * pps }} />}
              </>
            )}
            {frameTag && frameAt !== null && (
              <div className="tag-frame" style={{ '--tag': tagHex(frameTag.color), left: frameAt * pps } as CSSProperties} data-testid="tag-frame" />
            )}
            <div ref={pointer.guide} className="tl-guide" data-testid="timeline-hover-guide" aria-hidden="true" hidden />
            <div ref={pointer.marquee} className="tl-marquee" data-testid="timeline-marquee" aria-hidden="true" hidden />
            {/* O clipe arrastado (ou a ponta esticada) travou na ponta de outro (ou no zero): a linha guia mostra onde. Na
                agulha, ela acende. */}
            {snapped && !snapped.needle && (
              <div key={snapped.at} className="tl-snap" style={{ left: snapped.at * pps }} data-testid="snap-line" aria-hidden="true" />
            )}
            <BeatLines marks={beatLines} pps={pps} t0={t0} t1={t1} />
            <Playhead
              pps={pps}
              scrollRef={scrollRef}
              follow={!drag}
              grabbed={drag?.kind === 'scrub' && drag.moved}
              stuck={!!snapped?.needle || (drag?.kind === 'scrub' && drag.moved && needleLock)}
            />
          </div>
        </div>
      </div>
      {mapOn && (
        <TimelineMap
          rects={readMapRects}
          stamp={mapStamp}
          seconds={width / pps}
          contentHeight={lanesHeight}
          view={{ x: area.left / width, w: area.width / width, y: vert.top / Math.max(1, lanesHeight), h: Math.max(0, vert.height - RULER_H) / Math.max(1, lanesHeight) }}
          onGo={goMap}
        />
      )}
      {clipMenu && <ClipMenu menu={clipMenu} close={() => setClipMenu(null)} />}
      <TagMenu />
      {kfMenu && (
        <div className="ctx-menu" style={{ left: kfMenu.x, top: kfMenu.y }} onPointerDown={(e) => e.stopPropagation()} data-testid="kf-menu">
          <button
            data-testid="kf-menu-edit"
            onClick={() => {
              kfArea.openAt(kfMenu.clipId, kfMenu.prop, kfMenu.keyframeId);
              setKfMenu(null);
            }}
          >
            Editar keyframe
          </button>
          <button
            onClick={() => {
              run([{ op: 'removeKeyframe', clipId: kfMenu.clipId, prop: kfMenu.prop, keyframeId: kfMenu.keyframeId }], 'Remover ponto');
              setKfMenu(null);
            }}
          >
            Remover ponto
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * As emendas da faixa Vídeo: a transição de cada uma (uma barrinha sobre o corte, do tamanho dela) ou, sem
 * transição, um "+" pequeno para escolher uma. Clicar seleciona a emenda e o painel mostra a transição.
 */
function SeamMarks({ project, pps, t0, t1, draftIds, topOf }: { project: Project; pps: number; t0: number; t1: number; draftIds: ReadonlySet<string>; topOf: (clipId: string) => number }) {
  const sel = useSeamSelection();
  const spans = new Map(transitionSpans(project).map((sp) => [sp.a.id, sp]));
  const pick = (aId: string, e: React.PointerEvent) => {
    e.stopPropagation();
    session.setSelection({ clipIds: [] });
    seamSelection.set(aId);
  };
  return (
    <>
      {videoSeams(project)
        .filter((sm) => sm.at >= t0 - 5 && sm.at <= t1 + 5)
        .map(({ a, at }) => {
          const sp = spans.get(a.id);
          if (!sp)
            return (
              <div
                key={`add-${a.id}`}
                className={`seam-add ${sel === a.id ? 'sel' : ''}`}
                style={{ left: at * pps, marginTop: topOf(a.id) }}
                title="Pôr uma transição nesta emenda"
                onPointerDown={(e) => pick(a.id, e)}
                data-testid="seam-add"
              >
                +
              </div>
            );
          const hold = sp.holdA > 0.001 || sp.holdB > 0.001;
          const label = transitionLabel({ type: sp.type, duration: sp.duration, direction: sp.direction });
          return (
            <div
              key={`tr-${a.id}`}
              className={`tr-bar ${sel === a.id ? 'sel' : ''} ${hold ? 'hold' : ''} ${draftIds.has(a.id) ? 'draft' : ''}`}
              style={{ left: sp.t0 * pps, width: Math.max(12, sp.duration * pps), marginTop: topOf(a.id) }}
              title={`Transição: ${label}${hold ? '. Falta sobra no vídeo: um quadro fica parado durante parte dela.' : ''} Clique para editar.`}
              onPointerDown={(e) => pick(a.id, e)}
              data-testid="transition-bar"
            >
              <span>{sp.duration * pps > 70 ? label : ''}</span>
            </div>
          );
        })}
    </>
  );
}

/**
 * A agulha assina o relógio sozinha: tocar o vídeo redesenha só ela, não a linha do tempo inteira. Quando ela sai
 * da área (tocando, Fim, Início, setas), a linha do tempo rola atrás dela; só quando o tempo muda, então um zoom
 * ou o fim de um arrasto não fazem a rolagem pular.
 */
function Playhead({ pps, scrollRef, follow, grabbed, stuck }: { pps: number; scrollRef: React.RefObject<HTMLDivElement>; follow: boolean; grabbed: boolean; stuck: boolean }) {
  const pb = usePlayback();
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && follow) el.scrollLeft = followScroll(el.scrollLeft, el.clientWidth, pb.time * pps, pb.playing ? 16 : 0);
  }, [pb.time]);
  // Arrastando, ela fica acesa, como com o mouse em cima dela. Um clipe arrastado que travou nela a faz piscar (stuck).
  return <div className={`playhead${grabbed ? ' grabbed' : ''}${stuck ? ' stuck' : ''}`} style={{ left: pb.time * pps }} data-testid="playhead" />;
}

function moveKeyframesAt(c: Clip, t: number, dt: number) {
  const ops: Op[] = [];
  const nt = round(Math.min(Math.max(0, t + dt), c.duration));
  for (const [prop, ap] of Object.entries(c.props)) {
    for (const k of ap.keyframes) {
      if (Math.abs(k.t - t) < 1e-3) ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: nt, v: k.v, keyframeId: k.id });
    }
  }
  if (ops.length) run(ops, 'Mover ponto de animação');
}

/** Um bloco por clipe. Só redesenha quando as próprias props mudam: rolar e tocar não redesenham os que já estão na tela. */
const ClipBlock = memo(function ClipBlock(props: {
  clip: Clip;
  left: number;
  width: number;
  /** Deslocamento da linha (clipes sobrepostos na mesma faixa), em px. */
  top: number;
  /** Clipe de áudio na faixa Áudio (o som separado de um vídeo): outra cor que a música. */
  voice?: boolean;
  pps: number;
  videoMedia?: MediaItem;
  /** Vídeo escondido atrás de imagens ou formas (trechos, quanto e por quem): a faixa listrada no clipe. */
  covered?: CoveredVideo & { names: string };
  viewportLeft: number;
  viewportWidth: number;
  selected: boolean;
  /** Grupo: fechado (só a barra dele) ou com as camadas de dentro à vista. */
  folded?: boolean;
  isNewDraft: boolean;
  draftKfs: ReadonlySet<string>;
  /** O ponto selecionado, só quando é deste clipe. */
  selectedKf?: { clipId: string; prop: string; keyframeId: string };
  kfDrag: { t: number; dt: number } | null;
  onDown: (clipId: string, kind: 'move' | 'trimL' | 'trimR', e: React.PointerEvent) => void;
  onKfDown: (clipId: string, t: number, prop: string, keyframeId: string, e: React.PointerEvent) => void;
  onKfMenu: (clipId: string, t: number, prop: string, keyframeId: string, e: React.MouseEvent) => void;
  onClipMenu: (clipId: string, e: React.MouseEvent) => void;
  /** Quando a IA mexeu neste clipe agora há pouco (aplicado direto): ele pisca uma vez. */
  aiFlash?: number;
  /** As etiquetas presas neste clipe: as setinhas no alto dele. */
  tags?: TimelineTag[];
  tagSel: string | null;
  tagLive: TagLive;
  onTagDown: (tagId: string, e: React.PointerEvent) => void;
}) {
  const { clip: c } = props;
  // Um losango por instante (agrupa propriedades no mesmo tempo).
  // Os pontos do rastreio (muitos, um a cada curva do caminho) viram pontinhos: a linha do tempo fica limpa.
  const diamonds = new Map<string, { t: number; prop: string; id: string; draft: boolean; sel: boolean; track: boolean; names: string[]; groups: string[] }>();
  for (const [prop, ap] of Object.entries(c.props)) {
    for (const k of ap.keyframes) {
      const key = k.t.toFixed(3);
      const m = diamonds.get(key);
      const draft = props.draftKfs.has(k.id);
      const sel = props.selectedKf?.keyframeId === k.id;
      const track = k.group === 'rastreio';
      // O losango seleciona o ponto que a prévia mostra nesse instante.
      const name = propDef(prop)?.label ?? prop;
      const group = k.group ? (KF_GROUP_LABEL[k.group] ?? k.group) : '';
      if (!m) diamonds.set(key, { t: k.t, prop, id: keyframeAt(ap, k.t)?.id ?? k.id, draft, sel, track, names: [name], groups: group ? [group] : [] });
      else {
        m.draft ||= draft;
        m.sel ||= sel;
        m.track &&= track;
        if (!m.names.includes(name)) m.names.push(name);
        if (group && !m.groups.includes(group)) m.groups.push(group);
      }
    }
  }
  const label = clipLabel(c);
  const inset = props.width > 12 ? 2 : 0;
  return (
    <>
      <div
        className={`clip ${c.kind === 'audio' ? (props.voice ? 'music voice-audio' : 'music') : c.kind} ${c.kind === 'video' && c.freeze ? 'freeze' : ''} ${c.kind === 'video' && hasClipWave(c, props.videoMedia) ? 'with-wave' : ''} ${props.selected ? 'selected' : ''} ${isGroup(c) ? 'group' : ''} ${props.isNewDraft ? 'draft-new' : ''}`}
        title={c.kind === 'video' && c.freeze
          ? 'Quadro parado. Estique a borda para durar mais. Ctrl ou Shift + clique seleciona vários clipes.'
          : 'Ctrl ou Shift + clique seleciona vários clipes.'}
        style={{ left: props.left + inset, width: props.width - 2 * inset, marginTop: props.top }}
        onPointerDown={(e) => props.onDown(c.id, 'move', e)}
        onContextMenu={(e) => props.onClipMenu(c.id, e)}
        data-clip={c.id}
        data-animated={diamonds.size > 0 || undefined}
      >
        {c.kind === 'video' && props.videoMedia && (
          <TimelineFilmstrip
            clip={c} media={props.videoMedia} left={props.left} width={props.width}
            pps={props.pps} viewportLeft={props.viewportLeft} viewportWidth={props.viewportWidth}
          />
        )}
        {c.kind === 'video' && hasClipWave(c, props.videoMedia) && (
          <VideoClipWave
            clip={c}
            path={props.videoMedia!.path}
            left={props.left}
            inset={inset}
            pps={props.pps}
            viewportLeft={props.viewportLeft}
            viewportWidth={props.viewportWidth}
          />
        )}
        {props.aiFlash !== undefined && <i key={props.aiFlash} className="ai-flash" title="A IA mexeu aqui agora (Ctrl+Z desfaz)" />}
        {props.tags && (
          <ClipTagPins tags={props.tags} start={c.start} pps={props.pps} inset={inset} live={props.tagLive} selected={props.tagSel} onTagDown={props.onTagDown} />
        )}
        {props.covered && <CoveredZones clip={c} covered={props.covered} pps={props.pps} />}
        <div className="handle l" onPointerDown={(e) => props.onDown(c.id, 'trimL', e)} />
        <span className="label">
          {props.isNewDraft ? 'Rascunho da IA · ' : ''}
          {in3D(c) && <i className="d3">3D</i>}
          {props.folded !== undefined && (
            <button
              className="grp-fold"
              title={props.folded ? 'Mostrar as camadas de dentro deste grupo' : 'Guardar as camadas de dentro numa barra só (o vídeo não muda)'}
              aria-expanded={!props.folded}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => groupFold.toggle(c.id, !props.folded)}
              data-testid="group-fold"
            >
              {props.folded ? '▸' : '▾'} grupo
            </button>
          )}
          {c.kind === 'video' && c.freeze && <i className="fz">{Icon.freeze}</i>}
          {c.kind === 'effect' && <i className="fz">{Icon.fx}</i>}
          {c.kind === 'sfx' && <i className="fz sfx-ico-tl">{soundFxPreset(c.soundFx.preset)?.icon}</i>}
          {props.covered && props.covered.fraction >= COVERED_WHOLE && (
            <i className="d3 cov" title={coveredTitle(props.covered)} data-testid="clip-covered-tag">
              coberto
            </i>
          )}
          {(speedOf(c) !== 1 || hasSpeedCurve(c)) && (
            <i className="d3 sp" title={hasSpeedCurve(c) ? 'A velocidade muda no meio do clipe (curva); o número é a média' : speedOf(c) < 1 ? 'Câmera lenta' : 'Acelerado'} data-testid="clip-speed-tag">
              {hasSpeedCurve(c) ? '~' : ''}
              {speedLabel(speedOf(c))}
            </i>
          )}
          {label}
        </span>
        <div className="handle r" onPointerDown={(e) => props.onDown(c.id, 'trimR', e)} />
        {(c.kind === 'audio' || (c.kind === 'video' && !c.freeze && !c.detachedAudio)) && props.width >= 48 && <FadeHandles clip={c} pps={props.pps} selected={props.selected} />}
        {canHaveVideoFx(c) && c.videoFx && <InnerFx clip={c} kind="video" pps={props.pps} inset={inset} selected={props.selected} />}
        {isMediaClip(c) && c.soundFx && <InnerFx clip={c} kind="sound" pps={props.pps} inset={inset} selected={props.selected} />}
      </div>
      {[...diamonds.values()].map((m) => {
        const t = props.kfDrag && Math.abs(props.kfDrag.t - m.t) < 1e-3 ? m.t + props.kfDrag.dt : m.t;
        return (
          <div
            key={m.id}
            className={`kf ${m.track ? 'track' : ''} ${m.draft ? 'draft' : ''} ${m.sel ? 'sel' : ''}`}
            style={{ left: props.left + t * props.pps, marginTop: props.top }}
            title={`${m.groups.length ? `${m.groups.join(', ')} · ` : ''}${m.names.join(', ')} · ${fmtTime(props.clip.start + t)} · arraste para mudar o tempo; botão direito: Editar keyframe`}
            onPointerDown={(e) => props.onKfDown(c.id, m.t, m.prop, m.id, e)}
            onContextMenu={(e) => props.onKfMenu(c.id, m.t, m.prop, m.id, e)}
          />
        );
      })}
    </>
  );
});

/**
 * Faixas do cache de render, embaixo da régua: verde é trecho já renderizado (a
 * prévia toca o arquivo pronto, liso); laranja é trecho pesado, que o Diretor
 * prepara sozinho (o andamento cancela num clique; o clique no laranja passa ele na frente).
 */
function CacheBars({ project, pps, t0, t1 }: { project: Project; pps: number; t0: number; t1: number }) {
  const rc = useRenderCache();
  const ranges = rc.ranges(project).filter((r) => r.end >= t0 && r.start <= t1);
  const why = (r: CacheRange) => (r.reasons.length ? ` (${r.reasons.join(', ')})` : '');
  return (
    <>
      {ranges.map((r) => {
        const left = r.start * pps;
        const width = Math.max(3, (r.end - r.start) * pps);
        const title =
          r.state === 'ready'
            ? 'Trecho pronto: tocando, a prévia mostra o arquivo dele, liso. O vídeo exportado continua saindo do original.'
            : r.state === 'rendering'
              ? `Preparando o trecho${why(r)}. Espera sozinho quando você dá play ou edita. Clique para cancelar.`
              : `Trecho pesado${why(r)}. O Diretor prepara sozinho quando você para de mexer. Clique para este passar na frente.`;
        return (
          <div key={r.key} className={`cache-bar ${r.state}`} style={{ left, width }} title={title} data-testid={`cache-${r.state}`}>
            {r.state !== 'ready' && (
              <button
                className="render-chip"
                title={title}
                data-testid="render-chip"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => (r.state === 'rendering' ? void renderCache.skip(project) : renderCache.request(project, r.key))}
              >
                {r.state === 'rendering' ? `Preparando ${Math.round((r.progress ?? 0) * 100)}%` : 'Pesado'}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

const subscribeSession = (fn: () => void) => session.subscribe(fn);
/** O que do mixer muda a altura das barrinhas de um clipe (a faixa dele, a do fader que vale para ele e o Geral). */
const waveMixKey = (p: Project, c: MediaClip) => {
  const t = p.tracks.find((x) => x.id === c.trackId);
  const m = mixTrackOf(p, c);
  return `${t?.gainDb ?? 0}|${t?.muted ? 1 : 0}|${t?.hidden ? 1 : 0}|${m?.gainDb ?? 0}|${m?.muted ? 1 : 0}|${p.audio?.masterDb ?? 0}`;
};

/**
 * As barrinhas de um pedaço de som que dá para ver ([t0, t1] em segundos), com o volume e o mixer. Elas ficam presas
 * numa grade que começa no começo do clipe: rolar a linha do tempo não faz as barrinhas tremerem.
 */
function useClipBars(c: MediaClip, path: string, pps: number, t0: number, t1: number) {
  const w = useWaves();
  const peaks = w.peaks(path);
  const { pitch } = barGrid(window.devicePixelRatio || 1);
  const k0 = Math.max(0, Math.floor(((t0 - c.start) * pps) / pitch));
  const k1 = Math.min(Math.ceil((c.duration * pps) / pitch), Math.ceil(((t1 - c.start) * pps) / pitch));
  const bars = Math.max(0, k1 - k0);
  /** Onde a primeira barrinha à vista começa e onde a última termina (px do começo do clipe). */
  const x0 = k0 * pitch;
  const x1 = k1 * pitch;
  // As barrinhas sobem e descem com o volume do pedaço (e os pontos dele) e encolhem com o mixer abaixado (que não muda o clipe).
  const mix = useSyncExternalStore(subscribeSession, () => waveMixKey(session.view, c));
  // Com a barrinha de Volume (ou a linha amarela) sendo arrastada, elas encolhem ou crescem junto, antes de soltar.
  const live = useLiveVolume(c.id);
  const sp = speedOf(c);
  const piece = useMemo(
    () =>
      peaks && bars > 0
        ? { peaks, src0: c.in + (x0 / pps) * sp, src1: c.in + (x1 / pps) * sp, gainAt: clipWaveGain(session.view, c, c.start + x0 / pps, c.start + x1 / pps, live?.volume, barGain) }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [peaks, c, x0, x1, bars, pps, sp, mix, live],
  );
  // Som desligado (mudo do clipe, da faixa ou da Voz): as barrinhas ficam no tamanho do volume, cinzas e apagadas.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const off = useMemo(() => soundOff(session.view, c), [c, mix]);
  return { peaks, x0, bars, piece, off };
}

/** O vídeo tem o som dentro do clipe: tem som e não é um quadro parado. */
const hasClipWave = (c: VideoClip, media: MediaItem | undefined) => !c.freeze && !!media?.hasAudio;

/** Altura das barrinhas do som dentro do clipe de vídeo (px): do nome até o chão do clipe. */
const CLIP_BARS_H = 22;
/** Altura das barrinhas num clipe da faixa Música ou Áudio (px), embaixo do nome. */
const AUDIO_BARS_H = 24;
/** A cor das barrinhas com o som desligado. */
const OFF_BARS = '#98a2b6';

/**
 * O som do vídeo dentro do próprio clipe: barrinhas em pé no chão do clipe, embaixo da imagem, desenhadas só na parte
 * à vista (num vídeo longo com zoom, o clipe pode ter milhões de pixels). Mudo, elas ficam no tamanho do volume,
 * cinzas e apagadas; com o som separado, baixinhas.
 */
const VideoClipWave = memo(function VideoClipWave(props: { clip: VideoClip; path: string; left: number; inset: number; pps: number; viewportLeft: number; viewportWidth: number }) {
  const { clip: c, pps } = props;
  // Sem a medida da área ainda (primeiro desenho), o clipe inteiro.
  const t0 = props.viewportWidth > 0 ? props.viewportLeft / pps - 1 : c.start;
  const t1 = props.viewportWidth > 0 ? (props.viewportLeft + props.viewportWidth) / pps + 1 : c.start + c.duration;
  const { peaks, x0, bars, piece, off } = useClipBars(c, props.path, pps, t0, t1);
  return (
    <div
      className={`clip-wave${off ? ' muted' : ''}${c.detachedAudio ? ' detached' : ''}`}
      data-testid={peaks ? 'audio-wave' : undefined}
      data-wave-clip={c.id}
      title={c.detachedAudio ? 'O som deste vídeo foi separado: ele está na faixa Áudio.' : off ? 'O som deste vídeo está desligado.' : undefined}
    >
      {piece && (
        <div style={{ position: 'absolute', left: x0 - props.inset, bottom: 0 }}>
          <BarsCanvas bars={bars} height={CLIP_BARS_H} color={off ? OFF_BARS : '#8fd0ff'} piece={piece} />
        </div>
      )}
    </div>
  );
});

/**
 * O som de um clipe da faixa Música ou Áudio em barrinhas no chão do bloco dele, desenhadas só na parte à vista.
 * Enquanto o som é preparado, só o bloco.
 */
const AudioClipWave = memo(function AudioClipWave({ clip: c, path, left, width, top, pps, t0, t1, voice }: { clip: MediaClip; path: string; left: number; width: number; top: number; pps: number; t0: number; t1: number; voice?: boolean }) {
  const { peaks, x0, bars, piece, off } = useClipBars(c, path, pps, t0, t1);
  // Dentro da borda do bloco (que fica um pouco para dentro, como em ClipBlock): as barrinhas não passam dela.
  const inset = width > 12 ? 3 : 1;
  return (
    <div
      className={`music-wave${voice ? ' voice' : ''}`}
      style={{ left: left + inset, width: Math.max(0, width - 2 * inset), marginTop: top, opacity: off ? 0.5 : 1 }}
      data-testid={peaks ? (voice ? 'voice-audio-wave' : 'music-wave') : undefined}
      data-wave-clip={c.id}
    >
      {piece && (
        <div style={{ position: 'absolute', left: x0 - inset, bottom: 1 }}>
          <BarsCanvas bars={bars} height={AUDIO_BARS_H} color={off ? OFF_BARS : voice ? '#8fd0ff' : '#c2b6ff'} piece={piece} />
        </div>
      )}
    </div>
  );
});

/**
 * As batidas da música (src/core/beats.ts) em risquinhos no bloco, só na parte à vista. As fortes (pelo som: onde o
 * grave bate mais) saem mais altas e ficam sempre; longe demais, das outras fica uma a cada 2, 4...
 */
const BeatMarks = memo(function BeatMarks({ clip: c, beats, force, words, left, width, top, pps, t0, t1 }: { clip: MediaClip; beats?: number[]; force?: number[]; words?: boolean; left: number; width: number; top: number; pps: number; t0: number; t1: number }) {
  if (!beats?.length) return null;
  const sp = speedOf(c);
  const gap = beats.length > 1 ? ((beats[beats.length - 1] - beats[0]) / (beats.length - 1) / sp) * pps : Infinity;
  let every = 1;
  while (gap * every < 5 && every < 64) every *= 2;
  const strong = words ? null : strongBeats(force, beats.length);
  const shown: { x: number; strong: boolean }[] = [];
  beats.forEach((b, i) => {
    if (i % every && !strong?.[i]) return;
    const t = c.start + (b - c.in) / sp;
    if (t < Math.max(c.start, t0) || t > Math.min(c.start + c.duration, t1)) return;
    shown.push({ x: (t - c.start) * pps, strong: !!strong?.[i] });
  });
  return (
    <div className={`beat-marks ${words ? 'words' : ''}`} style={{ left, width, marginTop: top }} data-testid={words ? 'word-marks' : 'beat-marks'} aria-hidden="true">
      {shown.map((m) => (
        <i key={m.x} className={m.strong ? 'strong' : ''} style={{ left: m.x }} />
      ))}
    </div>
  );
});

/**
 * As batidas como linhas de cima a baixo, por cima de todas as faixas: dá para ver se o corte do vídeo, o título ou o
 * efeito caem na batida sem descer o olho até a música. As fortes são mais claras; muito perto uma da outra (menos de
 * 7 px), ficam só as fortes e uma a cada 2, 4... das outras.
 */
const BeatLines = memo(function BeatLines({ marks, pps, t0, t1 }: { marks: readonly TimelineMark[]; pps: number; t0: number; t1: number }) {
  if (!marks.length) return null;
  const gap = marks.length > 1 ? ((marks[marks.length - 1].t - marks[0].t) / (marks.length - 1)) * pps : Infinity;
  let every = 1;
  while (gap * every < 7 && every < 64) every *= 2;
  const shown = marks.filter((m, i) => m.t >= t0 && m.t <= t1 && (m.strong || i % every === 0));
  return (
    <div className="beat-lines" data-testid="beat-lines" aria-hidden="true">
      {shown.map((m) => (
        <i key={`${m.clipId}:${m.t}`} className={m.strong ? 'strong' : ''} style={{ left: m.t * pps }} />
      ))}
    </div>
  );
});

/** Do Editar para a revisão das respirações e pausas (fica na tela Áudio, onde a onda da voz é grande). */
function openBreathReview(): void {
  pages.set('audio');
  breaths.open(session.view);
}

/** O que a dica do vídeo coberto diz: por quem e como resolver. */
function coveredTitle(cv: { names: string }): string {
  return `Este vídeo fica escondido atrás de ${cv.names} (a faixa Gráficos é desenhada por cima da faixa Vídeo). Botão direito: “Trazer para a frente das imagens”.`;
}

/** Os trechos em que o vídeo fica inteiro escondido, listrados por cima do clipe. */
function CoveredZones({ clip: c, covered, pps }: { clip: Clip; covered: CoveredVideo & { names: string }; pps: number }) {
  return (
    <>
      {covered.ranges.map(([a, b]) => {
        const s0 = Math.max(a, c.start);
        const s1 = Math.min(b, c.start + c.duration);
        if (s1 <= s0) return null;
        return (
          <i
            key={`${a}-${b}`}
            className="covered-zone"
            style={{ left: (s0 - c.start) * pps, width: Math.max(3, (s1 - s0) * pps) }}
            title={coveredTitle(covered)}
            data-testid="covered-zone"
          />
        );
      })}
    </>
  );
}

/**
 * Os vídeos escondidos atrás de imagens ou formas (src/core/coverage.ts), por id, com os nomes de quem cobre. Refaz a
 * conta quando o projeto muda e quando uma imagem termina de carregar (a transparência dela passa a ser conhecida).
 */
function useCoverage(view: Project): Map<string, CoveredVideo & { names: string }> {
  // A conta (uns 15 a 30 ms num projeto com centenas de clipes) só roda quando a pessoa para de mexer: arrastando um
  // número ou um clipe, cada passo é um projeto novo.
  const p = useSettled(view);
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    const off = imagePool.onLoad(() => setLoaded((n) => n + 1));
    return () => void off();
  }, []);
  return useMemo(() => {
    const out = new Map<string, CoveredVideo & { names: string }>();
    try {
      for (const cv of noticeableCovered(coverageReport(p))) {
        const names = cv.by.map((id) => p.clips.find((c) => c.id === id)).filter(Boolean).map((c) => `“${clipLabel(c!)}”`);
        out.set(cv.clipId, { ...cv, names: names.join(', ') || 'imagens e formas' });
      }
    } catch {
      /* a conta nunca derruba a linha do tempo */
    }
    return out;
    // `loaded` refaz a conta quando uma imagem carrega.
  }, [p, loaded]);
}

const KF_GROUP_LABEL: Record<string, string> = { entrada: 'Entrada', saida: 'Saída', 'mascara-entrada': 'Máscara (entrada)', 'mascara-saida': 'Máscara (saída)', rastreio: 'Rastreio' };

/** O menu do botão direito num clipe. Cada item mostra o atalho: o menu também ensina o teclado. */
function ClipMenu({ menu, close }: { menu: { x: number; y: number; clipId: string; t: number }; close: () => void }) {
  // O menu fecha com o mouse em cima de Apagar antes/depois: o pedaço pintado some junto.
  useEffect(() => () => trimHint.set(null), []);
  // Não passa da borda da janela: medido depois de montar (a altura muda com os itens e com a letra do sistema).
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8))}px`;
  }, [menu.x, menu.y]);
  const c = session.view.clips.find((x) => x.id === menu.clipId);
  if (!c) return null;
  const board = timelineClipboard.get();
  const canEffects = board?.kind === 'clips' && c.kind !== 'audio' && c.kind !== 'camera' && c.kind !== 'effect' && c.kind !== 'sfx';
  const item = (label: string, keys: string, fn: () => void, testId: string, disabled = false, hint?: 'start' | 'end') => (
    <button
      disabled={disabled}
      data-testid={testId}
      onClick={() => {
        close();
        fn();
      }}
      onPointerEnter={hint && !disabled ? () => trimHint.set(hint, c.id) : undefined}
      onPointerLeave={hint ? () => trimHint.set(null) : undefined}
    >
      <span>{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
  const atPlayhead = isActiveAt(c, playback.get().time);
  // Apagar antes/depois: com a agulha em cima deste vídeo (em qualquer pedaço dele) ou do corte encostado nele.
  const tNow = snapToFrame(playback.get().time, session.view.settings.fps);
  const canTrim = (side: 'start' | 'end') => !!trimToPlayheadSpan(session.view, c, tNow, side);
  return (
    <div ref={box} className="ctx-menu clip-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} data-testid="clip-menu">
      {item('Copiar', 'Ctrl+C', () => void copySelection(), 'clip-menu-copy')}
      {item('Recortar', 'Ctrl+X', cutSelection, 'clip-menu-cut')}
      {item('Duplicar', 'Ctrl+J', duplicateSelection, 'clip-menu-duplicate')}
      {item('Colar na agulha', 'Ctrl+V', pasteAtPlayhead, 'clip-menu-paste', !board)}
      {item('Colar efeitos', 'Ctrl+Alt+V', pasteEffects, 'clip-menu-effects', !canEffects)}
      <hr />
      {item('Cortar na agulha', 'Ctrl+D', splitAtPlayhead, 'clip-menu-split', !atPlayhead)}
      {item('Apagar antes da agulha', 'Ctrl+Q', () => trimToPlayhead('start', c.id), 'clip-menu-trim-before', !canTrim('start'), 'start')}
      {item('Apagar depois da agulha', 'Ctrl+P', () => trimToPlayhead('end', c.id), 'clip-menu-trim-after', !canTrim('end'), 'end')}
      {c.kind === 'video' && item('Congelar quadro', 'Shift+F', freezeAtPlayhead, 'clip-menu-freeze', !atPlayhead)}
      {c.kind === 'video' &&
        item(
          c.front ? 'Mandar para trás das imagens' : 'Trazer para a frente das imagens',
          '',
          () => setVideosFront(c.id, !c.front),
          'clip-menu-front',
        )}
      {c.kind === 'video' && item('Pôr por cima (linha de cima)', '', () => moveVideoRow(c.id, 1), 'clip-menu-row-up', videoRow(c) >= VIDEO_ROW_MAX)}
      {c.kind === 'video' && videoRow(c) > 0 && item('Pôr por baixo (linha de baixo)', '', () => moveVideoRow(c.id, -1), 'clip-menu-row-down')}
      {canDetachAudio(c) && item('Separar áudio', '', () => detachAudio(c.id), 'clip-menu-detach')}
      {c.kind === 'video' && !videoRow(c) && hasSound(session.view, c) && item('Cortar respirações e pausas…', '', openBreathReview, 'clip-menu-breaths')}
      {c.kind === 'caption' && item('Virar títulos (uma palavra por vez)', '', () => captionToTitles(c.id, 'word'), 'clip-menu-caption-words')}
      {c.kind === 'caption' && item('Virar um título', '', () => captionToTitles(c.id, 'whole'), 'clip-menu-caption-whole')}
      {canHaveVideoFx(c) && item(c.videoFx ? 'Trocar o efeito de vídeo…' : 'Efeito de vídeo (só neste clipe)…', '', () => effectGallery.openFor(c.id), 'clip-menu-videofx')}
      {canHaveVideoFx(c) && c.videoFx && item('Tirar o efeito de vídeo', '', () => run([{ op: 'updateClip', clipId: c.id, set: { videoFx: null } }], 'Tirar efeito do clipe'), 'clip-menu-videofx-off')}
      {hasSound(session.view, c) && item(c.soundFx ? 'Trocar o efeito de som…' : 'Efeito de som (só neste som)…', '', () => soundFxGallery.set(true), 'clip-menu-soundfx')}
      {isMediaClip(c) && c.soundFx && item('Tirar o efeito de som', '', () => run([{ op: 'updateClip', clipId: c.id, set: { soundFx: null } }], 'Tirar o efeito de som'), 'clip-menu-soundfx-off')}
      {Object.values(c.props).some((ap) => ap.keyframes.length) && item('Ver os pontos de animação', 'Alt+K', () => kfArea.set(true), 'clip-menu-keys')}
      {session.selection.clipIds.length > 1 && item('Agrupar', 'Ctrl+G', groupSelection, 'clip-menu-group')}
      {isGroup(c) && item('Desagrupar', 'Ctrl+Shift+G', ungroupSelection, 'clip-menu-ungroup')}
      <hr />
      {item('Marcar com etiqueta aqui', '', () => markWithTag({ clipId: c.id, time: menu.t }), 'clip-menu-tag')}
      {(session.view.tags ?? [])
        .filter((t) => t.clipId === c.id)
        .map((t) => item(`${t.name || `Etiqueta ${t.n}`} (${t.color})…`, '', () => tagMenu.set({ tagId: t.id, x: menu.x, y: menu.y }), `clip-menu-tag-${t.n}`))}
      <hr />
      {item('Apagar', 'Delete', deleteSelectedKeyframeOrClip, 'clip-menu-delete')}
    </div>
  );
}

/** A área de pegar de cada alça do efeito de dentro do clipe, e quanto ela passa para fora do trecho no meio do clipe. */
const FX_GRIP = 18;
const FX_GRIP_OUT = 5;
/** "2,5 s" */
const fxSecs = (v: number) => `${(Math.round(v * 10) / 10).toFixed(1).replace('.', ',')} s`;

/**
 * O efeito de dentro do clipe (só nele): uma faixinha colorida no trecho em que ele vale, com o nome. O de vídeo fica
 * na parte da imagem (roxo); o de som, em cima das barrinhas do som (verde-água). Arrastar o nome muda o trecho de
 * lugar; com o clipe escolhido, as alças nas pontas mudam de onde até onde. Grava ao soltar, num passo de desfazer. O
 * botão direito traz o menu do clipe (trocar ou tirar o efeito).
 */
function InnerFx({ clip: c, kind, pps, inset, selected }: { clip: Clip; kind: FxKind; pps: number; inset: number; selected: boolean }) {
  const [live, setLive] = useState<[number, number] | null>(null);
  /** `x0`: onde o ponteiro apertou, no conteúdo da linha do tempo (soma a rolagem: o arrasto continua certo quando ela rola). */
  const drag = useRef<{ part: 'move' | 'l' | 'r'; x0: number; a0: number; b0: number; moved: boolean } | null>(null);
  // Segurando perto da borda, a linha do tempo rola sozinha (só até aparecer a ponta do clipe) e o trecho anda junto.
  const scroller = useRef<HTMLElement | null>(null);
  const lastX = useRef(0);
  const latest = useRef({ follow: (_clientX: number) => {}, range: (): readonly [number, number] | null => null });
  const edgeScroll = useRef(createEdgeScroller(() => scroller.current, () => latest.current.follow(lastX.current), () => latest.current.range())).current;
  useEffect(() => () => edgeScroll.stop(), [edgeScroll]);
  const fx = kind === 'video' ? (canHaveVideoFx(c) ? c.videoFx : undefined) : isMediaClip(c) ? c.soundFx : undefined;
  if (!fx) return null;
  const dur = c.duration;
  const span = fxSpan(fx, dur);
  const [a, b] = live ?? span;
  const fps = session.view.settings.fps;
  // Nos quadros do vídeo: o começo do clipe mais o tempo de dentro cai num quadro.
  const snapIn = (v: number) => Math.min(dur, Math.max(0, Math.round((snapToFrame(c.start + v, fps) - c.start) * 1000) / 1000));
  const down = (part: 'move' | 'l' | 'r') => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || !e.isPrimary) return;
    session.setSelection({ clipIds: [c.id] });
    if (session.view.tracks.find((tr) => tr.id === c.trackId)?.locked) return void showToast('A faixa está travada.');
    scroller.current = (e.currentTarget as Element).closest<HTMLElement>('.tl-scroll');
    drag.current = { part, x0: e.clientX + (scroller.current?.scrollLeft ?? 0), a0: span[0], b0: span[1], moved: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const follow = (clientX: number) => {
    const d = drag.current;
    if (!d) return;
    const x = clientX + (scroller.current?.scrollLeft ?? 0);
    d.moved = pastClickSlop(d.moved, x - d.x0);
    if (!d.moved) return;
    const dt = (x - d.x0) / pps;
    const len = d.b0 - d.a0;
    if (d.part === 'move') {
      const na = snapIn(Math.min(dur - len, Math.max(0, d.a0 + dt)));
      setLive([na, Math.min(dur, na + len)]);
    } else if (d.part === 'l') setLive([snapIn(Math.min(d.b0 - FX_SPAN_MIN, Math.max(0, d.a0 + dt))), d.b0]);
    else setLive([d.a0, snapIn(Math.max(d.a0 + FX_SPAN_MIN, Math.min(dur, d.b0 + dt)))]);
  };
  // A rolagem para quando a ponta do clipe já aparece com folga (100 px): o trecho não passa dela mesmo.
  const range = (): readonly [number, number] | null =>
    scroller.current ? [c.start * pps - 100, (c.start + dur) * pps - scroller.current.clientWidth + 100] : null;
  latest.current = { follow, range };
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    lastX.current = e.clientX;
    follow(e.clientX);
    edgeScroll.update(e.clientX);
  };
  const up = (e: React.PointerEvent) => {
    edgeScroll.stop();
    const d = drag.current;
    drag.current = null;
    const v = live;
    setLive(null);
    if (d && !d.moved) {
      // Um clique no nome leva a agulha para lá, como no resto do clipe.
      const block = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-clip]');
      if (block) playback.seek(snapToFrame(c.start + Math.min(dur, Math.max(0, (e.clientX - block.getBoundingClientRect().left + inset) / pps)), fps));
      return;
    }
    if (!d || !v || (Math.abs(v[0] - d.a0) < 1e-6 && Math.abs(v[1] - d.b0) < 1e-6)) return;
    const set = kind === 'video' ? { videoFx: { from: v[0], to: v[1] } } : { soundFx: { from: v[0], to: v[1] } };
    run([{ op: 'updateClip', clipId: c.id, set }], kind === 'video' ? 'Trecho do efeito no clipe' : 'Trecho do efeito de som');
  };
  const name = kind === 'video' ? effectName(fx.preset) : soundFxName(fx.preset);
  const icon = kind === 'video' ? Icon.fx : soundFxPreset(fx.preset)?.icon;
  const whole = a < 1e-3 && b > dur - 1e-3;
  const where = whole ? 'no clipe inteiro' : `de ${fxSecs(a)} a ${fxSecs(b)} do clipe`;
  const title =
    kind === 'video'
      ? `Efeito ${name} só dentro deste clipe (${where}): o texto por cima fica sem efeito. Arraste o nome para mudar de lugar; com o clipe escolhido, arraste as pontas. Botão direito: trocar ou tirar.`
      : `Efeito de som ${name} só neste som (${where}). Arraste o nome para mudar de lugar; com o clipe escolhido, arraste as pontas. Botão direito: trocar ou tirar.`;
  const width = Math.max(2, (b - a) * pps);
  // As alças das pontas têm a mesma área de pegar dos dois lados (FX_GRIP px, a barrinha à vista fica na beira de
  // fora). No meio do clipe ela passa um pouco para fora do trecho; na borda do clipe ela fica para dentro, depois da
  // borda que apara o clipe (8 px). A bolinha do som entrando/saindo fica por cima dela (ver timeline-appearance.css).
  const edge = 10 + inset;
  const offL = a < 1e-3 ? edge : -FX_GRIP_OUT;
  const offR = b > dur - 1e-3 ? edge : -FX_GRIP_OUT;
  const gw = Math.max(8, Math.min(FX_GRIP, (width - offL - offR) / 2));
  // O nome fica entre as alças (o mesmo lugar escolhido ou não: não pula quando elas aparecem).
  const nameL = Math.max(3, offL + gw + 2);
  const nameR = Math.max(3, offR + gw + 2);
  const grip = (side: 'l' | 'r') => (
    <i
      className={`fx-zone-grip ${side}`}
      style={side === 'l' ? { left: offL, width: gw } : { right: offR, width: gw }}
      title={side === 'l' ? 'Arraste para mudar onde o efeito começa' : 'Arraste para mudar onde o efeito termina'}
      onPointerDown={down(side)}
      onPointerMove={move}
      onPointerUp={up}
      data-testid={`fx-zone-${kind}-${side}`}
    />
  );
  return (
    <div className={`fx-zone ${kind}${live ? ' live' : ''}${selected ? ' sel' : ''}`} style={{ left: a * pps - inset, width }} data-testid={`fx-zone-${kind}`}>
      {width - nameL - nameR >= 20 && (
        <span className="fx-zone-name" style={{ right: nameR, maxWidth: `calc(100% - ${nameL + nameR}px)` }} title={title} onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} data-testid={kind === 'sound' ? 'clip-soundfx-tag' : 'clip-videofx-tag'}>
          <i>{icon}</i>
          {width >= 70 && <span>{name}</span>}
        </span>
      )}
      {width >= 18 && grip('l')}
      {width >= 18 && grip('r')}
      {live && <span className="fx-zone-tip">{whole ? 'clipe inteiro' : `${fxSecs(a)} a ${fxSecs(b)}`}</span>}
    </div>
  );
}

/**
 * O som entrando e saindo (fadeIn e fadeOut), direto no clipe: a rampa clara mostra quanto dura, e com o clipe
 * escolhido as bolinhas no alto arrastam (como em qualquer editor). Grava ao soltar, um passo de desfazer.
 */
function FadeHandles({ clip: c, pps, selected }: { clip: Extract<Clip, { kind: 'video' | 'audio' }>; pps: number; selected: boolean }) {
  const [live, setLive] = useState<{ side: 'in' | 'out'; v: number } | null>(null);
  const drag = useRef<{ side: 'in' | 'out'; x0: number; v0: number; moved: boolean } | null>(null);
  const fi = live?.side === 'in' ? live.v : c.fadeIn;
  const fo = live?.side === 'out' ? live.v : c.fadeOut;
  const maxOf = (side: 'in' | 'out') => Math.max(0, Math.min(10, c.duration - (side === 'in' ? c.fadeOut : c.fadeIn)));
  const down = (side: 'in' | 'out') => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    if (session.view.tracks.find((tr) => tr.id === c.trackId)?.locked) return void showToast('A faixa está travada.');
    drag.current = { side, x0: e.clientX, v0: side === 'in' ? c.fadeIn : c.fadeOut, moved: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.moved = pastClickSlop(d.moved, e.clientX - d.x0);
    if (!d.moved) return;
    const dx = (e.clientX - d.x0) / pps;
    const v = Math.round(Math.min(maxOf(d.side), Math.max(0, d.v0 + (d.side === 'in' ? dx : -dx))) * 20) / 20;
    setLive({ side: d.side, v });
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    const v = live?.v;
    setLive(null);
    // Um clique na alça, sem arrastar, leva a agulha para lá, como no resto do clipe.
    if (d && !d.moved) return seekInClip(e);
    if (!d || v === undefined || Math.abs(v - d.v0) < 1e-6) return;
    run([{ op: 'updateClip', clipId: c.id, set: d.side === 'in' ? { fadeIn: v } : { fadeOut: v } }], d.side === 'in' ? 'Som entrando' : 'Som saindo');
  };
  const seekInClip = (e: React.PointerEvent) => {
    const block = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-clip]');
    if (!block) return;
    // O bloco começa 2 px depois do começo do clipe (o respiro entre clipes vizinhos; a alça só aparece com 48 px ou mais).
    const local = Math.min(c.duration, Math.max(0, (e.clientX - block.getBoundingClientRect().left + 2) / pps));
    const fps = session.view.settings.fps;
    playback.seek(Math.round((c.start + local) * fps) / fps);
  };
  const sec = (v: number) => `${v.toFixed(2).replace('.', ',')} s`;
  return (
    <>
      {fi > 0 && <i className="fade-ramp in" style={{ width: fi * pps }} />}
      {fo > 0 && <i className="fade-ramp out" style={{ width: fo * pps }} />}
      {selected && (
        <>
          <button
            className="fade-knob in"
            style={{ left: Math.max(9, fi * pps) }}
            title={`Som entrando: ${sec(fi)}. Arraste para a direita para o som entrar aos poucos.`}
            onPointerDown={down('in')}
            onPointerMove={move}
            onPointerUp={up}
            data-testid="fade-in-knob"
          />
          <button
            className="fade-knob out"
            style={{ right: Math.max(9, fo * pps) }}
            title={`Som saindo: ${sec(fo)}. Arraste para a esquerda para o som sair aos poucos.`}
            onPointerDown={down('out')}
            onPointerMove={move}
            onPointerUp={up}
            data-testid="fade-out-knob"
          />
        </>
      )}
      {live && <span className="fade-tip">{sec(live.v)}</span>}
    </>
  );
}
