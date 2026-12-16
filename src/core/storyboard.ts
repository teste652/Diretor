// Roteiro em quadros e ajuste por trecho.
//
// Roteiro: antes de montar um vídeo novo, a IA mostra o plano como uma linha do tempo de
// quadros (0 a 3 s logo com máscara, 3 a 6 s corte com texto...). A pessoa ajusta ali (texto,
// duração, ordem, tirar ou pôr um trecho) e aprova; só então a IA monta. Corrigir no plano é
// muito mais barato que corrigir o vídeo pronto, e a pessoa vê o que a IA entendeu antes.
//
// Ajuste por trecho: com um pedaço marcado na linha do tempo (ou um trecho do roteiro), a pessoa
// pede "mais energia aqui" e a IA mexe só ali. Cada pedido rápido vira uma receita concreta
// (cortes de 1 a 2 s, batida, entrada com mola...), porque "mais energia" sozinho é vago demais
// e cada vez sairia de um jeito.

import { type Project } from './model';

/** Ritmo de um trecho: guia o corte e a animação. */
export type SceneEnergy = 'calma' | 'media' | 'alta';
export const SCENE_ENERGIES: SceneEnergy[] = ['calma', 'media', 'alta'];
export const ENERGY_LABEL: Record<SceneEnergy, string> = { calma: 'calma', media: 'média', alta: 'alta' };

export interface StoryScene {
  id: string;
  /** Início e fim no vídeo pronto (s). */
  start: number;
  end: number;
  /** Nome curto do trecho, ex.: "Logo com máscara". */
  title: string;
  /** O que acontece na tela, em linguagem simples. */
  what: string;
  /** Texto que aparece na tela ("" = nenhum). */
  text?: string;
  /** Nome (ou id) da mídia usada: a miniatura vem dela. */
  media?: string;
  /** Instante do arquivo da mídia para a miniatura (s). */
  mediaTime?: number;
  /** Movimento, efeito ou transição (ex.: "máscara revela da esquerda", "whip na saída"). */
  motion?: string;
  energy?: SceneEnergy;
  /** Cor de fundo do quadro desenhado quando não há mídia (hex). */
  color?: string;
  /** O instante (s, no vídeo pronto) que melhor mostra o trecho: é dele o print. Sem: o meio do trecho. */
  at?: number;
  /** O ajuste que a pessoa pediu neste momento, ao conferir o print ("a luz mais forte"). */
  note?: string;
}

/** Uma etapa da edição que a IA mandou junto com o roteiro (a mesma forma das etapas do propose_edit). */
export interface PreviewStep {
  label: string;
  summary?: string;
  ops: Record<string, unknown>[];
}

/**
 * Prints dos momentos: a IA manda, junto com o roteiro, as etapas da edição inteira. O Diretor monta numa cópia do
 * projeto e tira um print real de cada trecho (a mesma composição da exportação); a pessoa confere antes de montar.
 */
export interface StoryPreview {
  /** Revisão do projeto em que as etapas foram escritas. */
  baseRevision: number;
  steps: PreviewStep[];
  /** Os trechos como estavam quando os prints foram feitos: mudou algo, os prints são do plano anterior. */
  sig: string;
  /** Por que os prints não saíram (operação que não vale mais, mídia que não abriu). */
  failed?: string;
}

export type StoryboardStatus = 'pending' | 'approved' | 'discarded';

export interface Storyboard {
  id: string;
  title: string;
  summary?: string;
  /** Quem propôs pelo chat do painel (sem: Claude Desktop). */
  owner?: 'claude' | 'codex';
  /** O projeto em que a IA propôs (os quadros do vídeo montado só valem nele). */
  projectId?: string;
  width: number;
  height: number;
  scenes: StoryScene[];
  status: StoryboardStatus;
  createdAt: number;
  /** Quando a pessoa aprovou (o vídeo montado a partir dele). */
  approvedAt?: number;
  /** As etapas da edição para os prints dos momentos (sem: só o roteiro). */
  preview?: StoryPreview;
  /** Roteiro do Claude de fora: o ajuste (ou o pedido de outro roteiro) já foi mandado a ele, e é a mensagem `eventId` da caixa dele. */
  sent?: { what: 'adjust' | 'redo'; at: number; eventId: number };
  /** A pessoa clicou em "Tudo pronto" e confirmou: o vídeo final foi para a fila de exportação. */
  done?: StoryDone;
}

/** O "Tudo pronto" do roteiro montado: quando a pessoa confirmou e o arquivo do vídeo final. */
export interface StoryDone {
  at: number;
  file: string;
}

/** Prints por roteiro: mais que isso, os trechos seguintes ficam com a miniatura comum. */
export const MAX_SHOTS = 12;

/** Trecho com mais tempo que isto sem nada mudando fica marcado: a regra dos 3 a 5 s da edição dinâmica. */
export const LONG_SCENE = 5;
export const MAX_SCENES = 40;
const MIN_SCENE = 0.2;
const MAX_TOTAL = 3600;

const r2 = (n: number) => Math.round(n * 100) / 100;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const HEX = /^#[0-9a-f]{3,8}$/i;

let seq = 0;
export const sceneId = (): string => `cena_${Date.now().toString(36)}${(++seq).toString(36)}`;

/** 0:03, 1:05 (com décimo quando não é inteiro: 0:02,5). */
export function fmtClock(t: number): string {
  const v = Math.max(0, r2(t));
  const m = Math.floor(v / 60);
  const s = v - m * 60;
  const whole = Math.floor(s);
  const tenth = Math.round((s - whole) * 10);
  return `${m}:${String(whole).padStart(2, '0')}${tenth && tenth < 10 ? `,${tenth}` : ''}`;
}

/** 3 s, 2,5 s. */
export const fmtSeconds = (t: number): string => `${String(r2(t)).replace('.', ',')} s`;

/**
 * Lê o roteiro como a IA mandou e devolve trechos em ordem, sem buraco nem sobreposição.
 * Aceita duração (duration) no lugar do fim. Erros viram mensagem para a IA corrigir.
 */
export function normalizeScenes(input: unknown): { scenes: StoryScene[] } | { error: string } {
  if (!Array.isArray(input) || !input.length) return { error: 'Mande scenes: a lista de trechos, em ordem (pelo menos um).' };
  if (input.length > MAX_SCENES) return { error: `No máximo ${MAX_SCENES} trechos por roteiro.` };
  const raw = input.map((s, i) => {
    const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const start = typeof o.start === 'number' && Number.isFinite(o.start) ? o.start : undefined;
    const end = typeof o.end === 'number' && Number.isFinite(o.end) ? o.end : undefined;
    const duration = typeof o.duration === 'number' && Number.isFinite(o.duration) ? o.duration : undefined;
    return { i, o, start, end, duration };
  });
  const scenes: StoryScene[] = [];
  let cursor = 0;
  for (const { i, o, start, end, duration } of raw) {
    const title = str(o.title, 80);
    const what = str(o.what ?? o.description, 600);
    if (!title && !what) return { error: `Trecho ${i + 1}: falta title (nome curto) ou what (o que acontece).` };
    // Sem início, emenda no anterior; com início, ele vale (um buraco é emendado no anterior).
    const s = start ?? cursor;
    const len = end !== undefined ? end - s : (duration ?? NaN);
    if (!Number.isFinite(len) || len < MIN_SCENE) return { error: `Trecho ${i + 1}: mande end (fim em segundos, maior que o início) ou duration.` };
    const energy = SCENE_ENERGIES.find((e) => e === o.energy || (o.energy === 'média' && e === 'media'));
    const media = str(o.media, 200);
    const text = str(o.text, 300);
    const motion = str(o.motion, 200);
    const color = typeof o.color === 'string' && HEX.test(o.color) ? o.color : undefined;
    // O instante do print vale só dentro do trecho (como a IA mandou, em segundos do vídeo pronto).
    const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at >= s && o.at < s + len ? r2(o.at) : undefined;
    scenes.push({
      id: typeof o.id === 'string' && o.id ? o.id.slice(0, 60) : sceneId(),
      start: s,
      end: s + len,
      title: title || what.split(/[.,;]/)[0].slice(0, 40),
      what,
      ...(text ? { text } : {}),
      ...(media ? { media } : {}),
      ...(typeof o.mediaTime === 'number' && o.mediaTime >= 0 ? { mediaTime: r2(o.mediaTime) } : {}),
      ...(motion ? { motion } : {}),
      ...(energy ? { energy } : {}),
      ...(color ? { color } : {}),
      ...(at !== undefined ? { at } : {}),
    });
    cursor = s + len;
  }
  scenes.sort((a, b) => a.start - b.start);
  return { scenes: retime(scenes) };
}

/**
 * Trechos colados um no outro, a partir do 0, mantendo a duração de cada um. É o que a pessoa
 * vê e o que a IA monta: mudar a duração de um empurra os seguintes, como na linha do tempo.
 */
export function retime(scenes: StoryScene[]): StoryScene[] {
  let t = 0;
  const out: StoryScene[] = [];
  for (const sc of scenes) {
    const len = Math.max(MIN_SCENE, r2(sc.end - sc.start));
    if (t + len > MAX_TOTAL) break;
    // O instante do print anda junto com o trecho (e sai se o trecho ficou curto demais para ele).
    const { at, ...rest } = sc;
    const off = at !== undefined ? at - sc.start : undefined;
    out.push({ ...rest, start: r2(t), end: r2(t + len), ...(off !== undefined && off >= 0 && off < len ? { at: r2(t + off) } : {}) });
    t += len;
  }
  return out;
}

export const storyDuration = (scenes: StoryScene[]): number => (scenes.length ? scenes[scenes.length - 1].end : 0);

/** Muda a duração de um trecho (os seguintes andam junto). */
export function setSceneDuration(scenes: StoryScene[], id: string, seconds: number): StoryScene[] {
  const len = Math.max(MIN_SCENE, Math.min(600, Number.isFinite(seconds) ? seconds : MIN_SCENE));
  return retime(scenes.map((s) => (s.id === id ? { ...s, end: s.start + len } : s)));
}

/** Troca um trecho de lugar com o vizinho (dir −1 = para a esquerda). */
export function moveScene(scenes: StoryScene[], id: string, dir: -1 | 1): StoryScene[] {
  const i = scenes.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= scenes.length) return scenes;
  const next = [...scenes];
  [next[i], next[j]] = [next[j], next[i]];
  return retime(next);
}

export function removeScene(scenes: StoryScene[], id: string): StoryScene[] {
  return retime(scenes.filter((s) => s.id !== id));
}

/** Trecho novo depois de `afterId` (sem ele, no fim), com 3 s. */
export function addScene(scenes: StoryScene[], afterId?: string): { scenes: StoryScene[]; id: string } {
  const id = sceneId();
  const fresh: StoryScene = { id, start: 0, end: 3, title: 'Trecho novo', what: '' };
  const i = afterId ? scenes.findIndex((s) => s.id === afterId) : -1;
  const next = i >= 0 ? [...scenes.slice(0, i + 1), fresh, ...scenes.slice(i + 1)] : [...scenes, fresh];
  return { scenes: retime(next), id };
}

export function updateScene(scenes: StoryScene[], id: string, patch: Partial<Omit<StoryScene, 'id' | 'start' | 'end'>>): StoryScene[] {
  return scenes.map((s) => (s.id === id ? { ...s, ...patch } : s));
}

/** Avisos que ajudam a pessoa a decidir: trecho parado demais, vídeo maior que o pedido. */
export function sceneWarnings(scenes: StoryScene[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of scenes) {
    const len = s.end - s.start;
    if (len > LONG_SCENE && !s.motion) out[s.id] = `${fmtSeconds(len)} sem nada mudando: na edição dinâmica, algo muda a cada 3 a 5 s.`;
  }
  return out;
}

/** A mídia de um trecho, pelo id ou pelo nome (com ou sem extensão, sem diferença de maiúsculas). */
export function sceneMedia(p: Pick<Project, 'media'>, ref: string | undefined) {
  if (!ref) return undefined;
  const norm = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').trim();
  const want = norm(ref);
  return p.media.find((m) => m.id === ref) ?? p.media.find((m) => norm(m.name) === want) ?? p.media.find((m) => norm(m.name).includes(want) || want.includes(norm(m.name)));
}

/** Uma linha por trecho, para a IA e para copiar. */
export function sceneLine(s: StoryScene, i: number): string {
  const bits = [`${i + 1}. ${fmtClock(s.start)}–${fmtClock(s.end)} (${fmtSeconds(s.end - s.start)}) · ${s.title}`];
  if (s.what) bits.push(`o que acontece: ${s.what}`);
  if (s.text) bits.push(`texto na tela: "${s.text}"`);
  if (s.media) bits.push(`mídia: ${s.media}${s.mediaTime !== undefined ? ` (a partir de ${fmtSeconds(s.mediaTime)})` : ''}`);
  if (s.motion) bits.push(`movimento/efeito: ${s.motion}`);
  if (s.energy) bits.push(`ritmo: ${ENERGY_LABEL[s.energy]}`);
  if (s.color) bits.push(`cor: ${s.color}`);
  if (s.note?.trim()) bits.push(`AJUSTE PEDIDO: ${s.note.trim()}`);
  return bits.join(' · ');
}

/** O instante do print de um trecho: o que a IA escolheu ou o meio, sempre antes do fim. */
export function momentTime(s: Pick<StoryScene, 'start' | 'end' | 'at'>): number {
  const t = s.at !== undefined && s.at >= s.start && s.at < s.end ? s.at : (s.start + s.end) / 2;
  return r2(Math.max(s.start, Math.min(t, s.end - 0.04)));
}

/** Assinatura do que muda o vídeo em cada trecho (o nome e o pedido de ajuste não mudam). */
export function previewSig(scenes: StoryScene[]): string {
  return JSON.stringify(scenes.map((s) => [s.id, s.start, s.end, s.what, s.text ?? '', s.media ?? '', s.mediaTime ?? '', s.motion ?? '', s.energy ?? '', s.color ?? '', s.at ?? '']));
}

/** Os prints ainda mostram o roteiro como está (a pessoa não mudou tempo, ordem nem conteúdo de um trecho). */
export const previewFresh = (sb: Pick<Storyboard, 'preview'>, scenes: StoryScene[]): boolean => !!sb.preview && !sb.preview.failed && sb.preview.sig === previewSig(scenes);

/** Os trechos em que a pessoa pediu ajuste no print. */
export const scenesToAdjust = (scenes: StoryScene[]): StoryScene[] => scenes.filter((s) => s.note?.trim());

/** O que vai para a IA quando a pessoa aprova: o roteiro inteiro, já com os ajustes dela. */
export function approvedPrompt(sb: Pick<Storyboard, 'id' | 'title' | 'scenes'>, note = ''): string {
  const lines = [
    `Roteiro aprovado (${sb.id}): "${sb.title}", ${fmtSeconds(storyDuration(sb.scenes))}, ${sb.scenes.length} trechos. Monte agora, seguindo à risca a ordem, os tempos, os textos e as mídias abaixo (eu já ajustei o que quis). Não mostre outro roteiro: faça uma etapa por trecho (ou por grupo de trechos seguidos), com o nome do trecho na etapa.`,
    ...sb.scenes.map(sceneLine),
  ];
  if (note.trim()) lines.push(`Observação: ${note.trim()}`);
  return lines.join('\n');
}

/** Pedido de um roteiro diferente, com o que a pessoa quer mudar. */
export function redoPrompt(sb: Pick<Storyboard, 'id' | 'scenes'>, note: string): string {
  return [
    `Refaça o roteiro (${sb.id}) com propose_storyboard antes de montar${note.trim() ? `: ${note.trim()}` : '.'}`,
    'O roteiro atual, com os meus ajustes:',
    ...sb.scenes.map(sceneLine),
  ].join('\n');
}

/**
 * As etapas dos prints aprovados, juntas numa só: os prints mostram o vídeo com todas elas, e o rascunho mostra só a
 * etapa da vez. Separadas, o primeiro vídeo do rascunho saía só com a primeira (sem o VHS da segunda, por exemplo).
 */
export function printsStep(steps: PreviewStep[]): PreviewStep {
  if (steps.length === 1) return steps[0];
  const label = steps.map((s) => s.label).join(' + ');
  return {
    label: label.length <= 80 ? label : `${label.slice(0, 79).trimEnd()}…`,
    summary: steps.map((s) => (s.summary ? `${s.label}: ${s.summary}` : s.label)).join(' · '),
    ops: steps.flatMap((s) => s.ops),
  };
}

/**
 * A pessoa aprovou os prints sem mudar nada: o Diretor já montou as etapas que a IA mandou com o roteiro (`joined`:
 * juntas numa etapa só). A IA só confere a continuidade (o que os prints não mostram) e corrige o que divergir, sem refazer.
 */
export function appliedPrompt(sb: Pick<Storyboard, 'id' | 'title' | 'scenes'>, proposalId: string, note = '', joined = false): string {
  const lines = [
    `Prints aprovados (${sb.id}): "${sb.title}", ${fmtSeconds(storyDuration(sb.scenes))}, ${sb.scenes.length} trechos. O usuário conferiu o print de cada momento e o Diretor já montou exatamente as etapas que você mandou com o roteiro (proposta ${proposalId}${joined ? ', juntas numa etapa só para o rascunho já mostrar o vídeo inteiro como nos prints' : ''}). Não monte de novo nem mude o que ele aprovou: confira a continuidade com render_draft e corrija só o que divergir, com appendTo="${proposalId}". Termine com uma frase curta.`,
  ];
  if (note.trim()) lines.push(`Observação: ${note.trim()}`);
  return lines.join('\n');
}

/**
 * O que fica de fora do vídeo final se a pessoa confirmar o "Tudo pronto" agora: ajustes escritos nos trechos que a
 * IA ainda não fez, e um rascunho esperando Aceitar ou Descartar (a exportação usa só o que já foi aceito).
 */
export function readyWarnings(o: { notes: number; draft: boolean }): string[] {
  const out: string[] = [];
  if (o.notes === 1) out.push('Você escreveu um ajuste num trecho e ele ainda não foi feito: fica de fora do vídeo.');
  else if (o.notes > 1) out.push(`Você escreveu ajustes em ${o.notes} trechos e eles ainda não foram feitos: ficam de fora do vídeo.`);
  if (o.draft) out.push('Tem um rascunho esperando Aceitar ou Descartar: ele não entra no vídeo.');
  return out;
}

/** O aviso ao Claude de fora quando a pessoa confirma o "Tudo pronto": o vídeo está como ela quer. */
export function readyPrompt(sb: Pick<Storyboard, 'id' | 'title'>, file: string): string {
  return `Tudo pronto (${sb.id}): o usuário confirmou no Diretor que o vídeo "${sb.title}" está do jeito que ele quer, e o Diretor está fazendo o vídeo final (${file}). Não mude o projeto sem um pedido novo dele. Se responder, uma frase curta basta.`;
}

/** A pessoa pediu ajuste em um ou mais prints: a IA refaz o roteiro com prints, mudando só esses momentos. */
export function adjustPrompt(sb: Pick<Storyboard, 'id' | 'scenes'>, note = ''): string {
  const asks = sb.scenes.map((s, i) => ({ s, i })).filter(({ s }) => s.note?.trim());
  const lines = [
    `Ajuste os prints do roteiro (${sb.id}) e mostre de novo com propose_storyboard, com steps e at como antes. Mude só o que eu pedi nestes momentos; o resto ficou como eu queria:`,
    ...asks.map(({ s, i }) => `${i + 1}. ${fmtClock(momentTime(s))} · ${s.title}: ${s.note!.trim()}`),
  ];
  if (note.trim()) lines.push(`Observação: ${note.trim()}`);
  lines.push('O roteiro atual, com os meus ajustes:', ...sb.scenes.map(sceneLine));
  return lines.join('\n');
}

// ---------- ajuste por trecho ----------

export interface SegmentIntent {
  id: string;
  label: string;
  /** A receita concreta: o que "mais energia" quer dizer em cortes, animação e transição. */
  recipe: string;
}

export const SEGMENT_INTENTS: SegmentIntent[] = [
  {
    id: 'energia',
    label: 'Mais energia',
    recipe:
      'mais energia: cortes mais curtos (1 a 2 s por plano; divida os longos com splitClip e mude o enquadramento com scale/x), uma batida (punch ou shake) nos cortes, textos entrando com springIn ou popIn, um zoom leve (slowZoom ou kenBurns) no que ficar parado e, se houver emenda de cena dentro do trecho, whip ou zoomBlur nela',
  },
  {
    id: 'calma',
    label: 'Mais calmo',
    recipe:
      'mais calmo: planos mais longos (3 a 5 s), entradas e saídas com fadeIn/fadeOut e curvas easeInOut, sem shake nem punch, dissolve nas emendas de cena e menos texto ao mesmo tempo na tela',
  },
  {
    id: 'parado',
    label: 'Tirar o parado',
    recipe:
      'nada pode ficar mais de 3 s sem mudar: onde algo fica parado, acrescente movimento (kenBurns, driftLeft/driftRight, slowZoom), um texto curto animado ou um corte, sem mudar a duração do trecho',
  },
  {
    id: 'texto',
    label: 'Mais texto',
    recipe:
      'acrescente títulos curtos (até 4 palavras) que reforçam o que se vê ou se ouve, com entrada e saída animadas, em fonte grossa (Bebas Neue, Anton ou Montserrat 800), sem cobrir rostos nem a legenda',
  },
  {
    id: 'impacto',
    label: 'Mais impacto',
    recipe:
      'mais impacto visual: um motion graphic de destaque (forma com máscara revelando, brilho/glow no texto ou um letreiro), contraste um pouco maior no vídeo (setColor contrast +10 relativo) e uma batida no momento principal',
  },
];

export interface SegmentClip {
  id: string;
  kind: string;
  label: string;
  start: number;
  end: number;
}

/** Os clipes que encostam no trecho, para a IA mirar sem ler o projeto inteiro. */
export function clipsInRange(p: Pick<Project, 'clips'>, start: number, end: number): SegmentClip[] {
  return p.clips
    .filter((c) => c.start < end - 1e-3 && c.start + c.duration > start + 1e-3)
    .sort((a, b) => a.start - b.start)
    .slice(0, 30)
    .map((c) => ({
      id: c.id,
      kind: c.kind,
      label: ('text' in c && typeof c.text === 'string' && c.text ? c.text : c.name).slice(0, 40),
      start: r2(c.start),
      end: r2(c.start + c.duration),
    }));
}

const KIND_PT: Record<string, string> = { video: 'vídeo', title: 'título', caption: 'legenda', audio: 'música', image: 'imagem', shape: 'forma', camera: 'câmera' };

/**
 * Pedido de ajuste num trecho só: o intervalo, os clipes que estão nele, o trecho do roteiro
 * (se houver) e o que a pessoa quer. A IA deve mexer só ali.
 */
export function segmentPrompt(opts: { start: number; end: number; ask: string; clips: SegmentClip[]; scene?: StoryScene }): string {
  const { start, end, clips, scene } = opts;
  const lines = [
    `Ajuste por trecho: mexa só de ${fmtSeconds(r2(start))} a ${fmtSeconds(r2(end))} da linha do tempo (${fmtClock(start)}–${fmtClock(end)}). O que vem antes e depois fica como está; se cortar dentro do trecho, o que vem depois só anda para a esquerda.`,
    `Pedido: ${opts.ask.trim()}`,
  ];
  if (scene) lines.push(`Este trecho no roteiro: ${sceneLine(scene, 0).replace(/^1\. /, '')}`);
  if (clips.length) lines.push(`Clipes no trecho: ${clips.map((c) => `${c.id} (${KIND_PT[c.kind] ?? c.kind} "${c.label}", ${c.start}–${c.end} s)`).join('; ')}`);
  lines.push('Leia get_context com include ["timeline"] e range desse trecho antes, e faça numa proposta só.');
  return lines.join('\n');
}

/**
 * Vários trechos com o ajuste escrito embaixo de cada um (a pessoa viu as partes do vídeo montado em tela grande):
 * um pedido só, com a mesma abertura do ajuste por trecho. Com um trecho, é o próprio `segmentPrompt`.
 */
export function segmentsPrompt(asks: { start: number; end: number; ask: string; clips: SegmentClip[]; scene?: StoryScene }[]): string {
  const list = asks.filter((a) => a.ask.trim()).sort((a, b) => a.start - b.start);
  if (list.length === 1) return segmentPrompt(list[0]);
  const lines = [
    `Ajuste por trecho: mexa só nestes ${list.length} trechos da linha do tempo, cada um com o pedido dele. O que fica fora deles fica como está; se cortar dentro de um trecho, o que vem depois (os outros trechos também) só anda para a esquerda.`,
  ];
  list.forEach((a, i) => {
    lines.push(`${i + 1}) de ${fmtSeconds(r2(a.start))} a ${fmtSeconds(r2(a.end))} (${fmtClock(a.start)}–${fmtClock(a.end)})${a.scene ? `, "${a.scene.title}"` : ''}: ${a.ask.trim()}`);
    if (a.clips.length) lines.push(`   Clipes no trecho: ${a.clips.map((c) => `${c.id} (${KIND_PT[c.kind] ?? c.kind} "${c.label}", ${c.start}–${c.end} s)`).join('; ')}`);
  });
  lines.push('Leia get_context com include ["timeline"] e range de cada trecho antes, e faça numa proposta só, uma etapa por trecho (com o nome do trecho).');
  return lines.join('\n');
}

/** O texto curto que aparece no chat no lugar do pedido inteiro. */
export const segmentDisplay = (start: number, end: number, ask: string): string => `${ask.trim()} · só no trecho ${fmtClock(start)}–${fmtClock(end)}`;

/** O trecho do roteiro aprovado que mais coincide com o intervalo. */
export function sceneForRange(sb: Pick<Storyboard, 'scenes'> | null | undefined, start: number, end: number): StoryScene | undefined {
  if (!sb) return undefined;
  let best: StoryScene | undefined;
  let bestOverlap = 0;
  for (const s of sb.scenes) {
    const ov = Math.min(end, s.end) - Math.max(start, s.start);
    if (ov > bestOverlap + 1e-6) {
      best = s;
      bestOverlap = ov;
    }
  }
  // O pedaço tem de ser quase todo desse trecho e pegar pelo menos metade dele.
  return best && bestOverlap >= (end - start) * 0.6 && bestOverlap >= (best.end - best.start) * 0.5 ? best : undefined;
}

/** Instruções para a IA (chat do painel e Claude Desktop). */
export const STORYBOARD_INSTRUCTIONS = [
  'Roteiro em quadros: antes de MONTAR UM VÍDEO NOVO ou refazer um vídeo inteiro (showreel, vinheta, anúncio, "faz um vídeo..."), chame propose_storyboard com o plano em trechos de 1 a 5 s (title curto, what = o que acontece, text = o que vai escrito, media = nome do arquivo da Mídia usado, mediaTime, motion = movimento/efeito/transição, energy) e PARE: termine com uma frase pedindo para conferir o roteiro. Não use propose_edit antes da aprovação. Se a resposta do propose_storyboard disser status "skipped", monte direto.',
  'Prints dos momentos: o usuário confere o vídeo por prints reais antes da montagem. Divida o roteiro nos momentos que mudam o que se vê (ex.: TV escura, TV ligando, TV ligada com a palavra) e mande junto baseRevision e steps (as etapas da edição completa, como no propose_edit, com as mesmas operações que você aplicaria); em cada trecho, at = o instante que melhor mostra o momento (numa mudança, como uma TV ligando, o meio da mudança). O Diretor monta numa cópia, tira um print de cada trecho com a mesma composição da exportação, mostra ao usuário e devolve a folha para você: confira se cada print bate com o pedido e, se não bater, mande o roteiro de novo antes de terminar. Os prints já valem como o preview_visual_edit dessas etapas: não confira as mesmas etapas antes. Sem steps, o usuário só vê miniaturas da mídia crua; mande steps sempre que o pedido for sobre a aparência (motion, texto, luz, troca de estado). Quando a mensagem começar com "Prints aprovados", o Diretor já montou as suas etapas: não monte de novo; só confira com render_draft e corrija com appendTo. Quando começar com "Ajuste os prints", mande outro propose_storyboard com steps, mudando só os momentos pedidos.',
  'Quando a mensagem começar com "Roteiro aprovado", monte seguindo os trechos à risca (ordem, tempos, textos, mídias), uma etapa por trecho ou grupo de trechos, com o nome do trecho na etapa. Quando começar com "Refaça o roteiro", mande outro propose_storyboard com as mudanças pedidas.',
  'Quando a mensagem começar com "Ajuste por trecho", mexa só dentro do intervalo (ou dos intervalos) indicado (os clipes do trecho vêm listados), siga o pedido de cada trecho e faça uma proposta só. Não mexa no que vem antes nem depois.',
  'Quando a mensagem começar com "Ajustar partes do rascunho", o usuário viu cada etapa do rascunho tocando e escreveu o que quer diferente: mande o rascunho de novo com replaces, mudando só as partes pedidas e mantendo as outras etapas que esperam decisão como estavam (mesma ordem e mesmos nomes).',
  'Se o pedido vier com o resumo conferido pelo usuário (Completar pedido), o roteiro continua vindo antes da montagem: faça o roteiro seguindo o resumo à risca (formato, duração, ritmo, textos, mídias), sem perguntar de novo.',
  'Com vídeo de referência, rode analyze_reference_video antes do roteiro e use os números da receita nos trechos (duração dos planos, transições, cor). Depois de montar o roteiro aprovado, confira o vídeo com review_edit como de costume, sem mudar a ordem nem os textos que o usuário aprovou.',
  'Edições pontuais (animar um título, cortar respirações, exportar, mudar a cor) não precisam de roteiro.',
].join('\n');
