// Fontes e modelos de texto: o seletor de fonte (cada nome escrito na própria fonte) e a galeria de modelos de
// legenda, com a prévia de cada um desenhada pelo mesmo renderFrame da prévia e da exportação (o karaokê anda de
// verdade). Um clique aplica (um passo de desfazer); "Em todas" leva o visual da legenda escolhida para todas.

import { createTileWatch } from './quietLoop';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type CaptionClip, type CaptionPreset, type Clip, captionStyleForPreset, createProject, type Project, type TextStyle, type TitleClip } from '../core/model';
import { CAPTION_TEMPLATES, captionWords, EMOJI_CHOICES, emphasisOf } from '../core/captions';
import { FONTS, fontDef, fontWeight, userFontList } from '../core/fonts';
import { renderFrame } from '../core/render';
import { addUserFonts, fontsVersion, onFontsLoaded } from './fonts';
import { graphemes } from '../core/typing';
import { colorRuns, letterColor, setLetters, setWords, textWords, type WordStyle } from '../core/words';
import { ColorField, run, showToast, toHex } from './ui';

/** Muda quando as fontes terminam de carregar (para a interface redesenhar os nomes e as prévias). */
function useFontsVersion(): number {
  return useSyncExternalStore(onFontsLoaded, fontsVersion);
}

/** Seletor de fonte: o nome de cada fonte escrito nela mesma. Abre embaixo do botão, no fluxo do painel. */
/** As famílias instaladas no computador (Local Font Access do Chromium), pedidas uma vez; null: indisponível. */
let systemFamilies: Promise<string[] | null> | null = null;
function loadSystemFamilies(): Promise<string[] | null> {
  const q = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
  if (!q) return Promise.resolve(null);
  systemFamilies ??= q()
    .then((list) => {
      const listed = new Set([...FONTS, ...userFontList()].map((f) => f.family.toLowerCase()));
      return [...new Set(list.map((f) => f.family))].filter((f) => !listed.has(f.toLowerCase())).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    })
    .catch(() => {
      systemFamilies = null;
      return null;
    });
  return systemFamilies;
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Seletor de fonte: o nome de cada fonte escrito nela mesma, com busca. Primeiro as do usuário (as que ele adicionou:
 * pasta Documentos/Diretor/Fontes), depois as embutidas (saem iguais em qualquer computador); embaixo, as fontes
 * instaladas no Windows. "+ Adicionar fonte" copia uma fonte baixada para a pasta e já põe no texto.
 */
export function FontPicker({ value, onPick }: { value: string; onPick: (family: string) => void }) {
  useFontsVersion();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [system, setSystem] = useState<string[] | null | 'loading'>(null);
  const cur = fontDef(value);
  const match = (name: string) => !query.trim() || fold(name).includes(fold(query.trim()));
  const pick = (family: string) => {
    setOpen(false);
    setQuery('');
    if ((cur?.family ?? value) !== family) onPick(family);
  };
  const user = userFontList().filter((f) => match(f.family));
  const builtIn = FONTS.filter((f) => match(f.family));
  const sys = Array.isArray(system) ? system.filter(match) : [];
  const add = async () => {
    const r = await addUserFonts();
    if (!r) return;
    if ('error' in r) return showToast(r.error, true);
    if (!r.families.length) {
      showToast(r.added.length ? 'Essa fonte já estava no Diretor.' : 'Não achei fonte nesse arquivo (use .ttf, .otf, .woff ou o .zip da fonte).', !r.added.length);
      return;
    }
    showToast(`Fonte adicionada: ${r.families.join(', ')}`);
    // Uma fonte nova: já vai para o texto escolhido.
    if (r.families.length === 1) pick(r.families[0]);
  };
  const item = (f: { family: string }) => (
    <button
      key={f.family}
      className={`font-item ${cur?.family === f.family ? 'on' : ''}`}
      style={{ fontFamily: `"${f.family}"`, fontWeight: fontWeight(f.family, 700) }}
      onClick={() => pick(f.family)}
      data-testid={`font-${f.family.replace(/\s+/g, '-')}`}
    >
      {f.family}
    </button>
  );
  return (
    <div className="font-picker">
      <button className={`font-btn ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} title="Fonte" data-testid="font-picker">
        <span style={{ fontFamily: cur ? `"${cur.family}"` : value }}>{cur?.family ?? value ?? 'Sistema'}</span>
        <span className="caret">▾</span>
      </button>
      {open && (
        <div className="font-list" data-testid="font-list">
          <input
            className="input font-search"
            placeholder="Buscar fonte…"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
              if (e.key === 'Enter') {
                const first = user[0]?.family ?? builtIn[0]?.family ?? sys[0];
                if (first) pick(first);
              }
            }}
            data-testid="font-search"
          />
          {user.length > 0 && <span className="hint font-group">Suas fontes</span>}
          {user.map(item)}
          {user.length > 0 && builtIn.length > 0 && <span className="hint font-group">Do Diretor</span>}
          {builtIn.map(item)}
          <div className="font-actions">
            <button
              className="btn ghost small font-action"
              title="Uma fonte baixada da internet (.ttf, .otf, .woff ou o .zip dela). Ela fica em Documentos\Diretor\Fontes e vale na prévia, no 3D e no vídeo exportado deste computador."
              onClick={() => void add()}
              data-testid="font-add"
            >
              + Adicionar fonte
            </button>
            {system === null && (
              <button
                className="btn ghost small font-action"
                title="As fontes instaladas no Windows. Elas saem certas no vídeo exportado deste computador; em outro computador, só se a fonte estiver instalada lá."
                onClick={() => {
                  setSystem('loading');
                  void loadSystemFamilies().then((list) => {
                    setSystem(list ?? []);
                    if (!list) showToast('Não consegui ler as fontes deste computador.', true);
                  });
                }}
                data-testid="font-system"
              >
                + Fontes do computador
              </button>
            )}
          </div>
          {system === 'loading' && <span className="hint font-more">Lendo as fontes…</span>}
          {Array.isArray(system) && sys.length > 0 && <span className="hint font-group">Do computador</span>}
          {sys.slice(0, 300).map((family) => (
            <button key={family} className={`font-item ${value === family ? 'on' : ''}`} style={{ fontFamily: `"${family}"` }} onClick={() => pick(family)}>
              {family}
            </button>
          ))}
          {!user.length && !builtIn.length && !sys.length && <span className="hint font-more">Nenhuma fonte com esse nome.</span>}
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
    const watch = createTileWatch();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      // 20 quadros por segundo bastam para a prévia (o painel fica leve).
      if (now - last < 50) return;
      last = now;
      const t = ((now - t0) / 1000) % TILE_DUR;
      for (const [id, cv] of canvases.current) {
        // Só os quadrinhos à vista, com ninguém mexendo e a prévia parada (quietLoop.ts).
        if (!watch.ready(cv)) continue;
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
    return () => {
      cancelAnimationFrame(raf);
      watch.dispose();
    };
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

/** As palavras do título: escolher uma (ou mais) e dar a ela uma cor e um peso só dela. */
export function WordStyles({ clip: c }: { clip: TitleClip }) {
  const words = textWords(c.style.caps ? c.text.toLocaleUpperCase('pt-BR') : c.text);
  const [picked, setPicked] = useState<number[]>([]);
  // As letras escolhidas valem para uma palavra só: trocar de palavra solta as letras.
  const [chars, setChars] = useState<number[]>([]);
  const at = picked.filter((i) => i < words.length);
  const cur = c.words?.find((w) => w.i === at[0]);
  const letters = at.length === 1 ? graphemes(words[at[0]]) : [];
  const some = chars.filter((k) => k < letters.length);
  const em = c.emphasis ?? [];
  const marked = at.length > 0 && at.every((i) => em.includes(i));
  if (!words.length || (words.length < 2 && graphemes(words[0]).length < 2)) return null;
  const pick = (next: number[]) => {
    setPicked(next);
    setChars([]);
  };
  const put = (next: WordStyle[], label: string, more: Record<string, unknown> = {}) => run([{ op: 'updateClip', clipId: c.id, set: { words: next.length ? next : null, ...more } }], label);
  const save = (patch: { color?: string; weight?: number }, label: string) => put(setWords(c.words, at, patch), label);
  const paint = (color: string) => (some.length ? put(setLetters(c.words, at[0], some, color), some.length > 1 ? 'Cor das letras' : 'Cor da letra') : save({ color }, 'Cor da palavra'));
  // Destaque: a palavra usa a Cor de destaque do título (a que se anima), no lugar da cor só dela.
  const mark = () => {
    const next = marked ? em.filter((i) => !at.includes(i)) : [...new Set([...em, ...at])].sort((a, b) => a - b);
    const own = marked ? (c.words ?? []) : setWords(c.words, at, { color: undefined });
    put(own, marked ? 'Tirar o destaque' : 'Palavra em destaque', { emphasis: next, ...(!marked && !c.style.accent ? { style: { accent: '#ffd400' } } : {}) });
  };
  const reset = () =>
    some.length
      ? put(setLetters(c.words, at[0], some, null), 'Letra igual à palavra')
      : put((c.words ?? []).filter((w) => !at.includes(w.i)), 'Palavra igual às outras', em.some((i) => at.includes(i)) ? { emphasis: em.filter((i) => !at.includes(i)) } : {});
  const touched = some.length ? some.some((k) => cur?.letters?.some((l) => k >= l.from && k <= l.to)) : at.some((i) => em.includes(i) || c.words?.some((w) => w.i === i));
  const base = marked ? c.style.accent || '#ffd400' : c.style.color;
  return (
    <>
      <div className="field">
        <label title="Clique numa palavra (ou em várias) para dar a ela uma cor e um peso só dela. Com uma palavra escolhida, dá para pintar só algumas letras.">Palavras</label>
        <div className="word-chips" data-testid="title-words">
          {words.map((w, i) => {
            const own = c.words?.find((x) => x.i === i);
            const color = own?.color ?? (em.includes(i) ? c.style.accent || '#ffd400' : undefined);
            return (
              <button
                key={i}
                className={`chip-btn ${at.includes(i) ? 'on' : ''}`}
                style={own || color ? { color, fontWeight: own?.weight } : undefined}
                onClick={() => pick(at.includes(i) ? at.filter((x) => x !== i) : [...at, i])}
                data-testid={`title-word-${i}`}
              >
                {colorRuns(w, own).map((r, n) => (r.color && r.color !== own?.color ? <span key={n} style={{ color: r.color }}>{r.text}</span> : r.text))}
              </button>
            );
          })}
        </div>
      </div>
      {letters.length > 1 && (
        <div className="field">
          <label title="Escolha as letras (ou a vírgula, os parênteses) que vão ter outra cor. Sem nenhuma, a cor é da palavra inteira.">Só estas letras</label>
          <div className="word-chips letter-chips" data-testid="title-letters">
            {letters.map((ch, k) => (
              <button
                key={k}
                className={`chip-btn ${some.includes(k) ? 'on' : ''}`}
                style={letterColor(cur, k) ? { color: letterColor(cur, k) } : undefined}
                aria-pressed={some.includes(k)}
                onClick={() => setChars(some.includes(k) ? some.filter((x) => x !== k) : [...some, k])}
                data-testid={`title-letter-${k}`}
              >
                {ch}
              </button>
            ))}
          </div>
        </div>
      )}
      {at.length > 0 && (
        <div className="field">
          <label>{some.length ? (some.length === 1 ? 'Esta letra' : 'Estas letras') : at.length === 1 ? 'Esta palavra' : 'Estas palavras'}</label>
          <div className="row wrap" data-testid="title-word-style">
            <ColorField value={toHex((some.length ? letterColor(cur, some[0]) : cur?.color) ?? base)} title={some.length ? 'Cor das letras' : 'Cor da palavra'} onCommit={paint} />
            {!some.length && (
              <>
                <select className="input" title="Peso da palavra" value={fontWeight(c.style.fontFamily, cur?.weight ?? c.style.fontWeight)} onChange={(e) => save({ weight: Number(e.target.value) }, 'Peso da palavra')} data-testid="title-word-weight">
                  {weightsFor(c.style.fontFamily).map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
                <button className={`btn small ${marked ? 'on' : ''}`} aria-pressed={marked} title="Usa a Cor de destaque do título, que pode mudar com o tempo (◆)" onClick={mark} data-testid="title-word-accent">
                  Destaque
                </button>
              </>
            )}
            <button className="btn small icon" disabled={!touched} title={some.length ? 'As letras voltam à cor da palavra' : 'A palavra volta a ser igual ao resto do texto'} aria-label="Voltar ao normal" onClick={reset} data-testid="title-word-reset">
              ↺
            </button>
          </div>
        </div>
      )}
    </>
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
