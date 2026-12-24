// A borda da pessoa pelo Claude (ponte do MCP): seguir a borda da máscara por pontos (track_mask_edge) e conferir
// quadro a quadro uma camada "Atrás da pessoa" (check_behind_person). As duas tarefas são as mesmas dos botões do
// painel (andamento na tela do usuário); o resultado vira ops que o Claude propõe (followEdge, setEdgeEdit...).

import { EDGE_LOW, EDGE_SOFT_MAX, lowSpans } from '../core/edgeFollow';
import { type ClipMask, maskItems } from '../core/mask';
import { findClip, type Project } from '../core/model';
import { type EdgeCheckJob, edgeChecks, frameBad, frameWarn, offsetOps, startEdgeCheck, startEdgeFix, TRY_OFFSETS } from './edgeCheckJob';
import { type EdgeJob, edgeTracking } from './edgeTracking';
import { session } from './store';

const r2 = (n: number) => Math.round(n * 100) / 100;
const WAIT_MS = 40_000;

async function settle<T extends { finished: Promise<unknown> }>(job: T): Promise<boolean> {
  return Promise.race([job.finished.then(() => true), new Promise<boolean>((res) => setTimeout(() => res(false), WAIT_MS))]);
}

/** Seguir a borda: começa (ou acompanha pelo edgeTrackId) e, pronto, devolve a confiança e como aplicar. */
export async function trackMaskEdgeForChat(params: Record<string, unknown>): Promise<unknown> {
  let job: EdgeJob | undefined;
  if (typeof params.edgeTrackId === 'string') {
    job = edgeTracking.get(params.edgeTrackId);
    if (!job) return { error: 'not_found', message: `Borda ${params.edgeTrackId} não encontrada: chame de novo com clipId.` };
  } else {
    if (typeof params.clipId !== 'string') return { error: 'invalid_param', message: 'Passe clipId (o vídeo com a máscara por pontos) ou edgeTrackId.' };
    const p = session.view;
    const c = findClip(p, params.clipId);
    if (!c) return { error: 'not_found', message: `Clipe ${params.clipId} não encontrado.` };
    const items = maskItems((c as { mask?: ClipMask }).mask);
    const index = typeof params.index === 'number' ? params.index : Math.max(0, items.findIndex((x) => x.person));
    const num = (k: string) => (typeof params[k] === 'number' ? (params[k] as number) : undefined);
    const from = num('from');
    const to = num('to');
    const pts = Array.isArray(params.points) ? (params.points as unknown[]).filter((x): x is number => Number.isInteger(x)) : undefined;
    const r = edgeTracking.start(p, c.id, index, {
      ...(from !== undefined ? { from: from - c.start } : {}),
      ...(to !== undefined ? { to: to - c.start } : {}),
      ...(num('band') !== undefined ? { band: Math.max(2, Math.min(30, num('band')!)) } : {}),
      ...(num('soft') ? { soft: Math.max(0, Math.min(EDGE_SOFT_MAX, num('soft')!)) } : {}),
      ...(pts?.length ? { points: pts } : {}),
    });
    if ('error' in r) return { error: 'invalid_param', message: r.error };
    job = r;
  }
  if (!(await settle(job)) || job.state === 'running')
    return { state: 'pending', edgeTrackId: job.id, progress: Math.round(job.done * 100), retryAfterSeconds: 10, message: 'Ainda seguindo a borda; chame de novo com este edgeTrackId.' };
  if (job.state !== 'done' || !job.track) return { error: 'edge_failed', edgeTrackId: job.id, message: job.message ?? 'Seguir a borda foi cancelado.' };
  const tr = job.track;
  const c = findClip(session.view, tr.clipId);
  const start = c?.start ?? 0;
  const scores = tr.frames.map((f) => f.score);
  const low = lowSpans(tr);
  // Os pontos de menor confiança no conjunto (para olhar ou deixar parados com "points").
  const per = Array.from({ length: tr.count }, (_, i) => tr.conf.reduce((a, row) => a + (row[i] ?? 1), 0) / Math.max(1, tr.conf.length));
  const weak = per
    .map((v, i) => [i, v] as const)
    .filter(([i, v]) => tr.active[i] && v < 0.6)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 12)
    .map(([i, v]) => `${i}:${r2(v)}`);
  return {
    state: 'done',
    edgeTrackId: tr.id,
    clipId: tr.clipId,
    index: tr.index,
    points: tr.count,
    frames: tr.frames.length,
    from: r2(start + tr.frames[0].t),
    to: r2(start + tr.frames.at(-1)!.t),
    score: { min: r2(Math.min(...scores)), mean: r2(scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length)), low: EDGE_LOW },
    // Trechos (s da linha do tempo) em que a borda perdeu precisão: confira esses quadros (render_draft) antes de aplicar.
    lowSpans: low.map(([a, b]) => [r2(start + a), r2(start + b)]),
    ...(weak.length ? { weakPoints: weak } : {}),
    hint: `Para a forma seguir a borda achada: {"op":"followEdge","edgeTrackId":"${tr.id}"} (troca os pontos de animação da forma no trecho por quadros que bastam; "tolerance" px, padrão 0,35). Nos lowSpans, prefira corrigir à mão (setMaskShape) ou com setEdgeEdit. Depois confira com check_behind_person.`,
  };
}

/** Conferir quadro a quadro: começa (ou acompanha pelo checkId) e devolve os quadros com problema e a folha PNG. */
export async function checkBehindPersonForChat(
  params: Record<string, unknown>,
  projectFor: (proposalId: string | undefined, step?: number) => Project | { error: string; message: string },
): Promise<unknown> {
  let job: EdgeCheckJob | undefined;
  if (typeof params.checkId === 'string') {
    job = edgeChecks.get(params.checkId);
    if (!job) return { error: 'not_found', message: `Conferência ${params.checkId} não encontrada: chame de novo com layerId.` };
    // Corrigir a pior mancha: testa as forças do pincel em cima da conferência que já está pronta.
    if (params.fixWorst === true && job.state === 'done' && !job.fix) {
      const r = startEdgeFix(job.project, job);
      if (!('abort' in r)) return { error: 'invalid_param', message: r.error };
      job = r;
    }
  } else {
    if (typeof params.layerId !== 'string') return { error: 'invalid_param', message: 'Passe layerId (a camada com "Atrás da pessoa") ou checkId.' };
    // Como no render_draft: a proposta (a aberta, sem proposalId) com as etapas que ainda esperam; step = só até ela.
    const project = projectFor(typeof params.proposalId === 'string' ? params.proposalId : undefined, typeof params.step === 'number' ? params.step : undefined);
    if ('error' in project) return project;
    const tryOffsets = params.tryOffsets === true ? TRY_OFFSETS : Array.isArray(params.tryOffsets) ? (params.tryOffsets as unknown[]).filter((x): x is number => typeof x === 'number' && Number.isFinite(x)) : undefined;
    const r = startEdgeCheck(project, params.layerId, {
      ...(typeof params.from === 'number' ? { from: params.from } : {}),
      ...(typeof params.to === 'number' ? { to: params.to } : {}),
      ...(tryOffsets?.length ? { tryOffsets } : {}),
    });
    if (!('abort' in r)) return { error: 'invalid_param', message: r.error };
    job = r;
  }
  if (!(await settle(job)) || job.state === 'running')
    return { state: 'pending', checkId: job.id, progress: Math.round((job.done / Math.max(1, job.total)) * 100), retryAfterSeconds: 10, message: 'Ainda conferindo; chame de novo com este checkId.' };
  if (job.state !== 'done') return { error: 'check_failed', checkId: job.id, message: job.error ?? 'A conferência foi cancelada.' };
  if (job.fix) {
    const { plan, before, tries, best } = job.fix;
    const s = plan.spot;
    return {
      state: 'done',
      checkId: job.id,
      layerId: job.layerId,
      videoId: job.videoId,
      spot: { kind: s.kind, t: r2(s.t), from: r2(s.from), to: r2(s.to), frames: s.frames },
      before,
      tries,
      ...(best ? { best: { push: best.push, px: best.px }, applyBest: best.ops } : {}),
      hint: best
        ? `O traço do pincel ${plan.paint ? `com ${Math.abs(best.push)} px` : `com push ${best.push}`} deixa a mancha em ${best.px} px (era ${before}). Proponha as ops de applyBest e confira de novo.`
        : 'Nenhuma força do pincel melhora esta mancha: corrija a forma ali (setMaskShape, track_mask_edge) ou use o recorte automático.',
    };
  }
  const bad = job.frames.filter(frameBad);
  const warn = job.frames.filter(frameWarn);
  // Cada quadro com problema: "tempo:vão px/invasão px[:salto px]" e a maior mancha em % do quadro do projeto.
  const W = session.view.settings.width;
  const H = session.view.settings.height;
  const fps = session.view.settings.fps;
  const source = findClip(job.project, job.videoId);
  const autoCut = source?.kind === 'video' && !!source.cutout;
  const issues = [...bad, ...warn]
    .sort((a, b) => a.t - b.t)
    .slice(0, 80)
    .map((f) => {
      const b = f.blobs[0];
      return {
        t: r2(f.t),
        // O número do quadro (a partir de 0, como o "quadro N" da prévia): o t é arredondado em 2 casas.
        frame: Math.round(f.t * fps),
        gap: f.gaps,
        over: f.over,
        ...(f.jump ? { jump: f.shift } : {}),
        ...(b ? { worst: { kind: b.kind, x: r2(((b.x + b.w / 2) / W) * 100), y: r2(((b.y + b.h / 2) / H) * 100), w: r2((b.w / W) * 100), h: r2((b.h / H) * 100) } } : {}),
      };
    });
  return {
    state: 'done',
    checkId: job.id,
    layerId: job.layerId,
    videoId: job.videoId,
    frames: job.frames.length,
    bad: bad.length,
    warn: warn.length,
    noEdge: job.frames.filter((f) => f.noEdge).length,
    ...(job.frames.every((f) => f.noEdge) ? { checked: false, message: 'Não deu para conferir: a letra não encosta na borda da pessoa em nenhum quadro do trecho. Isto NÃO quer dizer que está certo: olhe um quadro (render_draft).' } : {}),
    issues,
    ...(job.sheetTimes?.length ? { sheetTimes: job.sheetTimes.map(r2), sheetFrames: job.sheetTimes.map((t) => Math.round(t * fps)), image: 'Os piores quadros (no tamanho do vídeo): ciano = vão (fundo aparecendo entre a letra e a pessoa), vermelho = letra por cima da pessoa.' } : {}),
    ...(job.png ? { png: job.png } : {}),
    ...(job.tries && job.best
      ? {
          offsetNow: job.offsetNow,
          tries: job.tries,
          best: job.best,
          applyBest: offsetOps(session.view, job.videoId, job.best.offset),
          tryHint: `Contorno geral (px do vídeo final) testado de ${job.tries[0].offset} a ${job.tries.at(-1)!.offset}: o melhor é ${job.best.offset} (vão ${job.best.gaps} px + letra sobre a pessoa ${job.best.over} px no trecho; issues e a folha acima são do valor atual, ${job.offsetNow}). Aplique as ops de applyBest numa proposta (tiram os pontos de animação do Contorno geral) e corrija o que sobrar com setEdgeEdit no lugar.`,
        }
      : {}),
    hint: autoCut
      ? 'vão (gap) = o recorte pegou fundo: {"op":"paintCutout","mode":"back"} ali; invasão (over) = a IA deixou pessoa de fora: mode "person". fixWorst: true acha a pior mancha e testa o traço. Borda toda dura, larga ou com franja: cutoutTune (trim tira a franja do cabelo solto, firm, fine) e personEdgeOffset. O fio solto, em que a IA vê meio cabelo e meio fundo, não entra na conta: ali, olhe a folha.'
      : 'vão (gap) = a máscara da pessoa está grande demais ali: setEdgeEdit com push negativo (mostra mais a letra) no lugar; invasão (over) = pequena demais: push positivo. Salto (jump) = a borda pulou nesse quadro: corrija o ponto de animação da forma. É conferência por cor (cabelo e fundo da mesma cor confundem): olhe a folha antes de mexer.',
  };
}
