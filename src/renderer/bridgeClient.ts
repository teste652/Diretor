import { handleBridge } from '../core/api';
import { chat } from './chat';
import { exportFromChat, exportStatusForChat } from './ExportPage';
import { session } from './store';
import { breaths } from './breaths';
import { compactItems, cutRanges, savedSeconds } from '../core/audio/breathCuts';
import { findClip } from '../core/model';
import { followCandidates } from '../core/tracking';
import { playback } from './store';
import { type TrackJob, coveredRange, tracking } from './tracking';
import { referenceVideoInput, visualPreviewInput, visualReferenceInput } from '../shared/visualReference';
import { type MediaItem, newId } from '../core/model';
import { imagePool } from './images';
import { findReferenceVideo, inspectReferenceVideo } from './mediaReference';
import { makeVisualReference, previewVisualEdit, renderProjectSheet } from './visualReference';
import { compactAnalysis, keyframeTimes, type ReferenceAnalysis } from '../core/referenceAnalysis';
import { reviewEdit, type ReferenceTarget } from '../core/editReview';
import { applyOps } from '../core/operations';
import type { Project } from '../core/model';
import { toTimeline } from '../core/speed';
import { storyboards } from './storyboards';
import { projects } from './projects';
import { noProject } from '../core/projectList';

/** lastDesktopCallAt: só as chamadas do Claude Desktop (as do chat do painel vêm marcadas). */
export const bridgeStats = { lastCallAt: 0, lastDesktopCallAt: 0 };

const LABEL: Record<string, string> = {
  status: 'conferiu o editor',
  get_context: 'leu o projeto',
  propose_edit: 'enviou uma proposta',
  get_proposal: 'conferiu a proposta',
  cancel_proposal: 'cancelou a proposta',
  export_video: 'pôs um vídeo na fila de exportação',
  export_status: 'conferiu a fila de exportação',
  find_breaths: 'analisou o áudio',
  track_object: 'rastreou um objeto do vídeo',
  create_visual_reference: 'montou a referência visual',
  preview_visual_edit: 'conferiu a composição da edição',
  inspect_reference_video: 'conferiu quadros do vídeo de referência',
  analyze_reference_video: 'analisou o vídeo de referência (ritmo, transições, cor e batida)',
  review_edit: 'conferiu o ritmo e o resultado da edição',
  search_photos: 'buscou fotos na internet',
  add_photo: 'baixou uma foto para a Mídia',
  propose_storyboard: 'mostrou o roteiro em quadros',
};

const r2 = (n: number) => Math.round(n * 100) / 100;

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

/** Respirações e pausas do projeto gravado, para o Claude propor os cortes (removeRanges). */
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
  return {
    revision: p.revision,
    breaths: items.filter((i) => i.kind === 'breath').length,
    pauses: items.filter((i) => i.kind === 'pause').length,
    savedSeconds: Math.round(savedSeconds(ranges) * 100) / 100,
    crossfadeMs: p.audio.crossfadeMs,
    ...(errors.length ? { errors } : {}),
    // "início-fim:tipo:confiança" (r = respiração, p = pausa), em segundos da linha do tempo gravada: o trecho a apagar.
    items: compactItems(items),
    hint: 'Para cortar, proponha {"op":"removeRanges","ranges":[[início,fim],...]} com os trechos (os de confiança abaixo de 0,7 podem ser falas; deixe de fora se o usuário não pediu tudo). O som cruzado nas emendas é o crossfadeMs (setAudio).',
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
    hint: 'Escolha pela descrição e pela proporção (w×h) e baixe com add_photo (photoId). Se a foto tiver "credit", diga o crédito ao usuário.',
  };
}

/** Baixa a foto escolhida e a importa na Mídia (sem pôr na linha do tempo: isso é do propose_edit). */
async function addPhotoForChat(params: Record<string, unknown>): Promise<unknown> {
  const api = window.diretor;
  if (!api?.photosDownload) return { error: 'unavailable', message: 'Esta versão do Diretor não baixa fotos.' };
  if (typeof params.photoId !== 'string' || !params.photoId) return { error: 'invalid_param', message: 'Passe photoId: um id da resposta do search_photos.' };
  // Rascunho aberto com ajustes do usuário: importar agora o descartaria sem aviso.
  if (session.draftEdits)
    return { error: 'draft_pending', message: 'O usuário ajustou à mão o rascunho aberto. Espere a decisão dele (aceitar ou descartar) antes de importar a foto.' };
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
  const media: MediaItem = { id: newId('med'), path: r.path, name: r.name, duration: 0, width: info.width, height: info.height, hasAudio: false, still: true };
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
function projectForReview(proposalId: string | undefined): Project | { error: string; message: string } {
  const p = proposalId ? session.proposals.find((x) => x.id === proposalId) : session.openProposal;
  if (proposalId && !p) return { error: 'not_found', message: `Proposta "${proposalId}" não encontrada.` };
  if (!p || p.status !== 'active') return session.project;
  let project = session.view;
  for (const s of p.steps) {
    if (s.status !== 'waiting') continue;
    try {
      project = applyOps(project, s.requested).project;
    } catch {
      /* a etapa inválida aparece quando chegar a vez dela */
    }
  }
  return project;
}

/** Autoavaliação: momentos, trechos parados, comparação com a referência e os quadros dos trechos ruins. */
async function reviewForChat(params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const project = projectForReview(typeof params.proposalId === 'string' ? params.proposalId : undefined);
  if ('error' in project) return project;
  let reference: ReferenceTarget | undefined;
  const wanted = typeof params.reference === 'string' && params.reference.trim() ? params.reference : null;
  if (wanted) {
    const r = await measureReference(wanted);
    if (!('analysis' in r)) return r;
    reference = targetOf(r.media.name, r.analysis);
  }
  const maxStill = typeof params.maxStillSeconds === 'number' && params.maxStillSeconds >= 1 ? Math.min(params.maxStillSeconds, 30) : 5;
  const result = reviewEdit(project, { maxStill, reference });
  const hint = result.ok
    ? 'Nada parado nem fora da receita. Confira os quadros abaixo (texto legível, nada encavalado nem cortado na borda) e, se estiverem bons, termine dizendo ao usuário o que conferiu.'
    : 'Corrija cada problema agora, sem perguntar: acrescente etapas à mesma proposta com appendTo (os tempos são da linha do tempo com o rascunho), conferindo com preview_visual_edit. Depois chame review_edit de novo. Pare quando ok=true ou depois de 3 rodadas, e diga ao usuário em uma frase o que corrigiu.';
  const out = { ...result, ...(reference ? { reference: reference.name } : {}), hint };
  if (!result.checkTimes.length) return out;
  const sheet = await renderProjectSheet(project, result.checkTimes, signal);
  return { ...out, times: sheet.times, png: sheet.png, mediaPlaceholders: sheet.mediaPlaceholders };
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
  const { appendTo, baseRevision } = input.data;
  if (appendTo) {
    const base = session.proposalAppendBase(appendTo, baseRevision);
    if (!base.ok) return { error: base.code, message: base.message, details: base.details };
    return previewVisualEdit(base.project, input.data, signal);
  }
  if (baseRevision !== session.project.revision)
    return { error: 'stale_revision', message: 'O projeto mudou. Leia get_context e confira a edição na revisão atual.' };
  return previewVisualEdit(session.project, input.data, signal);
}

/** Atende as chamadas do servidor MCP usando a mesma sessão da interface. */
export function connectBridge(): () => void {
  const api = window.diretor;
  if (!api) return () => undefined;
  // Chamadas em andamento: o Claude pode desistir de uma (botão parar, tempo esgotado).
  const inflight = new Map<number, AbortController>();
  const offCancel = api.onBridgeCancel((id) => inflight.get(id)?.abort());
  const offRequest = api.onBridgeRequest(async ({ id, method, params, client }) => {
    const ctrl = new AbortController();
    inflight.set(id, ctrl);
    let result: unknown;
    try {
      // Sem projeto aberto (o Diretor está na tela Projetos logo depois de abrir): nada quebra, a resposta
      // diz o que fazer. O status responde, para o Claude saber que o editor está lá.
      if (!projects.isOpen()) result = noProject(method);
      // Exportar mora na interface (fila, quadros, ffmpeg); o resto é da sessão.
      else if (method === 'export_video') result = await exportFromChat((params ?? {}) as Record<string, unknown>, client === 'claude' || client === 'codex' ? client : null);
      else if (method === 'export_status') result = exportStatusForChat();
      else if (method === 'find_breaths') result = await findBreathsForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'search_photos') result = await searchPhotosForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'add_photo') result = await addPhotoForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'propose_storyboard') result = storyboards.propose((params ?? {}) as Record<string, unknown>, client === 'claude' || client === 'codex' ? client : null);
      else if (method === 'track_object') result = await trackForChat((params ?? {}) as Record<string, unknown>);
      else if (method === 'analyze_reference_video') result = await analyzeReferenceForChat((params ?? {}) as Record<string, unknown>, ctrl.signal);
      else if (method === 'review_edit') result = await reviewForChat((params ?? {}) as Record<string, unknown>, ctrl.signal);
      else if (method === 'create_visual_reference' || method === 'preview_visual_edit' || method === 'inspect_reference_video')
        result = await renderVisualForChat(method, params, ctrl.signal);
      else result = await handleBridge(session, method, params, ctrl.signal);
    } catch (e) {
      result = { error: 'internal', message: e instanceof Error ? e.message : String(e) };
    } finally {
      inflight.delete(id);
    }
    // Ninguém espera mais esta resposta.
    if (ctrl.signal.aborted) return;
    bridgeStats.lastCallAt = Date.now();
    if (!client) bridgeStats.lastDesktopCallAt = Date.now();
    // Quem fez cada proposta: o "Refazer" pede a ele, e só a ele.
    const pid = (result as { id?: unknown } | null)?.id;
    if (method === 'propose_edit' && client && typeof pid === 'string') chat.markProposal(pid, client);
    session.log('tool', `${client === 'codex' ? 'Codex' : 'Claude'} ${LABEL[method] ?? method}`);
    api.bridgeRespond(id, result);
  });
  return () => {
    offRequest();
    offCancel();
    for (const c of inflight.values()) c.abort();
  };
}
