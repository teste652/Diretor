import { describe, expect, it } from 'vitest';
import { createProject, parseProject } from '../src/core/model';
import { applyOps, OpValidationError } from '../src/core/operations';
import { editPlanRow, normalizeShortPlan, planScript, planScriptText, planTimes, type PlanRow, rowTimeText } from '../src/core/shortPlan';
import { parseScriptText } from '../src/core/shortScript';
import { inKind, pages } from '../src/renderer/pages';

const rows = normalizeShortPlan({
  rows: [
    { block: 'fecho', say: 'Sempre assim.' },
    { id: 'h', block: 'hook', say: 'um dois três quatro cinco seis sete oito nove', show: 'O grupo', text: 'TÍTULO', media: 'm1', from: 10, to: 19 },
    { id: 'p', block: 'prova', show: 'A mensagem | no grupo', enters: 3 },
  ],
})!.rows!;
const times = (r: PlanRow[]) => r.map((x) => rowTimeText(planTimes(r, 3).get(x.id)));

describe('roteiro do vídeo curto', () => {
  it('guarda só o que vale, com os blocos na ordem da tela e ids únicos', () => {
    expect(rows.map((r) => r.block)).toEqual(['hook', 'prova', 'fecho']);
    expect(new Set(normalizeShortPlan({ rows: [{ id: 'a', block: 'hook', say: 'x' }, { id: 'a', block: 'hook', say: 'y' }, { id: 'linha1', block: 'fecho', say: 'z' }] })!.rows!.map((r) => r.id)).size).toBe(3);
    expect(normalizeShortPlan({ question: ' ', rows: [{ block: 'hook' }, { block: 'outro', say: 'x' }] })).toBeUndefined();
  });
  it('o tempo sai da origem, e sem ela da fala; a prova entra durante o hook', () => {
    expect(times(rows)).toEqual(['0 a 9 s', 'entra aos 3 s', 'cerca de 9 a 10 s']);
    expect(times(normalizeShortPlan({ rows: [{ block: 'hook', show: 'algo' }] })!.rows!)).toEqual(['']);
  });
  it('vira o roteiro do filtro, com a imagem da prova no segundo em que ela entra', () => {
    expect(planScript(rows, 3).map((l) => [l.fala, l.o_que_aparece, l.segundos])).toEqual([
      ['um dois três', 'O grupo', 3],
      ['quatro cinco seis sete oito nove', 'A mensagem | no grupo', 6],
      ['Sempre assim.', '', 0.67],
    ]);
    expect(parseScriptText(planScriptText(rows, 3)).map((l) => [l.o_que_aparece, l.texto_na_tela, l.segundos])).toEqual([['O grupo', 'TÍTULO', 3], ['A mensagem / no grupo', '', 6], ['', '', 0.67]]);
  });
  it('mudar um texto mexe só naquela linha, e escrever num bloco vazio cria a linha', () => {
    expect(editPlanRow(rows, { id: 'h', block: 'hook' }, { text: 'NOVO' }).map((r) => r.text)).toEqual(['NOVO', '', '']);
    const more = editPlanRow(rows, { block: 'resposta' }, { say: 'Porque sim.' });
    expect(normalizeShortPlan({ rows: more })!.rows!.map((r) => r.block)).toEqual(['hook', 'prova', 'resposta', 'fecho']);
  });
  it('a operação grava no projeto sem mexer nos clipes, e recusa bloco errado', () => {
    const p = applyOps(createProject(), [{ op: 'setShortPlan', set: { question: 'Por quê?', rows } }]).project;
    expect(parseProject(JSON.parse(JSON.stringify(p))).shortPlan).toEqual({ question: 'Por quê?', rows });
    expect(applyOps(p, [{ op: 'setShortPlan', set: { question: null, rows: null } }]).project.shortPlan).toBeUndefined();
    expect(() => applyOps(p, [{ op: 'setShortPlan', set: { rows: [{ block: 'meio', say: 'x' }] as never } }])).toThrow(OpValidationError);
  });
  it('no curto, o Roteiro fica no lugar do Título e thumb', () => {
    expect([pages.byKey(7, 'curto'), pages.byKey(7, 'longo'), pages.byKey(2, 'curto')]).toEqual(['roteiro', 'capa', 'editar']);
    expect([inKind('capa', 'curto'), inKind('roteiro', 'longo')]).toEqual([false, false]);
  });
});
