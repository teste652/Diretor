// As etiquetas na linha do tempo: a faixa Etiquetas embaixo da régua (as de um pedaço do tempo), o selo nos clipes
// marcados e o menu de uma etiqueta (nome, cor, pedir algo nela, tocar, tirar).

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { TAG_COLORS, TAG_NAME_MAX, type TimelineTag } from '../core/model';
import { tagHex, tagLabel } from '../core/tags';
import { fmtTime, useSession } from './store';
import { findTag, playTag, removeTag, selectTag, tagMenu, tagToChat, updateTag, useTagMenu } from './tags';
import { Icon } from './ui';
import './timeline-tags.css';

/** Altura de uma linha da faixa Etiquetas (px); etiquetas que se sobrepõem descem para outra linha. */
export const TAG_ROW_H = 22;

/** Em que linha fica cada etiqueta de tempo (a primeira que estiver livre) e quantas linhas a faixa tem. */
export function tagRows(tags: TimelineTag[]): { rows: Map<string, number>; count: number } {
  const ends: number[] = [];
  const rows = new Map<string, number>();
  for (const t of [...tags].sort((a, b) => a.start! - b.start! || a.n - b.n)) {
    let r = ends.findIndex((e) => e <= t.start! + 1e-6);
    if (r < 0) r = ends.push(0) - 1;
    ends[r] = t.end!;
    rows.set(t.id, r);
  }
  return { rows, count: Math.max(1, ends.length) };
}

/** O pedaço que está sendo arrastado (mover, uma ponta ou uma etiqueta nova), para desenhar antes de soltar. */
export type TagLive = { tagId: string | null; start: number; end: number } | null;

const tagStyle = (t: Pick<TimelineTag, 'color'>) => ({ '--tag': tagHex(t.color) }) as CSSProperties;

export function TagStrip(props: {
  tags: TimelineTag[];
  pps: number;
  t0: number;
  t1: number;
  live: TagLive;
  selected: string | null;
  onTagDown: (tagId: string, edge: 'move' | 'start' | 'end', e: React.PointerEvent) => void;
  onStripDown: (e: React.PointerEvent) => void;
}) {
  const { pps } = props;
  const { rows, count } = tagRows(props.tags);
  const menu = (t: TimelineTag) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    selectTag(t.id);
    tagMenu.set({ tagId: t.id, x: e.clientX, y: e.clientY });
  };
  return (
    <div
      className="tag-strip"
      style={{ height: count * TAG_ROW_H + 4 }}
      onPointerDown={props.onStripDown}
      title="Arraste aqui para marcar outro pedaço com etiqueta."
      data-testid="tag-strip"
    >
      {props.tags.map((t) => {
        const live = props.live?.tagId === t.id ? props.live : null;
        const a = live?.start ?? t.start!;
        const b = live?.end ?? t.end!;
        if (b < props.t0 || a > props.t1) return null;
        const width = Math.max(14, (b - a) * pps);
        const name = tagLabel(t);
        return (
          <div
            key={t.id}
            className={`tag-pill${props.selected === t.id ? ' sel' : ''}${live ? ' dragging' : ''}`}
            style={{ ...tagStyle(t), left: a * pps, width, top: 2 + (rows.get(t.id) ?? 0) * TAG_ROW_H }}
            title={`${name} (${t.color}), ${fmtTime(a)} a ${fmtTime(b)}. Arraste para mover; as pontas mudam o pedaço. Botão direito: nome, cor e mais.`}
            onPointerDown={(e) => props.onTagDown(t.id, 'move', e)}
            onContextMenu={menu(t)}
            data-tag={t.id}
            data-testid="tag-pill"
          >
            <i className="tag-edge l" onPointerDown={(e) => (e.stopPropagation(), props.onTagDown(t.id, 'start', e))} />
            <span>{width < 64 ? t.n : t.name ? `${t.n} · ${t.name}` : name}</span>
            <i className="tag-edge r" onPointerDown={(e) => (e.stopPropagation(), props.onTagDown(t.id, 'end', e))} />
          </div>
        );
      })}
      {props.live && props.live.tagId === null && (
        <div className="tag-pill new" style={{ left: props.live.start * pps, width: Math.max(2, (props.live.end - props.live.start) * pps), top: 2 }} data-testid="tag-new" />
      )}
    </div>
  );
}

/** O selo da etiqueta num clipe marcado: um clique abre o menu dela. */
export function ClipTagChips({ tags }: { tags: TimelineTag[] }) {
  return (
    <>
      {tags.map((t) => (
        <i
          key={t.id}
          className="tag-chip"
          style={tagStyle(t)}
          title={`${tagLabel(t)} (${t.color}). Clique para o nome, a cor e mais.`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            tagMenu.set({ tagId: t.id, x: e.clientX, y: e.clientY });
          }}
          data-testid="clip-tag-chip"
        >
          {Icon.tag}
          {t.name ? `${t.n} · ${t.name}` : t.n}
        </i>
      ))}
    </>
  );
}

/** A linha da cor da etiqueta no alto do clipe marcado. */
export function ClipTagLine({ tags }: { tags: TimelineTag[] }) {
  if (!tags.length) return null;
  const colors = tags.map((t) => tagHex(t.color));
  const bg = colors.length === 1 ? colors[0] : `linear-gradient(90deg, ${colors.map((c, i) => `${c} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(', ')})`;
  return <i className="tag-line" style={{ background: bg }} />;
}

/** O menu de uma etiqueta: o nome (escrito na hora), a cor, pedir algo nela, tocar o pedaço e tirar. */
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
      <button
        onClick={() => {
          close();
          playTag(tag);
        }}
        data-testid="tag-play"
      >
        Tocar este pedaço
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
