// Biblioteca de estilos do Completar pedido.
import { describe, expect, it } from 'vitest';
import { analyzeRequest, composeBriefedPrompt } from '../src/core/briefing';
import { allStyles, BUILTIN_STYLES, DEFAULT_SELECTED, emptyLibrary, parseLibrary, removeStyle, rulesFor, saveStyle, toggleStyle } from '../src/core/styleLibrary';

const ctx = { width: 1080, height: 1920, formatChosen: true, clipCount: 0, media: [] };

describe('estilos prontos', () => {
  it('Dinâmico, Showreel e Logo com máscara; da primeira vez, Dinâmico e Logo ligados', () => {
    expect(BUILTIN_STYLES.map((p) => p.name)).toEqual(['Dinâmico', 'Showreel', 'Logo com máscara']);
    expect(emptyLibrary().selected).toEqual(DEFAULT_SELECTED);
    const rules = rulesFor(emptyLibrary());
    expect(rules.find((r) => r.label === 'Ritmo (edição dinâmica)')?.value).toMatch(/3 a 5 s/);
    expect(rules.some((r) => /máscara/.test(r.value))).toBe(true);
  });
  it('ligar e desligar muda o que entra no resumo', () => {
    let lib = toggleStyle(emptyLibrary(), 'showreel');
    expect(rulesFor(lib).some((r) => r.label === 'Ritmo (showreel)')).toBe(true);
    lib = toggleStyle(toggleStyle(lib, 'dinamico'), 'logo');
    expect(lib.selected).toEqual(['showreel']);
    const b = analyzeRequest('cria um vídeo showreel de 15 segundos', { ...ctx, style: rulesFor(lib) });
    const out = composeBriefedPrompt('x', b, {});
    expect(out).toContain('Ritmo (showreel)');
    expect(out).not.toContain('edição dinâmica');
  });
  it('rótulos repetidos ganham o nome do estilo e ids não se misturam', () => {
    const lib = saveStyle(emptyLibrary(), 'Rápido', [{ id: 'x', label: 'Energia', value: 'tudo rápido' }], []);
    const rules = rulesFor(lib);
    const energia = rules.filter((r) => r.label.startsWith('Energia'));
    expect(energia.map((r) => r.label)).toEqual(['Energia · Dinâmico', 'Energia · Rápido']);
    expect(new Set(rules.map((r) => r.id)).size).toBe(rules.length);
  });
});

describe('estilos da pessoa', () => {
  it('salvar cria um estilo ligado no lugar dos que deram origem', () => {
    const lib = saveStyle(emptyLibrary(), 'Meu showreel', [
      { id: 'estilo-dinamico-ritmo', label: 'Ritmo', value: 'a cada 2 s' },
      { id: 'estilo-logo-motion', label: 'Motion', value: '' },
    ], DEFAULT_SELECTED);
    expect(lib.selected).toEqual(['meu-meu-showreel']);
    const mine = allStyles(lib).find((p) => p.id === 'meu-meu-showreel')!;
    expect(mine.rules).toEqual([{ id: 'ritmo', label: 'Ritmo', value: 'a cada 2 s' }]);
  });
  it('mesmo nome substitui; apagar tira; os prontos não se apagam', () => {
    let lib = saveStyle(emptyLibrary(), 'A', [{ id: 'r', label: 'R', value: '1' }]);
    lib = saveStyle(lib, 'a', [{ id: 'r', label: 'R', value: '2' }]);
    expect(lib.custom).toHaveLength(1);
    expect(lib.custom[0].rules[0].value).toBe('2');
    lib = removeStyle(lib, lib.custom[0].id);
    expect(lib.custom).toHaveLength(0);
    expect(removeStyle(lib, 'dinamico')).toBe(lib);
  });
  it('lê o que foi guardado, tolera lixo e traz o "Meu estilo" antigo', () => {
    const saved = JSON.parse(JSON.stringify(saveStyle(emptyLibrary(), 'X', [{ id: 'r', label: 'R', value: 'v' }])));
    expect(parseLibrary(saved)).toEqual(saved);
    expect(parseLibrary('lixo')).toEqual(emptyLibrary());
    expect(parseLibrary({ selected: ['nao-existe', 'logo', 'logo'] }).selected).toEqual(['logo']);
    const legacy = parseLibrary(null, [{ id: 'ritmo', label: 'Ritmo', value: 'meu ritmo' }]);
    expect(legacy.selected).toEqual(['meu']);
    expect(rulesFor(legacy)[0].value).toBe('meu ritmo');
  });
});
