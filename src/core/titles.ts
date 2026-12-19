// Modelos de título prontos (chamada grande, nome e cargo, contador, etiqueta, inscreva-se e faixa). Cada modelo vira
// camadas comuns e editáveis: títulos, uma forma, a máscara e os pontos de animação (as animações prontas de sempre).
// A operação `addTemplate` (src/core/operations.ts) monta as operações daqui e as aplica num passo só; o Claude usa a
// mesma operação, em rascunho. Os tamanhos acompanham o vídeo (textScale: o lado menor ÷ 720) e as posições são em
// pixels do projeto a partir do centro, como nos outros títulos.

import type { NewClipSpec, Op } from './operations';
import { userFontList } from './fonts';
import { type Project, type TextStyle, newId, STROKE_MAX, textScale } from './model';

export type TitleTemplateId = 'chamada' | 'nomeCargo' | 'contador' | 'etiqueta' | 'inscrevase' | 'faixa' | 'palavras' | 'letreiro' | 'logoGta';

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
  { id: 'palavras', label: 'Palavra por palavra', hint: 'Tipografia cinética: uma palavra de cada vez, grande, no ritmo (cortes secos com batida).', text: 'ISSO VAI MUDAR TUDO', accent: '#ffd400', duration: 2.4 },
  { id: 'letreiro', label: 'Letreiro', hint: 'Fileiras de texto correndo em sentidos opostos, sem parar (vertical: colunas nas laterais).', text: 'EDITA • ANIMA • POSTA', text2: 'CRIA • CORTA • BRILHA', accent: '#ffffff', duration: 4 },
  { id: 'logoGta', label: 'Logo GTA VI', hint: 'Letras grandes com degradê roxo, rosa e laranja e contorno duplo, subindo em curva letra por letra.', text: 'VI', accent: '#5b63ee', duration: 3 },
];

/** Logo GTA VI: as cores de baixo do degradê (a de cima é a cor do modelo), a mistura e os dois contornos. */
export const GTA_LOGO = { colors: ['#d43fd0', '#f0608e', '#ffad5e'], soft: 82, inner: '#ffb347', outer: '#2a0a3c' };

/** A fonte do logo: a Pricedown, quando o usuário tem ela na pasta Fontes; senão a Anton (embutida). */
function logoFont(): { fontFamily: string; fontWeight: number } {
  const f = userFontList().find((d) => /^pricedown/i.test(d.family));
  return f ? { fontFamily: f.family, fontWeight: f.weights[f.weights.length - 1] ?? 900 } : { fontFamily: 'Anton', fontWeight: 400 };
}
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
  /** Letreiro: colunas nas laterais (correndo para cima e para baixo) em vez de fileiras. */
  vertical?: boolean;
};

/** Os ids das camadas de um modelo com a camada principal `id`. */
export const templateIds = (id: string) => ({ main: id, second: `${id}_2`, bar: `${id}_bar` });
/** Palavra por palavra: as palavras depois da primeira são `${id}_w1`, `${id}_w2`... (a primeira é o id). */
export const wordId = (id: string, i: number) => (i === 0 ? id : `${id}_w${i}`);
/** Quanto cada palavra fica na tela no palavra por palavra (sem duração pedida). */
export const WORD_BEAT = 0.4;

/** A frase repetida com separador até passar de `chars` letras (o letreiro corre sem mostrar o fim do texto). */
export function repeatPhrase(text: string, chars: number): string {
  const unit = text.trim();
  const sep = /[•✦·|]\s*$/.test(unit) ? ' ' : ' • ';
  let out = unit;
  while (out.length < chars && out.length < 900) out += sep + unit;
  return out;
}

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
    case 'palavras': {
      // Uma palavra de cada vez, cortes secos: cada uma entra com um salto, dá uma batida e dá lugar à próxima.
      // As palavras alternam o branco e a cor de destaque, em letra de chamada.
      const words = text.split(/\s+/).filter(Boolean).slice(0, 40);
      const n = Math.max(1, words.length);
      const beat = s.duration !== undefined ? dur / n : WORD_BEAT;
      const size = fs(Math.min(170, 900 / Math.max(3, Math.max(...words.map((w) => w.length)))));
      words.forEach((w, i) => {
        const id = wordId(ids.main, i);
        const t0 = Math.round((at + beat * i) * 1000) / 1000;
        const last = i === n - 1;
        // A última fica um pouco mais (o fim da frase respira).
        const len = Math.round((last ? Math.max(beat, Math.min(beat * 2, 1)) : beat) * 1000) / 1000;
        ops.push({
          op: 'addClip',
          clip: { kind: 'title', id, name: def.label, text: w, start: t0, duration: len, style: { ...base, fontFamily: 'Anton', fontWeight: 400, fontSize: size, color: i % 2 ? accent : '#ffffff', caps: true, shadow: true } },
        });
        anim(id, i % 3 === 2 ? 'zoomIn' : 'popIn', 0, Math.min(0.18, len / 2));
        anim(id, 'punch', Math.min(0.18, len / 2), Math.min(0.3, len / 2));
      });
      break;
    }
    case 'letreiro': {
      // Fileiras (ou colunas) de texto contornado correndo sem parar, uma para cada lado: fundo de vídeo dinâmico.
      const vertical = s.vertical === true;
      const span = vertical ? H : W;
      const size = fs(vertical ? 80 : 64);
      const chars = Math.ceil((span * 3) / (size * 0.5));
      const rows = text2 ? [text, text2] : [text, text];
      const stroke = { ...base, fontFamily: 'Anton', fontWeight: 400, fontSize: size, color: '#00000000', stroke: accent, strokeWidth: Math.max(1, r1(1.5 * k)), wrap: false, letterSpacing: r1(size * 0.04) };
      const filled = { ...stroke, color: accent, stroke: '', strokeWidth: 0 };
      const all = [ids.main, ids.second, `${ids.main}_3`];
      const lanes = vertical ? [-1, 1] : [-1, 0, 1];
      lanes.forEach((lane, i) => {
        const id = all[i];
        const phrase = repeatPhrase(rows[i % 2], chars);
        ops.push({ op: 'addClip', clip: { kind: 'title', id, name: def.label, text: phrase, start: at, duration: dur, style: i === 1 && !vertical ? filled : stroke } });
        if (vertical) {
          ops.push({ op: 'setProperty', clipId: id, prop: 'rotZ', value: lane * 90 });
          ops.push({ op: 'setProperty', clipId: id, prop: 'x', value: px(lane * (W / 2 - size * 0.75)) });
          ops.push({ op: 'setProperty', clipId: id, prop: 'opacity', value: 0.45 });
          anim(id, i % 2 ? 'driftDown' : 'driftUp', 0, dur);
        } else {
          ops.push({ op: 'setProperty', clipId: id, prop: 'y', value: px(lane * size * 1.25) });
          anim(id, i % 2 ? 'driftRight' : 'driftLeft', 0, dur);
        }
      });
      break;
    }
    case 'logoGta': {
      // Degradê de quatro cores de cima para baixo, contorno fino claro e um grosso escuro por fora; as letras sobem.
      const size = fs(260);
      const style: TextStyle = {
        ...base,
        ...logoFont(),
        fontSize: size,
        color: accent,
        caps: true,
        wrap: false,
        stroke: GTA_LOGO.inner,
        strokeWidth: Math.min(STROKE_MAX, Math.max(1, r1(size * 0.011))),
        stroke2: GTA_LOGO.outer,
        stroke2Width: Math.min(STROKE_MAX, Math.max(1, r1(size * 0.028))),
      };
      title(ids.main, text, style, 0, 0, { textFx: { in: { effect: 'letterCurve' }, look: { effect: 'gradient', colors: GTA_LOGO.colors, soft: GTA_LOGO.soft } } });
      anim(ids.main, 'fadeOut', undefined, 0.4);
      break;
    }
  }
  return ops;
}
