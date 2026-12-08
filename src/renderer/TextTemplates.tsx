// Fontes e modelos de texto: o seletor de fonte (cada nome escrito na própria fonte) e a galeria de modelos de
// legenda, com a prévia de cada um desenhada pelo mesmo renderFrame da prévia e da exportação (o karaokê anda de
// verdade). Um clique aplica (um passo de desfazer); "Em todas" leva o visual da legenda escolhida para todas.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type CaptionClip, type CaptionPreset, type Clip, captionStyleForPreset, createProject, type Project, type TextStyle } from '../core/model';
import { CAPTION_TEMPLATES, captionWords, EMOJI_CHOICES, emphasisOf } from '../core/captions';
import { FONTS, fontDef, fontWeight } from '../core/fonts';
import { renderFrame } from '../core/render';
import { fontsVersion, onFontsLoaded } from './fonts';
import { run } from './ui';

/** Muda quando as fontes terminam de carregar (para a interface redesenhar os nomes e as prévias). */
function useFontsVersion(): number {
  return useSyncExternalStore(onFontsLoaded, fontsVersion);
}

/** Seletor de fonte: o nome de cada fonte escrito nela mesma. Abre embaixo do botão, no fluxo do painel. */
export function FontPicker({ value, onPick }: { value: string; onPick: (family: string) => void }) {
  useFontsVersion();
  const [open, setOpen] = useState(false);
  const cur = fontDef(value);
  return (
    <div className="font-picker">
      <button className={`font-btn ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} title="Fonte" data-testid="font-picker">
        <span style={{ fontFamily: cur ? `"${cur.family}"` : value }}>{cur?.family ?? 'Sistema'}</span>
        <span className="caret">▾</span>
      </button>
      {open && (
        <div className="font-list" data-testid="font-list">
          {FONTS.map((f) => (
            <button
              key={f.family}
              className={`font-item ${cur?.family === f.family ? 'on' : ''}`}
              style={{ fontFamily: `"${f.family}"`, fontWeight: fontWeight(f.family, 700) }}
              onClick={() => {
                setOpen(false);
                if (cur?.family !== f.family) onPick(f.family);
              }}
              data-testid={`font-${f.family.replace(/\s+/g, '-')}`}
            >
              {f.family}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Pesos para o seletor: os embutidos da fonte (ou os de sempre, numa fonte do sistema). */
export function weightsFor(family: string): number[] {
  return fontDef(family)?.weights ?? [400, 600, 700, 800, 900];
}

/** Trocar a fonte leva o peso para o mais perto que a fonte nova tem. */
export function fontChange(style: TextStyle, family: string): Partial<TextStyle> {
  return { fontFamily: family, fontWeight: fontWeight(family, style.fontWeight) };
}

// ---------- prévias da galeria ----------

const TILE_W = 320;
const TILE_H = 180;
const SAMPLE = 'Ficou incrível';
const TILE_DUR = 2.4;

/** Um projeto de mentira com um fundo e a legenda no modelo, para a prévia. */
function captionDemo(preset: CaptionPreset): Project {
  const p = createProject();
  p.settings = { width: TILE_W, height: TILE_H, fps: 30 };
  const bg = { id: 'bg', kind: 'shape', trackId: 'trk_graphics', name: '', start: 0, duration: TILE_DUR, props: {}, shape: { type: 'rect', width: TILE_W, height: TILE_H, radius: 0, color: '#2b3645' } };
  const cap: CaptionClip = {
    id: 'cap',
    kind: 'caption',
    trackId: 'trk_captions',
    name: '',
    start: 0,
    duration: TILE_DUR,
    props: {},
    text: SAMPLE,
    preset,
    style: captionStyleForPreset(preset),
    ...(preset === 'emoji' ? { emoji: '🔥' } : {}),
  };
  p.clips = [bg as unknown as Clip, cap];
  return p;
}

const demos = new Map<CaptionPreset, Project>();
const demoOf = (id: CaptionPreset) => {
  let d = demos.get(id);
  if (!d) demos.set(id, (d = captionDemo(id)));
  return d;
};

/** Um relógio só para todas as prévias visíveis (o karaokê anda; as outras ficam paradas). */
function useTileLoop(canvases: React.MutableRefObject<Map<string, HTMLCanvasElement>>, draw: (id: string, ctx: CanvasRenderingContext2D, k: number, t: number) => void, key: string) {
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      // 20 quadros por segundo bastam para a prévia (o painel fica leve).
      if (now - last < 50) return;
      last = now;
      const t = ((now - t0) / 1000) % TILE_DUR;
      for (const [id, cv] of canvases.current) {
        const dpr = window.devicePixelRatio || 1;
        const w = cv.clientWidth || 100;
        const W = Math.round(w * dpr);
        const H = Math.round((W * TILE_H) / TILE_W);
        if (cv.width !== W) cv.width = W;
        if (cv.height !== H) cv.height = H;
        const ctx = cv.getContext('2d');
        if (ctx) drawRef.current(id, ctx, W / TILE_W, t);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [canvases, key]);
}

/** Galeria dos modelos de legenda da legenda escolhida, com "Em todas". */
export function CaptionGallery({ clip: c }: { clip: CaptionClip }) {
  useFontsVersion();
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  useTileLoop(
    canvases,
    (id, ctx, k, t) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      renderFrame(ctx, demoOf(id as CaptionPreset), t, { getVideoFrame: () => null, scale: k });
    },
    'captions',
  );
  const label = (id: CaptionPreset) => CAPTION_TEMPLATES.find((x) => x.id === id)?.label ?? id;
  return (
    <div className="tpl-gallery" data-testid="caption-gallery">
      <div className="anim-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        {CAPTION_TEMPLATES.map((tpl) => (
          <button
            key={tpl.id}
            className={`anim-tile ${c.preset === tpl.id ? 'on' : ''}`}
            title={tpl.hint}
            onClick={() => run([{ op: 'updateClip', clipId: c.id, set: { preset: tpl.id } }], `Modelo de legenda: ${tpl.label}`)}
            data-testid={`caption-tpl-${tpl.id}`}
          >
            <canvas
              ref={(el) => {
                if (el) canvases.current.set(tpl.id, el);
                else canvases.current.delete(tpl.id);
              }}
            />
            <span>{tpl.label}</span>
          </button>
        ))}
      </div>
      <button
        className="btn small"
        title="Usar este visual em todas as legendas (Ctrl+Z desfaz de uma vez)"
        onClick={() => run([{ op: 'styleCaptions', clipIds: 'all', preset: c.preset, style: c.style }], `Modelo de legenda: ${label(c.preset)} em todas`)}
        data-testid="caption-tpl-all"
      >
        Em todas
      </button>
    </div>
  );
}

/** As palavras da legenda: clicar escolhe as destacadas (modelo Palavra). */
export function WordChips({ clip: c }: { clip: CaptionClip }) {
  const words = captionWords(c.style.caps ? c.text.toLocaleUpperCase('pt-BR') : c.text);
  const chosen = emphasisOf(c);
  if (!words.length) return null;
  const toggle = (i: number) => {
    const next = chosen.includes(i) ? chosen.filter((x) => x !== i) : [...chosen, i];
    run([{ op: 'updateClip', clipId: c.id, set: { emphasis: next.sort((a, b) => a - b) } }], 'Palavra destacada');
  };
  return (
    <div className="word-chips" data-testid="word-chips">
      {words.map((w, i) => (
        <button key={i} className={`chip-btn ${chosen.includes(i) ? 'on' : ''}`} onClick={() => toggle(i)} data-testid={`word-${i}`}>
          {w}
        </button>
      ))}
    </div>
  );
}

/** Os emojis prontos (modelo Emoji). */
export function EmojiChoices({ clip: c }: { clip: CaptionClip }) {
  return (
    <div className="emoji-row" data-testid="emoji-row">
      {EMOJI_CHOICES.map((e) => (
        <button key={e} className={`emoji-btn ${c.emoji === e ? 'on' : ''}`} onClick={() => run([{ op: 'updateClip', clipId: c.id, set: { emoji: e } }], 'Emoji da legenda')}>
          {e}
        </button>
      ))}
    </div>
  );
}
