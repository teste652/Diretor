import { describe, expect, it } from 'vitest';
import { imageFit } from '../src/core/render';
import { strokeSounds } from '../src/core/audio/keySound';
import { planChat, type SetChatSpec } from '../src/core/chat';
import { chatInfo, type ChatMessageSpec } from '../src/core/chatInfo';
import { snapshotClips } from '../src/core/clipboard';
import { type Clip, createProject, parseProject, type Project, type ShapeClip, type TitleClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { typedAt } from '../src/core/textFx';
import { letterCount } from '../src/core/typing';

const talk: ChatMessageSpec[] = [
  { who: 'me', text: 'Oi! Quanto custa viajar pra Europa?', at: 2.2, typed: true },
  { who: 'them', text: 'Menos do que você imagina', at: 4 },
  { who: 'me', text: 'Quero ir!', at: 6 },
];
const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const make = (messages = talk, more: object = {}): Project => {
  const p = createProject();
  p.settings = { width: 1080, height: 1920, fps: 30 };
  p.media.push({ id: 'foto', path: '/f/paris.jpg', name: 'paris.jpg', duration: 0, width: 800, height: 1000, hasAudio: false, still: true });
  return run(p, [{ op: 'addChat', id: 'c', at: 1, messages, ...more }]);
};
const get = <T extends Clip = Clip>(p: Project, id: string) => p.clips.find((x) => x.id === id) as T;
const set = (p: Project, ch: Omit<SetChatSpec, 'clipId'>) => run(p, [{ op: 'setChat', clipId: 'c', ...ch }]);
const applied = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const plan = (p: Project, ch: Omit<SetChatSpec, 'clipId'>) => planChat(p, { clipId: 'c', ...ch }, applied);
const topOf = (p: Project, id: string) => get(p, `c_msg_${id}_balao`).props.y.value;

describe('Conversa pronta', () => {
  it('vira um grupo de camadas com nome, uma embaixo da outra, dentro do tempo dela', () => {
    const p = make();
    const names = p.clips.map((c) => c.name);
    for (const n of ['Conversa', 'Celular', 'Mensagem 1', 'Mensagem 2', 'Mensagem 3', 'Pontinhos 2', 'Teclado']) expect(names).toContain(n);
    const home = get(p, 'c');
    for (const c of p.clips) expect(c.start >= home.start - 1e-6 && c.start + c.duration <= home.start + home.duration + 1e-6, c.name).toBe(true);
    expect(get(p, 'c_msg_m2').start).toBe(5);
    expect(topOf(p, 'm1')).toBeLessThan(topOf(p, 'm2'));
    expect(topOf(p, 'm2')).toBeLessThan(topOf(p, 'm3'));
    // Quem chega empurra a lista para cima.
    const list = get(p, 'c_lista');
    const y = [1.5, 3.8, 5.8, 8].map((t) => evalClipProp(list, 'y', t));
    expect(y.every((v, i) => !i || v < y[i - 1])).toBe(true);
  });
  it('a frase é digitada no campo e acaba antes de ser enviada, com o teclado ligado nela', () => {
    const p = make();
    const c = get<TitleClip>(p, 'c_escrita_m1');
    const strokes = typedAt(c, 0, letterCount(c.text))!.strokes;
    expect(strokes.at(-1)!.t + c.start).toBeLessThan(get(p, 'c_msg_m1').start - 0.1);
    expect(get<ShapeClip>(p, 'c_teclado_m1').shape.keyboard!.from).toBe('c_escrita_m1');
    expect(p.clips.some((x) => x.id === 'c_escrita_m3')).toBe(false);
  });
  it('trocar o formato: a conversa cresce inteira, a foto continua do tamanho do balão e dá para mudar depois', () => {
    const p = make([talk[0], { who: 'them', photo: 'foto', at: 4 }]);
    const wide = (q: Project) => get(q, 'c_msg_m2_foto').props.scale.value * imageFit(q, q.media[0]).w;
    const inside = wide(p) / get<ShapeClip>(p, 'c_msg_m2_balao').shape.width;
    expect(inside).toBeGreaterThan(0.9);
    const q = run(p, [{ op: 'setFormat', width: 1920, height: 1080 }]);
    expect(get(q, 'c').props.scale.value).toBeCloseTo(1080 / 1920, 3);
    expect(wide(q) / get<ShapeClip>(q, 'c_msg_m2_balao').shape.width).toBeCloseTo(inside, 2);
    expect(plan(q, { look: 'blue' }).conflicts).toEqual([]);
    const more = set(q, { messages: [{ id: 'm1' }, { id: 'm2' }, { who: 'them', photo: 'foto', at: 5 }] });
    expect(get(more, 'c_msg_m3_foto').props.scale.value).toBeCloseTo(get(more, 'c_msg_m2_foto').props.scale.value, 3);
    const back = run(q, [{ op: 'setFormat', width: 1080, height: 1920 }]);
    expect(get(back, 'c').props.scale.value).toBeCloseTo(1, 3);
    expect(wide(back)).toBeCloseTo(wide(p), 0);
  });
  it('trocar um texto arruma os balões de baixo e não mexe no resto', () => {
    const p = make();
    const q = set(p, { messages: [{ id: 'm1', text: 'Oi! Quanto custa viajar pra Europa com a família inteira, em julho, saindo de São Paulo?' }, { id: 'm2' }, { id: 'm3' }] });
    expect(get<TitleClip>(q, 'c_msg_m1_balao').text).toContain('família');
    expect(topOf(q, 'm1')).toBe(topOf(p, 'm1'));
    expect(topOf(q, 'm2')).toBeGreaterThan(topOf(p, 'm2'));
    expect(topOf(q, 'm3') - topOf(p, 'm3')).toBeCloseTo(topOf(q, 'm2') - topOf(p, 'm2'), 0);
    expect(get(q, 'c_topo_nome')).toEqual(get(p, 'c_topo_nome'));
    expect(q.clips).toHaveLength(p.clips.length);
    // Mudar nada não faz nada além de guardar a lista.
    expect(plan(p, { name: chatInfo(get(p, 'c'))!.name }).ops).toHaveLength(1);
  });
  it('mudar o texto direto no balão é o mesmo que mudar na lista', () => {
    const p = make();
    const q = run(p, [{ op: 'updateClip', clipId: 'c_msg_m2_balao', set: { text: 'Bem menos\ndo que\nvocê imagina' } }]);
    expect(chatInfo(get(q, 'c'))!.messages[1].text).toContain('Bem menos');
    expect(topOf(q, 'm3')).toBeGreaterThan(topOf(p, 'm3'));
  });
  it('o ajuste feito à mão fica; no conflito, avisa e só troca se pedirem', () => {
    const p = run(make(), [
      { op: 'updateClip', clipId: 'c_msg_m2_balao', set: { style: { background: '#ffee00' } } },
      { op: 'setProperty', clipId: 'c_msg_m3', prop: 'rotZ', value: 5 },
      { op: 'removeClip', clipId: 'c_msg_m2_hora' },
    ]);
    const q = set(p, { messages: [{ id: 'm1', text: 'Oi' }, { id: 'm2' }, { id: 'm3' }] });
    expect(get<TitleClip>(q, 'c_msg_m2_balao').style.background).toBe('#ffee00');
    expect(get(q, 'c_msg_m3').props.rotZ.value).toBe(5);
    expect(get(q, 'c_msg_m2_hora')).toBeUndefined();
    const blue = plan(p, { look: 'blue' });
    expect(blue.conflicts).toEqual([{ clipId: 'c_msg_m2_balao', what: expect.stringContaining('Mensagem 2') }]);
    expect(get<TitleClip>(set(p, { look: 'blue' }), 'c_msg_m2_balao').style.background).toBe('#ffee00');
    expect(get<TitleClip>(set(p, { look: 'blue', hand: 'replace' }), 'c_msg_m2_balao').style.background).toBe('#e9e9ee');
  });
  it('mensagem nova, tirada e foto; a conversa cresce no tempo', () => {
    const p = make();
    const keep = talk.map((_, i) => ({ id: `m${i + 1}` }));
    const q = set(p, { messages: [...keep, { who: 'them', photo: 'foto', at: 12 }] });
    expect(get(q, 'c').duration).toBeGreaterThan(get(p, 'c').duration);
    expect(get(q, 'c_msg_m4_foto').kind).toBe('image');
    expect(get(q, 'c_topo_nome').duration).toBe(get(q, 'c').duration);
    const r = set(q, { messages: [{ id: 'm1' }, { id: 'm3' }] });
    expect(r.clips.some((c) => /_m2|_m4/.test(c.id))).toBe(false);
    expect(r.clips.some((c) => c.kind === 'shape' && c.group && c.name === 'Mensagem 2')).toBe(true);
  });
  it('movida, salva, colada e no outro formato, continua uma conversa que se arruma', () => {
    const p = run(make(), [{ op: 'shiftClips', clipIds: ['c'], delta: 3 }]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(chatInfo(get(back, 'c'))).toEqual(chatInfo(get(p, 'c')));
    expect(plan(back, { name: chatInfo(get(p, 'c'))!.name }).ops).toHaveLength(1);
    expect(plan(back, { status: 'visto agora' }).conflicts).toEqual([]);
    const q = applyOps(p, [{ op: 'pasteClips', clips: snapshotClips(p, p.clips.map((c) => c.id)), at: 30 }]).project;
    const copy = q.clips.find((c) => c.id !== 'c' && chatInfo(c))!;
    const pl = planChat(q, { clipId: copy.id, messages: [{ id: 'm1', text: 'Outra' }, { id: 'm2' }, { id: 'm3' }] }, applied);
    expect(pl.conflicts).toEqual([]);
    const r = applyOps(q, pl.ops).project;
    expect(r.clips.filter((c) => c.kind === 'title' && c.text === 'Outra').every((c) => c.start >= 30)).toBe(true);
    expect(get<TitleClip>(r, 'c_msg_m1_balao').text).toBe(talk[0].text);
    const wide = run(p, [{ op: 'setFormat', width: 1920, height: 1080 }]);
    const w2 = plan(wide, { messages: [{ id: 'm1', text: 'Outra' }, { id: 'm2' }, { id: 'm3' }] });
    expect(w2.conflicts).toEqual([]);
  });
  it('os sons caem quando cada mensagem aparece, e podem ser desligados', () => {
    const p = make();
    const at = strokeSounds(p, 1).filter((s) => s.source.includes('pronto')).map((s) => [s.source, s.tl0 / 48000]);
    expect(at).toEqual([['tecla:pronto:enviada', expect.closeTo(3.2, 1)], ['tecla:pronto:pop', 5], ['tecla:pronto:enviada', 7]]);
    expect(strokeSounds(set(p, { sounds: false }), 1)).toEqual([]);
  });
  it('em grupo: o nome no primeiro balão de cada um, com a cor da pessoa, e o aviso no meio', () => {
    const p = make([{ who: 'me', text: 'Vou empreender!', at: 0 }, { who: 'them', from: 'Duda', text: 'kkk', at: 2 }, { who: 'them', from: 'Duda', text: 'boa', at: 3 }, { who: 'them', from: 'Léo', text: 'sério?', at: 4 }, { who: 'notice', text: 'anos depois', at: 6 }, { who: 'them', from: 'Léo', text: 'Sempre acreditei', at: 8 }]);
    const ink = (q: Project, id: string) => get<TitleClip>(q, `c_msg_${id}_nome`)?.style.color;
    expect(get<TitleClip>(p, 'c_msg_m2_nome').text).toBe('Duda');
    expect(ink(p, 'm3')).toBeUndefined();
    expect(ink(p, 'm4')).toBe(ink(p, 'm6'));
    expect(ink(p, 'm4')).not.toBe(ink(p, 'm2'));
    expect(get<TitleClip>(p, 'c_msg_m2_balao').style.box!.head).toBeGreaterThan(20);
    expect(get<TitleClip>(p, 'c_topo_status').text).toBe('Duda, Léo, você');
    expect(get<TitleClip>(p, 'c_digitando_m2').text).toBe('Duda está digitando...');
    expect(get(p, 'c_msg_m5').name).toBe('Aviso 5');
    expect(p.clips.some((c) => /m5_(hora|visto|nome)/.test(c.id))).toBe(false);
    // A cor de um não muda a do outro; o nome trocado fica com a cor dele; tirar o grupo tira os nomes.
    const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'].map((id) => ({ id }));
    const q = set(p, { people: { Duda: '#123456' } });
    expect([ink(q, 'm2'), ink(q, 'm4')]).toEqual(['#123456', ink(p, 'm4')]);
    const r = set(q, { messages: ids.map((m) => (m.id === 'm2' || m.id === 'm3' ? { ...m, from: 'Eduarda' } : m)), people: { Eduarda: '#123456' } });
    expect(chatInfo(get(r, 'c'))!.people).toEqual({ Eduarda: '#123456', Léo: ink(p, 'm4') });
    expect(chatInfo(get(parseProject(JSON.parse(JSON.stringify(r))), 'c'))).toEqual(chatInfo(get(r, 'c')));
    const alone = set(r, { messages: ids.map((m) => ({ ...m, from: null })) });
    expect(alone.clips.some((c) => /_nome$/.test(c.id) && c.id !== 'c_topo_nome')).toBe(false);
    expect(get<TitleClip>(alone, 'c_topo_status').text).toBe('online');
  });
  it('no tempo 0 a mensagem nova já está na tela; a de uma conversa de antes continua entrando', () => {
    const p = make([{ who: 'me', text: 'Oi', at: 0 }, { who: 'them', text: 'Olá', at: 3 }]);
    const m1 = get(p, 'c_msg_m1');
    expect([m1.props.opacity.keyframes.length, m1.props.scale.keyframes.length]).toEqual([0, 0]);
    expect(evalClipProp(get(p, 'c_lista'), 'y', 1)).toBeLessThan(-50);
    expect(evalClipProp(get(p, 'c_lista'), 'y', 1)).toBe(evalClipProp(get(p, 'c_lista'), 'y', 1.5));
    expect(strokeSounds(p, 1).filter((s) => s.source.includes('pronto'))).toHaveLength(1);
    // Gravada antes, sem o campo: nada muda ao abrir e mexer.
    const old = make([{ who: 'me', text: 'Oi', at: 0, shown: false }, { who: 'them', text: 'Olá', at: 3 }]);
    const back = parseProject(JSON.parse(JSON.stringify(old)));
    expect(chatInfo(get(back, 'c'))!.messages[0].shown).toBeUndefined();
    expect(get(set(back, { messages: [{ id: 'm1' }, { id: 'm2', text: 'Opa' }] }), 'c_msg_m1').props.opacity.keyframes.length).toBe(2);
    // Trazida para o 0, passa a já estar lá.
    expect(chatInfo(get(set(make(), { messages: [{ id: 'm1', at: 0 }, { id: 'm2' }, { id: 'm3' }] }), 'c'))!.messages[0]).toMatchObject({ shown: true, typed: false });
  });
  it('em cartão: a altura pedida, sem celular, campo nem teclado; volta ao celular inteira', () => {
    const p = make(talk, { height: 800 });
    const paper = get<ShapeClip>(p, 'c_papel').shape;
    expect(paper.height).toBeCloseTo(800, 0);
    expect(paper.width).toBeCloseTo(972, 0);
    expect(p.clips.some((c) => /_(campo|teclado|escrita|topo_hora|topo_bateria)/.test(c.id))).toBe(false);
    expect(get<ShapeClip>(set(p, { height: 600 }), 'c_papel').shape.height).toBeCloseTo(600, 0);
    const q = set(p, { frame: true });
    expect(chatInfo(get(q, 'c'))!.height).toBeUndefined();
    expect(get(q, 'c_teclado_m1')).toBeDefined();
    const plainChat = set(make(), {});
    const bare = (x: Project) => x.clips.map((c) => [c.id, c.start, c.duration, c.props.y?.value]).sort();
    expect(bare(q)).toEqual(bare(plainChat));
    // Virar cartão não é ajuste à mão, em nenhum tamanho de quadro.
    for (const [width, height] of [[1280, 720], [1080, 1920], [1920, 1080]]) {
      const x = createProject();
      x.settings = { width, height, fps: 30 };
      for (const scale of [0.3, 1]) expect(plan(run(x, [{ op: 'addChat', id: 'c', scale, messages: talk }]), { height: 400 }).conflicts).toEqual([]);
    }
  });
  it('recusa o pedido errado, com o motivo', () => {
    const bad = (o: object) => () => make(talk, o);
    expect(bad({ look: 'roxo' })).toThrow(/look/);
    expect(bad({ messages: [{ who: 'eu', text: 'x', at: 1 }] })).toThrow(/who/);
    expect(bad({ messages: [{ text: 'x' }] })).toThrow(/at/);
    expect(bad({ messages: [{ photo: 'nada', at: 1 }] })).toThrow(/mediaId/);
    expect(bad({ height: 50 })).toThrow(/height/);
    expect(bad({ people: { Ana: 'azul' } })).toThrow(/people/);
    expect(bad({ messages: [{ text: 'x', at: 2, shown: true }] })).toThrow(/shown/);
    expect(() => set(make(), { messages: [{ id: 'm9' }] })).toThrow(/m9/);
  });
});
