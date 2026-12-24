// Zoom da cena (nas Propriedades de um vídeo ou imagem) e zoom que atravessa o corte (no painel da emenda). Os dois só
// escrevem keyframes de Tamanho e Posição (src/core/sceneZoom.ts): tudo o que está aqui é lido deles de volta, então
// mexer num ponto na linha do tempo também muda o painel.
import { zoomLimit } from '../core/bars';
import type { Clip, ImageClip, Project, VideoClip } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { evalClipProp } from '../core/properties';
import { carried, CUT_ZOOM, CUT_ZOOM_MAX, planSceneZoom, readCutZoom, readZoom, sceneLayers, type CutZoomOp, type SceneZoomOp, ZOOM_STEP, zoomBlock } from '../core/sceneZoom';
import { videoSeams } from '../core/transitions';
import { useBars } from './bars';
import { CurvePicker } from './CurvePicker';
import { Slider } from './ShinePanel';
import { playback, scenePick, session, useScenePick } from './store';
import { clock } from './TrackingPanel';
import { run, showToast } from './ui';

const pct = (v: number) => Math.round(v * 1000) / 10;

/** Aplica o zoom e avisa quando o tamanho pedido abriria borda preta. */
export function applyZoom(o: Omit<SceneZoomOp, 'op'>, label: string): void {
  const op: SceneZoomOp = { op: 'sceneZoom', ...o };
  const plan = planSceneZoom(session.view, op);
  if (!run([op], label) || 'error' in plan || !plan.limited) return;
  showToast('Parei no menor tamanho que ainda cobre a tela, para não aparecer preto na borda.');
}

/** O ponto focal marcado na prévia (px do projeto) no instante `time`. */
export function focusZoomAt(clipId: string, at: [number, number], time: number): void {
  applyZoom({ clipId, at, time }, 'Ponto focal do zoom');
}

function play(from: number): void {
  playback.seek(Math.max(0, from));
  playback.set({ playing: true });
}

/** Levar junto os títulos, imagens e formas de cima. */
function CarryBox({ on, count, onChange, testId }: { on: boolean; count: number; onChange: (v: boolean) => void; testId: string }) {
  if (!count) return null;
  return (
    <label className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center' }} title="Os títulos, imagens e formas que aparecem só durante este vídeo crescem e andam com ele. O que atravessa mais de um vídeo (uma marca, por exemplo) fica parado.">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span className="hint" style={{ margin: 0 }}>
        Levar junto {count === 1 ? 'a camada de cima' : `as ${count} camadas de cima`}
      </span>
    </label>
  );
}

export function SceneZoomSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  useBars();
  const picking = useScenePick();
  if ((c.kind !== 'video' && c.kind !== 'image') || zoomBlock(c)) return null;
  const p = session.view;
  const z = readZoom(c);
  const now = evalClipProp(c, 'scale', t);
  const marking = picking?.focus && picking.layerId === c.id;
  const layers = sceneLayers(p, c);
  if (!z)
    return (
      <div className="section" data-testid="scene-zoom">
        <h4 title="O vídeo chega perto ou se afasta devagar, com um ponto da imagem parado na tela">Zoom da cena</h4>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn small" title="Chega perto do começo ao fim do clipe" onClick={() => applyZoom({ clipId: c.id, from: now, to: now * ZOOM_STEP }, 'Zoom da cena: aproximar')} data-testid="scene-zoom-in">
            Aproximar
          </button>
          <button className="btn small" title="Começa perto e abre até o tamanho de agora" onClick={() => applyZoom({ clipId: c.id, from: now * ZOOM_STEP, to: now }, 'Zoom da cena: afastar')} data-testid="scene-zoom-out">
            Afastar
          </button>
        </div>
      </div>
    );
  const change = (o: Omit<SceneZoomOp, 'op' | 'clipId'>, label: string) => applyZoom({ clipId: c.id, ...o }, label);
  const top = Math.max(300, Math.ceil((Math.max(z.from, z.to) * 100 * 1.4) / 50) * 50);
  const inside = t >= c.start && t <= c.start + c.duration;
  return (
    <div className="section" data-testid="scene-zoom">
      <h4 title="Dois keyframes de Tamanho e Posição com a mesma curva: dá para mexer neles também na linha do tempo">Zoom da cena</h4>
      <Slider label="Começa em" help="Tamanho do vídeo no começo do zoom." value={pct(z.from)} min={20} max={top} unit="%" onCommit={(v) => change({ from: v / 100 }, 'Tamanho no começo do zoom')} testId="scene-zoom-from" />
      <Slider label="Termina em" help="Tamanho do vídeo no fim do zoom." value={pct(z.to)} min={20} max={top} unit="%" onCommit={(v) => change({ to: v / 100 }, 'Tamanho no fim do zoom')} testId="scene-zoom-to" />
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        <button className="btn small" disabled={!inside || t >= z.end - 0.05} title="O zoom começa na agulha" onClick={() => change({ start: t }, 'Começo do zoom')} data-testid="scene-zoom-start">
          Começa: {clock(z.start)}
        </button>
        <button className="btn small" disabled={!inside || t <= z.start + 0.05} title="O zoom acaba na agulha" onClick={() => change({ end: t }, 'Fim do zoom')} data-testid="scene-zoom-end">
          Acaba: {clock(z.end)}
        </button>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        <button
          className={`btn small ${marking ? 'on' : ''}`}
          title="Clique na prévia no lugar da imagem que o zoom deve mirar (um rosto, por exemplo)"
          onClick={() => scenePick.set(marking ? null : { layerId: c.id, videoId: c.id, focus: true })}
          data-testid="scene-zoom-pick"
        >
          {marking ? 'Clique na prévia… (Esc)' : 'Marcar ponto focal'}
        </button>
        <CurvePicker value={{ ease: z.ease, curve: z.curve }} inline scope="o zoom inteiro" onPick={(ease, label) => change({ ease }, `Curva do zoom: ${label}`)} onCurve={(curve) => change({ curve }, 'Curva do zoom')} />
      </div>
      <label className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center' }} title="Desligado, o ponto focal fica parado onde está na tela">
        <input type="checkbox" checked={z.center} onChange={(e) => change({ center: e.target.checked }, e.target.checked ? 'Ponto focal vai para o meio' : 'Ponto focal parado')} data-testid="scene-zoom-center" />
        <span className="hint" style={{ margin: 0 }}>
          Trazer o ponto focal para o meio
        </span>
      </label>
      <CarryBox on={carried(p, c).length > 0} count={layers.length} onChange={(carry) => change({ carry }, carry ? 'Levar as camadas no zoom' : 'Soltar as camadas do zoom')} testId="scene-zoom-carry" />
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <button className="btn small" onClick={() => play(z.start - 0.5)} data-testid="scene-zoom-play">
          Ver
        </button>
        <button className="btn small" onClick={() => change({ remove: true }, 'Tirar o zoom da cena')} data-testid="scene-zoom-remove">
          Tirar
        </button>
      </div>
    </div>
  );
}

/**
 * O zoom deste corte em todos os cortes entre vídeos onde ele cabe (cada um vê o projeto já com os de antes: um vídeo
 * curto divide o tempo dele entre os dois cortes). `alternate`: um corte aproxima, o seguinte afasta.
 */
export function cutZoomEverywhere(view: Project, z: { dir: 'in' | 'out'; zoom: number; before: number; after: number }, alternate: boolean): { ops: Op[]; skipped: number } {
  const ops: Op[] = [];
  let now = view;
  let skipped = 0;
  videoSeams(view).forEach((sm, i) => {
    const dir = alternate && i % 2 ? (z.dir === 'in' ? 'out' : 'in') : z.dir;
    // No máximo 45% de cada vídeo: sobra lugar para o corte do outro lado dele.
    const before = Math.round(Math.min(z.before, sm.a.duration * 0.45) * 100) / 100;
    const after = Math.round(Math.min(z.after, sm.b.duration * 0.45) * 100) / 100;
    const op: Op = { op: 'cutZoom', clipId: sm.a.id, dir, zoom: z.zoom, before, after };
    try {
      if (before < 0.1 || after < 0.1) throw new Error('curto');
      now = applyOps(now, [op]).project;
      ops.push(op);
    } catch {
      // Vídeo curto demais, com 3D ou sem lugar para o zoom: este corte fica como está.
      skipped++;
    }
  });
  return { ops, skipped };
}

export function CutZoomSection({ a, b, view }: { a: VideoClip; b: VideoClip; view: Project }) {
  useBars();
  if (zoomBlock(a) || zoomBlock(b)) return null;
  const z = readCutZoom(a, b);
  const change = (o: Omit<CutZoomOp, 'op' | 'clipId'>, label: string) => run([{ op: 'cutZoom', clipId: a.id, ...o } as Op], label);
  // A força de depois acompanha a de antes, a não ser que a pessoa mexa nela.
  const side = (dir: 'in' | 'out', label: string, help: string) => (
    <button className={`btn small ${z?.dir === dir ? 'on' : ''}`} title={help} onClick={() => z?.dir !== dir && change({ dir }, `Zoom no corte: ${label.toLowerCase()}`)} data-testid={`cut-zoom-${dir}`}>
      {label}
    </button>
  );
  const layers = [...sceneLayers(view, a), ...sceneLayers(view, b)];
  const loose = layers.filter((c) => !c.pin).length;
  const everywhere = (alternate: boolean) => {
    if (!z) return;
    const { ops, skipped } = cutZoomEverywhere(view, z, alternate);
    if (ops.length && run(ops, alternate ? 'Zoom em todos os cortes, alternando' : 'Zoom em todos os cortes'))
      showToast(`Zoom em ${ops.length} corte${ops.length > 1 ? 's' : ''}${skipped ? ` (${skipped} ficou sem: vídeo curto demais ou com 3D)` : ''}. Ctrl+Z desfaz.`);
  };
  return (
    <div className="section" data-testid="cut-zoom">
      <h4 title="O movimento começa antes do corte e continua depois dele, na mesma velocidade. Pode ficar junto com uma transição.">Zoom que atravessa o corte</h4>
      <div className="row" style={{ gap: 6 }}>
        {side('in', 'Aproximar', 'Os dois vídeos chegam perto, sem parar no corte')}
        {side('out', 'Afastar', 'Os dois vídeos se afastam, sem parar no corte')}
      </div>
      {z && (
        <>
          <Slider label="Força" help="Quanto o vídeo de antes cresce ou encolhe até o corte. O de depois acompanha na mesma velocidade." value={Math.round((z.zoom - 1) * 100)} min={5} max={200} unit="%" onCommit={(v) => change({ zoom: 1 + v / 100 }, 'Força do zoom no corte')} onReset={() => change({ zoom: CUT_ZOOM.zoom }, 'Força do zoom no corte')} testId="cut-zoom-power" />
          <Slider label="Força depois" help="Só o vídeo de depois do corte." value={Math.round((z.zoomAfter - 1) * 100)} min={1} max={(CUT_ZOOM_MAX - 1) * 100} unit="%" onCommit={(v) => change({ zoomAfter: 1 + v / 100 }, 'Força depois do corte')} onReset={() => change({ zoom: z.zoom }, 'Força depois do corte')} testId="cut-zoom-after-power" />
          <Slider label="Antes (s)" help="Quanto tempo antes do corte o movimento começa." value={z.before} min={0.1} max={Math.max(0.2, Math.min(3, a.duration))} step={0.05} onCommit={(before) => change({ before }, 'Tempo antes do corte')} testId="cut-zoom-before" />
          <Slider label="Depois (s)" help="Quanto tempo depois do corte o movimento acaba." value={z.after} min={0.1} max={Math.max(0.2, Math.min(3, b.duration))} step={0.05} onCommit={(after) => change({ after }, 'Tempo depois do corte')} testId="cut-zoom-after" />
          <CarryBox on={layers.length > loose} count={layers.length} onChange={(carry) => change({ carry }, carry ? 'Levar as camadas no zoom' : 'Soltar as camadas do zoom')} testId="cut-zoom-carry" />
          {z.tight && (
            <p className="hint" data-testid="cut-zoom-tight">
              “{a.name}” não tem sobra em volta: ele já fica {Math.round((z.zoom - 1) * 100)}% mais perto até o corte, para não aparecer preto.
            </p>
          )}
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            <button className="btn small" onClick={() => play(b.start - z.before - 0.6)} data-testid="cut-zoom-play">
              Ver
            </button>
            <button className="btn small" onClick={() => change({ remove: true }, 'Tirar o zoom do corte')} data-testid="cut-zoom-remove">
              Tirar
            </button>
          </div>
          {videoSeams(view).length > 1 && (
            <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              <button className="btn small" title="O mesmo zoom, com a mesma força e os mesmos tempos, em todos os cortes entre vídeos (onde couber). Ctrl+Z desfaz tudo de uma vez." onClick={() => everywhere(false)} data-testid="cut-zoom-all">
                Pôr em todos os cortes
              </button>
              <button className="btn small" title="Em todos os cortes, um aproxima e o seguinte afasta. Ctrl+Z desfaz tudo de uma vez." onClick={() => everywhere(true)} data-testid="cut-zoom-all-alt">
                Em todos, alternando
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Embaixo do Tamanho: até onde dá para diminuir sem aparecer preto, e o aviso quando já aparece. */
export function SizeLimit({ clip: c, time: t, onUse }: { clip: VideoClip | ImageClip; time: number; onUse: (scale: number) => void }) {
  useBars();
  const at = Math.min(c.start + c.duration, Math.max(c.start, t));
  const z = zoomBlock(c) ? null : zoomLimit(session.view, c, at);
  if (!z) return null;
  const least = Math.ceil(z.least * 100);
  if (!z.short)
    return (
      <p className="hint size-limit" data-testid="size-limit" title="Abaixo disto a imagem não chega mais até a borda da tela">
        Mínimo sem borda preta: {least}%
      </p>
    );
  return (
    <p className="hint warn size-limit" data-testid="size-limit-short">
      {z.why === 'faixa' ? 'A faixa preta do próprio arquivo aparece na borda.' : 'Aparece preto na borda.'}{' '}
      <button className="btn small" onClick={() => onUse(least / 100)} data-testid="size-limit-use">
        Usar {least}%
      </button>
    </p>
  );
}
