// API que o servidor MCP chama (via ponte local). Respostas curtas, contexto
// mínimo e teto de tamanho: o "modo econômico".

import { coverForContext } from './cover';
import { glueSummary } from './glue';
import { toTimeline } from './speed';
import { tempoOf } from './beats';
import { type Clip, type Project, findClip, isSoundClip, isVoiceAudio, projectDuration, videoKind } from './model';
import { ANIMATION_PRESETS, applyOps, repeatedKeyframes } from './operations';
import { figureWarnings } from './figureCheck';
import { matchWarnings } from './matchLayer';
import { propDef, propsForKind } from './properties';
import { LOOKS } from './color/looks';
import type { EditorSession, Proposal, ProposeInput } from './session';
import { coverageWarnings } from './coverage';
import { missingIn } from './missing';
import { tagsForContext } from './tags';
import { userFontList } from './fonts';
import { pathGaps } from './attachOps';
import { layoutText, setTextFont, shownSize } from './render';
import { layoutGlyphs } from './textFxRender';

export type BridgeMethod = 'status' | 'get_context' | 'propose_edit' | 'get_proposal' | 'cancel_proposal';

/** Espera máxima de get_proposal: abaixo do tempo limite de uma ferramenta no Claude Desktop (~60 s). */
export const MAX_WAIT_SECONDS = 45;

/** Até quantas letras de um desenho (shape.d) vão no get_context. */
const PATH_SHOWN = 4000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function byteSize(v: unknown): number {
  return new TextEncoder().encode(JSON.stringify(v)).length;
}

/** Representação compacta de um clipe: só o que difere do padrão. `letters`: também o lugar de cada letra dos títulos. */
export function compactClip(c: Clip, economy: boolean, p?: Project, letters = false): Record<string, unknown> {
  const out: Record<string, unknown> = { id: c.id, kind: c.kind, start: r3(c.start), dur: r3(c.duration) };
  if (c.kind === 'video' || c.kind === 'audio') {
    out.media = c.mediaId;
    out.in = r3(c.in);
    if (c.muted) out.muted = true;
    if (c.fadeIn) out.fadeIn = r3(c.fadeIn);
    if (c.fadeOut) out.fadeOut = r3(c.fadeOut);
    // Velocidade (sem o campo, 1×): o clipe mostra dur × speed segundos do arquivo a partir de in.
    if (c.speed && c.speed !== 1) out.speed = c.speed;
    // Efeito de som do pedaço (eco, robô...), a força e o trecho (from/to, segundos do começo do pedaço; sem: o pedaço inteiro).
    if (c.soundFx) out.soundFx = c.soundFx;
    // Equalizador e tom do pedaço (só o que não é o normal).
    if (c.tone) out.tone = c.tone;
    if (c.echo) out.echo = c.echo;
    // Cor que não é propriedade: o look (pronto ou LUT) e as curvas.
    if (c.kind === 'video' && c.color) out.color = c.color;
    // Transição na emenda do fim (com o vídeo que começa onde este termina).
    if (c.kind === 'video' && c.transitionOut) out.transitionOut = c.transitionOut;
    // Quadro parado: mostra sempre o quadro `in`, sem som.
    if (c.kind === 'video' && c.freeze) out.freeze = true;
    // O som do vídeo foi separado: está num clipe "audio" da faixa Áudio (este fica mudo).
    if (c.kind === 'video' && c.detachedAudio) out.detachedAudio = true;
    // Áudio na faixa Áudio: o som separado de um vídeo (é voz, não música).
    if (c.kind === 'audio' && p && isVoiceAudio(p, c)) out.track = 'voice';
    else if (c.kind === 'audio' && p && isSoundClip(p, c)) out.track = 'sounds';
    // Na frente das imagens (sem isto, a faixa Vídeo fica por baixo da Gráficos).
    if (c.kind === 'video' && c.front) out.front = true;
    if (c.kind === 'video' && c.cutout) out.cutout = true;
    if (c.kind === 'video' && c.cutoutTune) out.cutoutTune = c.cutoutTune;
    if (c.kind === 'video' && c.cutoutPaint) out.cutoutPaint = c.cutoutPaint.map((s) => ({ id: s.id, mode: s.mode, soft: s.soft, ...(s.pick ? { pick: s.pick } : {}), ...(s.from !== undefined ? { from: toTimeline(c, s.from) } : {}), ...(s.to !== undefined ? { to: toTimeline(c, s.to) } : {}), follows: !!s.path }));
    if (c.kind === 'video' && c.erase) out.erase = c.erase.map((e) => ({ id: e.id, at: toTimeline(c, e.from), to: toTimeline(c, e.to), ...(e.off ? { off: true } : {}) }));
    // Linha na faixa Vídeo (vídeo por cima de vídeo): sem isto, a de baixo; cada linha acima fica por cima.
    if (c.kind === 'video' && c.row) out.row = c.row;
  } else if (c.kind === 'title' || c.kind === 'caption') {
    out.text = c.text;
    if (!economy) out.style = c.style;
    else (out.font = c.style.fontFamily), (out.fontSize = c.style.fontSize);
    if (c.kind === 'caption') {
      out.preset = c.preset;
      if (c.emphasis?.length) out.emphasis = c.emphasis;
      if (c.emoji) out.emoji = c.emoji;
    }
    // A largura e a altura do texto em Tamanho 1 (px), com a fonte de verdade: para encaixar numa superfície ou num espaço.
    if (c.kind === 'title' && p && (letters || !economy) && typeof OffscreenCanvas !== 'undefined') {
      const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
      const L = layoutText(ctx, p, { ...c, textFx: undefined }, c.start);
      out.textSize = shownSize(L).map((v) => Math.round(v * 10) / 10);
      if (letters) {
        setTextFont(ctx, c.style);
        const r1 = (n: number) => Math.round(n * 10) / 10;
        out.letters = layoutGlyphs(ctx, L.lines, c.style, L.textWidth ?? L.width, L.words)
          .filter((g) => !g.space)
          .map((g) => [g.ch, r1(g.x + (L.box?.tx ?? 0)), r1(g.w), ...(L.lines.length > 1 ? [g.line] : [])]);
      }
    }
    if (c.kind === 'title' && c.solid) out.solid = c.solid;
    // Contador (o # do texto vira a prop count) e a âncora da Posição X.
    if (c.kind === 'title' && c.counter) out.counter = c.counter;
    if (c.kind === 'title' && c.anchor) out.anchor = c.anchor;
    if (c.kind === 'title' && c.emphasis?.length) out.emphasis = c.emphasis;
    if (c.kind === 'title' && c.words) out.words = c.words;
    // Efeitos de texto (in = entrada, loop = o tempo todo, out = saída, look = estilo).
    if (c.textFx) out.textFx = c.textFx;
  } else if (c.kind === 'image') {
    out.media = c.mediaId;
    // Encaixe no quadro (sem o campo: original).
    if (c.fit) out.fit = c.fit;
    if (c.solid) out.solid = c.solid;
  } else if (c.kind === 'shape') {
    // Um contorno de país tem 100 mil letras: a IA não edita um desenho desses ponto a ponto.
    out.shape = (c.shape.d?.length ?? 0) > PATH_SHOWN ? { ...c.shape, d: `${c.shape.d!.slice(0, 60)}... (desenho de ${c.shape.d!.length} letras; para mudar cor, contorno e tamanho não precisa dele)` } : c.shape;
    if (c.solid) out.solid = c.solid;
    if (c.anchor) out.anchor = c.anchor;
  } else if (c.kind === 'effect') {
    // Efeito de vídeo: o modelo e, na câmera, os letreiros (a força é a prop amount).
    out.effect = c.effect.preset;
    if (c.effect.camera) out.camera = c.effect.camera;
    // Brilho: o que foi mexido do modelo (área, cor escolhida, ângulo...).
    if (c.effect.shine) out.shine = c.effect.shine;
  } else if (c.kind === 'sfx') {
    // Bloco da faixa Efeitos de som: o efeito pega todos os sons do trecho.
    out.soundFx = c.soundFx;
  }
  // Efeito de vídeo só dentro do clipe (vídeo, imagem, forma): o modelo, a força e o trecho (from/to do começo do clipe).
  if ((c.kind === 'video' || c.kind === 'image' || c.kind === 'shape') && c.videoFx) {
    const { seed: _seed, ...vfx } = c.videoFx;
    out.videoFx = vfx;
  }
  // Modo de mistura (Clarear, Somar, Sobrepor, Luz suave, Multiplicar).
  if ('blend' in c && c.blend) out.blend = c.blend;
  // Desfoque da camada e luz da cena.
  if ('blur' in c && c.blur) out.blur = c.blur;
  if ('sceneLight' in c && c.sceneLight) out.sceneLight = c.sceneLight;
  // Sombra, cópias e desfoque de movimento.
  if ('shadow' in c && c.shadow) out.shadow = c.shadow;
  if ('shadow2' in c && c.shadow2) out.shadow2 = c.shadow2;
  if ('shadow3' in c && c.shadow3) out.shadow3 = c.shadow3;
  if ('repeat' in c && c.repeat) out.repeat = c.repeat;
  if ('motionBlur' in c && c.motionBlur) out.motionBlur = c.motionBlur;
  if ('level' in c && c.level) out.level = c.level;
  if (c.kind === 'camera' && c.fogColor) out.fogColor = c.fogColor;
  // Selecionar por cor (vídeo e imagem): a camada fica só nas cores (invert: tira as cores).
  if ('colorKey' in c && c.colorKey) out.colorKey = c.colorKey;
  // Fundo: imagem ou forma atrás de tudo, inclusive do vídeo.
  if ((c.kind === 'image' || c.kind === 'shape') && c.behind) out.behind = true;
  // Tela Motion 3D: camada no espaço 3D e a camada que ela segue.
  if ('threeD' in c && c.threeD) out.threeD = true;
  // Presa no 3D do vídeo (sem as matrizes): x, y, z, giro e tamanho contam a partir do ponto preso.
  if ('glue' in c && c.glue) out.glue = glueSummary(c.glue, p);
  if ('parentId' in c && c.parentId) out.parentId = c.parentId;
  if ('group' in c && c.group) {
    const { map, chat, ...own } = c.group;
    const list = chat && (({ place: _p, parts: _q, ...x }) => x)(chat);
    out.group = { ...own, ...(map ? { map: { place: map.place, look: map.look } } : {}), ...(list ? { chat: list } : {}) };
    delete out.shape;
  }
  if ('pin' in c && c.pin) {
    const g = c.pin;
    const missing = p ? pathGaps(p, c).map((x) => [r3(x.start), r3(x.end)]) : [];
    if (g.solve.frame) out.pin = { videoId: g.videoId, frame: true, ...(g.size < 100 ? { size: g.size } : {}), ...(g.turn < 100 ? { turn: g.turn } : {}) };
    else out.pin = { solveId: g.solve.id, videoId: g.videoId, size: g.size, turn: g.turn, smooth: g.smooth, sourceFrom: r3(g.solve.t[0]), sourceTo: r3(g.solve.t.at(-1)!), ...(g.fix ? { fixes: g.fix.length } : {}), ...(missing.length ? { missing } : {}) };
  }
  // Máscaras: a forma, os pontos, o inverter e as outras em `more` (posição, tamanho, cantos e borda são as props
  // mask* da 1ª, mask2* da 2ª...). Recorte por outra camada, e de quem esta camada é o molde (ela não aparece sozinha).
  if ('mask' in c && c.mask) out.mask = c.mask;
  if ('matte' in c && c.matte) out.matte = c.matte;
  // O "Atrás da pessoa" (matte.mode person) não faz deste o molde: ele continua aparecendo; só diz quem fica atrás.
  const users = p ? p.clips.filter((x) => (x as { matte?: { clipId: string } }).matte?.clipId === c.id) : [];
  const moldOf = users.filter((x) => (x as { matte?: { mode?: string } }).matte?.mode !== 'person').map((x) => x.id);
  if (moldOf.length) out.matteFor = moldOf;
  const behindOf = users.filter((x) => (x as { matte?: { mode?: string } }).matte?.mode === 'person').map((x) => x.id);
  if (behindOf.length) out.behindPersonOf = behindOf;
  const props: Record<string, unknown> = {};
  for (const d of propsForKind(c.kind)) {
    const ap = c.props[d.name];
    if (!ap) continue;
    // A forma da máscara por pontos: cada ponto de animação com os pontos da forma (em % da caixa).
    if (d.shape) {
      if (ap.keyframes.length)
        props[d.name] = {
          shapes: ap.keyframes.map((k) => ({ id: k.id, t: r3(k.t), ease: k.ease, ...(k.ease === 'custom' && k.curve ? { curve: k.curve.map(r3) } : {}), points: (k.pts ?? []).map(([x, y]) => [r2(x), r2(y)]) })),
        };
      continue;
    }
    if (ap.keyframes.length) props[d.name] = { kf: ap.keyframes.map((k) => [k.id, r3(k.t), r3(k.v), k.ease, k.group ?? null, ...(k.ease === 'custom' && k.curve ? [k.curve.map(r3)] : [])]) };
    else if (!economy || ap.value !== d.default) props[d.name] = r3(ap.value);
  }
  if (Object.keys(props).length) out.props = props;
  return out;
}

export interface ContextParams {
  knownRevision?: number;
  include?: ('timeline' | 'media' | 'letters' | 'roteiro')[];
  range?: { start: number; end: number };
  allowLarger?: boolean;
}

/** Última resposta completa por sessão, para responder {unchanged} sem reenviar. */
const lastContextKey = new WeakMap<EditorSession, string>();

export function buildContext(s: EditorSession, params: ContextParams = {}): Record<string, unknown> {
  const p: Project = s.project;
  const economy = s.settings.economy;
  const open = s.openProposal;
  /** Rascunho aberto que corta: o contexto avisa que os tempos são os do projeto gravado (timeBase). */
  const cutDraft = !!open && open.status === 'active' && s.draftInfo.ripple;
  const key = JSON.stringify([
    p.revision,
    s.selection.clipIds,
    s.selection.keyframe?.keyframeId ?? null,
    Math.round(s.playhead * p.settings.fps),
    economy,
    open ? [open.id, open.status, open.redoRequested, cutDraft] : null,
    params.include ?? [],
    params.range ?? null,
  ]);
  const hasNotes = s.notes.some((n) => !n.delivered);
  if (params.knownRevision === p.revision && lastContextKey.get(s) === key && !hasNotes) {
    return { unchanged: true, revision: p.revision };
  }
  const notes = hasNotes ? s.takeNotes() : undefined;
  const selected = s.selection.clipIds.map((id) => findClip(p, id)).filter(Boolean) as Clip[];
  const ctx: Record<string, unknown> = {
    revision: p.revision,
    fps: p.settings.fps,
    size: [p.settings.width, p.settings.height],
    duration: r3(projectDuration(p)),
    // Os faders do mixer (a Música começa em −12 dB): sem isso, a IA não sabe por que a música soa baixa.
    ...(p.media.some((m) => m.hasAudio)
      ? { mixer: { masterDb: p.audio?.masterDb ?? 0, voiceDb: p.tracks.find((t) => t.kind === 'video')?.gainDb ?? 0, musicDb: p.tracks.find((t) => t.kind === 'audio')?.gainDb ?? 0, soundsDb: p.tracks.find((t) => t.kind === 'sounds')?.gainDb ?? 0 } }
      : {}),
    playhead: r3(s.playhead),
    selection: selected.map((c) => compactClip(c, economy, p, !!params.include?.includes('letters'))),
  };
  if (s.selection.keyframe) ctx.selectedKeyframe = s.selection.keyframe;
  // As etiquetas que o usuário pôs na linha do tempo: ele cita nos pedidos ("na etiqueta 2").
  const tags = tagsForContext(p);
  if (tags.length) ctx.etiquetas = tags;
  // Curto ou longo: no curto, o título e a thumb não vêm antes do vídeo.
  ctx.tipo = videoKind(p);
  // O título e a thumb que o vídeo tem de cumprir (tela Título e thumb).
  const cover = coverForContext(p.cover);
  if (cover) ctx.capa = cover;
  // O roteiro do vídeo curto (tela Roteiro): inteiro só quando pedido, para caber no modo econômico.
  if (p.shortPlan) ctx.roteiro = params.include?.includes('roteiro') ? p.shortPlan : { linhas: p.shortPlan.rows?.length ?? 0, ler: 'include:["roteiro"]' };
  if (notes) ctx.userNotes = notes;
  // As fontes que o usuário adicionou (pasta Fontes dele): valem pelo nome, como as embutidas.
  const userFonts = userFontList();
  if (userFonts.length) ctx.userFonts = userFonts.map((f) => f.family);
  // Vídeo escondido atrás de imagens e faixa preta na borda: o que a IA precisa saber antes de mexer.
  const warnings = coverageWarnings(p);
  if (warnings.length) ctx.warnings = warnings;
  // Apagados ou movidos no computador: a prévia pode seguir pela cópia leve, mas o vídeo final não sai sem eles.
  const lost = missingIn(p);
  if (lost.length) ctx.missingFiles = lost.slice(0, 20).map((x) => ({ mediaId: x.media.id, name: x.media.name, clips: x.clips }));
  const inc = new Set(params.include ?? []);
  if (inc.has('timeline')) {
    const rg = params.range;
    ctx.timeline = p.clips
      .filter((c) => !rg || (c.start < rg.end && c.start + c.duration > rg.start))
      .map((c) => compactClip(c, economy, p, inc.has('letters')));
  } else {
    ctx.counts = {
      video: p.clips.filter((c) => c.kind === 'video').length,
      title: p.clips.filter((c) => c.kind === 'title').length,
      caption: p.clips.filter((c) => c.kind === 'caption').length,
      audio: p.clips.filter((c) => c.kind === 'audio').length,
      image: p.clips.filter((c) => c.kind === 'image').length,
      shape: p.clips.filter((c) => c.kind === 'shape').length,
      camera: p.clips.filter((c) => c.kind === 'camera').length,
      effect: p.clips.filter((c) => c.kind === 'effect').length,
      sfx: p.clips.filter((c) => c.kind === 'sfx').length,
    };
  }
  if (inc.has('media')) {
    ctx.media = p.media.map((m) => (m.still ? { id: m.id, name: m.name, image: true, w: m.width, h: m.height } : { id: m.id, name: m.name, dur: r3(m.duration), audio: m.hasAudio, ...(m.beats ? { bpm: tempoOf(m.beats) } : {}), ...(m.credit ? { credit: m.credit } : {}) }));
    if (p.luts?.length) ctx.luts = p.luts.map((l) => ({ id: l.id, name: l.name }));
  }
  if (open) ctx.pendingProposal = open.status === 'stale' ? { id: open.id, status: open.status, redoRequested: open.redoRequested } : { id: open.id, status: open.status };
  // Rascunho que corta: os tempos acima são do projeto gravado, e a agulha é o ponto na tela (no rascunho).
  if (cutDraft)
    (ctx.pendingProposal as Record<string, unknown>).timeBase =
      'Tempos sem os cortes do rascunho aberto (a agulha é o ponto na tela); numa etapa acrescentada com appendTo, desconte os cortes das etapas anteriores.';

  // As notas do usuário são palavras dele para o Claude: sempre seguem e não contam para o teto.
  const size = byteSize(ctx) - (notes ? byteSize({ userNotes: notes }) : 0);
  const ceiling = s.settings.contextCeilingBytes;
  // O teto é do modo econômico: desligado, a IA vê o que pedir, sem pedir licença ao usuário.
  if (economy && size > ceiling) {
    const scope = JSON.stringify([params.include ?? [], params.range ?? null]);
    const req = s.contextRequest;
    const sameScope = !!req && req.scope === scope;
    // A autorização vale uma vez para esse pedido, com folga para pequenas mudanças (playhead, nota...).
    const granted = sameScope && req!.status === 'granted' && size <= req!.bytes * 1.25 + 1024;
    if (!granted) {
      const denied = sameScope && req!.status === 'denied' && req!.ceiling === ceiling;
      const pending = sameScope && req!.status === 'pending';
      if (params.allowLarger && !denied && !pending) s.requestLargerContext(size, scope);
      const asked = params.allowLarger || pending;
      const reduced = reducedContext(ctx, selected, size, ceiling, denied ? 'denied' : asked ? 'waiting' : 'reduce');
      if (notes) reduced.userNotes = notes;
      lastContextKey.delete(s);
      return reduced;
    }
    s.contextRequest = null;
  }
  lastContextKey.set(s, key);
  return ctx;
}

const TRUNCATED_HINT = {
  denied: 'O usuário recusou o contexto maior. Não peça de novo: reduza com range/include ou trabalhe com a seleção.',
  waiting: 'Aguardando o usuário autorizar no editor. Chame de novo com os mesmos parâmetros depois.',
  reduce: 'Reduza com range/include, ou chame com allowLarger:true para pedir autorização ao usuário.',
};

/** Versão reduzida que cabe no teto: encolhe até sobrar só ids, tipos e tempos. */
function reducedContext(ctx: Record<string, unknown>, selected: Clip[], neededBytes: number, ceiling: number, why: keyof typeof TRUNCATED_HINT): Record<string, unknown> {
  // Proposta pendente/desatualizada (e o pedido de refazer) sempre seguem: são poucos bytes e mudam o que o Claude deve fazer.
  const out: Record<string, unknown> = {
    revision: ctx.revision,
    fps: ctx.fps,
    size: ctx.size,
    duration: ctx.duration,
    playhead: ctx.playhead,
    ...(ctx.pendingProposal ? { pendingProposal: ctx.pendingProposal } : {}),
    ...(ctx.selectedKeyframe ? { selectedKeyframe: ctx.selectedKeyframe } : {}),
    // Poucos bytes, e o pedido pode citar uma delas.
    ...(ctx.etiquetas ? { etiquetas: ctx.etiquetas } : {}),
    selection: (ctx.selection as unknown[]).slice(0, 3),
    truncated: { neededBytes, ceilingBytes: ceiling, why, hint: TRUNCATED_HINT[why] },
  };
  const fits = () => byteSize(out) <= ceiling;
  if (!fits()) out.selection = selected.slice(0, 3).map((c) => ({ id: c.id, kind: c.kind, start: r3(c.start), dur: r3(c.duration) }));
  if (!fits()) {
    delete out.selection;
    out.selectionIds = selected.slice(0, 5).map((c) => c.id);
  }
  if (!fits()) delete out.selectionIds;
  if (!fits()) out.truncated = { neededBytes, ceilingBytes: ceiling, why };
  if (!fits()) delete out.selectedKeyframe;
  if (!fits()) delete out.size;
  return out;
}

export function compactProposal(p: Proposal, revision: number): Record<string, unknown> {
  const cur = p.steps[p.current];
  const out: Record<string, unknown> = {
    id: p.id,
    status: p.status,
    version: p.version,
    revision,
    steps: p.steps.map((s) => {
      const o: Record<string, unknown> = { label: s.label, status: s.status };
      if (s.error) o.error = s.error;
      return o;
    }),
  };
  if (cur && p.status === 'active') out.current = { index: p.current + 1, label: cur.label, status: cur.status };
  if (p.status === 'stale') {
    out.staleReason = p.staleReason;
    out.redoRequested = p.redoRequested;
  }
  const applied = p.steps.length > 0 && p.steps.every((s) => s.status === 'accepted');
  out.next =
    p.status === 'active'
      ? 'O usuário está vendo o rascunho. Use get_proposal com waitSeconds para esperar a decisão.'
      : p.status === 'stale'
        ? p.redoRequested
          ? `O usuário pediu para refazer: leia get_context e chame propose_edit com replaces="${p.id}" e um requestId novo.`
          : 'O usuário mexeu no projeto e o rascunho ficou desatualizado. Não refaça por conta própria: espere com get_proposal (waitSeconds) até o usuário pedir "refazer" no editor ou no chat.'
        : p.status === 'done' && applied
          ? 'Nada pendente. As etapas já estão aplicadas no projeto (o usuário desfaz com Ctrl+Z se quiser): não espere decisão.'
          : 'Nada pendente.';
  // A revisão daqui não vem com o contexto: depois de uma edição à mão que o Claude não viu, ele precisa ler de novo.
  if (p.manualRevision !== undefined && p.status !== 'stale')
    out.next += ` O usuário editou à mão com o rascunho aberto: a etapa entrou no projeto e a edição dele veio por cima (revisão ${p.manualRevision}), e você não a vê. Antes de propor ou acrescentar etapas, leia get_context de novo se o seu é de antes dessa revisão.`;
  return out;
}

export interface BridgeContext {
  session: EditorSession;
}

/** Ponto único de despacho das chamadas vindas do MCP. */
export async function handleBridge(s: EditorSession, method: string, params: any = {}, signal?: AbortSignal): Promise<unknown> {
  switch (method as BridgeMethod) {
    case 'status':
      return {
        editor: 'aberto',
        project: s.project.name,
        revision: s.project.revision,
        economy: s.settings.economy,
        contextCeilingBytes: s.settings.contextCeilingBytes,
        presets: ANIMATION_PRESETS.map((p) => p.name),
        props: ['x', 'y', 'scale', 'opacity'].map((n) => `${n}(${propDef(n)!.min}..${propDef(n)!.max})`),
        looks: LOOKS.map((l) => l.id),
        ...(s.project.luts?.length ? { luts: s.project.luts.map((l) => ({ id: l.id, name: l.name })) } : {}),
      };
    case 'get_context':
      return buildContext(s, params);
    case 'propose_edit': {
      const before = s.project;
      const r = s.propose(params as ProposeInput);
      if (!r.ok) return { error: r.code, message: r.message, details: r.details };
      const { steps, appendTo, replaces } = params as ProposeInput;
      // Numa etapa somada a outra proposta, o projeto de antes dela não é este: sem os avisos, em vez de avisos errados.
      const figures = r.reused || !steps.some((x) => x.ops.some((o) => o.op === 'addFigure' || o.op === 'addScene' || o.op === 'moveFigure')) || appendTo ? [] : figureWarnings(before, steps.reduce((q, x) => applyOps(q, x.ops).project, before));
      const warnings = [...repeatedKeyframes(steps), ...(appendTo || replaces || r.reused ? [] : matchWarnings(before, steps, applyOps)), ...figures];
      return { reused: r.reused || undefined, ...compactProposal(r.proposal, s.project.revision), ...(warnings.length ? { warnings } : {}) };
    }
    case 'get_proposal': {
      const id = String(params.proposalId ?? s.openProposal?.id ?? '');
      let p = s.proposals.find((x) => x.id === id);
      if (!p) return { error: 'not_found', message: 'Proposta não encontrada.' };
      const wait = Math.min(Math.max(Number(params.waitSeconds) || 0, 0), MAX_WAIT_SECONDS);
      if (wait > 0 && !s.notes.some((n) => !n.delivered)) {
        const since = Number.isFinite(Number(params.sinceVersion)) ? Number(params.sinceVersion) : p.version;
        const why = await s.waitForProposal(id, since, wait * 1000, signal);
        // Ninguém vai ler esta resposta (o Claude cancelou ou chamou de novo): as notas ficam para a próxima.
        if (why === 'cancelled') return { error: 'cancelled', message: 'A chamada foi cancelada.' };
        if (why === 'superseded') return { error: 'superseded', message: 'Uma chamada mais nova de get_proposal assumiu a espera; use a resposta dela.' };
        p = s.proposals.find((x) => x.id === id)!;
      }
      if (signal?.aborted) return { error: 'cancelled' };
      const out = compactProposal(p, s.project.revision);
      if (p.status === 'stale' && p.redoRequested) out.context = buildContext(s, {});
      else if (s.notes.some((n) => !n.delivered)) out.userNotes = s.takeNotes();
      return out;
    }
    case 'cancel_proposal': {
      const ok = s.cancelProposal(String(params.proposalId ?? ''));
      return ok ? { ok: true } : { error: 'not_found', message: 'Nada para cancelar.' };
    }
    default:
      return { error: 'unknown_method', message: `Método desconhecido: ${method}` };
  }
}
