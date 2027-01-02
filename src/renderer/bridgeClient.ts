import { BLOCK_IDS, blockLabel, filledBlocks, STYLE_MAX_SECONDS, styleForAi } from '../core/videoStyle';
import { mediaKind } from './MediaPanel';
import { styles } from './stylesStudio';
import { type Evaluation, evaluationJson } from '../core/shortFilter';
import { scriptLines } from '../core/shortScript';
import { CONFIRM_READINGS, shortFilter } from './shortFilterStudio';
import { type SpeechPhrase, SPEECH_RULES, speechForAi } from '../core/speechTimes';
import { findSpeech } from '../core/speechFind';
import { hearSpeech, NoSound, SPEECH_MAX_S } from './speechStudio';
import { isShort, youtubeId } from '../core/cover';
import { cleanLines, cleanPlace, coverScript, spokenIds, titlesAt, without } from '../core/coverPicks';
import { picks, picksSheet } from './picksStudio';
import { studio } from './coverStudio';
import { coverImage } from './coverDraw';
import { editRequest, LENGTHS, inOrder, reportForAi } from '../core/moments';
import { downloads } from './downloads';
import { arrived, moments } from './momentsStudio';
import { handleBridge } from '../core/api';
import { checkBehindPersonForChat, trackMaskEdgeForChat } from './edgeChat';
import { chat } from './chat';
import { chatRooms } from './chatRooms';
import { exportFromChat, exportStatusForChat, getDefaultDir } from './ExportPage';
import { session } from './store';
import { breaths } from './breaths';
import { compactItems, cutRanges, removeOps, savedSeconds, zigzagPlan } from '../core/audio/breathCuts';
import { readySound } from '../core/audio/sounds';
import { beatsOnTimeline, wordsOnTimeline } from '../core/beats';
import { findClip, projectDuration } from '../core/model';
import { importSound, importSoundLink, loadMySounds, markBeats, markWords, refreshMySounds, saveMySound } from './sounds';
import { matchMySounds, mySoundForAi, mySoundIdOf, soundNameFromFile } from '../core/mySounds';
import { followCandidates } from '../core/tracking';
import { playback } from './store';
import { erases } from './erases';
import { areaOnScreen } from '../core/glue';
import { type SolveJob, solvedSpan, solving } from './solving';
import { type TrackJob, coveredRange, tracking } from './tracking';
import { cutSource } from '../core/separate';
import { readSeparateSpec, separateErrors } from '../core/separateSpec';
import { askSeparate, keepSeparated } from './separate';
import { colorKeyInput, referenceVideoInput, renderDraftInput, reviewEditInput, visualPreviewInput, visualReferenceInput } from '../shared/visualReference';
import { type DraftJob, draftJob, draftPlan, draftsAhead, projectKey, startDraftCheck } from './draftRender';
import { type MediaItem, newId, type VideoClip } from '../core/model';
import { parseCorners } from '../core/cornerTrack';
import { imagePool } from './images';
import { findReferenceVideo, inspectReferenceVideo } from './mediaReference';
import { inspectImageMedia } from './imageInspection';
import { makeVisualReference, previewVisualEdit, renderProjectSheet } from './visualReference';
import { inspectColorKey } from './colorKeyTool';
import { compactAnalysis, keyframeTimes, type ReferenceAnalysis } from '../core/referenceAnalysis';
import { reviewEdit, type ReferenceTarget } from '../core/editReview';
import { applyOps, type Op } from '../core/operations';
import type { Project } from '../core/model';
import { toTimeline } from '../core/speed';
import { proposeStoryboardForChat } from './storyboardShots';
import { importDrawing } from './drawings';
import { loadGeo } from './geo';
import { bytesToBase64, compareFiles } from './CompareVideos';
import { visualTurn } from './visualGate';
import { isWorkCall } from '../shared/update';
import { exportQueue } from './exportQueue';
import { createClosed, flush, isCurrent, projects, refresh as refreshProjects, samePath } from './projects';
import { cardsNamed, newProjectInput, noProject, projectForAi } from '../core/projectList';
import { openRequests } from './OpenRequest';
import { eventsForAi, OUTSIDE_NEXT, type OutsideEvent } from '../core/outsideInbox';
import { DIRETOR_TALK_NEXT, diretorTalkSince, historyForAi } from '../core/chatShare';
import { fmtClock, momentTime } from '../core/storyboard';
import { MAX_WAIT_SECONDS } from '../shared/bridgeTimeouts';
import { autonomy } from './autonomy';
import { answerForAi, coverToPhone, keepBefore, marksForAi, marksHint, progressForAi, sendToPhone, workingOnPhone } from './phoneOutside';
import { outside } from './outside';
import { storyboards } from './storyboards';
import { sameMediaPath } from '../shared/mediaFiles';
import { checksForAi, requiredChecks } from '../core/aiChecks';
import { aiChecks } from './aiChecks';
import { lineMin, thickenParams } from '../core/thinLines';
import { fileWatch } from './fileWatch';

/** lastDesktopCallAt: só as chamadas do Claude Desktop (as do chat do painel vêm marcadas). */
export const bridgeStats = { lastCallAt: 0, lastDesktopCallAt: 0, /** A última chamada de trabalho do Claude de fora (não as de escuta). */ lastDesktopWorkAt: 0 };

const LABEL: Record<string, string> = {
  status: 'conferiu o editor',
  get_context: 'leu o projeto',
  propose_edit: 'enviou uma proposta',
  get_proposal: 'conferiu a proposta',
  cancel_proposal: 'cancelou a proposta',
  export_video: 'pôs um vídeo na fila de exportação',
  export_status: 'conferiu a fila de exportação',
  find_breaths: 'analisou o áudio',
  find_flashes: 'procurou riscos que piscam no vídeo',
  track_object: 'rastreou um objeto do vídeo',
  separate_photo: 'separou o objeto do fundo de uma foto',
  track_scene3d: 'achou o 3D de um objeto do vídeo',
  track_point: 'seguiu um ponto do vídeo',
  load_corners: 'leu os 4 cantos de um arquivo',
  track_mask_edge: 'seguiu a borda da máscara da pessoa',
  check_behind_person: 'conferiu quadro a quadro o texto atrás da pessoa',
  create_visual_reference: 'montou a referência visual',
  preview_visual_edit: 'conferiu a composição da edição',
  inspect_reference_video: 'conferiu quadros do vídeo de referência',
  analyze_reference_video: 'analisou o vídeo de referência (ritmo, transições, cor e batida)',
  review_edit: 'conferiu o ritmo e o resultado da edição',
  render_draft: 'conferiu o vídeo quadro a quadro',
  inspect_color_key: 'conferiu a escolha por cor do brilho',
  search_photos: 'buscou fotos na internet',
  inspect_stock_photos: 'comparou candidatas da busca de fotos',
  inspect_image_media: 'conferiu a transparência de uma imagem da Mídia',
  add_photo: 'baixou uma foto para a Mídia',
  search_sounds: 'procurou sons e músicas livres',
  add_sound: 'trouxe um som para a Mídia',
  save_sound: 'guardou um som nos Meus sons',
  find_beats: 'achou as batidas da música',
  compare_videos: 'comparou dois vídeos quadro a quadro',
  import_media: 'conferiu um arquivo do computador para a Mídia',
  find_moments: 'procurou os melhores momentos de um vídeo do YouTube',
  get_moments: 'leu os Melhores momentos',
  bring_moment: 'trouxe um trecho dos Melhores momentos para a Mídia',
  get_styles: 'leu os Estilos guardados',
  add_style: 'analisou um vídeo para os Estilos',
  check_short_video: 'avaliou um vídeo curto pelo filtro',
  check_short_script: 'avaliou um roteiro escrito pelo filtro',
  get_short_checks: 'leu as avaliações do filtro de vídeos curtos',
  get_speech: 'ouviu a fala do vídeo',
  suggest_covers: 'procurou os melhores quadros para a capa',
  create_cover: 'fez uma capa para o vídeo',
  get_phone_marks: 'leu as marcações do celular',
  send_to_phone: 'mandou o vídeo para o celular',
  set_phone_progress: 'contou no celular o que falta',
  answer_phone_change: 'respondeu a mudança que esperava o ok',
  propose_storyboard: 'mostrou o roteiro em quadros',
  get_user_messages: 'leu as suas mensagens do Diretor',
  get_chat_history: 'leu a conversa do chat',
  list_projects: 'leu a lista de projetos',
  create_project: 'criou um projeto',
  open_project: 'pediu para abrir um projeto',
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Rastreio para o Claude: começa (ou acompanha) a tarefa e, pronta, devolve o caminho resumido e como usar. */
async function trackForChat(params: Record<string, unknown>): Promise<unknown> {
  let job: TrackJob | undefined;
  if (typeof params.trackId === 'string') {
    job = tracking.get(params.trackId);
    if (!job) return { error: 'not_found', message: `Rastreio ${params.trackId} não encontrado: chame de novo com clipId (e region).` };
  } else {
    if (typeof params.clipId !== 'string') return { error: 'invalid_param', message: 'Passe clipId (o vídeo) ou trackId (um rastreio em andamento).' };
    const reg = params.region as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | undefined;
    if (reg !== undefined && ![reg.x, reg.y, reg.w, reg.h].every((v) => typeof v === 'number')) return { error: 'invalid_param', message: 'region: {x, y, w, h} em % do quadro do vídeo.' };
    const region = reg ? { x: (reg.x as number) / 100, y: (reg.y as number) / 100, w: (reg.w as number) / 100, h: (reg.h as number) / 100 } : undefined;
    const time = typeof params.time === 'number' ? params.time : playback.get().time;
    // O rascunho aberto conta: a máscara que o Claude acabou de propor já marca o objeto.
    const r = tracking.start(session.view, params.clipId, time, region);
    if ('error' in r) return { error: 'invalid_param', message: r.error };
    job = r;
  }
  const done = await Promise.race([job.finished.then(() => true), new Promise<boolean>((res) => setTimeout(() => res(false), 40_000))]);
  if (!done || job.state === 'running')
    return { state: 'pending', trackId: job.id, progress: Math.round(job.done * 100), retryAfterSeconds: 10, message: 'Ainda rastreando; chame de novo com este trackId.' };
  if (job.state !== 'done' || !job.track) return { error: 'track_failed', trackId: job.id, message: job.message ?? 'O rastreio foi cancelado.' };
  const p = session.view;
  const v = findClip(p, job.clipId);
  if (!v || v.kind !== 'video') return { error: 'not_found', message: 'O vídeo do rastreio saiu do projeto.' };
  const tr = job.track;
  const range = coveredRange(v, tr);
  const toTl = (src: number) => r2(toTimeline(v, src));
  // Até 12 pontos do caminho: "tempo:x,y" (tempo da linha do tempo; x e y em % do quadro do vídeo).
  const step = Math.max(1, Math.ceil(tr.samples.length / 12));
  const path = tr.samples.filter((_, i) => i % step === 0 || i === tr.samples.length - 1).map((s) => `${toTl(s.t)}:${r2(s.x * 100)},${r2(s.y * 100)}`);
  return {
    state: 'done',
    trackId: job.id,
    clipId: v.id,
    hasMask: !!(v as { mask?: unknown }).mask,
    followed: range ? { start: r2(range.start), end: r2(range.end) } : null,
    ...(tr.lostBefore !== undefined ? { lostBefore: toTl(tr.lostBefore) } : {}),
    ...(tr.lostAfter !== undefined ? { lostAfter: toTl(tr.lostAfter) } : {}),
    region: { x: r2(tr.region.x * 100), y: r2(tr.region.y * 100), w: r2(tr.region.w * 100), h: r2(tr.region.h * 100) },
    path,
    canFollow: followCandidates(p, v).map((c) => c.id),
    hint: `Para a máscara do vídeo seguir: {"op":"followTrack","trackId":"${job.id}","clipId":"${v.id}","target":"mask"}. Para um título, imagem ou forma seguir: target = id dela (ela anda o quanto o objeto anda, a partir de onde está no quadro marcado). Fora do trecho "followed" o objeto não foi achado.`,
  };
}

/** Os recortes de foto pedidos pela IA nesta sessão. */
const separations = new Map<string, { clipId: string; busy: boolean; result: Promise<Record<string, unknown>> }>();
/** Separar do fundo para a IA: começa (ou acompanha) o recorte e, pronto, devolve o cutId da operação separateImage. */
async function separateForChat(params: Record<string, unknown>): Promise<unknown> {
  const { clipId, cutId, ...spec } = params;
  if (Array.isArray(spec.points)) spec.points = (spec.points as { x: number; y: number; object?: boolean }[]).map((q) => [q.x, q.y, q.object ?? true]);
  let id = typeof cutId === 'string' ? cutId : '';
  if (!id) {
    const c = typeof clipId === 'string' ? findClip(session.view, clipId) : undefined;
    const media = c?.kind === 'image' ? cutSource(session.view, c) : undefined;
    if (!c || !media) return { error: 'invalid_param', message: 'Passe clipId de uma imagem (ou cutId de um recorte em andamento).' };
    const why = separateErrors(spec);
    if (why.length) return { error: 'invalid_param', message: why.join(' ') };
    if ([...separations.values()].some((s) => s.busy)) return { error: 'busy', message: 'Já há uma foto sendo separada: espere o resultado (é uma por vez).' };
    id = newId('pedido');
    const full = readSeparateSpec(spec);
    const job = { clipId: c.id, busy: true, result: Promise.resolve({}) as Promise<Record<string, unknown>> };
    job.result = (async () => {
      try {
        const files = await askSeparate(media.path, full);
        if ('cancelled' in files) return { error: 'cancelled', message: 'Outra foto tomou o lugar desta. Chame de novo.' };
        if ('error' in files) return { error: 'separate_failed', message: files.error };
        const kept = await keepSeparated(media, full, files);
        if ('error' in kept) return { error: 'separate_failed', message: kept.error };
        return {
          state: 'done',
          cutId: kept.cutId,
          found: files.found,
          objectShare: Math.round(files.share * 100),
          hint: `Proponha {"op":"separateImage","clipId":"${c.id}","cutId":"${kept.cutId}"} (com "text" para um título atrás do objeto, "depth" para profundidade, ou "layers":"object" para só o objeto) e confira a imagem. objectShare é quanto da foto virou objeto (%).`,
        };
      } finally {
        job.busy = false;
      }
    })();
    separations.set(id, job);
  }
  const job = separations.get(id);
  if (!job) return { error: 'not_found', message: `Recorte ${id} não encontrado: chame de novo com clipId.` };
  const done = await Promise.race([job.result, new Promise<null>((res) => setTimeout(() => res(null), 40_000))]);
  return done ?? { state: 'pending', cutId: id, retryAfterSeconds: 10, message: 'Ainda separando (na primeira vez a IA é baixada). Chame de novo só com este cutId.' };
}

/** O 3D de um objeto do vídeo para o Claude: começa (ou acompanha) a conta e, pronta, diz onde vale e como prender. */
async function solveForChat(params: Record<string, unknown>, point = false): Promise<unknown> {
  let job: SolveJob | undefined;
  if (typeof params.solveId === 'string') {
    job = solving.get(params.solveId);
    if (!job) return { error: 'not_found', message: `3D ${params.solveId} não encontrado: chame de novo com clipId, time e area.` };
  } else {
    if (typeof params.clipId !== 'string') return { error: 'invalid_param', message: 'Passe clipId (o vídeo), time e area; ou solveId (uma conta em andamento).' };
    let raw = params.area;
    if (point && !raw && Array.isArray(params.point) && params.point.length === 2) {
      // Um ponto só: um quadrado em volta dele.
      const { width, height } = session.view.settings;
      const [x, y] = params.point.map(Number);
      const h = Math.min(width, height) * 0.07;
      raw = [
        [x - h, y - h],
        [x + h, y + h],
      ];
    }
    const line = point && Array.isArray(params.edge) ? params.edge : null;
    if (line) raw = line;
    const pts = Array.isArray(raw) && raw.every((q) => Array.isArray(q) && q.length === 2 && q.every((v) => typeof v === 'number' && Number.isFinite(v))) ? (raw as [number, number][]) : null;
    if (!pts || pts.length < 2) return { error: 'invalid_param', message: 'area: dois cantos opostos [[x0,y0],[x1,y1]] ou o contorno do objeto [[x,y],...] em px do projeto, do canto de cima à esquerda.' };
    const area: [number, number][] = pts.length > 2 || line ? pts : [pts[0], [pts[1][0], pts[0][1]], pts[1], [pts[0][0], pts[1][1]]];
    const p = session.view;
    const c = findClip(p, params.clipId);
    const time = typeof params.time === 'number' ? params.time : playback.get().time;
    const span = c && (typeof params.from === 'number' || typeof params.to === 'number') ? { start: typeof params.from === 'number' ? params.from : c.start, end: typeof params.to === 'number' ? params.to : c.start + c.duration } : undefined;
    const model = line ? ('edge' as const) : (['move', 'turn', 'bend', 'plane'] as const).find((m) => m === params.model);
    const r = solving.start(p, params.clipId, time, area, point ? 'surface' : params.kind === 'plane' ? 'plane' : 'object', span, model);
    if ('error' in r) return { error: 'invalid_param', message: r.error };
    job = r;
  }
  const done = await Promise.race([job.finished.then(() => true), new Promise<boolean>((res) => setTimeout(() => res(false), 40_000))]);
  if (!done || job.state === 'running') return { state: 'pending', solveId: job.id, progress: Math.round(job.done * 100), retryAfterSeconds: 8, message: 'Ainda achando o 3D; chame de novo com este solveId.' };
  if (job.state !== 'done' || !job.solve) return { error: 'solve_failed', solveId: job.id, message: job.message ?? 'Cancelado.' };
  const v = findClip(session.view, job.clipId);
  if (!v || v.kind !== 'video') return { error: 'not_found', message: 'O vídeo saiu do projeto.' };
  const span = solvedSpan(v, job.solve);
  if (job.solve.kind === 'surface') {
    const s = job.solve;
    const at = (src: number | undefined) => (src === undefined ? undefined : r2(toTimeline(v, src)));
    return {
      state: 'done',
      solveId: job.id,
      clipId: v.id,
      followed: { start: r2(span.start), end: r2(span.end), frames: s.t.length },
      ...(s.cutBefore !== undefined ? { sceneCutBefore: at(s.cutBefore) } : {}),
      ...(s.cutAfter !== undefined ? { sceneCutAfter: at(s.cutAfter) } : {}),
      ...(s.lostBefore !== undefined ? { lostBefore: at(s.lostBefore) } : {}),
      ...(s.lostAfter !== undefined ? { lostAfter: at(s.lostAfter) } : {}),
      worstMatch: r2(Math.min(...(s.like ?? [1]))),
      hint: `Prenda com {"op":"pin","clipId":"<título, imagem, forma ou grupo>","solveId":"${job.id}","time":<s em que ela já está no lugar certo>} no propose_edit. Fora de "followed" a camada fica parada (num corte de cena, corte a camada ali ou siga a outra cena com outro track_point). Confira com preview_visual_edit no começo, no meio e no fim.`,
    };
  }
  return {
    state: 'done',
    solveId: job.id,
    kind: job.solve.kind,
    clipId: v.id,
    /** Onde o 3D vale (s da linha do tempo). */
    solved: { start: r2(span.start), end: r2(span.end), frames: job.solve.t.length },
    errorPx: r2(job.solve.miss),
    ...(job.solve.kind === 'object' ? { orbitDegrees: Math.round(job.solve.orbit), points: job.solve.points.length } : {}),
    hint: `Prenda com {"op":"glue3d","clipId":"<título>","solveId":"${job.id}","marks":[{"time":<s>,"points":[...]}]} no propose_edit. Marque o MESMO lugar em 2 ou 3 quadros de ângulos bem diferentes (dá a distância exata) e confira com preview_visual_edit no começo, no meio e no fim. Bom: errorPx até ~2.`,
  };
}

/** Os 4 cantos por quadro de um arquivo do computador, para o Claude prender cada camada neles (glue3d). */
async function loadCornersForChat(params: Record<string, unknown>): Promise<unknown> {
  const api = window.diretor;
  if (!api?.readNumbersFile) return { error: 'unavailable', message: 'Esta versão do Diretor não lê arquivos pela IA.' };
  if (typeof params.clipId !== 'string' || typeof params.path !== 'string') return { error: 'invalid_param', message: 'Passe clipId (o vídeo) e path (o arquivo .json ou .csv com os cantos).' };
  const read = await api.readNumbersFile(params.path);
  if ('error' in read) return read;
  const file = parseCorners(read.text, params.order === 'top' || params.order === 'foot' ? params.order : undefined);
  if ('error' in file) return { error: 'invalid_file', message: file.error };
  const made = solving.load(session.view, params.clipId, file, Array.isArray(params.curved) ? params.curved.map(String) : undefined);
  if ('error' in made) return { error: 'invalid_file', message: made.error };
  const v = findClip(session.view, params.clipId) as VideoClip;
  return {
    clipId: v.id,
    corners: made.map(({ name, job }) => {
      const s = job.solve!;
      const frames = file.tracks.find((t) => t.name === name)!.frames.length;
      return {
        ...(name ? { name } : {}),
        solveId: job.id,
        from: r3(toTimeline(v, s.t[0])),
        to: r3(toTimeline(v, s.t.at(-1)!)),
        frames: s.t.length,
        ...(frames > s.t.length ? { outOfClip: frames - s.t.length } : {}),
        curved: s.line?.filter((l) => l).length ?? 0,
      };
    }),
    hint: 'Prenda cada camada com {"op":"glue3d","clipId":"<título>","solveId":"..."} (sem marks): ela cai exatamente nos cantos de cada quadro. Fora de from–to, vale o quadro mais perto.',
  };
}

/** Respirações e pausas do projeto gravado, para o Claude propor os cortes (removeRanges). */
/** Riscos que piscam para o Claude: a busca e as operações erase prontas (nada é apagado sem o propose_edit). */
async function findFlashesForChat(params: Record<string, unknown>): Promise<unknown> {
  const p = session.project;
  const c = p.clips.find((x) => x.id === params.clipId);
  if (c?.kind !== 'video') return { error: 'target_not_found', message: 'Mande clipId de um clipe de vídeo.' };
  const r = await Promise.race([erases.findFlashes(p, c), new Promise<'wait'>((done) => setTimeout(() => done('wait'), 40_000))]);
  if (r === 'wait') return { state: 'pending', retryAfterSeconds: 15, message: 'Ainda procurando; chame de novo em alguns segundos.' };
  if (!r) return { state: 'cancelled' };
  if ('error' in r) return { state: 'error', message: r.error };
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const ops = r.flatMap((e) => {
    const at = Math.max(c.start, toTimeline(c, e.from));
    const area = areaOnScreen(p, c, e.area, at)?.map((q) => q.map(r1));
    return area ? [{ op: 'erase', clipId: c.id, at: Math.round(at * 1e5) / 1e5, to: Math.round(Math.min(c.start + c.duration, toTimeline(c, e.to)) * 1e5) / 1e5, area }] : [];
  });
  return {
    state: 'done',
    revision: p.revision,
    found: ops.length,
    ops,
    hint: ops.length ? 'Confira com preview_visual_edit se cada um é mesmo um defeito e proponha estas operações como estão.' : 'Nenhum risco que atravessa a imagem por poucos quadros (ou todos já estão apagados). Uma mancha ou um pedaço menor: marque a área com {"op":"erase"}.',
  };
}

async function findBreathsForChat(params: Record<string, unknown>): Promise<unknown> {
  const p = session.project;
  // Vídeo longo na primeira vez: a análise continua em segundo plano e o Claude pergunta de novo.
  const done = await Promise.race([breaths.analyze(p).then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 40_000))]);
  if (!done) return { state: 'pending', retryAfterSeconds: 15, message: 'Ainda analisando o som; chame de novo em alguns segundos.' };
  const errors = breaths.errors(p);
  const minConf = typeof params.minConfidence === 'number' ? params.minConfidence : 0;
  const kinds = Array.isArray(params.kinds) ? params.kinds : ['breath', 'pause'];
  const items = breaths.items(p).filter((it) => kinds.includes(it.kind) && it.conf >= minConf);
  const ranges = cutRanges(items);
  const spoken = await breaths.spoken(p);
  // Zigue-zague: o corte pronto (a fala seguinte encavalada no fim da anterior), já ensaiado no projeto.
  const zig = params.zigzag === true && items.length ? zigzagPlan(p, items, true) : null;
  return {
    revision: p.revision,
    breaths: items.filter((i) => i.kind === 'breath').length,
    pauses: items.filter((i) => i.kind === 'pause').length,
    savedSeconds: Math.round(savedSeconds(ranges) * 100) / 100,
    crossfadeMs: p.audio.crossfadeMs,
    // Os trechos com fala (s da linha do tempo): é o `speech` do moveFigure, descontado o começo da figura.
    speech: spoken.slice(0, 400).map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]),
    ...(errors.length ? { errors } : {}),
    // "início-fim:tipo:confiança" (r = respiração, p = pausa), em segundos da linha do tempo gravada: o trecho a apagar.
    items: compactItems(items),
    hint: 'Para cortar, proponha {"op":"removeRanges","ranges":[[início,fim],...],"shortenMusic":true} com os trechos (os de confiança abaixo de 0,7 podem ser falas; deixe de fora se o usuário não pediu tudo). O som cruzado nas emendas é o crossfadeMs (setAudio).',
    ...(zig
      ? {
          zigzag: {
            savedSeconds: Math.round(savedSeconds(zig.ranges) * 100) / 100,
            ops: [...removeOps(zig.ranges), ...(zig.seams.length ? [{ op: 'overlapSeams', seams: zig.seams }] : [])],
            hint: 'Corte em zigue-zague de todos os items (com os filtros pedidos): proponha estas ops como estão, numa etapa só e nesta ordem.',
          },
        }
      : {}),
  };
}

/** Busca fotos nos bancos de imagens gratuitos (Pexels com a chave; senão, Openverse). */
async function searchPhotosForChat(params: Record<string, unknown>): Promise<unknown> {
  const api = window.diretor;
  if (!api?.photosSearch) return { error: 'unavailable', message: 'Esta versão do Diretor não busca fotos.' };
  const query = typeof params.query === 'string' ? params.query.trim() : '';
  if (!query) return { error: 'invalid_param', message: 'Passe query: o que procurar (ex.: "barbearia escura").' };
  const orientation = (['horizontal', 'vertical', 'quadrada'] as const).find((v) => v === params.orientation);
  const r = await api.photosSearch({
    query,
    ...(orientation ? { orientation } : {}),
    ...(params.category === 'photograph' ? { category: params.category } : {}),
    ...(typeof params.perPage === 'number' ? { perPage: params.perPage } : {}),
    pexelsKey: session.settings.pexelsKey,
  });
  if ('error' in r) return r;
  if (!r.photos.length)
    return {
      provider: r.provider,
      photos: [],
      hint: 'Nada encontrado. Tente outras palavras (em inglês costuma achar mais: "dark barbershop" em vez de "barbearia escura").',
    };
  return {
    provider: r.provider,
    photos: r.photos,
    hint: 'Compare as candidatas em inspect_stock_photos pelo photoId. Importe a escolhida com add_photo e informe o crédito se houver.',
  };
}

async function inspectStockPhotosForChat(params: Record<string, unknown>): Promise<unknown> {
  const inspect = window.diretor?.inspectStockPhotos;
  if (!inspect) return { error: 'unavailable', message: 'Esta versão do Diretor não mostra miniaturas da busca.' };
  const ids: unknown = params.photoIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 4 || ids.some((id) => typeof id !== 'string' || !id || id.length > 256))
    return { error: 'invalid_param', message: 'Passe de um a quatro IDs de search_photos em photoIds.' };
  return inspect(ids);
}

async function inspectImageForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  if (typeof params.mediaId !== 'string' || !params.mediaId || params.mediaId.length > 256)
    return { error: 'invalid_param', message: 'Passe um mediaId da Mídia de get_context.' };
  try {
    return await inspectImageMedia(session.project, params.mediaId, signal);
  } catch (err) {
    if (signal.aborted) throw err;
    return { error: 'inspection_failed', message: err instanceof Error ? err.message : 'Não consegui ler a imagem.' };
  }
}

/** Baixa a foto escolhida e a importa na Mídia (sem pôr na linha do tempo: isso é do propose_edit). */
async function addPhotoForChat(params: Record<string, unknown>): Promise<unknown> {
  const api = window.diretor;
  if (!api?.photosDownload) return { error: 'unavailable', message: 'Esta versão do Diretor não baixa fotos.' };
  if (typeof params.photoId !== 'string' || !params.photoId) return { error: 'invalid_param', message: 'Passe photoId: um id da resposta do search_photos.' };
  const r = await api.photosDownload(params.photoId);
  if ('error' in r) return r;
  // A mesma foto de novo: reaproveita a mídia já importada, sem duplicar.
  const existing = session.project.media.find((m) => m.path === r.path);
  if (existing)
    return {
      mediaId: existing.id,
      name: existing.name,
      w: existing.width,
      h: existing.height,
      photo: r.photo,
      hint: 'Esta foto já estava na Mídia. Para pôr na linha do tempo: {"op":"addClip","clip":{"kind":"image","mediaId":"' + existing.id + '","start":<segundos>}}.',
    };
  const info = await imagePool.probe(r.path);
  if ('error' in info) return { error: 'bad_image', message: `A foto baixada não abriu (${info.error}). Escolha outra foto.` };
  const media: MediaItem = { id: newId('med'), path: r.path, name: r.name, duration: 0, width: info.width, height: info.height, hasAudio: false, still: true, ...(typeof r.photo.credit === 'string' ? { credit: r.photo.credit } : {}) };
  const ok = session.dispatch([{ op: 'addMedia', media }], `Foto da internet: ${r.name}`);
  if (!ok.ok) return { error: 'import_failed', message: ok.message || 'Não consegui importar a foto.' };
  return {
    mediaId: media.id,
    name: media.name,
    w: media.width,
    h: media.height,
    photo: r.photo,
    hint: 'Foto na Mídia (o usuário desfaz com Ctrl+Z). Para pôr na linha do tempo: {"op":"addClip","clip":{"kind":"image","mediaId":"' + media.id + '","start":<segundos>,"duration":<segundos>}}.',
  };
}

/** Os sons que o usuário guardou (Meus sons) e os livres da internet (Openverse), com a licença de cada um. */
async function searchSoundsForChat(params: Record<string, unknown>): Promise<unknown> {
  const api = window.diretor;
  const saved = await refreshMySounds();
  const MINE = 'mine = sons que o usuário guardou em Sons e músicas › Meus sons, com o nome que ele deu. Quando ele pedir "o meu ..." ou disser o nome, use o de mine (add_sound com o soundId "meu:..."), nunca um parecido da internet; com mais de um parecido, pergunte qual.';
  if (params.mine === true)
    return { mine: saved.map(mySoundForAi), hint: saved.length ? MINE : 'O usuário ainda não guardou nenhum som. Ele guarda em Sons e músicas › Meus sons, ou você guarda um som da Mídia com save_sound.' };
  const query = typeof params.query === 'string' ? params.query.trim() : '';
  if (!query) return { error: 'invalid_param', message: 'Passe query: o que procurar (ex.: "rain on roof"), ou "mine": true para ver só os sons guardados do usuário.' };
  const mine = matchMySounds(query, saved).map(mySoundForAi);
  if (!api?.soundsSearch) return mine.length ? { mine, sounds: [], hint: MINE } : { error: 'unavailable', message: 'Esta versão do Diretor não busca sons.' };
  const kind = (['music', 'sound_effect'] as const).find((v) => v === params.kind);
  const r = await api.soundsSearch({ query, ...(kind ? { kind } : {}) });
  // Sem internet, os guardados continuam valendo.
  if ('error' in r) return mine.length ? { mine, sounds: [], internet: r, hint: MINE } : r;
  return {
    ...(mine.length ? { mine } : {}),
    sounds: r.sounds.map(({ id, ...s }) => ({ soundId: id, ...s })),
    hint: `${mine.length ? `${MINE} ` : ''}${r.sounds.length ? 'Traga o escolhido com add_sound. Você não ouve o som: escolha pelo título e pela duração e diga isso ao usuário. Se vier credit, informe o crédito.' : mine.length ? 'Na internet, nada encontrado.' : 'Nada encontrado. Tente outras palavras, em inglês.'}`,
  };
}

/** Os links de som baixando agora: a IA chama de novo e espera o mesmo download. */
const soundLinks = new Map<string, Promise<unknown>>();

/** Traz um som guardado, um pronto ou um da internet para a Mídia (sem pôr na linha do tempo: isso é do propose_edit). */
async function addSoundForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const link = typeof params.link === 'string' ? params.link.trim() : '';
  if (link) {
    let job = soundLinks.get(link);
    if (!job) {
      const loads = session.loads;
      // Outro projeto aberto no meio: o som não pode cair nele.
      const quit = () => {
        if (session.loads !== loads) throw new Error('Outro projeto foi aberto durante o download. Traga o som de novo.');
      };
      job = importSoundLink(link, quit)
        .then((r) => ('error' in r ? { error: 'download_failed', message: r.error } : { ...r, hint: `Ponha na linha do tempo com propose_edit: {"op":"addClip","clip":{"kind":"audio","mediaId":"${r.mediaId}","start":<segundos>}} (faixa Música).` }), (e) => ({ error: 'download_failed', message: e instanceof Error ? e.message : String(e) }))
        .finally(() => soundLinks.delete(link));
      soundLinks.set(link, job);
    }
    return upTo40(job, () => ({ state: 'pending', retryAfterSeconds: 10, message: 'Ainda baixando o som. Chame add_sound de novo com o mesmo link: ele não baixa duas vezes.' }), signal);
  }
  if (typeof params.soundId !== 'string' || !params.soundId) return { error: 'invalid_param', message: 'Passe soundId (um som pronto ou um id da resposta do search_sounds) ou link (o endereço que o usuário mandou).' };
  const r = await importSound(params.soundId);
  if ('error' in r) return { error: 'import_failed', message: r.error };
  const hit = readySound(params.soundId)?.hit;
  const own = mySoundIdOf(params.soundId);
  const effect = readySound(params.soundId) || (own && (await loadMySounds()).find((x) => x.id === own)?.kind === 'sound_effect');
  return {
    ...r,
    ...(hit ? { hit, hitHint: `O momento forte fica ${hit} s depois do começo: comece o clipe ${hit} s antes do corte.` } : {}),
    hint: `Na Mídia (o usuário desfaz com Ctrl+Z). Para pôr na linha do tempo: {"op":"addClip","clip":{"kind":"audio",${effect ? '"track":"sounds",' : ''}"mediaId":"${r.mediaId}","start":<segundos>}}.${effect || own ? '' : ' Se for efeito (e não música), acrescente "track":"sounds".'}`,
  };
}

/** save_sound: guarda um som da Mídia nos Meus sons do usuário (uma cópia, para todos os projetos). */
async function saveSoundForChat(params: Record<string, unknown>): Promise<unknown> {
  const media = session.project.media.find((m) => m.id === params.mediaId);
  if (!media) return { error: 'target_not_found', message: 'Passe mediaId: um som da Mídia deste projeto (veja em get_context).' };
  if (media.still || media.width > 0) return { error: 'invalid_param', message: 'Só arquivos de som entram nos Meus sons (este é vídeo ou imagem).' };
  const name = typeof params.name === 'string' && params.name.trim() ? params.name.trim() : soundNameFromFile(media.name);
  const r = await saveMySound({ path: media.path, name, ...(media.credit ? { credit: media.credit } : {}) }, true);
  if ('error' in r) return { error: 'save_failed', message: r.error };
  return {
    ...mySoundForAi(r.sound),
    ...(r.already ? { already: true } : {}),
    hint: r.already
      ? `Este arquivo já estava guardado, com o nome "${r.sound.name}" (o nome não mudou). Diga isso ao usuário.`
      : `Guardado em Sons e músicas › Meus sons como "${r.sound.name}". Vale para todos os projetos: em outro projeto, traga com add_sound e este soundId. Diga ao usuário o nome com que ficou.`,
  };
}

/** Acha e marca as batidas de uma música; devolve também onde elas caem na linha do tempo. */
async function findBeatsForChat(params: Record<string, unknown>): Promise<unknown> {
  const clip = typeof params.clipId === 'string' ? findClip(session.project, params.clipId) : undefined;
  const id = clip && 'mediaId' in clip ? clip.mediaId : params.mediaId;
  const media = session.project.media.find((m) => m.id === id);
  if (!media?.hasAudio) return { error: 'target_not_found', message: 'Passe clipId (música ou vídeo com som) ou mediaId de uma mídia com som.' };
  const onClips = new Set(session.project.clips.flatMap((c) => ('mediaId' in c && c.mediaId === media.id ? [c.id] : [])));
  if (params.words === true) {
    const w = await markWords(media);
    if ('error' in w) return { error: 'no_words', message: w.error };
    return {
      mediaId: media.id,
      count: w.length,
      timeline: wordsOnTimeline(session.project).filter((b) => onClips.has(b.clipId)).map((b) => r3(b.t)),
      hint: 'Onde o som da voz começa (não é transcrição: com música, algumas marcas são de instrumento). Para pôr cada título na palavra mais perto, entrando antes da voz: {"op":"arrange","clipIds":[...],"words":0.3,"lead":0.2}.',
    };
  }
  const r = await markBeats(media);
  if ('error' in r) return { error: 'no_beats', message: r.error };
  return {
    mediaId: media.id,
    bpm: r.bpm,
    count: r.times.length,
    timeline: beatsOnTimeline(session.project).filter((b) => onClips.has(b.clipId)).map((b) => r3(b.t)),
    strong: beatsOnTimeline(session.project).filter((b) => onClips.has(b.clipId) && b.strong).map((b) => r3(b.t)),
    hint: 'Marcadas no projeto (o usuário vê os risquinhos e desfaz com Ctrl+Z). timeline: os tempos na linha do tempo. strong: as batidas fortes (onde o grave bate mais; vazio = todas soam parecidas): bom lugar para corte, zoom e efeito. Para cortar os vídeos na batida, um atrás do outro: {"op":"beatCut","clipIds":[...],"every":4} (ou "every":"strong"). Para pôr camadas uma em cada batida: {"op":"arrange","clipIds":[...],"beats":1}.',
  };
}

const ptNumber = (n: number, digits: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits });

/** O que a mídia é, para a linha do chat: "vídeo de 0,9 s, 1080×1920, 60 fps". */
function mediaSummary(m: MediaItem, fps?: number): string {
  if (m.still) return `imagem ${m.width}×${m.height}`;
  if (!(m.width > 0)) return `som de ${ptNumber(m.duration, 1)} s`;
  return `vídeo de ${ptNumber(m.duration, 1)} s, ${m.width}×${m.height}${fps ? `, ${ptNumber(fps, 2)} fps` : ''}`;
}

/** Como a IA põe a mídia na linha do tempo depois (o import_media só põe na Mídia). */
function addClipHint(m: MediaItem): string {
  if (m.still) return `{"op":"addClip","clip":{"kind":"image","mediaId":"${m.id}","start":<segundos>,"duration":<segundos>}}`;
  if (!(m.width > 0)) return `{"op":"addClip","clip":{"kind":"audio","mediaId":"${m.id}","start":<segundos>}} (faixa Música)`;
  return `{"op":"addClip","clip":{"kind":"video","mediaId":"${m.id}","start":<segundos>,"in"?,"duration"?,"row"?}} ("row":1 = por cima do vídeo que está embaixo)`;
}

const mediaAnswer = (m: MediaItem, fps?: number) => ({
  mediaId: m.id,
  name: m.name,
  kind: m.still ? 'image' : m.width > 0 ? 'video' : 'audio',
  duration: m.still ? 0 : Math.round(m.duration * 1000) / 1000,
  w: m.width,
  h: m.height,
  ...(fps ? { fps } : {}),
  ...(m.still ? {} : { hasAudio: m.hasAudio }),
});

/**
 * Um arquivo que já está no computador vai para a Mídia, como o Adicionar mídia (sem entrar na linha do
 * tempo; a prévia leve e a miniatura saem sozinhas). O processo principal confere o caminho; o mesmo
 * arquivo de novo devolve a mídia que já estava. Uma linha no chat diz o que entrou.
 */
const importing = new Map<string, Promise<unknown>>();

/**
 * Durante uma exportação, ler o arquivo pode demorar mais que a espera da IA. Ela chama de novo e recebe a mesma
 * importação, sem o arquivo entrar duas vezes.
 */
async function importMediaForChat(params: Record<string, unknown>, client: string | undefined): Promise<unknown> {
  const path = typeof params.path === 'string' ? params.path.trim() : '';
  const key = path.replace(/\\/g, '/').toLowerCase();
  let job = path ? importing.get(key) : undefined;
  if (!job) {
    job = importMedia(params, client);
    if (path) {
      importing.set(key, job);
      const over = () => void importing.delete(key);
      job.then(over, over);
    }
  }
  const pending = { state: 'pending', retryAfterSeconds: 5, message: 'Ainda lendo o arquivo (o computador está ocupado, talvez exportando). Chame import_media de novo com o mesmo path: ele não entra duas vezes.' };
  return Promise.race([job, new Promise((done) => setTimeout(() => done(pending), 40_000))]);
}

// ---------- Melhores momentos ----------

/** Espera `job` até 40 s; depois a IA chama de novo e continua esperando o mesmo trabalho. */
const upTo40 = <T,>(job: Promise<T>, pending: () => unknown, signal: AbortSignal): Promise<unknown> =>
  Promise.race([
    job,
    new Promise((done) => {
      const t = setTimeout(() => done(pending()), 40_000);
      signal.addEventListener('abort', () => (clearTimeout(t), done({ error: 'cancelled' })), { once: true });
    }),
  ]);

let findingMoments: Promise<unknown> | null = null;

/** find_moments: o mesmo que colar o link na tela. Chamar de novo com o mesmo link espera a análise que está andando. */
async function findMomentsForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const url = typeof params.url === 'string' ? params.url.trim() : '';
  const id = youtubeId(url);
  if (url && !id) return { error: 'invalid_param', message: 'Passe o link de um vídeo do YouTube.' };
  const now = moments.get();
  const sameVideo = !id || youtubeId(now.url) === id;
  const answer = () => {
    const s = moments.get();
    if (s.needsListening) return { state: 'needs_listening', message: 'O vídeo não tem legenda no YouTube. Pergunte ao usuário se pode ouvir o som no computador dele (demora vários minutos num vídeo longo) e chame de novo com listen:true.' };
    if (s.error) return { error: 'moments_failed', message: s.error.message };
    return s.report?.clips.length ? { state: 'ready', ...reportForAi(s.report, s.order) } : { error: 'stopped', message: 'A análise foi parada no Diretor.' };
  };
  const pending = () => {
    const s = moments.get();
    const doing = s.busy && Object.entries(s.busy.steps).find(([, v]) => v.state === 'doing')?.[0];
    return { state: 'pending', retryAfterSeconds: 5, ...(doing ? { doing } : {}), message: 'Ainda analisando o vídeo (costuma levar de 1 a 5 minutos). Chame find_moments de novo com o mesmo url para continuar esperando.' };
  };
  if (now.busy) {
    if (!sameVideo) return { error: 'busy', message: 'O Diretor está analisando outro vídeo na tela Melhores momentos. Espere terminar.' };
    // Começada pela pessoa na tela: espera do mesmo jeito.
    const job = findingMoments ?? new Promise<void>((done) => {
      const off = moments.subscribe(() => {
        if (!moments.get().busy) (off(), done());
      });
    });
    return upTo40(job.then(answer), pending, signal);
  }
  const length = LENGTHS.some((l) => l.s === params.maxLength) ? (params.maxLength as number) : null;
  const wish = typeof params.wish === 'string' ? params.wish.trim() : null;
  const r = now.report;
  const listen = params.listen === true;
  if (!url && !r) return { error: 'invalid_param', message: 'Passe url: ainda não há um vídeo analisado na tela.' };
  const changed = !!r && ((length !== null && length !== r.maxLength) || (wish !== null && wish !== r.wish));
  if (r && sameVideo && !changed && !listen && r.clips.length && params.again !== true) return { state: 'ready', ...reportForAi(r, now.order) };
  if (length !== null) moments.setLength(length);
  if (wish !== null) moments.setWish(wish);
  const start = r && sameVideo && listen && now.needsListening ? moments.listen() : r && sameVideo && r.clips.length ? moments.again() : moments.analyze(url || now.url, 'ia');
  const job = start.finally(() => (findingMoments = null));
  findingMoments = job;
  return upTo40(job.then(answer), pending, signal);
}

/** get_moments: a análise que está na tela (ou uma das guardadas, pelo id do vídeo). */
async function getMomentsForChat(params: Record<string, unknown>): Promise<unknown> {
  await moments.refresh();
  const s = moments.get();
  const analyzed = s.recent.map((r) => ({ videoId: r.id, title: r.title, clips: r.clips, at: new Date(r.at).toLocaleString('pt-BR') }));
  const want = typeof params.videoId === 'string' ? params.videoId : (s.report?.id ?? s.recent[0]?.id);
  if (!want && !s.busy) return { state: 'empty', message: 'O usuário ainda não analisou nenhum vídeo. Com um link do YouTube, use find_moments.' };
  if (s.busy && (!params.videoId || s.report?.id === want)) return { state: 'analyzing', video: { url: s.report?.url ?? s.url, title: s.report?.title ?? null }, message: 'O Diretor está analisando este vídeo agora: espere com find_moments e o mesmo url.', analyzed };
  const r = s.report?.id === want ? s.report : (await window.diretor!.momentsLoad(want!))?.report;
  if (!r) return { error: 'not_found', message: 'Não achei esta análise.', analyzed };
  const here = inOrder(r.clips, s.order).flatMap(({ c, n }) => {
    const m = moments.mediaOf(r, c);
    return m ? [{ n, mediaId: m.mediaId, in: m.from, duration: m.duration }] : [];
  });
  return { state: 'ready', videoId: r.id, ...reportForAi(r, s.order), ...(here.length ? { inProject: here } : {}), analyzed, next: 'Para editar um trecho, traga com bring_moment (n e start) e proponha a edição com propose_edit.' };
}

/** bring_moment: baixa só o trecho e põe na Mídia do projeto aberto, como o botão Levar para o projeto. */
async function bringMomentForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const s = moments.get();
  const videoId = typeof params.videoId === 'string' ? params.videoId : (s.report?.id ?? s.recent[0]?.id);
  if (s.report?.id !== videoId) {
    if (s.busy) return { error: 'busy', message: 'O Diretor está analisando outro vídeo. Espere terminar.' };
    if (!videoId || !(await moments.open(videoId))) return { error: 'not_found', message: 'Não achei esta análise. Veja as que existem com get_moments.' };
  }
  const r = moments.get().report!;
  if (params.whole === true) {
    const cut = params.cut !== false;
    if (!moments.wholeOf(r)) moments.bringWhole(cut);
    else if (cut && !(await moments.cutWhole())) return { error: 'not_in_timeline', message: 'O vídeo inteiro está na Mídia, mas os trechos não estão na linha do tempo.' };
    const ready = new Promise<unknown>((done) => {
      const look = () => {
        const it = moments.wholeItem(r);
        const media = moments.wholeOf(r);
        if (media && !it?.adding) return (off(), done({ state: 'ready', mediaId: media.id, cut: moments.isCut(r), hint: 'O vídeo inteiro está na Mídia (e na linha do tempo, se o projeto não tinha vídeo). Cortado, cada trecho tem a etiqueta "Trecho n: título": veja com get_context.' }));
        if (!media && (!it || it.status === 'error' || it.status === 'cancelled' || (it.addNote && !it.adding))) (off(), done({ error: 'download_failed', message: it?.error ?? it?.addNote ?? 'O download foi cancelado.' }));
      };
      const offs = [downloads.subscribe(() => look()), session.subscribe(() => look())];
      const off = () => offs.forEach((f) => f());
      look();
    });
    return upTo40(ready, () => ({ state: 'pending', retryAfterSeconds: 20, message: 'Ainda baixando o vídeo inteiro (pode demorar). Chame bring_moment de novo com whole:true: ele não baixa duas vezes.' }), signal);
  }
  // O número segue a ordem da tela, que a pessoa pode trocar no meio: com `start`, vale o trecho que começa ali.
  const list = inOrder(r.clips, moments.get().order);
  const from = typeof params.start === 'number' ? params.start : null;
  const found = from === null ? list[Number(params.n) - 1] : list.find((x) => Math.abs(x.c.start - from) < 0.5);
  if (!found && from !== null) return { error: 'invalid_param', message: 'Nenhum trecho começa em start. Leia de novo com get_moments.' };
  const { c, n } = found ?? { c: null, n: 0 };
  if (!c) return { error: 'invalid_param', message: `n vai de 1 a ${r.clips.length}.` };
  if (!moments.bring(c)) return { error: 'unavailable', message: 'Não consegui começar o download do trecho.' };
  const job = arrived(r, c).then((m) => {
    if (!m) return { error: 'download_failed', message: moments.itemOf(r, c)?.error ?? moments.itemOf(r, c)?.addNote ?? 'O download do trecho foi cancelado.' };
    return { state: 'ready', n, title: c.title, mediaId: m.mediaId, in: m.from, duration: m.duration, request: editRequest(r, c, n, m), hint: 'Na Mídia. Num projeto sem vídeo, o trecho já entrou na linha do tempo no corte certo (confira com get_context). O arquivo tem até 2 s de sobra de cada lado.' };
  });
  return upTo40(job, () => ({ state: 'pending', retryAfterSeconds: 5, message: 'Ainda baixando o trecho. Chame bring_moment de novo com o mesmo n: ele não baixa duas vezes.' }), signal);
}

// ---------- Estilos ----------

let addingStyle: { key: string; job: Promise<unknown> } | null = null;

/** add_style: o mesmo que Mídia › Estilos › Novo estilo. Chamar de novo com o mesmo vídeo espera a análise que está andando. */
async function addStyleForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const url = typeof params.url === 'string' ? params.url.trim() : '';
  const wanted = typeof params.media === 'string' ? params.media.trim() : '';
  if (!url === !wanted) return { error: 'invalid_param', message: 'Passe url (o link do vídeo) ou media (um vídeo da Mídia), um dos dois.' };
  const from = typeof params.from === 'number' ? params.from : null;
  const to = typeof params.to === 'number' ? params.to : null;
  if ((from === null) !== (to === null) || (from !== null && !(to! > from && to! - from <= STYLE_MAX_SECONDS))) return { error: 'invalid_param', message: `from e to vão juntos, em segundos, com até ${STYLE_MAX_SECONDS} s entre eles.` };
  const key = JSON.stringify([url || wanted, from, to]);
  const pending = () => {
    const doing = Object.entries(styles.get().busy?.steps ?? {}).find(([, v]) => v.state === 'doing')?.[0];
    return { state: 'pending', retryAfterSeconds: 5, ...(doing ? { doing } : {}), message: 'Ainda analisando o vídeo (costuma levar de 1 a 4 minutos). Chame add_style de novo com os mesmos dados para continuar esperando.' };
  };
  if (addingStyle?.key === key) return upTo40(addingStyle.job, pending, signal);
  if (styles.get().busy) return { error: 'busy', message: 'O Diretor está analisando outro vídeo em Estilos. Espere terminar.' };
  const media = wanted ? session.project.media.find((m) => m.id === wanted || m.name === wanted) : undefined;
  if (wanted && !(media && mediaKind(media) === 'video')) return { error: 'not_found', message: 'Não achei este vídeo na Mídia. Veja os nomes com get_context.' };
  const o = { ...(typeof params.name === 'string' ? { name: params.name } : {}), ...(from !== null ? { section: { start: from, end: to! } } : {}) };
  const job = (media ? styles.addMedia(media, o) : styles.addLink(url, o)).then((made) => {
    if (made) return { state: 'ready', ...styleForAi(made) };
    const s = styles.get();
    if (s.choosing) {
      const { title, duration } = s.choosing;
      styles.cancelPiece();
      return { state: 'needs_piece', title, duration, message: `O vídeo tem mais de ${STYLE_MAX_SECONDS} s. Pergunte ao usuário que pedaço analisar (ou escolha o mais representativo) e chame de novo com from e to.` };
    }
    return { error: 'style_failed', message: s.error?.message ?? 'A análise foi parada no Diretor.' };
  });
  addingStyle = { key, job };
  // Pronto, fica guardado por um tempo: quem chamou pode ter desistido de esperar bem antes. Se falhou, chamar de novo tenta de novo.
  void job.then((r) => setTimeout(() => addingStyle?.job === job && (addingStyle = null), 'error' in (r as object) ? 0 : 120_000));
  return upTo40(job, pending, signal);
}

/** get_styles: a lista dos estilos guardados ou, com name (ou id), um deles com os quadros. */
async function getStylesForChat(params: Record<string, unknown>): Promise<unknown> {
  await styles.refresh();
  const { entries, busy } = styles.get();
  const list = entries.map((e) => ({ id: e.id, name: e.name, summary: e.summary, blocks: e.blocks, ...(e.always ? { always: true } : {}) }));
  const want = typeof params.style === 'string' ? params.style.trim() : '';
  if (!want) return { styles: list, ...(busy ? { analyzing: busy.title } : {}), blocks: Object.fromEntries(BLOCK_IDS.map((id) => [id, blockLabel(id)])), next: list.length ? 'Peça um com style (nome ou id) e, se o usuário quiser só uma parte, blocks.' : 'Nenhum estilo ainda. Com o link de um vídeo curto, crie com add_style.' };
  const hit = entries.find((e) => e.id === want) ?? entries.find((e) => e.name.toLowerCase() === want.toLowerCase());
  const s = hit && (await window.diretor!.stylesLoad(hit.id));
  if (!s) return { error: 'not_found', message: 'Não achei este estilo.', styles: list };
  const blocks = Array.isArray(params.blocks) ? BLOCK_IDS.filter((b) => (params.blocks as unknown[]).includes(b)) : [];
  const image = await styles.imageFor([{ style: s, blocks: blocks.length ? blocks : filledBlocks(s) }]);
  return { ...styleForAi(s, blocks), ...(image ? { jpeg: image.data } : {}) };
}

// ---------- Filtro de Vídeos Curtos ----------
let checkingShort: { key: string; job: Promise<unknown>; done: boolean } | null = null;
/** leituras: quantas vezes a IA lê o vídeo (1, ou 3 para ficar com a nota que se repetiu em cada critério). */
const readingsParam = (v: unknown): number | { error: string; message: string } =>
  v === undefined || v === null || v === 1 ? 1 : v === CONFIRM_READINGS ? CONFIRM_READINGS : { error: 'invalid_param', message: `leituras: 1 (uma leitura, o normal) ou ${CONFIRM_READINGS} (a IA lê ${CONFIRM_READINGS} vezes e em cada critério vale a nota que se repetiu; gasta ${CONFIRM_READINGS} vezes mais).` };

const evaluationForAi = (e: Evaluation) => ({
  id: e.id,
  titulo: e.titulo,
  veredito_nome: e.veredito_nome,
  ...evaluationJson(e),
  aviso: 'O veredito é conta do Diretor a partir das notas. O filtro evita erros conhecidos, mas não prevê resultado: não dê nota única nem chance de viralizar.',
});

/** check_short_script: o vídeo ainda escrito passa pelo filtro. O público e o objetivo são obrigatórios: não há vídeo de onde a IA supor. */
async function checkScriptForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const word = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const lines = scriptLines(params.linhas);
  if (!lines.length) return { error: 'invalid_param', message: 'linhas: o roteiro, uma linha por frase, cada uma com fala, o_que_aparece e texto_na_tela (o que não houver fica vazio).' };
  const form = { publico: word(params.publico, 300), objetivo: word(params.objetivo, 120), formato: word(params.formato, 40) };
  if (!form.publico || !form.objetivo) return { error: 'missing_audience', message: 'Para avaliar um roteiro, publico e objetivo são obrigatórios. Pergunte ao usuário para quem é o vídeo e qual é o objetivo; não suponha.' };
  const titulo = word(params.titulo, 120);
  const readings = readingsParam(params.leituras);
  if (typeof readings !== 'number') return readings;
  const key = JSON.stringify(['roteiro', lines, titulo, form, readings]);
  const pending = () => ({ state: 'pending', retryAfterSeconds: 5, message: 'Ainda avaliando o roteiro (costuma levar de 1 a 3 minutos). Chame check_short_script de novo com os mesmos dados para continuar esperando.' });
  if (checkingShort?.key === key && !(params.again === true && checkingShort.done)) return upTo40(checkingShort.job, pending, signal);
  if (shortFilter.get().busy) return { error: 'busy', message: 'O Diretor está avaliando outro vídeo no filtro. Espere terminar.' };
  await shortFilter.loadSpec();
  const { spec } = shortFilter.get();
  if (!spec.roteiro_escrito) return { error: 'no_script_rules', message: `Os critérios em uso (versão ${spec.versao}) não trazem as regras para avaliar um roteiro escrito. Elas vêm no arquivo de critérios a partir da versão 0.3.3. Avise o usuário.` };
  if (form.formato && !spec.formatos.some((f) => f.id === form.formato)) return { error: 'invalid_param', message: `formato: um destes ids, ou sem ele para a IA identificar: ${spec.formatos.map((f) => f.id).join(', ')}.` };
  const job = shortFilter.evaluateScript(lines, titulo, form, readings).then((made) => (made ? { state: 'ready', ...evaluationForAi(made) } : { error: 'check_failed', message: shortFilter.get().error?.message ?? 'A avaliação foi parada no Diretor.' }));
  const mine = { key, job, done: false };
  checkingShort = mine;
  void job.then((r) => {
    mine.done = true;
    setTimeout(() => checkingShort === mine && (checkingShort = null), 'error' in (r as object) ? 0 : 120_000);
  });
  return upTo40(job, pending, signal);
}

/** check_short_video: o mesmo que Exportar › Avaliar antes de postar. Chamar de novo com os mesmos dados espera a avaliação que está andando. */
async function checkShortForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const word = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const url = word(params.url, 2000);
  const wanted = word(params.media, 512);
  if (url && wanted) return { error: 'invalid_param', message: 'Passe url (um link) ou media (um vídeo da Mídia), não os dois. Sem nenhum, é o projeto aberto.' };
  const form = { publico: word(params.publico, 300), objetivo: word(params.objetivo, 120), formato: word(params.formato, 40) };
  const readings = readingsParam(params.leituras);
  if (typeof readings !== 'number') return readings;
  const key = JSON.stringify([url, wanted, url || wanted ? null : [session.project.id, session.project.revision], form, readings]);
  const pending = () => {
    const doing = Object.entries(shortFilter.get().busy?.steps ?? {}).find(([, v]) => v.state === 'doing')?.[0];
    return { state: 'pending', retryAfterSeconds: 5, ...(doing ? { doing } : {}), message: 'Ainda avaliando o vídeo (costuma levar de 1 a 5 minutos). Chame check_short_video de novo com os mesmos dados para continuar esperando.' };
  };
  // A mesma chamada de novo continua esperando. Com again, uma avaliação que já acabou não é devolvida de novo: roda outra,
  // para medir se as notas mudam de uma rodada para a outra.
  if (checkingShort?.key === key && !(params.again === true && checkingShort.done)) return upTo40(checkingShort.job, pending, signal);
  if (shortFilter.get().busy) return { error: 'busy', message: 'O Diretor está avaliando outro vídeo no filtro. Espere terminar.' };
  const media = wanted ? session.project.media.find((m) => m.id === wanted || m.name === wanted) : undefined;
  if (wanted && !(media && mediaKind(media) === 'video')) return { error: 'not_found', message: 'Não achei este vídeo na Mídia. Veja os nomes com get_context.' };
  if (!url && !wanted && !session.project.clips.length) return { error: 'empty_project', message: 'O projeto aberto está vazio. Passe url ou media, ou monte o vídeo antes.' };
  await Promise.all([shortFilter.loadSpec(), shortFilter.loadVoice()]);
  const { spec, voice } = shortFilter.get();
  if (form.formato && !spec.formatos.some((f) => f.id === form.formato)) return { error: 'invalid_param', message: `formato: um destes ids, ou sem ele para a IA identificar: ${spec.formatos.map((f) => f.id).join(', ')}.` };
  if (voice && !voice.ready && params.partial !== true)
    return {
      state: 'voice_missing',
      semNota: spec.criterios.filter((c) => c.fatos.obrigatorios.includes('fala')).map((c) => c.codigo),
      message: 'A voz do Diretor não está baixada: a fala não seria ouvida, os critérios de semNota ficariam como "não observado" e a avaliação sairia parcial. Avise o usuário antes: ele pode baixar a voz (670 MB) em Exportar › Avaliar antes de postar, ou aceitar a avaliação parcial; nesse caso, chame de novo com partial: true.',
    };
  const job = (media ? shortFilter.evaluateMedia(media, form, readings) : url ? shortFilter.evaluateLink(url, form, readings) : shortFilter.evaluateProject(form, readings)).then((made) => (made ? { state: 'ready', ...evaluationForAi(made) } : { error: 'check_failed', message: shortFilter.get().error?.message ?? 'A avaliação foi parada no Diretor.' }));
  const mine = { key, job, done: false };
  checkingShort = mine;
  // Pronta, fica guardada por um tempo: quem chamou pode ter desistido de esperar bem antes. Se falhou, chamar de novo tenta de novo.
  void job.then((r) => {
    mine.done = true;
    setTimeout(() => checkingShort === mine && (checkingShort = null), 'error' in (r as object) ? 0 : 120_000);
  });
  return upTo40(job, pending, signal);
}

/** get_short_checks: a lista das avaliações guardadas ou, com id (ou o título), uma delas inteira. */
async function getShortChecksForChat(params: Record<string, unknown>): Promise<unknown> {
  await Promise.all([shortFilter.refresh(), shortFilter.loadSpec()]);
  const { entries, busy, spec, specWarnings } = shortFilter.get();
  const list = entries.map((e) => ({ id: e.id, titulo: e.titulo, em: new Date(e.em).toISOString(), origem: e.origem, veredito: e.veredito, avaliacao_parcial: e.avaliacao_parcial, versao_filtro: e.versao_filtro, tem_numeros_do_post: !!e.resultado }));
  const want = typeof params.id === 'string' ? params.id.trim() : '';
  if (!want) return { versao_do_filtro_em_uso: spec.versao, ...(specWarnings.length ? { avisos_do_arquivo_de_criterios: specWarnings } : {}), avaliacoes: list, ...(busy ? { avaliando: busy.title } : {}), next: list.length ? 'Peça uma com id.' : 'Nenhuma avaliação ainda. Avalie com check_short_video.' };
  const hit = entries.find((e) => e.id === want) ?? entries.find((e) => e.titulo.toLowerCase() === want.toLowerCase());
  const e = hit && (await window.diretor!.filterLoad(hit.id));
  if (!e) return { error: 'not_found', message: 'Não achei esta avaliação.', avaliacoes: list };
  return evaluationForAi(e);
}

// ---------- a fala com tempo ----------
let hearing: { key: string; job: Promise<unknown> } | null = null;

/**
 * get_speech: a fala de um vídeo da Mídia (tempos do arquivo) ou da linha do tempo (tempos do projeto), em frases
 * completas e trechos curtos, com o tempo acertado pelo som. A mesma chamada de novo continua esperando; pronta, a
 * resposta fica guardada (pedir depois as palavras de um trecho não ouve tudo outra vez).
 */
async function getSpeechForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const wanted = typeof params.media === 'string' ? params.media.trim().slice(0, 512) : '';
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const p = session.project;
  const media = wanted ? p.media.find((m) => m.id === wanted || m.name === wanted) : undefined;
  if (wanted && !(media && (mediaKind(media) === 'video' || mediaKind(media) === 'audio') && media.hasAudio !== false))
    return { error: 'not_found', message: 'Não achei na Mídia um vídeo ou áudio com som com este nome. Veja os nomes com get_context.' };
  const total = media ? media.duration : projectDuration(p);
  if (!(total > 0)) return { error: 'empty_project', message: 'O projeto aberto está vazio. Passe media (um vídeo da Mídia) ou monte o vídeo antes.' };
  const from = Math.min(num(params.de_s) ?? 0, total);
  const to = Math.min(num(params.ate_s) ?? total, total);
  if (to - from < 0.2) return { error: 'invalid_param', message: `de_s e ate_s: um trecho dentro do vídeo, que dura ${Math.round(total * 100) / 100}s.` };
  if (to - from > SPEECH_MAX_S) return { error: 'too_long', duracao_s: Math.round(total * 100) / 100, message: `Ouço até ${SPEECH_MAX_S / 60} minutos por chamada. Passe de_s e ate_s e leia o vídeo por partes.` };
  const cfg = await window.diretor!.voiceConfig();
  if (!cfg.simulated && !cfg.ready) return { state: 'voice_missing', message: 'A voz do Diretor não está baixada: sem ela não dá para ouvir a fala. Avise o usuário: ele pode baixar a voz (670 MB) pelo microfone do chat ou em Legendas › Legendar pela fala.' };
  const key = JSON.stringify([media ? media.path : [p.id, p.revision], from, to]);
  const pending = () => ({ state: 'pending', retryAfterSeconds: 10, message: 'Ainda ouvindo a fala (leva cerca de um sexto da duração do trecho). Chame get_speech de novo com os mesmos dados para continuar esperando.' });
  const said = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 400) : '');
  const [begins, finishes] = [said(params.comeca), said(params.termina)];
  // O trecho apontado com palavras ("de '...' até '...'"): o tempo dele já pronto para o addScene, e só as frases dali.
  const spot = (phrases: SpeechPhrase[]) => {
    const hit = findSpeech(phrases, begins, finishes || undefined);
    if (!hit.found) return { trecho: null, aviso: `Não achei na fala ${hit.missing === 'start' ? `o começo "${begins}"` : `o fim "${finishes}" depois do começo`}. Leia as frases abaixo, veja o que mais se parece (a voz pode ter ouvido errado) e, se ficar em dúvida, pergunte ao usuário.`, frases: speechForAi(phrases) };
    const near = phrases.filter((q) => (q.end ?? q.start ?? 0) > hit.start && (q.start ?? 0) < hit.end);
    return {
      trecho: { de_s: hit.start, ate_s: hit.end, dito: hit.text, addScene: { at: hit.start, duration: Math.round((hit.end - hit.start) * 100) / 100, speech: hit.speech }, palavras: hit.words },
      ...(hit.others.length ? { tambem_em: hit.others.map((o) => ({ de_s: o.start, dito: o.text })), aviso: 'O começo aparece em mais de um lugar: confira pelo texto se é este, e pergunte se não der para saber.' } : {}),
      frases: speechForAi(near),
    };
  };
  const answer = (phrases: SpeechPhrase[]) => ({
    state: 'ready',
    origem: media ? 'midia' : 'linha_do_tempo',
    ...(media ? { media: media.name } : { revision: p.revision }),
    tempos: media ? 'segundos do arquivo da Mídia' : 'segundos da linha do tempo',
    de_s: from,
    ate_s: to,
    duracao_s: Math.round(total * 100) / 100,
    ...(begins ? spot(phrases) : { frases: speechForAi(phrases, params.palavras === true) }),
    regras: SPEECH_RULES,
  });
  if (hearing?.key !== key) {
    const loads = session.loads;
    const job = hearSpeech(media ? { kind: 'media', path: media.path } : { kind: 'timeline', project: p }, from, to, () => session.loads === loads).then(
      (phrases) => phrases ?? { error: 'cancelled', message: 'O projeto foi trocado enquanto eu ouvia a fala.' },
      (e) => (e instanceof NoSound ? ([] as SpeechPhrase[]) : { error: 'speech_failed', message: e instanceof Error ? e.message : String(e) }),
    );
    const mine = { key, job };
    hearing = mine;
    // Se falhou, chamar de novo tenta de novo.
    void job.then((r) => !Array.isArray(r) && hearing === mine && (hearing = null));
  }
  return upTo40(
    hearing.job.then((r) => (Array.isArray(r) ? (r.length ? answer(r as SpeechPhrase[]) : { state: 'ready', frases: [], message: 'Ninguém fala neste trecho (ou o som está mudo).' }) : r)),
    pending,
    signal,
  );
}

// ---------- a capa do vídeo curto ----------
const noCover = () =>
  !session.project.clips.length
    ? { error: 'empty_project', message: 'O projeto está vazio: a capa sai dos quadros do vídeo.' }
    : !isShort(session.project.settings)
      ? { error: 'not_short', message: 'Esta capa é a do vídeo em pé (Reels, TikTok, Shorts). Para o YouTube deitado, o usuário faz a thumb na tela Título e thumb.' }
      : null;

/** suggest_covers: os melhores quadros do vídeo, sem a legenda, numa folha numerada (os mesmos da tela Exportar). */
async function suggestCoversForChat(signal: AbortSignal): Promise<unknown> {
  const no = noCover();
  if (no) return no;
  const pending = () => ({ state: 'pending', retryAfterSeconds: 5, part: r2(picks.get().part), message: 'Ainda olhando os quadros do vídeo. Chame suggest_covers de novo.' });
  return upTo40(
    picks.ensure().then(() => {
      const st = picks.get();
      if (st.status === 'looking') return pending();
      if (st.status !== 'ready') return { error: st.error ? 'no_frames' : 'busy', message: st.error ?? 'Um vídeo está sendo exportado agora: as capas esperam. Confira com export_status e chame de novo quando acabar.' };
      const p = session.project;
      return {
        state: 'ready',
        frames: st.frames.map((f, i) => ({ frame: i + 1, time: r3(f.t), ...(f.titles.length ? { titles: f.titles } : {}) })),
        script: coverScript(p),
        ...(p.cover?.layers?.length ? { hasCover: true } : {}),
        next: 'Escolha o quadro com um assunto claro e grande e faça a capa com create_cover: time do quadro e uma frase de 1 a 4 palavras que faça sentido sozinha, só com o que o vídeo diz ou mostra.',
        png: picksSheet(st.frames).toDataURL('image/png').slice('data:image/png;base64,'.length),
      };
    }),
    pending,
    signal,
  );
}

/** create_cover: a capa pronta num arquivo, ao lado dos vídeos exportados, e na tela Título e thumb se ela estiver livre. */
async function createCoverForChat(params: Record<string, unknown>, fromOutside: boolean): Promise<unknown> {
  const no = noCover();
  if (no) return no;
  const p = session.project;
  const opened = session.loads;
  const t = params.time;
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t >= projectDuration(p)) return { error: 'invalid_param', message: `time: um instante do vídeo, em segundos (de 0 a ${r2(projectDuration(p))}).` };
  const lines = cleanLines(params.lines);
  const wanted = Array.isArray(params.hide) ? params.hide.filter((h): h is string => typeof h === 'string') : [];
  const unknown = wanted.filter((h) => !findClip(p, h));
  if (unknown.length) return { error: 'invalid_param', message: `hide: não achei ${unknown.join(', ')} no projeto.` };
  const tile = { at: t, hide: [...new Set([...(params.captions === true ? [] : spokenIds(p)), ...wanted])], lines, place: cleanPlace(params.place) };
  const dir = exportQueue.prefs().dir || (await getDefaultDir());
  const base = `${(p.name || 'vídeo').replace(/[\\/:*?"<>|]+/g, ' ').trim()} - capa`;
  const free = await window.diretor!.exportFreePath(dir, base, exportQueue.takenPaths(), undefined, 'png');
  if ('error' in free) return { error: 'save_failed', message: free.error };
  const made = await studio.writeTile(tile, free.path);
  if ('error' in made) return { error: 'save_failed', message: made.error };
  // Na tela, só se não apagar o que a pessoa montou, e nunca aceitando um rascunho por ela.
  const current = session.loads === opened;
  const draft = session.openProposal?.status === 'active';
  const taken = !!session.project.cover?.layers?.length && params.replace !== true;
  const onScreen = current && !draft && !taken && (await studio.useTile(tile));
  const left = titlesAt(without(p, tile.hide), t);
  const onPhone = fromOutside && current && !draft && (await coverToPhone(tile).catch(() => false));
  return {
    state: 'ready',
    file: made.path,
    size: '1080x1920',
    onScreen,
    ...(onPhone ? { onPhone: 'Também foi para o celular: no projeto, em Capa, ele baixa em alta qualidade.' } : {}),
    ...(onScreen ? {} : { note: !current ? 'Outro projeto foi aberto no meio: a capa só ficou no arquivo.' : draft ? 'Há um rascunho esperando o usuário: a capa só ficou no arquivo.' : taken ? 'O usuário já tem uma capa na tela Título e thumb: ela não foi trocada (replace: true troca, se ele pedir).' : 'A capa só ficou no arquivo.' }),
    ...(left.length ? { titlesInFrame: left } : {}),
    next: 'Olhe a imagem: a frase se lê pequena, não cobre o assunto e não briga com outro texto? Se não, faça outra com outro place, hide ou time. Diga ao usuário onde o arquivo está e que ele ajusta a capa na tela Título e thumb.',
    png: await smallPng(made.path),
  };
}

/** A capa do arquivo, no tamanho que a IA precisa para conferir. */
async function smallPng(path: string): Promise<string | undefined> {
  const s = coverImage(path);
  await s.done;
  if (!s.ready) return undefined;
  const c = document.createElement('canvas');
  c.width = 540;
  c.height = 960;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(s.img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png').slice('data:image/png;base64,'.length);
}

const whoIs = (client: string | undefined) => (client === 'codex' ? 'Codex' : client ? 'Claude' : 'Claude Desktop');

async function importMedia(params: Record<string, unknown>, client: string | undefined): Promise<unknown> {
  const api = window.diretor;
  if (!api?.mediaCheckImport) return { error: 'unavailable', message: 'Esta versão do Diretor não importa arquivos pela IA.' };
  if (typeof params.path !== 'string' || !params.path.trim()) return { error: 'invalid_param', message: 'Passe path: o caminho completo do arquivo no computador.' };
  if (params.name !== undefined && (typeof params.name !== 'string' || params.name.length > 120))
    return { error: 'invalid_param', message: 'name: o nome que aparece na Mídia (até 120 letras), ou sem name para usar o do arquivo.' };
  const opened = session.loads;
  const file = await api.mediaCheckImport(params.path);
  if ('error' in file) return file;
  if (file.kind === 'drawing') {
    const r = await importDrawing(file.path, { name: typeof params.name === 'string' && params.name.trim() ? params.name.trim() : undefined });
    if ('error' in r) return { error: 'import_failed', message: r.error };
    session.log('info', `${whoIs(client)} pôs o desenho ${r.name} na linha do tempo (${r.parts} ${r.parts > 1 ? 'pedaços' : 'pedaço'})`, client === 'codex' || client === 'claude' ? { origin: client } : {});
    return { clipId: r.id, kind: 'drawing', name: r.name, parts: r.parts, ...(r.left.length ? { notImported: r.left } : {}), hint: 'Já está na linha do tempo, na agulha (o usuário desfaz com Ctrl+Z). Cada pedaço é uma forma comum: veja os ids com get_context.' };
  }
  const had = session.project.media.find((m) => sameMediaPath(m.path, file.path));
  // Trocado por outro com o mesmo nome desde a última leitura: entra (ou fica) como está agora.
  const reloaded = (await fileWatch.check([had?.path ?? file.path])).length > 0;
  const existing = session.project.media.find((m) => m.id === had?.id);
  if (existing)
    return { ...mediaAnswer(existing), alreadyInMedia: true, ...(reloaded ? { reloaded: true } : {}), hint: `Este arquivo já estava na Mídia (nada foi duplicado${reloaded ? '; ele mudou no computador e foi carregado de novo' : ''}). Para pôr na linha do tempo, proponha com propose_edit: ${addClipHint(existing)}.` };
  const base = file.path.split(/[\\/]/).pop() ?? file.path;
  const name = typeof params.name === 'string' && params.name.trim() ? params.name.trim() : base;
  let media: MediaItem;
  let fps: number | undefined;
  if (file.kind === 'image') {
    const info = await imagePool.probe(file.path);
    if ('error' in info) return { error: 'unreadable', message: `${base} não abriu como imagem (${info.error}).` };
    media = { id: newId('med'), path: file.path, name, duration: 0, width: info.width, height: info.height, hasAudio: false, still: true };
  } else {
    const info = (await api.probeMedia(file.path)) as { duration: number; width: number; height: number; hasAudio: boolean; fps?: number } | { error: string } | null;
    if (info && 'error' in info) return { error: 'unreadable', message: String(info.error) };
    if (!info) return { error: 'unreadable', message: `Não consegui ler ${base}: o arquivo pode estar corrompido ou ainda sendo baixado.` };
    media = { id: newId('med'), path: file.path, name, duration: info.duration, width: info.width, height: info.height, hasAudio: info.hasAudio };
    fps = info.width > 0 ? info.fps : undefined;
  }
  // Outro projeto abriu enquanto o arquivo era lido: não importa no projeto errado.
  if (session.loads !== opened || !projects.isOpen()) return { error: 'project_changed', message: 'O projeto aberto mudou enquanto o arquivo era lido. Chame de novo.' };
  // O usuário importou o mesmo arquivo enquanto ele era lido.
  const same = session.project.media.find((m) => sameMediaPath(m.path, file.path));
  if (same) return { ...mediaAnswer(same), alreadyInMedia: true, hint: `Este arquivo já estava na Mídia (nada foi duplicado). Para pôr na linha do tempo, proponha com propose_edit: ${addClipHint(same)}.` };
  const ok = session.dispatch([{ op: 'addMedia', media }], `Importar ${media.name}`);
  if (!ok.ok) return { error: 'import_failed', message: ok.message || `Não consegui importar ${base}.` };
  session.log('info', `${whoIs(client)} importou na Mídia: ${media.name} (${mediaSummary(media, fps)})`, client === 'codex' || client === 'claude' ? { origin: client } : {});
  return { ...mediaAnswer(media, fps), hint: `Na Mídia (o usuário desfaz com Ctrl+Z); ainda não está na linha do tempo. Para pôr, proponha com propose_edit: ${addClipHint(media)}.` };
}

/** A mesma comparação de novo (a IA chamando outra vez depois do "pending") espera a que já está andando. */
let comparing: { key: string; job: ReturnType<typeof compareFiles> } | null = null;

/** Compara um vídeo (sem ele, o último exportado) com a referência: caminhos do computador ou ids da Mídia. */
async function compareForChat(params: Record<string, unknown>): Promise<unknown> {
  const api = window.diretor;
  const pathOf = async (v: unknown): Promise<{ path: string } | { error: string; message: string }> => {
    if (typeof v !== 'string' || !v.trim()) return { error: 'invalid_param', message: 'Passe o caminho completo do vídeo ou o mediaId dele.' };
    const m = session.project.media.find((x) => x.id === v.trim());
    if (m) return { path: m.path };
    return api!.mediaCheckImport(v);
  };
  const last = [...exportQueue.items()].reverse().find((it) => it.state === 'done' && /\.mp4$/i.test(it.outPath));
  if (params.video === undefined && !last) return { error: 'invalid_param', message: 'Nenhum vídeo foi exportado desde que o Diretor abriu: passe video (caminho ou mediaId).' };
  const a = params.video === undefined ? { path: last!.outPath } : await pathOf(params.video);
  if ('error' in a) return a;
  const b = await pathOf(params.reference);
  if ('error' in b) return b;
  const offset = typeof params.offset === 'number' && params.offset > 0 ? params.offset : 0;
  const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : undefined);
  const opts = { offset, start: num(params.start), end: num(params.end), close: params.close === true };
  const key = JSON.stringify([a.path, b.path, opts]);
  if (comparing?.key !== key) {
    const job = compareFiles(a.path, b.path, opts);
    comparing = { key, job };
    void job.finally(() => setTimeout(() => comparing?.job === job && (comparing = null), 60_000));
  }
  const pending = { state: 'pending' as const, retryAfterSeconds: 5, message: 'Ainda comparando. Chame compare_videos de novo com os mesmos vídeos.' };
  const r = await Promise.race([comparing!.job, new Promise<typeof pending>((ok) => setTimeout(() => ok(pending), 40_000))]);
  if ('state' in r) return r;
  if (r.error !== undefined) return { error: 'compare_failed', message: r.error };
  const { percents: _p, sheet, ...rest } = r;
  return {
    video: a.path,
    reference: b.path,
    ...rest,
    segments: rest.segments.slice(0, 60),
    ...(sheet ? { png: bytesToBase64(sheet.png), sheet: { times: sheet.times, columns: ['video', 'reference', 'diferença'] } } : {}),
  };
}

/** Receitas já medidas nesta sessão, por mídia. */
const referenceRecipes = new Map<string, { name: string; analysis: ReferenceAnalysis }>();

type ReferenceResult = { media: { id: string; name: string; duration: number }; analysis: ReferenceAnalysis } | { error: string; message: string; matches?: unknown } | { state: 'pending'; retryAfterSeconds: number; message: string };

/** Mede o vídeo inteiro no processo principal (guardado em disco: da segunda vez é na hora). */
async function measureReference(video: string | undefined): Promise<ReferenceResult> {
  const api = window.diretor;
  if (!api?.referenceAnalyze) return { error: 'unavailable', message: 'Esta versão do Diretor não analisa vídeos de referência.' };
  const media = findReferenceVideo(session.project, session.selection.clipIds, video?.trim());
  if ('error' in media) return media;
  const cached = referenceRecipes.get(media.id);
  if (cached) return { media: { id: media.id, name: media.name, duration: media.duration }, analysis: cached.analysis };
  const job = api.referenceAnalyze({ path: media.path, width: media.width, height: media.height, duration: media.duration, hasAudio: media.hasAudio });
  // Vídeo longo na primeira vez: a análise continua e a IA pergunta de novo.
  const r = await Promise.race([job, new Promise<null>((res) => setTimeout(() => res(null), 40_000))]);
  if (!r) return { state: 'pending', retryAfterSeconds: 10, message: 'Ainda medindo o vídeo; chame de novo em alguns segundos.' };
  if ('error' in r) return { error: 'analysis_failed', message: `${media.name}: ${r.error}` };
  referenceRecipes.set(media.id, { name: media.name, analysis: r });
  return { media: { id: media.id, name: media.name, duration: media.duration }, analysis: r };
}

/** Receita do vídeo de referência + um quadro de cada parte dele. */
async function analyzeReferenceForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const r = await measureReference(typeof params.video === 'string' ? params.video : undefined);
  if (!('analysis' in r)) return r;
  const out = {
    media: r.media,
    analysis: compactAnalysis(r.analysis),
    hint:
      'Siga a receita no vídeo novo: mesma duração média de plano (corte a cada pacing.avgShot s), as mesmas transições na mesma proporção, movimento parecido, a paleta e o setColor de colorSuggestion como ponto de partida. Os quadros abaixo mostram fontes, posições de texto e enquadramento de cada parte. Ao terminar, confira com review_edit (reference = este vídeo).',
  };
  const sheet = await inspectReferenceVideo(session.project, session.selection.clipIds, { video: r.media.id, times: keyframeTimes(r.analysis) }, signal);
  return 'png' in sheet ? { ...out, times: sheet.times, png: sheet.png } : out;
}

function targetOf(name: string, a: ReferenceAnalysis): ReferenceTarget {
  const passages = a.passages.length;
  return {
    name,
    avgShot: a.shots.length > 1 ? a.pacing.avgShot : 0,
    changeEvery: a.pacing.changeEvery,
    transitionShare: passages ? a.passages.filter((p) => p.type !== 'corte').length / passages : 0,
    colorSuggestion: a.colorSuggestion,
  };
}

/** O projeto como vai ficar: gravado + rascunho + etapas que ainda esperam na fila da proposta. */
/**
 * O projeto como vai ficar com a proposta: o que a tela mostra mais as etapas que ainda esperam. `step` (1 = a 1ª
 * etapa): só até ela (as etapas depois dela ficam de fora).
 */
export function projectForReview(proposalId: string | undefined, step?: number): Project | { error: string; message: string } {
  const p = proposalId ? session.proposals.find((x) => x.id === proposalId) : session.openProposal;
  if (proposalId && !p) return { error: 'not_found', message: `Proposta "${proposalId}" não encontrada.` };
  if (step !== undefined && (!p || p.status !== 'active')) return { error: 'invalid_param', message: 'step só vale com uma proposta aberta (proposalId).' };
  if (!p || p.status !== 'active') return session.project;
  if (step !== undefined && (!Number.isInteger(step) || step < 1 || step > p.steps.length))
    return { error: 'invalid_param', message: `step vai de 1 a ${p.steps.length} (a proposta tem ${p.steps.length} etapa${p.steps.length === 1 ? '' : 's'}).` };
  // As etapas que esperam ganham ids novos a cada conta: o mesmo estado tem de devolver o mesmo projeto, senão a
  // conferência do rascunho diria sempre que o projeto mudou.
  const key = `${session.loads}:${session.project.revision}:${p.id}:${p.version}:${step ?? ''}`;
  const was = reviewed.get(key);
  if (was) return was;
  // Uma etapa antes da que está na tela: só o que já foi aceito (a da tela fica de fora).
  let project = step !== undefined && step - 1 < p.current ? session.project : session.view;
  for (const [i, s] of p.steps.entries()) {
    if (step !== undefined && i >= step) break;
    if (s.status !== 'waiting') continue;
    try {
      project = applyOps(project, s.requested).project;
    } catch {
      /* a etapa inválida aparece quando chegar a vez dela */
    }
  }
  // Mais de um: ver uma etapa no meio da conferência não pode fazer o rascunho inteiro parecer outro.
  reviewed.set(key, project);
  if (reviewed.size > 8) reviewed.delete(reviewed.keys().next().value!);
  return project;
}
const reviewed = new Map<string, Project>();

/** Autoavaliação: momentos, trechos parados, comparação com a referência e os quadros dos trechos ruins. */
async function reviewForChat(params: unknown, signal: AbortSignal): Promise<unknown> {
  const input = reviewEditInput.safeParse(params ?? {});
  if (!input.success) return { error: 'invalid_param', message: input.error.message };
  const { proposalId, reference: wanted, maxStillSeconds, times, mediaIds, singleShot, region } = input.data;
  const project = projectForReview(proposalId);
  if ('error' in project) return project;
  let reference: ReferenceTarget | undefined;
  if (wanted) {
    const r = await measureReference(wanted);
    if (!('analysis' in r)) return r;
    reference = targetOf(r.media.name, r.analysis);
  }
  // A transparência das imagens decide se um vídeo fica coberto e se sobra borda preta: espera elas carregarem.
  await imagePool.ready(project, signal);
  const result = reviewEdit(project, { maxStill: maxStillSeconds ?? 5, reference, coverage: {}, ...(singleShot !== undefined ? { singleShot } : {}) });
  const hint = result.ok
    ? 'A análise de ritmo passou. Compare os quadros com o pedido e confira mídia, luz, enquadramento e legibilidade. Depois, confira a continuidade quadro a quadro com render_draft antes de concluir.'
    : 'Compare os sinais de ritmo e os quadros com o que foi pedido. Corrija as divergências com appendTo e preview_visual_edit. Preserve as pausas e transições intencionais (num plano único, o ritmo vem do movimento, não de cortes). Confira de novo, em até 3 rodadas, e por fim rode render_draft.';
  const out = { ...result, ...(reference ? { reference: reference.name } : {}), hint };
  const checkTimes = times ?? result.checkTimes;
  if (!checkTimes.length) return out;
  return { ...out, ...await renderProjectSheet(project, checkTimes, signal, mediaIds, region) };
}

/** Espera até `ms`, ou menos se quem chamou desistir. */
function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Quanto uma chamada do render_draft espera antes de devolver "pending": bem abaixo dos 50 s em que o editor desiste. */
const DRAFT_WAIT_MS = 30_000;

/** Espera a conferência acabar ou o tempo passar. O tempo também é visto a cada quadro: num trecho pesado o relógio atrasa. */
async function draftOrTime(job: DraftJob, ms: number, signal: AbortSignal): Promise<void> {
  const until = performance.now() + ms;
  let late!: () => void;
  const passed = new Promise<void>((ok) => (late = ok));
  const tick = () => {
    if (performance.now() >= until) late();
  };
  job.ticks.add(tick);
  try {
    await Promise.race([job.finished, passed, waitFor(ms, signal)]);
  } finally {
    job.ticks.delete(tick);
  }
}

/** Render de rascunho: o vídeo como vai ficar, quadro a quadro, com a conferência de continuidade. */
async function renderDraftForChat(params: unknown, signal: AbortSignal): Promise<unknown> {
  const input = renderDraftInput.safeParse(params ?? {});
  if (!input.success) return { error: 'invalid_param', message: input.error.message };
  const { proposalId, checkId, fps, start, end } = input.data;
  let job = checkId ? draftJob(checkId) : undefined;
  if (checkId && !job) return { error: 'not_found', message: `Conferência ${checkId} não encontrada: chame render_draft de novo sem checkId.` };
  if (!job) {
    const project = projectForReview(proposalId);
    if ('error' in project) return project;
    const plan = draftPlan(project, { fps, start, end });
    if ('error' in plan) return { error: 'invalid_param', message: plan.error };
    const open = proposalId ?? (session.openProposal?.status === 'active' ? session.openProposal.id : undefined);
    job = startDraftCheck(project, { revision: session.project.revision, ...(open ? { proposalId: open } : {}) }, plan);
  }
  const current = job;
  await draftOrTime(current, DRAFT_WAIT_MS, signal);
  if (current.state === 'running' || current.state === 'waiting') {
    const ahead = draftsAhead(current);
    return {
      state: 'pending',
      checkId: current.id,
      progress: Math.round((current.done / Math.max(1, current.total)) * 100),
      frames: current.total,
      ...(ahead ? { ahead } : {}),
      retryAfterSeconds: 5,
      message: `${ahead ? `Na fila, atrás de ${ahead === 1 ? 'outra conferência' : `outras ${ahead} conferências`}` : 'Ainda renderizando o rascunho quadro a quadro'}: chame render_draft de novo com este checkId.`,
    };
  }
  if (current.state !== 'done' || !current.result) return { error: 'check_failed', checkId: current.id, message: current.error ?? 'A conferência não terminou.' };
  const now = projectForReview(current.proposalId);
  const stale = 'error' in now || projectKey(now, current) !== current.key;
  const r = current.result;
  const hint = r.ok
    ? `Nenhuma troca, salto, piscada ou buraco nos ${r.frames} quadros. Olhe a folha do vídeo inteiro mesmo assim: o objeto principal tem de ser o mesmo do começo ao fim (forma, cor, modelo e texto), sem nada cortado nem saindo do lugar. Se estiver certo, conclua e diga o que conferiu.`
    : 'Olhe a folha do vídeo inteiro (primeira imagem) e os quadros de cada aviso (segunda imagem, área em vermelho). Corrija o que não for de propósito com appendTo (ou numa proposta nova), sem mudar o que o usuário aprovou, e rode render_draft de novo, em até 3 rodadas. Uma troca de cena de propósito pode ficar: diga o que conferiu.';
  return {
    ...r,
    ...(stale ? { stale: true, staleNote: 'O projeto mudou depois desta conferência: chame render_draft de novo (sem checkId) para conferir o estado atual.' } : {}),
    hint,
  };
}

async function renderVisualForChat(method: 'create_visual_reference' | 'preview_visual_edit' | 'inspect_reference_video', params: unknown, signal: AbortSignal) {
  if (method === 'inspect_reference_video') {
    const input = referenceVideoInput.safeParse(params);
    if (!input.success) return { error: 'invalid_param', message: input.error.message };
    return inspectReferenceVideo(session.project, session.selection.clipIds, input.data, signal);
  }
  if (method === 'create_visual_reference') {
    const input = visualReferenceInput.safeParse(params);
    if (!input.success) return { error: 'invalid_param', message: input.error.message };
    return makeVisualReference(session.project, input.data.frames, signal);
  }
  const input = visualPreviewInput.safeParse(params);
  if (!input.success) return { error: 'invalid_param', message: input.error.message };
  const { appendTo, baseRevision, replaceStep } = input.data;
  if (appendTo) {
    const base = session.proposalAppendBase(appendTo, baseRevision, replaceStep);
    if (!base.ok) return { error: base.code, message: base.message, details: base.details };
    return previewVisualEdit(base.project, input.data, signal);
  }
  if (!session.sameClips(baseRevision))
    return { error: 'stale_revision', message: 'O projeto mudou. Leia get_context e confira a edição na revisão atual.' };
  return previewVisualEdit(session.project, input.data, signal);
}

const waitOf = (params: Record<string, unknown>): number => Math.min(Math.max(Number(params.waitSeconds) || 0, 0), MAX_WAIT_SECONDS);

/**
 * get_chat_history (os dois Claudes): a conversa do chat do Diretor, com quem falou com quem. O Claude do Diretor
 * lê o que a pessoa mandou ao Claude Desktop, e o Claude Desktop lê o que ela conversou com o do Diretor.
 */
function chatHistoryForAi(params: Record<string, unknown>, client: string | undefined): unknown {
  const kind = client === 'codex' ? 'codex' : 'claude';
  const messages = historyForAi(chat.get().convos[kind].entries, Number(params.last) || 20);
  return {
    messages,
    next: messages.length
      ? 'A conversa do chat do Diretor neste projeto (cada projeto tem a sua), da mais antiga para a mais nova. "who" diz quem falou com quem: o usuário fala com o Claude do Diretor (o Claude dentro do app) e com o Claude Desktop (o de fora) no mesmo chat.'
      : 'O chat deste projeto ainda não tem conversa (cada projeto tem a sua).',
  };
}

/**
 * Para o Claude de fora: o que a pessoa conversou com o Claude do Diretor desde a última vez que ele recebeu.
 * `after` marca como recebido só quando a resposta sai.
 */
function diretorTalkForOutside(after: (() => void)[]): Record<string, unknown> {
  const convo = chat.get().convos.claude;
  const entries = convo.entries;
  const talk = diretorTalkSince(entries, convo.desktopSeenAt ?? 0);
  if (!talk.length) return {};
  const until = entries.at(-1)?.time ?? Date.now();
  after.push(() => chat.desktopSaw(convo, until));
  return { chatWithDiretor: talk, chatWithDiretorNote: DIRETOR_TALK_NEXT };
}

/**
 * get_user_messages (só o Claude de fora): o que a pessoa fez no Diretor para ele. Com waitSeconds, espera chegar.
 * `read` recebe as mensagens entregues: só viram "lidas" quando a resposta sai.
 */
async function userMessagesForChat(params: Record<string, unknown>, signal: AbortSignal, read: OutsideEvent[], after: (() => void)[]): Promise<unknown> {
  const inbox = outside.inbox;
  if (params.recent === true) {
    const list = inbox.recent(10);
    read.push(...list);
    return {
      messages: eventsForAi(list).map((m, i) => ({ ...m, alreadyRead: !!list[i].readAt })),
      next: list.length ? 'As últimas mensagens do usuário no Diretor (as já lidas também), da mais antiga para a mais nova. Siga só as que você ainda não atendeu.' : 'O usuário ainda não mandou nada pelo Diretor.',
    };
  }
  const wait = waitOf(params);
  if (wait > 0 && !inbox.unread().length) {
    outside.setListening(1);
    try {
      if ((await inbox.wait(wait * 1000, signal)) === 'cancelled') return { error: 'cancelled', message: 'A chamada foi cancelada.' };
    } finally {
      outside.setListening(-1);
    }
  }
  if (signal.aborted) return { error: 'cancelled', message: 'A chamada foi cancelada.' };
  const got = inbox.unread();
  read.push(...got);
  const talk = diretorTalkForOutside(after);
  if (got.length) return { messages: eventsForAi(got), next: OUTSIDE_NEXT, ...talk };
  const sb = storyboards.forTab('claude');
  const waiting = sb && !sb.owner && sb.status === 'pending' && !sb.sent ? ` O roteiro ${sb.id} ("${sb.title}") está na tela dele, esperando a decisão.` : '';
  return {
    messages: [],
    next: `Nada novo do usuário no Diretor.${waiting} ${wait ? 'Chame de novo com waitSeconds para continuar esperando, ou termine a resposta (o que ele fizer fica guardado até você ler).' : 'Para esperar, chame com waitSeconds (até 45).'}`,
    ...talk,
  };
}

/** get_proposal com o id de um roteiro (rot_...): o estado dele, as notas embaixo dos prints e, para o Claude de fora, a espera pela decisão. */
async function storyboardForChat(params: Record<string, unknown>, client: string | undefined, signal: AbortSignal, read: OutsideEvent[]): Promise<unknown> {
  const id = String(params.proposalId);
  const find = () => Object.values(storyboards.get().boards).find((b) => b?.id === id);
  if (!find()) return { error: 'not_found', message: `O roteiro ${id} não está mais no Diretor (um roteiro mais novo tomou o lugar dele, a conversa foi apagada, ou ele é de outro projeto).` };
  const wait = waitOf(params);
  if (!client && wait > 0 && !outside.inbox.unread().length && find()?.status === 'pending') {
    outside.setListening(1);
    try {
      if ((await outside.inbox.wait(wait * 1000, signal)) === 'cancelled') return { error: 'cancelled', message: 'A chamada foi cancelada.' };
    } finally {
      outside.setListening(-1);
    }
  }
  const sb = find();
  if (!sb) return { error: 'not_found', message: `O roteiro ${id} saiu do Diretor.` };
  const notes = sb.scenes
    .map((sc, i) => ({ moment: i + 1, at: fmtClock(momentTime(sc)), title: sc.title, note: sc.note?.trim() ?? '' }))
    .filter((n) => n.note);
  const out: Record<string, unknown> = { id: sb.id, kind: 'storyboard', title: sb.title, status: sb.status, ...(sb.sent ? { sent: sb.sent.what } : {}) };
  if (notes.length) out.notes = notes;
  if (!client) {
    const got = outside.inbox.unread();
    read.push(...got);
    if (got.length) out.userMessages = eventsForAi(got);
  }
  out.next = out.userMessages
    ? OUTSIDE_NEXT
    : sb.status === 'approved'
      ? 'O usuário aprovou este roteiro.'
      : sb.status === 'discarded'
        ? 'O usuário tirou este roteiro: não monte.'
        : notes.length && !sb.sent
          ? 'O usuário está escrevendo ajustes embaixo dos prints, mas ainda não mandou: espere ele mandar (chega em get_user_messages).'
          : client
            ? 'O roteiro está na tela do usuário: a decisão chega como a próxima mensagem do chat.'
            : 'O roteiro está na tela do usuário, esperando a decisão: espere com get_user_messages (waitSeconds).';
  return out;
}

/** get_proposal do Claude de fora: a espera também termina quando a pessoa manda algo para ele no Diretor. */
async function proposalForOutside(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  if (waitOf(params) > 0 && !outside.inbox.unread().length) {
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    signal.addEventListener('abort', stop, { once: true });
    const heard = outside.inbox.wait(waitOf(params) * 1000, ctrl.signal).then((why) => {
      if (why === 'event') ctrl.abort();
    });
    outside.setListening(1);
    let r: unknown;
    try {
      r = await handleBridge(session, 'get_proposal', params, ctrl.signal);
    } finally {
      outside.setListening(-1);
      ctrl.abort();
      signal.removeEventListener('abort', stop);
    }
    await heard;
    if (signal.aborted || (r as { error?: unknown } | null)?.error !== 'cancelled') return r;
    // A pessoa mandou algo no meio da espera: o estado de agora, com a mensagem junto.
  }
  return handleBridge(session, 'get_proposal', { ...params, waitSeconds: 0 }, signal);
}

/** O que olha o vídeo ou os arquivos: antes, a Mídia é conferida (um arquivo trocado por outro com o mesmo nome entra como está agora). */
const LOOKS = new Set(['get_context', 'suggest_covers', 'create_cover', 'create_visual_reference', 'preview_visual_edit', 'render_draft', 'review_edit', 'check_behind_person', 'inspect_color_key', 'inspect_image_media', 'find_beats', 'find_breaths', 'find_flashes', 'track_object', 'track_scene3d', 'track_point']);

/** Os que recebem operações de edição. */
const TAKES_OPS = new Set(['propose_edit', 'propose_storyboard', 'preview_visual_edit', 'review_edit', 'render_draft', 'check_behind_person']);

/** Respostas do Claude de fora que levam junto as mensagens que a pessoa mandou para ele no Diretor. */
const CARRIES_MESSAGES = new Set(['status', 'get_context', 'get_proposal']);

/**
 * A conferência obrigatória: a proposta aceita pelo editor leva o que falta conferir, e a conferência que termina leva
 * a nota (bom o bastante, corrigir e conferir de novo, ou parar e contar o que sobrou).
 */
function withChecks(method: string, params: unknown, client: string | null | undefined, result: unknown): unknown {
  if (!result || typeof result !== 'object' || 'error' in result) return result;
  const r = result as Record<string, unknown>;
  if (method === 'propose_edit' && typeof r.id === 'string' && !r.reused) {
    const project = projectForReview(r.id);
    if ('error' in project) return result;
    const steps = (params as { steps?: { ops?: Op[] }[] } | null)?.steps ?? [];
    const owed = aiChecks.of(client).add(requiredChecks(project, steps.flatMap((s) => s.ops ?? [])));
    return owed.length ? { ...r, ...checksForAi(owed) } : result;
  }
  if (method === 'check_behind_person' || method === 'render_draft') {
    const grade = aiChecks.of(client).done(method, r);
    return grade ? { ...r, conferencia: grade } : result;
  }
  return result;
}

/** Os projetos da tela Projetos, com o aberto gravado antes (a data e a duração são as de agora). */
async function freshCards() {
  await flush();
  await refreshProjects();
  return projects.get().items;
}

async function listProjectsForAi(): Promise<unknown> {
  const cards = await freshCards();
  return {
    projects: cards.map((c) => projectForAi(c, { open: isCurrent(c), path: cardsNamed(cards, c.name).length > 1 })),
    hint: 'Do mexido por último para o mais antigo. Para trabalhar em outro, open_project (a pessoa confirma na tela).',
  };
}

async function createProjectForAi(p: Record<string, unknown>): Promise<unknown> {
  const cards = await freshCards();
  const spec = newProjectInput(p, cards.map((c) => c.name));
  if ('error' in spec) return spec;
  const r = await createClosed(spec);
  if ('error' in r) return { error: 'save_failed', message: r.error };
  session.log('info', `O Claude criou o projeto “${spec.name}” (${spec.width}×${spec.height}, ${spec.fps} fps). Ele está na tela Projetos.`);
  return {
    created: true,
    ...spec,
    open: false,
    hint: `O projeto está na lista, vazio, e o que está na tela não mudou. Para montar nele, chame open_project com name "${spec.name}" (a pessoa confirma). Enquanto ele só tiver o que você fez, a proposta tem o botão Aceitar tudo: num trabalho grande, mande as primeiras etapas com propose_edit e as outras com appendTo.`,
  };
}

async function openProjectForAi(p: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  if (typeof p.name !== 'string' || !p.name.trim()) return { error: 'invalid_param', message: 'Passe name: o nome do projeto, como em list_projects.' };
  const cards = await freshCards();
  const same = cardsNamed(cards, p.name);
  const found = typeof p.path === 'string' ? same.filter((c) => samePath(c.path, p.path as string)) : same;
  if (!found.length) return { error: 'not_found', message: `Nenhum projeto chamado "${p.name.trim()}" na tela Projetos. Veja os nomes com list_projects.` };
  if (found.length > 1) return { error: 'ambiguous', message: 'Há mais de um projeto com esse nome: mande também path (abaixo).', projects: found.map((c) => projectForAi(c, { path: true, open: isCurrent(c) })) };
  const card = found[0];
  const opened = () => ({
    state: 'opened',
    project: { name: session.project.name, ...session.project.settings, duration: r3(projectDuration(session.project)), clips: session.project.clips.length, media: session.project.media.length },
    revision: session.project.revision,
    hint: 'O projeto de antes foi salvo e continua na lista. Leia get_context antes de propor.',
  });
  if (isCurrent(card)) return { ...opened(), alreadyOpen: true, hint: 'Este projeto já é o que está aberto.' };
  if (card.missing) return { error: 'missing_file', message: `O arquivo do projeto "${card.name}" não está mais no lugar dele no computador.` };
  // A pessoa responde na tela; sem resposta em 40 s, a chamada termina e o cartão continua lá.
  const answer = await Promise.race([
    openRequests.request(card),
    new Promise<null>((done) => {
      const t = setTimeout(() => done(null), 40_000);
      signal.addEventListener('abort', () => (clearTimeout(t), done(null)), { once: true });
    }),
  ]);
  if (signal.aborted) return { error: 'cancelled' };
  if (!answer) return { state: 'pending', retryAfterSeconds: 5, message: 'A pessoa ainda não respondeu o cartão no Diretor. Chame open_project de novo com o mesmo name para continuar esperando; nada mudou na tela.' };
  openRequests.heard();
  if (answer.state === 'opened') return opened();
  if (answer.state === 'failed') return { error: 'open_failed', message: answer.message };
  if (answer.state === 'replaced') return { state: 'replaced', message: 'Outro pedido de abrir projeto tomou o lugar deste.' };
  return { state: 'denied', message: 'A pessoa escolheu "Agora não": o projeto de antes continua aberto. Só peça de novo se ela pedir.' };
}

/** Atende as chamadas do servidor MCP usando a mesma sessão da interface. */
export function connectBridge(): () => void {
  const api = window.diretor;
  if (!api) return () => undefined;
  // Chamadas em andamento: o Claude pode desistir de uma (botão parar, tempo esgotado).
  const inflight = new Map<number, AbortController>();
  /** As do chat do painel: são do projeto em que começaram. */
  const fromPanel = new Set<number>();
  const offSwitch = chatRooms.onSwitch(() => {
    for (const id of fromPanel) inflight.get(id)?.abort();
  });
  const offCancel = api.onBridgeCancel((id) => inflight.get(id)?.abort());
  const offRequest = api.onBridgeRequest(async ({ id, method, params: sent, client }) => {
    // As linhas que a IA cria num vídeo em pé já nascem na espessura que não serrilha nas redes.
    const { params, raised } = TAKES_OPS.has(method) && projects.isOpen() ? thickenParams(session.project, sent) : { params: sent, raised: 0 };
    const ctrl = new AbortController();
    inflight.set(id, ctrl);
    if (client) fromPanel.add(id);
    const p = (params ?? {}) as Record<string, unknown>;
    // As mensagens da caixa do Claude de fora que vão nesta resposta (marcadas como lidas só se ela sair).
    const read: OutsideEvent[] = [];
    /** O que só vale depois que a resposta sai (o Claude de fora recebeu a conversa com o Claude do Diretor). */
    const after: (() => void)[] = [];
    let result: unknown;
    try {
      if ((client === 'claude' || client === 'codex') && chat.leftover(client)) {
        api.bridgeRespond(id, { error: 'project_changed', message: 'O usuário trocou de projeto no Diretor: pare aqui, sem editar.' });
        return;
      }
      if (LOOKS.has(method) && projects.isOpen()) await fileWatch.check();
      // Um pedido que pode ter mapa (addMap) espera os dados deles.
      if (TAKES_OPS.has(method)) await loadGeo();
      // A caixa do Claude de fora e a conversa do chat não dependem do projeto aberto.
      if (method === 'get_user_messages') result = client ? { error: 'not_available', message: 'Só para o Claude de fora do Diretor.' } : await userMessagesForChat(p, ctrl.signal, read, after);
      else if (method === 'get_chat_history') result = chatHistoryForAi(p, client);
      else if (method === 'get_phone_marks') result = marksForAi();
      // As partes do vídeo podem estar sendo feitas fora do Diretor, com outro projeto (ou nenhum) aberto.
      else if (method === 'set_phone_progress') result = await progressForAi(p);
      // Os Melhores momentos são do Diretor, não do projeto; só trazer um trecho precisa de um aberto.
      else if (method === 'find_moments') result = await findMomentsForChat(p, ctrl.signal);
      else if (method === 'get_moments') result = await getMomentsForChat(p);
      else if (method === 'list_projects') result = await listProjectsForAi();
      else if (method === 'create_project') result = await createProjectForAi(p);
      else if (method === 'open_project') result = await openProjectForAi(p, ctrl.signal);
      // Sem projeto aberto (o Diretor está na tela Projetos logo depois de abrir): nada quebra, a resposta
      // diz o que fazer. O status responde, para o Claude saber que o editor está lá.
      else if (!projects.isOpen()) result = noProject(method);
      else if (method === 'get_proposal' && typeof p.proposalId === 'string' && p.proposalId.startsWith('rot_')) result = await storyboardForChat(p, client, ctrl.signal, read);
      else if (method === 'get_proposal' && !client) result = await proposalForOutside(p, ctrl.signal);
      // Exportar mora na interface (fila, quadros, ffmpeg); o resto é da sessão.
      else if (method === 'export_video') result = await exportFromChat((params ?? {}) as Record<string, unknown>, client === 'claude' || client === 'codex' ? client : null);
      else if (method === 'export_status') result = exportStatusForChat();
      else if (method === 'find_breaths') result = await findBreathsForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'find_flashes') result = await findFlashesForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'search_photos') result = await searchPhotosForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'inspect_stock_photos') result = await inspectStockPhotosForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'inspect_image_media') result = await inspectImageForChat((params ?? {}) as Record<string, unknown>, ctrl.signal);
      else if (method === 'add_photo') result = await addPhotoForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'search_sounds') result = await searchSoundsForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'add_sound') result = await addSoundForChat((params ?? {}) as Record<string, unknown>, ctrl.signal);
      else if (method === 'save_sound') result = await saveSoundForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'find_beats') result = await findBeatsForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'compare_videos') result = await compareForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'get_styles') result = await getStylesForChat(p);
      else if (method === 'add_style') result = await addStyleForChat(p, ctrl.signal);
      else if (method === 'check_short_video') result = await checkShortForChat(p, ctrl.signal);
      else if (method === 'check_short_script') result = await checkScriptForChat(p, ctrl.signal);
      else if (method === 'get_short_checks') result = await getShortChecksForChat(p);
      else if (method === 'send_to_phone') result = await sendToPhone(p);
      else if (method === 'answer_phone_change') result = await answerForAi(p);
      else if (method === 'get_speech') result = await getSpeechForChat(p, ctrl.signal);
      else if (method === 'suggest_covers') result = await suggestCoversForChat(ctrl.signal);
      else if (method === 'create_cover') result = await createCoverForChat(p, !client);
      else if (method === 'bring_moment') result = await bringMomentForChat(p, ctrl.signal);
      else if (method === 'import_media') result = await importMediaForChat((params ?? {}) as Record<string, unknown>, client);
      else if (method === 'propose_storyboard') result = await proposeStoryboardForChat((params ?? {}) as Record<string, unknown>, client === 'claude' || client === 'codex' ? client : null, ctrl.signal);
      else if (method === 'track_object') result = await trackForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'separate_photo') result = await separateForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'load_corners') result = await loadCornersForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'track_scene3d') result = await solveForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'track_point') result = await solveForChat((params ?? {}) as Record<string, unknown>, true);
      else if (method === 'track_mask_edge') result = await trackMaskEdgeForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'check_behind_person') result = await checkBehindPersonForChat((params ?? {}) as Record<string, unknown>, projectForReview);
      else if (method === 'analyze_reference_video') result = await analyzeReferenceForChat((params ?? {}) as Record<string, unknown>, ctrl.signal);
      else if (method === 'review_edit') result = await reviewForChat(params, ctrl.signal);
      else if (method === 'render_draft') result = await renderDraftForChat(params, ctrl.signal);
      else if (method === 'inspect_color_key') {
        const input = colorKeyInput.safeParse(params);
        result = input.success ? await inspectColorKey(session.view, input.data, ctrl.signal) : { error: 'invalid_param', message: input.error.message };
      }
      else if (method === 'create_visual_reference' || method === 'preview_visual_edit' || method === 'inspect_reference_video')
        result = await visualTurn(ctrl.signal, () => renderVisualForChat(method, params, ctrl.signal));
      else if (method === 'propose_edit' && !client && autonomy.free()) {
        // Ninguém no notebook e o "Notebook sempre pronto" ligado: a edição entra direto, com a versão de antes guardada (e espera o ok, se a pessoa quis assim).
        await keepBefore();
        session.applyDirect = true;
        try {
          result = await handleBridge(session, method, params, ctrl.signal);
        } finally {
          session.applyDirect = false;
        }
      } else result = await handleBridge(session, method, params, ctrl.signal);
    } catch (e) {
      result = { error: 'internal', message: e instanceof Error ? e.message : String(e) };
    } finally {
      inflight.delete(id);
      fromPanel.delete(id);
    }
    result = withChecks(method, params, client, result);
    if (raised && result && typeof result === 'object' && !('error' in result)) {
      const r = result as { warnings?: unknown };
      result = { ...r, warnings: [...(Array.isArray(r.warnings) ? r.warnings : []), `Linhas finas criadas agora foram para ${lineMin(session.project)} px: em vídeo em pé, mais finas que isso saem serrilhadas no Instagram. Se a pessoa pediu uma linha fina, mude a espessura depois com updateClip.`] };
    }
    // Ninguém espera mais esta resposta (as mensagens do Claude de fora continuam esperando ele).
    if (ctrl.signal.aborted) return;
    // O Claude de fora recebe junto o que a pessoa mandou para ele no Diretor, mesmo sem perguntar.
    if (!client && CARRIES_MESSAGES.has(method) && result && typeof result === 'object' && !Array.isArray(result) && !('error' in result) && !('userMessages' in result)) {
      const got = outside.inbox.unread();
      if (got.length) {
        result = { ...result, userMessages: eventsForAi(got), userMessagesNext: OUTSIDE_NEXT };
        read.push(...got);
      }
    }
    if (!client && CARRIES_MESSAGES.has(method) && result && typeof result === 'object' && !Array.isArray(result) && !('error' in result)) result = { ...result, ...marksHint() };
    outside.inbox.markRead(read);
    for (const fn of after) fn();
    bridgeStats.lastCallAt = Date.now();
    if (!client) bridgeStats.lastDesktopCallAt = Date.now();
    if (!client && isWorkCall(method)) {
      bridgeStats.lastDesktopWorkAt = Date.now();
      if (method !== 'send_to_phone' && method !== 'set_phone_progress') workingOnPhone();
    }
    // Quem fez cada proposta: o "Refazer" pede a ele, e só a ele.
    const pid = (result as { id?: unknown } | null)?.id;
    if (method === 'propose_edit' && typeof pid === 'string') {
      if (client) chat.markProposal(pid, client);
      else outside.markProposal(pid);
    }
    // Roteiro com etapas e o "Roteiro antes" desligado: as etapas já viraram proposta.
    const applied = (result as { proposalId?: unknown } | null)?.proposalId;
    if (method === 'propose_storyboard' && typeof applied === 'string') {
      if (client) chat.markProposal(applied, client);
      else outside.markProposal(applied);
    }
    // Arquivo importado: a linha do chat já diz qual (a do passo repetiria).
    const imported = method === 'import_media' && !!result && typeof result === 'object' && 'mediaId' in result && !('alreadyInMedia' in result);
    if (!imported) session.log('tool', `${client === 'codex' ? 'Codex' : 'Claude'} ${LABEL[method] ?? method}`, client ? { origin: client } : {});
    api.bridgeRespond(id, result);
  });
  return () => {
    offRequest();
    offCancel();
    offSwitch();
    for (const c of inflight.values()) c.abort();
  };
}
