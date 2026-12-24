// Rastreio (tracking) no painel da máscara de um vídeo: a máscara marca o objeto, "Rastrear" acha ele em todos os
// quadros do clipe (em segundo plano, com andamento e cancelar) e a máscara passa a andar junto. Depois, um título,
// imagem ou forma pode seguir o mesmo objeto, ou um texto novo já nasce seguindo. Tudo vira pontos de animação
// comuns (grupo "Rastreio"), que dá para ajustar um a um na linha do tempo e no gráfico.

import { type Clip, type Layer3DClip, type VideoClip, findClip, newId } from '../core/model';
import { followCandidates, objectOnScreen } from '../core/tracking';
import type { Op } from '../core/operations';
import { round } from '../core/time';
import { settled } from '../core/attach';
import { shapeOnScreen } from '../core/maskFollow';
import { session } from './store';
import { type TrackJob, coveredRange, tracking, useTracking } from './tracking';
import { solvedSpan, solving, useSolving } from './solving';
import { run, showToast } from './ui';
import { toTimeline } from '../core/speed';

/** 0:03,4 */
export function clock(s: number): string {
  const t = Math.max(0, s);
  const m = Math.floor(t / 60);
  const r = t - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1).replace('.', ',')}`;
}

const layerName = (c: Clip): string => {
  if (c.kind === 'title') return `Título “${c.text.length > 18 ? `${c.text.slice(0, 18)}…` : c.text}”`;
  if (c.kind === 'image') return `Imagem${c.name ? ` ${c.name}` : ''}`;
  if (c.kind === 'shape') return 'Forma';
  return c.kind;
};

/** Faz a máscara do vídeo (ou outra camada) seguir o objeto do rastreio pronto. */
function follow(job: TrackJob, target: string, label: string): boolean {
  return run([{ op: 'followTrack', trackId: job.id, clipId: job.clipId, target }], label);
}

/** Um texto novo em cima do objeto, no trecho em que ele foi seguido, já andando junto. */
function addFollowingText(job: TrackJob): void {
  const p = session.view;
  const v = findClip(p, job.clipId);
  if (!v || v.kind !== 'video' || !job.track) return;
  const range = coveredRange(v, job.track);
  if (!range) return;
  const start = round(range.start);
  const duration = round(Math.max(0.1, range.end - range.start));
  // A posição no quadro marcado (ou no começo do trecho, se ele ficou de fora).
  const anchorT = Math.min(range.end, Math.max(range.start, toTimeline(v, job.track.t0)));
  const pos = objectOnScreen(p, v, job.track, anchorT);
  if (!pos) return;
  const W = p.settings.width;
  const H = p.settings.height;
  const gap = pos.h / 2 + (60 * H) / 1080;
  // Em cima do objeto; se não cabe, embaixo.
  const y = pos.y - gap > H * 0.08 ? pos.y - gap : pos.y + gap;
  const id = newId('ttl');
  const ops: Op[] = [
    { op: 'addClip', clip: { kind: 'title', id, start, duration, text: 'TEXTO' } },
    { op: 'setProperty', clipId: id, prop: 'x', value: Math.round(pos.x - W / 2) },
    { op: 'setProperty', clipId: id, prop: 'y', value: Math.round(y - H / 2) },
    { op: 'followTrack', trackId: job.id, clipId: v.id, target: id },
  ];
  if (run(ops, 'Texto seguindo o objeto')) session.setSelection({ clipIds: [id] });
}

export function TrackingBox({ clip: c, time }: { clip: Layer3DClip & { kind: 'video' }; time: number }) {
  useTracking();
  const job = tracking.forClip(c.id);
  const start = () => {
    const r = tracking.start(session.view, c.id, time);
    if ('error' in r) {
      showToast(r.error, true);
      return;
    }
    // Pronto: a máscara já passa a seguir o objeto (um passo do desfazer).
    void r.finished.then((j) => {
      if (j.state !== 'done') return;
      const v = findClip(session.view, j.clipId);
      if (v && (v as { mask?: unknown }).mask) follow(j, 'mask', 'Máscara seguindo o objeto');
    });
  };
  const video = c as unknown as VideoClip;
  return (
    <div className="track-box" data-testid="track-box">
      <h4 style={{ margin: '12px 0 6px', fontSize: 12, color: 'var(--muted)' }}>SEGUIR UM OBJETO</h4>
      {!job || job.state === 'cancelled' ? (
        <>
          <button className="btn small primary" onClick={start} data-testid="track-start">
            Rastrear o objeto
          </button>
          <p className="hint">Ponha a máscara no objeto e clique: ela anda junto com ele.</p>
        </>
      ) : job.state === 'running' ? (
        <>
          <div className="progress" style={{ margin: '6px 0' }} data-testid="track-progress">
            <div style={{ width: `${Math.round(job.done * 100)}%` }} />
          </div>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <span className="hint" style={{ margin: 0 }}>
              Rastreando… {Math.round(job.done * 100)}%
            </span>
            <button className="btn small" onClick={() => tracking.cancel(job.id)} data-testid="track-cancel">
              Cancelar
            </button>
          </div>
        </>
      ) : job.state === 'error' ? (
        <>
          <p className="hint" style={{ color: 'var(--danger, #ff6b6b)' }} data-testid="track-error">
            {job.message}
          </p>
          <button className="btn small" onClick={start} data-testid="track-start">
            Rastrear de novo
          </button>
        </>
      ) : (
        <TrackDone job={job} video={video} onRedo={start} />
      )}
    </div>
  );
}

function TrackDone({ job, video, onRedo }: { job: TrackJob; video: VideoClip; onRedo: () => void }) {
  const tr = job.track!;
  const range = coveredRange(video, tr);
  const toTl = (src: number) => toTimeline(video, src);
  const p = session.view;
  const candidates = followCandidates(p, video);
  const followers = new Set(
    p.clips.filter((l) => Object.entries(l.props).some(([k, v]) => (k === 'x' || k === 'y' || k === 'maskX') && !!v?.keyframes.some((kf) => kf.group === 'rastreio'))).map((l) => l.id),
  );
  return (
    <>
      <p className="hint" data-testid="track-result">
        {range ? `Seguido de ${clock(range.start)} a ${clock(range.end)}.` : 'O objeto não aparece neste trecho.'}
        {tr.lostBefore !== undefined ? ` Some antes de ${clock(toTl(tr.lostBefore))}.` : ''}
        {tr.lostAfter !== undefined ? ` Some depois de ${clock(toTl(tr.lostAfter))}.` : ''}
      </p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <button className={`btn small ${followers.has(video.id) ? 'on' : ''}`} onClick={() => follow(job, 'mask', 'Máscara seguindo o objeto')} data-testid="track-follow-mask">
          {followers.has(video.id) ? 'Máscara seguindo' : 'Máscara segue'}
        </button>
        <button className="btn small" onClick={() => addFollowingText(job)} data-testid="track-add-text">
          + Texto que segue
        </button>
        <button className="btn small" onClick={onRedo} title="Rastreia de novo a partir da máscara neste quadro" data-testid="track-redo">
          Rastrear de novo
        </button>
      </div>
      {candidates.length > 0 && (
        <div className="field" style={{ marginTop: 6 }}>
          <label>Seguir junto</label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {candidates.map((l) => (
              <button
                key={l.id}
                className={`btn small ${followers.has(l.id) ? 'on' : ''}`}
                title="A camada anda junto com o objeto (a partir de onde está agora)"
                onClick={() => follow(job, l.id, 'Camada seguindo o objeto')}
                data-testid={`track-follow-${l.id}`}
              >
                {layerName(l)}
              </button>
            ))}
          </div>
        </div>
      )}
      {[...followers].some((id) => id !== video.id) && (
        <p className="hint" data-testid="track-mask-note">
          A máscara foi só para marcar o objeto? Tire a máscara (botão acima): o que segue continua seguindo.
        </p>
      )}
    </>
  );
}

/** O último caminho pedido por máscara. */
const shapeJobs = new Map<string, string>();

/** Seguir o objeto com a forma inteira (só a máscara por pontos): lugar, tamanho, giro e inclinação. */
export function ShapeFollowBox({ clip: c, index, time }: { clip: VideoClip; index: number; time: number }) {
  useSolving();
  const key = `${c.id}#${index}`;
  const job = solving.get(shapeJobs.get(key) ?? '');
  const start = () => {
    const p = session.view;
    const t = Math.min(c.start + Math.max(0, c.duration - 1 / p.settings.fps), Math.max(c.start, time));
    const s = settled(p, c, t);
    const area = shapeOnScreen(s.p, s.c, index, t);
    if (!area) return;
    const r = solving.start(s.p, c.id, t, area, 'surface', { start: c.start, end: c.start + c.duration }, 'bend');
    if ('error' in r) return showToast(r.error, true);
    shapeJobs.set(key, r.id);
    void r.finished.then((j) => {
      if (j.state === 'done' && shapeJobs.get(key) === j.id) run([{ op: 'followShape', clipId: c.id, index, solveId: j.id, time: t }], 'Máscara seguindo o objeto');
    });
  };
  const span = job?.state === 'done' && job.solve ? solvedSpan(c, job.solve) : null;
  const early = span && span.end < c.start + c.duration - 0.05 && (job!.solve!.cutAfter !== undefined || job!.solve!.lostAfter !== undefined);
  return (
    <div className="track-box" data-testid="shape-follow">
      <h4 style={{ margin: '12px 0 6px', fontSize: 12, color: 'var(--muted)' }}>SEGUIR O OBJETO</h4>
      {job?.state === 'running' ? (
        <>
          <div className="progress" style={{ margin: '6px 0' }} data-testid="shape-follow-progress">
            <div style={{ width: `${Math.round(job.done * 100)}%` }} />
          </div>
          <button className="btn small" onClick={() => solving.cancel(job.id)} data-testid="shape-follow-cancel">
            Cancelar
          </button>
        </>
      ) : (
        <button
          className="btn small primary"
          title="A forma anda, cresce, gira e inclina com o que está dentro dela. Se escorregar, corrija os pontos nesse quadro e clique de novo: a correção fica."
          onClick={start}
          data-testid="shape-follow-start"
        >
          {span ? 'Seguir de novo' : 'Seguir o objeto'}
        </button>
      )}
      {job?.state === 'error' && (
        <p className="hint" style={{ color: 'var(--danger, #ff6b6b)' }} data-testid="shape-follow-error">
          {job.message}
        </p>
      )}
      {span ? (
        <p className="hint" data-testid="shape-follow-result">
          Seguida de {clock(span.start)} a {clock(span.end)}.{early ? (job!.solve!.cutAfter !== undefined ? ' A cena muda ali.' : ' O objeto some ali.') : ''} Escorregou? Corrija os pontos no quadro e siga de novo.
        </p>
      ) : (
        job?.state !== 'running' && <p className="hint">Contorne o objeto num quadro e clique: a forma inteira anda com ele.</p>
      )}
    </div>
  );
}
