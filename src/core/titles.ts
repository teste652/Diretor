// Modelos de título prontos (chamada grande, nome e cargo, contador, etiqueta, inscreva-se e faixa). Cada modelo vira
// camadas comuns e editáveis: títulos, uma forma, a máscara e os pontos de animação (as animações prontas de sempre).
// A operação `addTemplate` (src/core/operations.ts) monta as operações daqui e as aplica num passo só; o Claude usa a
// mesma operação, em rascunho. Os tamanhos acompanham o vídeo (textScale: o lado menor ÷ 720) e as posições são em
// pixels do projeto a partir do centro, como nos outros títulos.

import type { NewClipSpec, Op } from './operations';
import { type Project, type TextStyle, newId, STROKE_MAX, textScale } from './model';

export type TitleTemplateId = 'chamada' | 'nomeCargo' | 'contador' | 'etiqueta' | 'inscrevase' | 'faixa';

export interface TitleTemplateDef {
  id: TitleTemplateId;
  label: string;
  /** O que ele é, numa frase (dica ao parar o mouse). */
  hint: string;
  /** Textos de exemplo (o segundo: o cargo, ou a palavra embaixo do número). */
  text: string;
  text2?: string;
  /** A cor do modelo (a caixa do nome, a etiqueta, a faixa...). */
  accent: string;
  duration: number;
  /** Tem o número que sobe (from → to). */
  counter?: boolean;
}

export const TITLE_TEMPLATES: TitleTemplateDef[] = [
  { id: 'chamada', label: 'Chamada', hint: 'Título grande no meio, que salta e some.', text: 'ATENÇÃO!', accent: '#ffd400', duration: 3 },
  { id: 'nomeCargo', label: 'Nome e cargo', hint: 'Nome e cargo no canto de baixo, abrindo da esquerda.', text: 'Seu Nome', text2: 'Seu cargo', accent: '#1f6feb', duration: 4 },
  { id: 'contador', label: 'Contador', hint: 'Um número que sobe até o valor (o # do texto vira o número).', text: '+#', text2: 'inscritos', accent: '#ffd400', duration: 3.5, counter: true },
  { id: 'etiqueta', label: 'Etiqueta', hint: 'Etiqueta pequena no canto de cima.', text: 'NOVO', accent: '#ff3b5c', duration: 3 },
  { id: 'inscrevase', label: 'Inscreva-se', hint: 'Botão vermelho que salta e dá uma batida.', text: 'INSCREVA-SE', accent: '#ff0033', duration: 3 },
  { id: 'faixa', label: 'Faixa', hint: 'Faixa de ponta a ponta com o texto, abrindo da esquerda.', text: 'FIQUE ATÉ O FIM', accent: '#e11d48', duration: 4 },
];
export const TITLE_TEMPLATE_IDS = TITLE_TEMPLATES.map((t) => t.id);
export const titleTemplate = (id: string): TitleTemplateDef | undefined => TITLE_TEMPLATES.find((t) => t.id === id);

/** Duração mínima e máxima de um modelo (a entrada e a saída precisam caber). */
export const TEMPLATE_MIN_DURATION = 1.5;
export const TEMPLATE_MAX_DURATION = 600;
/** Quanto tempo o número leva para subir. */
export const COUNT_RISE = 1.5;

/** Os campos da operação addTemplate (ver operations.ts). Um `type` (não interface), para caber no tipo Op. */
export type AddTemplateSpec = {
  template: TitleTemplateId;
  /** Onde começa (segundos da linha do tempo; sem: 0). */
  at?: number;
  /** Id da camada principal; as outras ganham `${id}_2` (o segundo texto) e `${id}_bar` (a faixa). */
  id?: string;
  text?: string;
  /** O cargo (nome e cargo) ou a palavra embaixo do número (contador); "" tira a segunda camada. */
  text2?: string;
  /** Contador: de onde o número sai, até onde ele vai e as casas depois da vírgula. */
  from?: number;
  to?: number;
  decimals?: number;
  /** A cor do modelo. */
  accent?: string;
  duration?: number;
};

/** Os ids das camadas de um modelo com a camada principal `id`. */
export const templateIds = (id: string) => ({ main: id, second: `${id}_2`, bar: `${id}_bar` });

const r1 = (v: number) => Math.round(v * 10) / 10;
/** Posições com uma casa: as caixas do nome e do cargo começam no mesmo x, sem o arredondamento separar as duas. */
const px = (v: number) => Math.round(v * 10) / 10 || 0;

/**
 * As operações de um modelo (addClip, setProperty, setMask, setKeyframe e animate), na ordem: a camada principal
 * primeiro. Quem chama (a operação addTemplate) confere os campos antes e aplica tudo num passo só.
 */
export function templateOps(p: Project, s: AddTemplateSpec): Op[] {
  const def = titleTemplate(s.template)!;
  const ids = templateIds(s.id ?? newId('ttl'));
  const { width: W, height: H } = p.settings;
  const k = textScale(p);
  const fs = (n: number) => Math.min(400, Math.max(6, r1(n * k)));
  const at = s.at ?? 0;
  const dur = s.duration ?? def.duration;
  const accent = s.accent ?? def.accent;
  const text = s.text ?? def.text;
  const text2 = s.text2 ?? def.text2 ?? '';
  const ops: Op[] = [];
  const base: TextStyle = { fontFamily: 'Montserrat', fontSize: fs(36), fontWeight: 800, color: '#ffffff', background: '', align: 'center', shadow: false };
  /** Um título do modelo no lugar (x, y) do centro do quadro, com o resto do clipe (contador, âncora). */
  const title = (id: string, t: string, style: TextStyle, x: number, y: number, extra: Partial<NewClipSpec> = {}) => {
    ops.push({ op: 'addClip', clip: { kind: 'title', id, name: def.label, text: t, start: at, duration: dur, style, ...extra } });
    if (px(x)) ops.push({ op: 'setProperty', clipId: id, prop: 'x', value: px(x) });
    if (px(y)) ops.push({ op: 'setProperty', clipId: id, prop: 'y', value: px(y) });
  };
  const anim = (clipId: string, preset: Extract<Op, { op: 'animate' }>['preset'], start?: number, duration?: number) =>
    ops.push({ op: 'animate', clipId, preset, ...(start !== undefined ? { start } : {}), ...(duration !== undefined ? { duration } : {}) });
  /** Uma máscara do tamanho da caixa do texto (um pouco maior, para não cortar a borda), para abrir da esquerda. */
  const plateMask = (clipId: string) => ops.push({ op: 'setMask', clipId, shape: 'rect', set: { maskW: 104, maskH: 112 } });
  /** Caixa atrás do texto: a altura dela (o texto de uma linha mais a folga de cima e de baixo) e a folga do lado. */
  const plateH = (size: number) => size * 1.6;
  const padX = (size: number) => size * 0.45;

  switch (def.id) {
    case 'chamada': {
      title(ids.main, text, { ...base, fontFamily: 'Anton', fontSize: fs(120), fontWeight: 400, color: accent, shadow: true, stroke: '#000000', strokeWidth: Math.min(STROKE_MAX, r1(6 * k)), caps: true }, 0, 0);
      anim(ids.main, 'springIn');
      anim(ids.main, 'popOut', undefined, 0.5);
      break;
    }
    case 'nomeCargo': {
      // Canto de baixo à esquerda: as duas caixas alinhadas pela esquerda (a âncora deixa o texto crescer para a direita).
      const left = -W / 2 + Math.min(W, H) * 0.09;
      const bottom = H * 0.3;
      const nameFs = fs(44);
      const roleFs = fs(28);
      const roleY = text2 ? bottom - plateH(roleFs) / 2 : 0;
      const nameY = text2 ? roleY - plateH(roleFs) / 2 - plateH(nameFs) / 2 : bottom - plateH(nameFs) / 2;
      title(ids.main, text, { ...base, fontSize: nameFs, background: accent }, left + padX(nameFs), nameY, { anchor: 'left' });
      plateMask(ids.main);
      anim(ids.main, 'maskRevealRight', 0, 0.5);
      anim(ids.main, 'fadeOut', undefined, 0.4);
      if (text2) {
        title(ids.second, text2, { ...base, fontFamily: 'Inter', fontSize: roleFs, fontWeight: 600, background: 'rgba(12,14,18,0.82)' }, left + padX(roleFs), roleY, { anchor: 'left' });
        plateMask(ids.second);
        anim(ids.second, 'maskRevealRight', 0.2, 0.5);
        anim(ids.second, 'fadeOut', undefined, 0.4);
      }
      break;
    }
    case 'contador': {
      const numFs = fs(130);
      const numY = text2 ? -28 * k : 0;
      title(ids.main, text, { ...base, fontFamily: 'Anton', fontSize: numFs, fontWeight: 400, shadow: true }, 0, numY, { counter: { decimals: s.decimals ?? 0 } });
      const from = s.from ?? 0;
      const to = s.to ?? 10000;
      // O número sai de `from` logo depois de aparecer e chega em `to` desacelerando (sem pontos: fica em `to`).
      const t0 = Math.min(0.1, dur / 10);
      const t1 = Math.round(Math.max(t0 + 0.2, Math.min(t0 + COUNT_RISE, dur - 0.5)) * 1000) / 1000;
      ops.push({ op: 'setProperty', clipId: ids.main, prop: 'count', value: to });
      ops.push({ op: 'setKeyframe', clipId: ids.main, prop: 'count', t: t0, v: from, ease: 'easeOut', group: 'contador' });
      ops.push({ op: 'setKeyframe', clipId: ids.main, prop: 'count', t: t1, v: to, ease: 'linear', group: 'contador' });
      anim(ids.main, 'popIn', 0, 0.4);
      anim(ids.main, 'fadeOut', undefined, 0.4);
      if (text2) {
        const labFs = fs(28);
        title(ids.second, text2, { ...base, fontSize: labFs, color: '#111111', background: accent, caps: true }, 0, numY + (numFs * 1.2) / 2 + 6 * k + plateH(labFs) / 2);
        anim(ids.second, 'slideUpIn', 0.25, 0.5);
        anim(ids.second, 'fadeOut', undefined, 0.4);
      }
      break;
    }
    case 'etiqueta': {
      // Canto de cima à esquerda, com a âncora na borda esquerda (o texto cresce para a direita).
      const tagFs = fs(30);
      const m = Math.min(W, H) * 0.07;
      title(ids.main, text, { ...base, fontSize: tagFs, background: accent, caps: true }, -W / 2 + m + padX(tagFs), -H / 2 + m + plateH(tagFs) / 2, { anchor: 'left' });
      anim(ids.main, 'popIn', 0, 0.5);
      anim(ids.main, 'popOut', undefined, 0.4);
      break;
    }
    case 'inscrevase': {
      title(ids.main, text, { ...base, fontSize: fs(34), background: accent, caps: true }, 0, H * 0.3);
      anim(ids.main, 'springIn');
      anim(ids.main, 'punch', Math.min(1.1, dur / 2));
      anim(ids.main, 'popOut', undefined, 0.4);
      break;
    }
    case 'faixa': {
      // A faixa (uma forma de ponta a ponta) abre da esquerda pela máscara; o texto entra logo depois, por cima.
      const y = H * 0.28;
      const bandH = px(Math.max(8, 84 * k));
      title(ids.main, text, { ...base, fontSize: fs(36), caps: true }, 0, y);
      anim(ids.main, 'slideRightIn', 0.3, 0.5);
      anim(ids.main, 'fadeOut', undefined, 0.4);
      ops.push({ op: 'addClip', clip: { kind: 'shape', id: ids.bar, name: def.label, start: at, duration: dur, shape: { type: 'rect', width: W + 40, height: bandH, radius: 0, color: accent } } });
      ops.push({ op: 'setProperty', clipId: ids.bar, prop: 'y', value: px(y) });
      ops.push({ op: 'setMask', clipId: ids.bar, shape: 'rect', set: { maskW: 100, maskH: 100 } });
      anim(ids.bar, 'maskRevealRight', 0, 0.6);
      anim(ids.bar, 'maskWipeRight', undefined, 0.5);
      break;
    }
  }
  return ops;
}
