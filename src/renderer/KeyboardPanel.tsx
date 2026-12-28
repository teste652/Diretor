// Teclado de celular (Adicionar › Formas › Peças de aplicativo): o texto que ele acompanha, o estilo, o tema e as cores,
// como a tecla aperta, a barra de sugestões e a subida. A conta e o desenho estão em src/core/keyboard.ts.

import { useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_BAR, KEY_PRESSES, KEYBOARD_HOLD, KEYBOARD_LOOKS, KEYBOARD_SLIDE, KEYBOARD_THEMES, keyboardColors, keyboardHeight, type KeyboardSpec } from '../core/keyboard';
import type { ShapeClip, TitleClip } from '../core/model';
import type { Op, ShapeChanges } from '../core/operations';
import { layerPick } from './layerPick';
import { session } from './store';
import { ColorField, NumberField, run, TextField, toHex } from './ui';

export function KeyboardSection({ clip: c }: { clip: ShapeClip }) {
  const k = c.shape.keyboard!;
  const picking = useSyncExternalStore(layerPick.subscribe, layerPick.get)?.id === c.id;
  useEffect(() => () => layerPick.cancel(), []);
  const titles = session.view.clips.filter((x): x is TitleClip => x.kind === 'title');
  const save = (patch: { [K in keyof KeyboardSpec]?: KeyboardSpec[K] | null }, label: string, shape: ShapeChanges = {}, more: Op[] = []) =>
    run([{ op: 'updateClip', clipId: c.id, set: { shape: { ...shape, keyboard: patch } } }, ...more], `Teclado: ${label}`);
  const link = (id: string) => {
    const to = titles.find((x) => x.id === id);
    // Um texto que ainda não é digitado passa a ser: sem isso o teclado não teria o que apertar.
    save({ from: id || null }, 'Ligado a', {}, to && to.textFx?.in?.effect !== 'typewriter' ? [{ op: 'textEffect', clipId: id, effect: 'typewriter' }] : []);
  };
  const colors = keyboardColors(k);
  const height = (look: KeyboardSpec['look'], bar: boolean) => {
    // Só acerta a altura de quem está na altura de sempre: quem foi esticado fica como está.
    const now = keyboardHeight(c.shape.width, k.look, !!k.bar);
    return Math.abs(c.shape.height - now) <= 2 ? { height: keyboardHeight(c.shape.width, look, bar) } : {};
  };
  const pick = <T extends string>(label: string, list: { id: T; label: string }[], value: T, onPick: (v: T) => void, id: string) => (
    <div className="field">
      <label>{label}</label>
      <div className="row wrap">
        {list.map((x) => (
          <button key={x.id} className={`btn small ${value === x.id ? 'on' : ''}`} aria-pressed={value === x.id} onClick={() => onPick(x.id)} data-testid={`keyboard-${id}-${x.id}`}>
            {x.label}
          </button>
        ))}
      </div>
    </div>
  );
  const num = (label: string, title: string, value: number, [min, max]: readonly [number, number], step: number, onCommit: (v: number) => void, id: string) => (
    <div className="field" title={title}>
      <label>{label}</label>
      <div className="unit-field">
        <NumberField value={value} min={min} max={max} step={step} digits={2} onCommit={onCommit} testId={`keyboard-${id}`} />
        <span>s</span>
      </div>
    </div>
  );
  const color = (label: string, key: keyof typeof colors) => (
    <div className="field">
      <label>{label}</label>
      <ColorField value={toHex(colors[key])} title={label} onCommit={(v) => save({ colors: { [key]: v } }, label)} />
    </div>
  );
  return (
    <div className="section" data-testid="keyboard-section">
      <h4 title="As teclas apertam sozinhas enquanto o texto ligado é digitado. Trocar a frase troca as teclas.">Teclado de celular</h4>
      <div className="field">
        <label>Ligado a</label>
        <div className="row">
          <select className="input" value={k.from ?? ''} onChange={(e) => link(e.target.value)} data-testid="keyboard-from">
            <option value="">Nenhum texto</option>
            {titles.map((x) => (
              <option key={x.id} value={x.id}>
                {x.text.replace(/\s+/g, ' ').trim().slice(0, 40) || x.name || 'Texto'}
              </option>
            ))}
          </select>
          <button className={`btn small ${picking ? 'on' : ''}`} title="Clique no texto na prévia ou na linha do tempo" disabled={!titles.length} onClick={() => (picking ? layerPick.cancel() : layerPick.start({ id: c.id, allowed: new Set(titles.map((x) => x.id)), onPick: link }))} data-testid="keyboard-pick">
            Clicar
          </button>
        </div>
      </div>
      {pick('Estilo', KEYBOARD_LOOKS, k.look, (look) => save({ look, colors: null }, 'Estilo', height(look, !!k.bar)), 'look')}
      {pick('Tema', KEYBOARD_THEMES, k.theme, (theme) => save({ theme, colors: null }, 'Tema'), 'theme')}
      {color('Teclas', 'key')}
      {color('Teclas dos cantos', 'special')}
      {color('Letras', 'letter')}
      {color('Tecla apertada', 'pressed')}
      {pick('Ao apertar', KEY_PRESSES, k.press, (press) => save({ press }, 'Ao apertar'), 'press')}
      {num('Tempo apertada', 'Quanto tempo cada tecla fica apertada.', k.hold, KEYBOARD_HOLD, 0.01, (hold) => save({ hold }, 'Tempo apertada'), 'hold')}
      {num('Sobe e desce em', 'O teclado entra subindo e sai descendo. 0: ele já está no lugar.', k.slide, KEYBOARD_SLIDE, 0.05, (slide) => save({ slide }, 'Sobe e desce'), 'slide')}
      <div className="field">
        <label>Sugestões</label>
        <button className={`btn small ${k.bar ? 'on' : ''}`} aria-pressed={!!k.bar} onClick={() => save({ bar: k.bar ? null : [...DEFAULT_BAR] }, 'Sugestões', height(k.look, !k.bar))} data-testid="keyboard-bar">
          {k.bar ? 'Sim' : 'Não'}
        </button>
      </div>
      {k.bar?.map((w, i) => (
        <div className="field" key={i}>
          <label>{`Palavra ${i + 1}`}</label>
          <TextField value={w} onCommit={(v) => save({ bar: k.bar!.map((x, j) => (j === i ? v.trim().slice(0, 20) : x)) }, 'Sugestões')} testId={`keyboard-bar-${i}`} />
        </div>
      ))}
    </div>
  );
}
