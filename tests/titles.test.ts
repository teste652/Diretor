import { describe, expect, it } from 'vitest';
import { type Project, type ShapeClip, type TitleClip, clipLabel, counterText, createProject, findClip, formatCount, parseProject } from '../src/core/model';
import { applyOps, describeOp, type Op } from '../src/core/operations';
import { compactClip } from '../src/core/api';
import { evalProp, keyframeGroups } from '../src/core/properties';
import { layoutText, shownText } from '../src/core/render';
import { rangeSignature } from '../src/core/renderCache';
import { withEffects } from '../src/core/clipboard';
import { EditorSession } from '../src/core/session';
import { TITLE_TEMPLATES, templateIds } from '../src/core/titles';
import { base, clip, fails, run } from './fixtures';

const ttl = (p: Project, id: string) => clip(p, id) as TitleClip;
const groups = (p: Project, id: string) => keyframeGroups(clip(p, id)).map((g) => g.group);
const project = (w = 1280, h = 720) => {
  const p = createProject();
  p.settings = { width: w, height: h, fps: 30 };
  return p;
};

/** Contexto de mentira: cada letra tem 10 px. */
const measure = { font: '', measureText: (s: string) => ({ width: s.length * 10 }) } as unknown as CanvasRenderingContext2D;

describe('contador do título', () => {
  it('o número sai como no Brasil: ponto nos milhares, vírgula nas casas, igual ao pt-BR do sistema', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(10000)).toBe('10.000');
    expect(formatCount(1234567.891, 2)).toBe('1.234.567,89');
    expect(formatCount(2.5, 1)).toBe('2,5');
    expect(formatCount(-1500)).toBe('-1.500');
    expect(formatCount(-0.4)).toBe('0');
    expect(formatCount(1e9)).toBe('1.000.000.000');
    expect(formatCount(9999.6)).toBe('10.000');
    for (const [v, d] of [
      [10000, 0],
      [1234.5, 1],
      [987654.321, 3],
      [42, 2],
    ] as const)
      expect(formatCount(v, d)).toBe(v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  });

  it('o # do texto vira o número do instante; sem #, o número vem antes do texto', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { text: '+# inscritos', counter: {} } },
      { op: 'setKeyframe', clipId: 't1', prop: 'count', t: 0, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 't1', prop: 'count', t: 2, v: 10000, ease: 'linear' },
    ]);
    const c = ttl(p, 't1');
    expect(counterText(c, 0)).toBe('+0 inscritos');
    expect(counterText(c, 1)).toBe('+5.000 inscritos');
    expect(counterText(c, 2.5)).toBe('+10.000 inscritos');
    expect(shownText(c, 1)).toBe('+5.000 inscritos');
    expect(counterText({ ...c, text: 'reais' }, 2)).toBe('10.000 reais');
    expect(counterText({ ...c, text: '' }, 2)).toBe('10.000');
    // Com CAIXA ALTA e decimais.
    const d = run(p, [{ op: 'updateClip', clipId: 't1', set: { counter: { decimals: 1 }, style: { caps: true } } }]);
    expect(shownText(ttl(d, 't1'), 0.5)).toBe('+2.500,0 INSCRITOS');
    // A linha do tempo mostra o número em que ele termina.
    expect(clipLabel(ttl(p, 't1'))).toBe('+10.000 inscritos');
    // O layout mede o texto do instante (o número muda a largura).
    expect(layoutText(measure, p, c, 0).lines).toEqual(['+0 inscritos']);
    expect(layoutText(measure, p, c, 2).lines).toEqual(['+10.000 inscritos']);
  });

  it('o número só existe com o contador; tirar o contador tira o número', () => {
    expect(fails(base(), [{ op: 'setProperty', clipId: 't1', prop: 'count', value: 5 }])).toMatch(/contador/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 'c1', set: { counter: {} } }])).toMatch(/só para título/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { counter: { decimals: 4 } } }])).toMatch(/0 a 3/);
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { counter: { decimals: 2 } } },
      { op: 'setProperty', clipId: 't1', prop: 'count', value: 3 },
    ]);
    expect(ttl(p, 't1').counter).toEqual({ decimals: 2 });
    const off = run(p, [{ op: 'updateClip', clipId: 't1', set: { counter: null } }]);
    expect(ttl(off, 't1').counter).toBeUndefined();
    expect(ttl(off, 't1').props.count).toBeUndefined();
  });

  it('salva e abre com o contador e a âncora; um número sem contador some ao abrir', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { counter: { decimals: 1 }, anchor: 'left' } },
      { op: 'setKeyframe', clipId: 't1', prop: 'count', t: 1, v: 99, ease: 'easeOut', group: 'contador' },
    ]);
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(again).toEqual(p);
    const raw = JSON.parse(JSON.stringify(p));
    const t = raw.clips.find((c: { id: string }) => c.id === 't1');
    delete t.counter;
    t.anchor = 'meio';
    const opened = ttl(parseProject(raw), 't1');
    expect(opened.props.count).toBeUndefined();
    expect(opened.anchor).toBeUndefined();
  });

  it('o Claude vê o contador, a âncora e o número; o cache de render muda com eles; colar efeitos não leva o número', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { counter: {}, anchor: 'left' } },
      { op: 'setProperty', clipId: 't1', prop: 'count', value: 50 },
    ]);
    expect(compactClip(clip(p, 't1'), true)).toMatchObject({ counter: { decimals: 0 }, anchor: 'left', props: { count: 50 } });
    const d1 = run(p, [{ op: 'updateClip', clipId: 't1', set: { counter: { decimals: 1 } } }]);
    expect(rangeSignature(d1, 0, 3)).not.toBe(rangeSignature(p, 0, 3));
    const right = run(p, [{ op: 'updateClip', clipId: 't1', set: { anchor: 'right' } }]);
    expect(rangeSignature(right, 0, 3)).not.toBe(rangeSignature(p, 0, 3));
    const other = run(p, [{ op: 'addClip', clip: { kind: 'title', id: 't2', text: '#', counter: {} } }, { op: 'setProperty', clipId: 't2', prop: 'count', value: 7 }]);
    const pasted = withEffects(clip(other, 't2'), clip(other, 't1')) as TitleClip;
    expect(pasted.props.count.value).toBe(7);
  });
});

describe('âncora do título', () => {
  it('com a âncora, a Posição X é a borda esquerda (ou direita) do texto: mudar o texto cresce para um lado só', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { anchor: 'left', style: { fontSize: 20 } } },
      { op: 'setProperty', clipId: 't1', prop: 'x', value: -500 },
    ]);
    const L = layoutText(measure, p, ttl(p, 't1'), 1);
    expect(L.cx - L.width / 2).toBeCloseTo(640 - 500);
    const longer = run(p, [{ op: 'updateClip', clipId: 't1', set: { text: 'UM TEXTO BEM MAIS COMPRIDO' } }]);
    const L2 = layoutText(measure, longer, ttl(longer, 't1'), 1);
    expect(L2.width).toBeGreaterThan(L.width);
    expect(L2.cx - L2.width / 2).toBeCloseTo(640 - 500);
    const r = run(p, [{ op: 'updateClip', clipId: 't1', set: { anchor: 'right' } }]);
    const L3 = layoutText(measure, r, ttl(r, 't1'), 1);
    expect(L3.cx + L3.width / 2).toBeCloseTo(640 - 500);
    const mid = run(p, [{ op: 'updateClip', clipId: 't1', set: { anchor: null } }]);
    expect(ttl(mid, 't1').anchor).toBeUndefined();
    expect(layoutText(measure, mid, ttl(mid, 't1'), 1).cx).toBeCloseTo(140);
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { anchor: 'top' as never } }])).toMatch(/anchor/);
  });
});

describe('modelos de título (addTemplate)', () => {
  const add = (p: Project, o: Omit<Extract<Op, { op: 'addTemplate' }>, 'op'>) => applyOps(p, [{ op: 'addTemplate', ...o }]);

  it('chamada grande: um título grande no meio, na cor do modelo, com contorno, saltando e sumindo', () => {
    const empty = project();
    const { project: p, applied } = add(empty, { template: 'chamada', id: 'ch', at: 2 });
    const c = ttl(p, 'ch');
    expect(c).toMatchObject({ start: 2, duration: 3, text: 'ATENÇÃO!' });
    expect(c.style).toMatchObject({ fontFamily: 'Anton', fontSize: 120, color: '#ffd400', stroke: '#000000', caps: true });
    expect(groups(p, 'ch')).toEqual(['entrada', 'saida']);
    // Vira operações comuns (sem a macro nem animate), que o rascunho guarda e reaplica igual.
    expect(applied.map((o) => o.op).every((op) => ['addClip', 'setProperty', 'setKeyframe', 'clearKeyframes', 'updateClip'].includes(op))).toBe(true);
    expect(applyOps(empty, applied).project).toEqual(p);
  });

  it('nome e cargo: duas caixas alinhadas pela esquerda, no canto de baixo, abrindo da esquerda pela máscara', () => {
    const { project: p } = add(project(), { template: 'nomeCargo', id: 'nc', text: 'Ana Lima', text2: 'Fotógrafa', accent: '#00aa55' });
    const ids = templateIds('nc');
    const name = ttl(p, ids.main);
    const role = ttl(p, ids.second);
    expect(name).toMatchObject({ text: 'Ana Lima', anchor: 'left', mask: { shape: 'rect' } });
    expect(name.style).toMatchObject({ fontFamily: 'Montserrat', fontWeight: 800, background: '#00aa55' });
    expect(role).toMatchObject({ text: 'Fotógrafa', anchor: 'left' });
    expect(role.style).toMatchObject({ fontFamily: 'Inter', fontWeight: 600 });
    // As duas caixas começam no mesmo x (a borda do texto menos a folga da caixa).
    const plateLeft = (c: TitleClip) => c.props.x.value - c.style.fontSize * 0.45;
    expect(plateLeft(name)).toBeCloseTo(plateLeft(role), 0);
    expect(plateLeft(name)).toBeLessThan(-500);
    // O cargo fica logo abaixo do nome, os dois na parte de baixo do quadro.
    expect(role.props.y.value).toBeGreaterThan(name.props.y.value);
    expect(role.props.y.value).toBeGreaterThan(100);
    expect(groups(p, ids.main)).toEqual(['mascara-entrada', 'saida']);
    // A máscara abre da esquerda: a largura começa em 0.
    expect(evalProp(name.props.maskW, 0, 0)).toBe(0);
    expect(evalProp(name.props.maskW, 1, 0)).toBe(104);
    // O cargo abre um pouco depois do nome.
    expect(keyframeGroups(role).find((g) => g.group === 'mascara-entrada')!.start).toBeCloseTo(0.2);
    // Sem cargo, só o nome.
    const solo = add(project(), { template: 'nomeCargo', id: 'n2', text2: '' }).project;
    expect(findClip(solo, 'n2_2')).toBeUndefined();
    expect(solo.clips.length).toBe(1);
  });

  it('contador: o número sobe de from até to em 1,5 s, desacelerando, e a palavra embaixo entra subindo', () => {
    const { project: p } = add(project(), { template: 'contador', id: 'ct', from: 100, to: 2500, decimals: 0, text2: 'vendas' });
    const n = ttl(p, 'ct');
    expect(n.counter).toEqual({ decimals: 0 });
    expect(n.text).toBe('+#');
    expect(shownText(n, 0)).toBe('+100');
    expect(shownText(n, 0.1)).toBe('+100');
    expect(shownText(n, 1.6)).toBe('+2.500');
    expect(shownText(n, 3)).toBe('+2.500');
    // Desacelerando: na metade do tempo, já passou da metade do caminho.
    const mid = evalProp(n.props.count, 0.85, 0);
    expect(mid).toBeGreaterThan(1300);
    expect(n.props.count.value).toBe(2500);
    const lab = ttl(p, 'ct_2');
    expect(lab).toMatchObject({ text: 'vendas' });
    expect(lab.style).toMatchObject({ caps: true, background: '#ffd400', color: '#111111' });
    expect(lab.props.y.value).toBeGreaterThan(n.props.y.value);
    expect(groups(p, 'ct')).toEqual(['entrada', 'contador', 'saida']);
    // Com casas e num clipe curto, o número chega antes da saída.
    const short = add(project(), { template: 'contador', id: 'c2', to: 9.75, decimals: 2, duration: 1.5 }).project;
    expect(shownText(ttl(short, 'c2'), 1.0)).toBe('+9,75');
  });

  it('etiqueta, inscreva-se e faixa', () => {
    const et = add(project(), { template: 'etiqueta', id: 'et', text: 'ao vivo' }).project;
    const tag = ttl(et, 'et');
    expect(tag).toMatchObject({ anchor: 'left' });
    expect(tag.style).toMatchObject({ caps: true, background: '#ff3b5c' });
    expect(tag.props.x.value).toBeLessThan(-500);
    expect(tag.props.y.value).toBeLessThan(-250);
    expect(groups(et, 'et')).toEqual(['entrada', 'saida']);

    const sub = add(project(), { template: 'inscrevase', id: 'sb' }).project;
    expect(ttl(sub, 'sb').style.background).toBe('#ff0033');
    expect(groups(sub, 'sb')).toEqual(['entrada', 'punch', 'saida']);

    const fx = add(project(), { template: 'faixa', id: 'fx', text: 'Promoção' }).project;
    const band = clip(fx, 'fx_bar') as ShapeClip;
    expect(band.kind).toBe('shape');
    expect(band.shape).toMatchObject({ type: 'rect', width: 1320, color: '#e11d48' });
    expect(band.mask).toEqual({ shape: 'rect' });
    expect(groups(fx, 'fx_bar')).toEqual(['mascara-entrada', 'mascara-saida']);
    expect(ttl(fx, 'fx').props.y.value).toBe(band.props.y.value);
  });

  it('cada modelo cabe no vídeo em pé (a letra cresce com o quadro) e no 4K', () => {
    for (const [w, h] of [
      [1080, 1920],
      [3840, 2160],
      [640, 360],
    ]) {
      for (const t of TITLE_TEMPLATES) {
        const p = add(project(w, h), { template: t.id, id: 'x' }).project;
        for (const c of p.clips) {
          const x = c.props.x?.value ?? 0;
          const y = c.props.y?.value ?? 0;
          expect(Math.abs(y)).toBeLessThan(h / 2);
          if (c.kind === 'title') {
            expect(Math.abs(x)).toBeLessThan(w / 2);
            expect(c.style.fontSize).toBeGreaterThanOrEqual(6);
            expect(c.style.fontSize).toBeLessThanOrEqual(400);
          }
        }
      }
    }
    const tall = add(project(1080, 1920), { template: 'chamada', id: 'x' }).project;
    expect(ttl(tall, 'x').style.fontSize).toBe(180);
  });

  it('recusa modelo, campos e ids errados, e faixa travada', () => {
    const p = project();
    expect(fails(p, [{ op: 'addTemplate', template: 'logo' as never }])).toMatch(/template: chamada/);
    expect(fails(p, [{ op: 'addTemplate', template: 'chamada', text2: 'x' }])).toMatch(/text2 vale só/);
    expect(fails(p, [{ op: 'addTemplate', template: 'etiqueta', to: 5 }])).toMatch(/só para o contador/);
    expect(fails(p, [{ op: 'addTemplate', template: 'chamada', duration: 0.5 }])).toMatch(/duration vai de 1.5/);
    expect(fails(p, [{ op: 'addTemplate', template: 'chamada', text: '  ' }])).toMatch(/text deve/);
    expect(fails(p, [{ op: 'addTemplate', template: 'chamada', accent: 'url(x)' }])).toMatch(/accent/);
    expect(fails(p, [{ op: 'addTemplate', template: 'contador', decimals: 5 }])).toMatch(/decimals/);
    expect(fails(p, [{ op: 'addTemplate', template: 'chamada', nome: 'x' } as never])).toMatch(/Campo desconhecido/);
    const used = add(p, { template: 'nomeCargo', id: 'a' }).project;
    expect(fails(used, [{ op: 'addTemplate', template: 'chamada', id: 'a_2' }])).toMatch(/Já existe um clipe "a_2"/);
    const locked = run(p, [{ op: 'updateTrack', trackId: 'trk_text', set: { locked: true } }]);
    expect(fails(locked, [{ op: 'addTemplate', template: 'chamada' }])).toMatch(/travada/);
    const gLocked = run(p, [{ op: 'updateTrack', trackId: 'trk_graphics', set: { locked: true } }]);
    expect(fails(gLocked, [{ op: 'addTemplate', template: 'faixa' }])).toMatch(/travada/);
    expect(describeOp({ op: 'addTemplate', template: 'nomeCargo' })).toBe('Título pronto: Nome e cargo');
  });

  it('na interface: um passo só de desfazer; pelo Claude: rascunho com camadas comuns, aceito igual', () => {
    const s = new EditorSession();
    s.load(project(), null);
    const r = s.dispatch([{ op: 'addTemplate', template: 'nomeCargo', id: 'lt', at: 1 }]);
    expect(r).toEqual({ ok: true, target: 'project' });
    expect(s.project.clips.map((c) => c.id)).toEqual(['lt', 'lt_2']);
    expect(s.past.at(-1)!.label).toBe('Título pronto: Nome e cargo');
    s.undo();
    expect(s.project.clips).toEqual([]);
    s.redo();
    expect(s.project.clips.length).toBe(2);

    const c = new EditorSession();
    c.load(project(), null);
    const prop = c.propose({ requestId: 'r1', baseRevision: c.project.revision, title: 'Contador', steps: [{ label: 'Contador', ops: [{ op: 'addTemplate', template: 'contador', to: 500, at: 0.5 }] }] });
    expect(prop.ok).toBe(true);
    expect(c.project.clips).toEqual([]);
    const shown = c.view.clips.filter((x) => x.kind === 'title') as TitleClip[];
    expect(shown.length).toBe(2);
    expect(shown[0].counter).toBeDefined();
    // O primeiro clipe do modelo (o número) fica escolhido para ajustar.
    expect(c.selection.clipIds).toEqual([shown[0].id]);
    expect(c.acceptStep()).toBe(true);
    expect(c.project.clips.map((x) => x.id)).toEqual(shown.map((x) => x.id));
    expect(shownText(ttl(c.project, shown[0].id), 3)).toBe('+500');
  });
});
