// As etiquetas na linha do tempo: a setinha na régua (as da linha do tempo inteira), a setinha no alto do clipe (as
// presas num clipe) e o menu de uma etiqueta (nome, cor, pedir algo nela, tirar).

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { TAG_COLORS, TAG_NAME_MAX, type TimelineTag } from '../core/model';
import { tagHex, tagLabel } from '../core/tags';
import { fmtTime, useSession } from './store';
import { findTag, removeTag, selectTag, tagMenu, tagToChat, updateTag, useTagMenu } from './tags';
import { Icon } from './ui';
import './timeline-tags.css';

/** A etiqueta sendo arrastada e o quadro em que ela está agora (`at` como na etiqueta: na régua ou dentro do clipe). */
export type TagLive = { tagId: string; at: number } | null;

const tagStyle = (t: Pick<TimelineTag, 'color'>) => ({ '--tag': tagHex(t.color) }) as CSSProperties;

const openMenu = (t: TimelineTag) => (e: React.MouseEvent) => {
  e.preventDefault();
  e.stopPropagation();
  selectTag(t.id);
  tagMenu.set({ tagId: t.id, x: e.clientX, y: e.clientY });
};

/** A setinha: a ponta de baixo fica bem no quadro (`x`), com o número da etiqueta dentro. */
function TagPin(props: {
  tag: TimelineTag;
  x: number;
  time: number;
  where: 'ruler' | 'clip';
  selected: boolean;
  dragging: boolean;
  onDown: (tagId: string, e: React.PointerEvent) => void;
}) {
  const t = props.tag;
  return (
    <div
      className={`tag-pin on-${props.where}${props.where === 'clip' && props.x < 9 ? ' at-edge' : ''}${props.selected ? ' sel' : ''}${props.dragging ? ' dragging' : ''}`}
      style={{ ...tagStyle(t), left: props.where === 'clip' ? Math.max(0, props.x) : props.x }}
      title={`${tagLabel(t)} (${t.color}) em ${fmtTime(props.time)}${props.where === 'clip' ? ', presa neste clipe' : ''}. Clique: vai até ela. Arraste para mudar o quadro. Botão direito: nome, cor e mais.`}
      onPointerDown={(e) => props.onDown(t.id, e)}
      onContextMenu={openMenu(t)}
      data-tag={t.id}
      data-testid={props.where === 'ruler' ? 'tag-pin' : 'clip-tag-pin'}
    >
      <svg viewBox="0 0 20 24" aria-hidden="true">
        <path d="M4 1h12a3 3 0 0 1 3 3v10.2a3 3 0 0 1-1.1 2.3L10 23l-7.9-6.5A3 3 0 0 1 1 14.2V4a3 3 0 0 1 3-3z" />
      </svg>
      <span>{t.n}</span>
    </div>
  );
}

/** As etiquetas da régua (a linha do tempo inteira). */
export function RulerTagPins(props: {
  tags: TimelineTag[];
  pps: number;
  t0: number;
  t1: number;
  live: TagLive;
  selected: string | null;
  onTagDown: (tagId: string, e: React.PointerEvent) => void;
}) {
  return (
    <>
      {props.tags.map((t) => {
        const at = props.live?.tagId === t.id ? props.live.at : t.at;
        if (at < props.t0 - 1 || at > props.t1 + 1) return null;
        return (
          <TagPin key={t.id} tag={t} x={at * props.pps} time={at} where="ruler" selected={props.selected === t.id} dragging={props.live?.tagId === t.id} onDown={props.onTagDown} />
        );
      })}
    </>
  );
}

/** A borda do bloco do clipe (px): o que fica dentro dele começa depois dela. */
const CLIP_BORDER = 1.5;

/** As etiquetas presas num clipe, no alto dele (`inset`: quanto o bloco do clipe começa depois do começo dele, em px). */
export function ClipTagPins(props: {
  tags: TimelineTag[];
  start: number;
  pps: number;
  inset: number;
  live: TagLive;
  selected: string | null;
  onTagDown: (tagId: string, e: React.PointerEvent) => void;
}) {
  return (
    <>
      {props.tags.map((t) => {
        const at = props.live?.tagId === t.id ? props.live.at : t.at;
        return (
          <TagPin
            key={t.id}
            tag={t}
            x={at * props.pps - props.inset - CLIP_BORDER}
            time={props.start + at}
            where="clip"
            selected={props.selected === t.id}
            dragging={props.live?.tagId === t.id}
            onDown={props.onTagDown}
          />
        );
      })}
    </>
  );
}

/** O menu de uma etiqueta: o nome (escrito na hora), a cor, pedir algo nela e tirar. */
export function TagMenu() {
  useSession();
  const m = useTagMenu();
  const tag = m ? findTag(m.tagId) : undefined;
  const ref = useRef<HTMLDivElement>(null);
  const [name, setName] = useState('');
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useEffect(() => setName(tag?.name ?? ''), [tag?.id, tag?.name]);
  // O nome escrito é gravado ao fechar o menu de qualquer jeito (Enter, clique fora, outro botão).
  const typed = useRef<{ id: string; name: string } | null>(null);
  const saveName = () => {
    const t = typed.current;
    typed.current = null;
    const cur = t && findTag(t.id);
    if (!t || !cur) return;
    const next = t.name.trim().slice(0, TAG_NAME_MAX);
    if (next !== (cur.name ?? '')) updateTag(cur.id, { name: next });
  };
  // Fica inteiro dentro da janela.
  useLayoutEffect(() => {
    if (!m) return;
    const r = ref.current?.getBoundingClientRect();
    const w = r?.width ?? 240;
    const h = r?.height ?? 260;
    setPos({ x: Math.max(6, Math.min(m.x, window.innerWidth - w - 6)), y: Math.max(6, Math.min(m.y, window.innerHeight - h - 6)) });
  }, [m]);
  useEffect(() => {
    if (!m) return;
    const close = () => {
      saveName();
      tagMenu.set(null);
    };
    // Esc fecha sem gravar o nome que estava sendo escrito.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      typed.current = null;
      tagMenu.set(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [m]);
  if (!m || !tag) return null;
  const close = () => {
    saveName();
    tagMenu.set(null);
  };
  return (
    <div ref={ref} className="ctx-menu tag-menu" style={{ left: pos.x, top: pos.y }} onPointerDown={(e) => e.stopPropagation()} data-testid="tag-menu">
      <label className="tag-menu-name" style={tagStyle(tag)}>
        <i>{Icon.tag}</i>
        <input
          className="input"
          value={name}
          maxLength={TAG_NAME_MAX}
          placeholder={`Etiqueta ${tag.n}`}
          aria-label="Nome da etiqueta"
          onChange={(e) => {
            setName(e.target.value);
            typed.current = { id: tag.id, name: e.target.value };
          }}
          onBlur={saveName}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') close();
          }}
          data-testid="tag-name"
        />
      </label>
      <div className="tag-colors" role="radiogroup" aria-label="Cor da etiqueta">
        {TAG_COLORS.map((c) => (
          <button
            key={c.id}
            role="radio"
            aria-checked={c.id === tag.color}
            className={c.id === tag.color ? 'on' : ''}
            style={{ background: c.hex }}
            title={c.id}
            onClick={() => c.id !== tag.color && updateTag(tag.id, { color: c.id })}
            data-testid={`tag-color-${c.id}`}
          />
        ))}
      </div>
      <hr />
      <button
        onClick={() => {
          close();
          tagToChat(findTag(tag.id) ?? tag);
        }}
        data-testid="tag-to-chat"
      >
        Pedir algo nesta etiqueta
      </button>
      <hr />
      <button
        onClick={() => {
          typed.current = null;
          tagMenu.set(null);
          removeTag(tag.id);
        }}
        data-testid="tag-remove"
      >
        Tirar a etiqueta
      </button>
    </div>
  );
}
