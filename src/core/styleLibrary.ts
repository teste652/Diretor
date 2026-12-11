// Biblioteca de estilos do Completar pedido: modelos de edição feitos uma vez e reaproveitados
// ("Dinâmico", "Showreel", "Logo com máscara"...). A pessoa liga um ou mais no resumo, e as
// regras deles entram no pedido de todo vídeo novo. Os prontos podem ser ajustados; os dela
// nascem do resumo ("Salvar como estilo"). Aqui só a lógica pura; o armazenamento fica no chat.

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

/**
 * As regras dos estilos ligados, na ordem, prontas para o resumo. Cada id leva o estilo
 * (para dois estilos com "Ritmo" não se misturarem) e o rótulo repetido ganha o nome do estilo.
 */
export function rulesFor(lib: StyleLibrary): StyleRule[] {
  const styles = allStyles(lib);
  const out: StyleRule[] = [];
  const labels = new Map<string, number>();
  const chosen = lib.selected.map((id) => styles.find((p) => p.id === id)).filter((p): p is StylePreset => !!p);
  for (const p of chosen) for (const r of p.rules) labels.set(r.label, (labels.get(r.label) ?? 0) + 1);
  for (const p of chosen)
    for (const r of p.rules) {
      if (!r.value.trim()) continue;
      out.push({ id: `${p.id}-${r.id}`, label: (labels.get(r.label) ?? 0) > 1 ? `${r.label} · ${p.name}` : r.label, value: r.value });
    }
  return out;
}

export function toggleStyle(lib: StyleLibrary, id: string): StyleLibrary {
  const on = lib.selected.includes(id);
  return { ...lib, selected: on ? lib.selected.filter((x) => x !== id) : [...lib.selected, id] };
}

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'estilo';

/**
 * Guarda as regras como um estilo da pessoa (com o mesmo nome, substitui) e deixa só ele ligado
 * no lugar dos que deram origem às regras. Regras vazias ficam de fora.
 */
export function saveStyle(lib: StyleLibrary, name: string, rules: StyleRule[], replacing: string[] = []): StyleLibrary {
  const clean = name.trim().slice(0, 40) || 'Meu estilo';
  const kept = rules.filter((r) => r.value.trim()).map((r, i) => ({ id: slug(r.label) || `regra-${i + 1}`, label: r.label, value: r.value.trim() }));
  const same = lib.custom.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  const builtInIds = new Set(BUILTIN_STYLES.map((p) => p.id));
  let id = same?.id ?? `meu-${slug(clean)}`;
  while (!same && (builtInIds.has(id) || lib.custom.some((p) => p.id === id))) id += '-2';
  const preset: StylePreset = { id, name: clean, hint: kept.map((r) => r.label).join(', '), rules: kept };
  const custom = same ? lib.custom.map((p) => (p.id === id ? preset : p)) : [...lib.custom, preset];
  const selected = [...lib.selected.filter((x) => !replacing.includes(x) && x !== id), id];
  return { ...lib, custom, selected };
}

/** Tira um estilo da pessoa (os prontos ficam). */
export function removeStyle(lib: StyleLibrary, id: string): StyleLibrary {
  if (BUILTIN_STYLES.some((p) => p.id === id)) return lib;
  return { ...lib, custom: lib.custom.filter((p) => p.id !== id), selected: lib.selected.filter((x) => x !== id) };
}
