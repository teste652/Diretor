// As antigas "Regras de estilo" do Completar pedido, que viram estilos de Mídia › Estilos.
import { describe, expect, it } from 'vitest';
import { BUILTIN_STYLES, DEFAULT_SELECTED, emptyLibrary, oldStyles, parseLibrary } from '../src/core/styleLibrary';
import { filledBlocks, isWritten, parseStyle, presetPicks, styleEntry, styleFromRules, styleRequest } from '../src/core/videoStyle';

const made = (lib = emptyLibrary()) =>
  oldStyles(lib).map(({ preset, on }, i) => styleFromRules({ id: `est_abc00${i}`, name: preset.name, at: i, summary: preset.hint, rules: preset.rules, kind: preset.builtIn ? 'pronto' : 'meu', always: on }));

describe('estilos prontos', () => {
  it('Dinâmico, Showreel e Logo com máscara; da primeira vez, Dinâmico e Logo ligados', () => {
    expect(BUILTIN_STYLES.map((p) => p.name)).toEqual(['Dinâmico', 'Showreel', 'Logo com máscara']);
    expect(emptyLibrary().selected).toEqual(DEFAULT_SELECTED);
    expect(oldStyles(emptyLibrary()).map((x) => [x.preset.name, x.on])).toEqual([['Dinâmico', true], ['Showreel', false], ['Logo com máscara', true]]);
  });
  it('cada regra antiga cai na parte certa do estilo, e o estilo continua editável como um escrito', () => {
    const [dinamico, showreel, logo] = made();
    expect(filledBlocks(dinamico)).toEqual(['cortes']);
    expect(dinamico.blocks.cortes!.points.map((p) => p.text.slice(0, 20))).toEqual(['Algo diferente acont', 'Cortes no ritmo da m']);
    expect(filledBlocks(showreel)).toEqual(['design', 'cortes', 'estrutura']);
    expect(filledBlocks(logo)).toEqual(['animacoes']);
    expect(logo.blocks.animacoes!.points[0].text).toMatch(/máscaras de fundo/);
    expect(dinamico.source.kind).toBe('pronto');
    expect(isWritten(dinamico)).toBe(true);
    expect(parseStyle(JSON.parse(JSON.stringify(dinamico)))).toEqual(dinamico);
    expect(styleRequest([{ style: dinamico, blocks: ['cortes'] }])).toContain('pronto do Diretor');
  });
  it('os que estavam ligados já vêm marcados no vídeo novo; a parte que dois têm fica com o primeiro', () => {
    const list = made().map(styleEntry);
    expect(list.map((e) => !!e.always)).toEqual([true, false, true]);
    expect(presetPicks(list)).toEqual([{ id: 'est_abc000', blocks: ['cortes'] }, { id: 'est_abc002', blocks: ['animacoes'] }]);
    expect(presetPicks(list.map((e) => ({ ...e, always: true as const })))).toEqual([
      { id: 'est_abc000', blocks: ['cortes'] },
      { id: 'est_abc001', blocks: ['design', 'estrutura'] },
      { id: 'est_abc002', blocks: ['animacoes'] },
    ]);
    expect(presetPicks(list.map(({ always: _a, ...e }) => e))).toEqual([]);
  });
});

describe('estilos que a pessoa tinha guardado no resumo', () => {
  it('viram estilos dela, com o que estava ligado; regra vazia e lixo ficam de fora', () => {
    const saved = { custom: [{ id: 'meu-rapido', name: 'Rápido', hint: '', rules: [{ id: 'x', label: 'Energia', value: 'tudo rápido' }, { id: 'y', label: 'Cor', value: ' ' }] }, { id: 'oco', name: 'Oco', rules: [] }], selected: ['meu-rapido', 'nao-existe', 'logo', 'logo'] };
    const lib = parseLibrary(saved);
    expect(lib.selected).toEqual(['meu-rapido', 'logo']);
    const mine = made(lib).find((s) => s.name === 'Rápido')!;
    expect(mine.source.kind).toBe('meu');
    expect(mine.always).toBe(true);
    expect(mine.blocks.cortes!.points).toEqual([{ text: 'tudo rápido' }]);
    expect(made(lib).some((s) => s.name === 'Oco')).toBe(false);
    expect(parseLibrary('lixo')).toEqual(emptyLibrary());
  });
  it('o "Meu estilo" mais antigo (só regras) também vem, ligado sozinho', () => {
    const legacy = parseLibrary(null, [{ id: 'ritmo', label: 'Ritmo', value: 'meu ritmo' }]);
    expect(legacy.selected).toEqual(['meu']);
    const all = made(legacy);
    expect(all.filter((s) => s.always).map((s) => s.name)).toEqual(['Meu estilo']);
    expect(all.at(-1)!.blocks.cortes!.points[0].text).toBe('meu ritmo');
  });
});
