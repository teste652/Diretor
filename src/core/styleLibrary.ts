// As antigas "Regras de estilo" do Completar pedido ("Dinâmico", "Showreel", "Logo com máscara" e as que a pessoa
// guardou pelo resumo). Hoje elas são estilos de Mídia › Estilos: aqui ficam os prontos e a leitura do que estava
// guardado, para a passagem de um para o outro (stylesStudio.ts, uma vez só).

import { DEFAULT_STYLE, type StyleRule } from './briefing';

export interface StylePreset {
  id: string;
  name: string;
  /** Uma linha para o tooltip do botão. */
  hint: string;
  rules: StyleRule[];
  builtIn?: boolean;
}

export interface StyleLibrary {
  /** Estilos criados pela pessoa. */
  custom: StylePreset[];
  /** Estilos ligados, na ordem em que entram no resumo. */
  selected: string[];
}

const [RITMO, MOTION] = DEFAULT_STYLE;

export const BUILTIN_STYLES: StylePreset[] = [
  {
    id: 'dinamico',
    name: 'Dinâmico',
    hint: 'Algo diferente na tela a cada 3 a 5 s: texto, corte, transição, zoom, motion e som, sem repetir o tipo.',
    builtIn: true,
    rules: [
      RITMO,
      {
        id: 'energia',
        label: 'Energia',
        value: 'Cortes no ritmo da música quando houver, zoom suave (105 a 115%) nos planos que ficam mais de 2 s, punch ou shake nas palavras de impacto e saída rápida no fim.',
      },
    ],
  },
  {
    id: 'showreel',
    name: 'Showreel',
    hint: 'Vitrine de trabalho: cortes rápidos de 1,5 a 3 s, antes e depois, tipografia grande e fechamento com nome ou logo.',
    builtIn: true,
    rules: [
      {
        id: 'ritmo',
        label: 'Ritmo (showreel)',
        value: 'Cortes rápidos de 1,5 a 3 s, acelerando para o fim; mudar de plano a cada batida forte da música quando houver.',
      },
      {
        id: 'conteudo',
        label: 'Conteúdo',
        value: 'Mostrar o trabalho: os melhores planos primeiro, pelo menos um antes e depois (tela dividida ou máscara que varre), e textos curtos dizendo a habilidade (ex.: COR, MOTION, CORTE).',
      },
      {
        id: 'visual',
        label: 'Visual',
        value: 'Tipografia grande (Anton ou Bebas Neue), contraste e saturação um pouco acima do normal, flashes e whip nas trocas de seção e fechamento com nome, contato ou logo.',
      },
    ],
  },
  {
    id: 'logo',
    name: 'Logo com máscara',
    hint: 'Motion graphics com máscaras de fundo: revelações, círculos, faixas e a animação do logo.',
    builtIn: true,
    rules: [MOTION],
  },
];

/** O que vem ligado da primeira vez: o estilo que o Bruno descreveu (edição dinâmica + motion com máscaras). */
export const DEFAULT_SELECTED = ['dinamico', 'logo'];

export function emptyLibrary(): StyleLibrary {
  return { custom: [], selected: [...DEFAULT_SELECTED] };
}

const isRule = (r: unknown): r is StyleRule =>
  !!r && typeof (r as StyleRule).id === 'string' && typeof (r as StyleRule).label === 'string' && typeof (r as StyleRule).value === 'string';

/** Lê a biblioteca guardada, tolerando lixo. `legacy` é o "Meu estilo" antigo (só regras). */
export function parseLibrary(raw: unknown, legacy?: unknown): StyleLibrary {
  const lib = emptyLibrary();
  if (raw && typeof raw === 'object') {
    const r = raw as Partial<StyleLibrary>;
    if (Array.isArray(r.custom))
      lib.custom = r.custom
        .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.rules))
        .map((p) => ({ id: p.id, name: p.name, hint: typeof p.hint === 'string' ? p.hint : '', rules: p.rules.filter(isRule) }));
    if (Array.isArray(r.selected)) lib.selected = r.selected.filter((id) => typeof id === 'string');
  } else if (Array.isArray(legacy)) {
    // O "Meu estilo" de antes vira um estilo da pessoa, ligado sozinho.
    const rules = legacy.filter(isRule);
    if (rules.length) {
      lib.custom = [{ id: 'meu', name: 'Meu estilo', hint: 'O estilo que você guardou.', rules }];
      lib.selected = ['meu'];
    }
  }
  const ids = new Set(allStyles(lib).map((p) => p.id));
  lib.selected = [...new Set(lib.selected)].filter((id) => ids.has(id));
  return lib;
}

/** Os prontos e depois os da pessoa (um pronto ajustado no resumo vira um estilo dela, com outro nome). */
export function allStyles(lib: StyleLibrary): StylePreset[] {
  return [...BUILTIN_STYLES, ...lib.custom];
}

/** Os estilos antigos, na ordem, com quais estavam ligados: viram estilos de Mídia › Estilos (uma vez só). */
export function oldStyles(lib: StyleLibrary): { preset: StylePreset; on: boolean }[] {
  return allStyles(lib)
    .map((preset) => ({ preset: { ...preset, rules: preset.rules.filter((r) => r.value.trim()) }, on: lib.selected.includes(preset.id) }))
    .filter((x) => x.preset.rules.length > 0);
}
