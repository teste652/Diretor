// Os ajustes do Digitando (Efeitos de texto › Entrada): espera, o que já está escrito, velocidade, ritmo de gente, cursor,
// errar e corrigir e o som das teclas. A conta está em src/core/typing.ts.

import type { Clip } from '../core/model';
import { fxDuration, FX_EXTRAS, type TextFxPick, wordsOf } from '../core/textFx';
import { graphemes, KEY_SOUNDS, letterCount, type KeySoundKind, CURSOR_END, TYPING_LIMITS, TYPO_PAUSE, typingRate } from '../core/typing';
import { ColorField, NumberField, run, TextField, toHex } from './ui';

type TextClip = Extract<Clip, { kind: 'title' | 'caption' }>;

/** Um erro que alguém faria: duas letras vizinhas trocadas, do meio para o fim da palavra. */
export function slipOf(word: string): string {
  const ch = graphemes(word);
  for (let i = Math.max(1, Math.ceil(ch.length * 0.55)); i < ch.length; i++)
    if (ch[i] !== ch[i - 1]) return [...ch.slice(0, i - 1), ch[i], ch[i - 1], ...ch.slice(i + 1)].join('');
  return `${word}${ch.at(-1) ?? 'a'}`;
}

export function TypingFields({ clip: c, pick }: { clip: TextClip; pick: TextFxPick }) {
  const save = (patch: { [K in keyof TextFxPick]?: TextFxPick[K] | null }, label: string) => run([{ op: 'textEffect', clipId: c.id, ...patch, effect: 'typewriter' } as Parameters<typeof run>[0][number]], `Digitando: ${label}`);
  const chars = letterCount(c.text);
  const words = c.text.trim().split(/\s+/).filter(Boolean);
  const rate = Math.round(typingRate(pick, chars, c.text, fxDuration({ ...pick, wait: undefined }, chars, wordsOf(c.text), c.text)) * 10) / 10;
  const { typo, keySound, cursor } = pick;
  const num = (label: string, title: string, value: number, [min, max]: readonly [number, number], step: number, digits: number, unit: string, onCommit: (v: number) => void, id: string) => (
    <div className="field" title={title}>
      <label>{label}</label>
      <div className="unit-field">
        <NumberField value={value} min={min} max={max} step={step} digits={digits} onCommit={onCommit} testId={`typing-${id}`} />
        <span>{unit}</span>
      </div>
    </div>
  );
  const yes = (on: boolean, onClick: () => void, id: string) => (
    <button className={`btn small ${on ? 'on' : ''}`} aria-pressed={on} onClick={onClick} data-testid={`typing-${id}`}>
      {on ? 'Sim' : 'Não'}
    </button>
  );
  const setTypo = (patch: Partial<NonNullable<TextFxPick['typo']>>) => save({ typo: { ...typo!, ...patch } }, 'Errar e corrigir');
  // Sem escolher, erra a palavra mais comprida.
  const longest = words.reduce((a, w, i) => (graphemes(w).length > graphemes(words[a] ?? '').length ? i : a), 0);
  return (
    <div className="text-fx-curve" data-testid="typing-fields">
      {num('Esperar', 'Segundos com o cursor piscando antes da primeira tecla.', pick.wait ?? 0, [0, FX_EXTRAS.wait.max], 0.1, 2, 's', (v) => save({ wait: v }, 'Esperar'), 'wait')}
      {num('Já escrito', 'Quantas letras (sem contar os espaços) aparecem prontas desde o começo.', Math.min(chars, pick.typed ?? 0), [0, chars], 1, 0, 'letras', (v) => save({ typed: Math.round(v) }, 'Já escrito'), 'typed')}
      {num('Velocidade', 'Letras por segundo. Trocar a frase mantém a velocidade.', rate, TYPING_LIMITS.rate, 0.5, 1, 'letras/s', (v) => save({ rate: v }, 'Velocidade'), 'rate')}
      <div className="field" title="De gente: umas letras saem mais depressa que as outras, com uma respirada no espaço e na pontuação.">
        <label>Ritmo</label>
        <div className="row wrap">
          {(['even', 'human'] as const).map((r) => (
            <button key={r} className={`btn small ${(pick.rhythm ?? 'even') === r ? 'on' : ''}`} aria-pressed={(pick.rhythm ?? 'even') === r} onClick={() => save({ rhythm: r as 'human' }, 'Ritmo')} data-testid={`typing-rhythm-${r}`}>
              {r === 'even' ? 'Igual' : 'De gente'}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label>Cursor</label>
        <div className="row">
          {yes(cursor?.on !== false, () => save({ cursor: { on: (cursor?.on === false ? null : false) as false } }, 'Cursor'), 'cursor')}
          {cursor?.on !== false && <ColorField value={toHex(cursor?.color ?? c.style.color)} title="Cor do cursor" onCommit={(v) => save({ cursor: { color: v } }, 'Cor do cursor')} />}
        </div>
      </div>
      {cursor?.on !== false && (
        <>
          {num('Espessura do cursor', 'A grossura da barrinha.', Math.round((cursor?.width ?? Math.max(1.5, c.style.fontSize * 0.07)) * 10) / 10, TYPING_LIMITS.width, 0.5, 1, 'px', (v) => save({ cursor: { width: v } }, 'Espessura do cursor'), 'cursor-width')}
          {num('Pisca no fim', 'Quanto tempo o cursor continua piscando depois da última letra.', cursor?.end ?? CURSOR_END, TYPING_LIMITS.end, 0.1, 1, 's', (v) => save({ cursor: { end: v } }, 'Pisca no fim'), 'cursor-end')}
        </>
      )}
      <div className="field" title="Escreve uma palavra errada, apaga e escreve a certa.">
        <label>Errar e corrigir</label>
        {yes(!!typo, () => save({ typo: typo ? null : { word: longest + 1, text: slipOf(words[longest] ?? '') } }, 'Errar e corrigir'), 'typo')}
      </div>
      {typo && (
        <>
          <div className="field">
            <label>Erra em</label>
            <select className="input" value={Math.min(typo.word, words.length)} onChange={(e) => setTypo({ word: Number(e.target.value), text: slipOf(words[Number(e.target.value) - 1]) })} data-testid="typing-typo-word">
              {words.map((w, i) => (
                <option key={i} value={i + 1}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Sai escrito</label>
            <TextField value={typo.text} onCommit={(v) => v.trim() && setTypo({ text: v.trim() })} testId="typing-typo-text" />
          </div>
          {num('Pausa', 'Quanto tempo leva para perceber o erro, antes de apagar.', typo.pause ?? TYPO_PAUSE, TYPING_LIMITS.pause, 0.05, 2, 's', (v) => setTypo({ pause: v }), 'typo-pause')}
        </>
      )}
      <div className="field" title="Um toque para cada letra, no mesmo quadro em que ela aparece. O volume geral é o da faixa Sons.">
        <label>Som das teclas</label>
        <div className="row">
          {yes(!!keySound, () => save({ keySound: keySound ? null : { kind: 'celular' } }, 'Som das teclas'), 'sound')}
          {keySound && (
            <select className="input" value={keySound.kind} aria-label="Tipo de tecla" onChange={(e) => save({ keySound: { ...keySound, kind: e.target.value as KeySoundKind } }, 'Tipo de tecla')} data-testid="typing-sound-kind">
              {KEY_SOUNDS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {keySound && num('Volume das teclas', '0 dB é o volume normal.', keySound.volume ?? 0, TYPING_LIMITS.volume, 1, 0, 'dB', (v) => save({ keySound: { ...keySound, volume: v } }, 'Volume das teclas'), 'sound-volume')}
    </div>
  );
}
