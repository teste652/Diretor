import { beforeEach, describe, expect, it, vi } from 'vitest';

/** O armazenamento do app, com limite de tamanho como o de verdade. */
function storage(limit = Infinity) {
  const map: Record<string, string> = {};
  const api = {
    getItem: (k: string) => map[k] ?? null,
    setItem: (k: string, v: string) => {
      const size = Object.entries(map).reduce((n, [a, b]) => n + (a === k ? 0 : b.length), v.length);
      if (size > api.limit) throw new Error('QuotaExceededError');
      map[k] = v;
    },
    removeItem: (k: string) => void delete map[k],
    limit,
  };
  // Object.keys(localStorage) lista as chaves guardadas.
  return new Proxy(api as typeof api & Record<string, unknown>, { ownKeys: () => Object.keys(map), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true, writable: true }) });
}
let store: ReturnType<typeof storage>;
const msg = (text: string) => ({ id: 0, time: 1, role: 'user' as const, text });
/** Como abrir o Diretor de novo: os módulos começam do zero, o armazenamento continua. */
const boot = async () => {
  vi.resetModules();
  return (await import('../src/renderer/chatRooms')).chatRooms;
};
const texts = (r: Awaited<ReturnType<typeof boot>>) => r.current().convos.claude.entries.map((e) => e.text);
const say = (r: Awaited<ReturnType<typeof boot>>, text: string) => {
  r.current().convos.claude.entries.push(msg(text));
  r.save(r.current());
};

beforeEach(() => {
  store = storage();
  vi.stubGlobal('localStorage', store);
});

describe('um chat para cada projeto', () => {
  it('cada projeto tem a sua conversa, também depois de reiniciar', async () => {
    let r = await boot();
    r.enter('C:\\Projetos\\GTA.diretor.json');
    say(r, 'faz o GTA');
    r.current().convos.claude.sessionId = 's-gta';
    r.save(r.current());
    r.enter('C:/Projetos/Anúncio.diretor.json');
    expect(texts(r)).toEqual([]);
    say(r, 'faz o anúncio');
    r.enter('c:/projetos/gta.diretor.json');
    expect(texts(r)).toEqual(['faz o GTA']);
    r = await boot();
    r.enter('C:/Projetos/Anúncio.diretor.json');
    expect(texts(r)).toEqual(['faz o anúncio']);
    expect(r.current().convos.claude.sessionId).toBeUndefined();
    r.enter('C:/Projetos/GTA.diretor.json');
    expect(r.current().convos.claude.sessionId).toBe('s-gta');
  });

  it('projeto novo começa vazio, e a conversa é gravada quando ele ganha arquivo e segue o nome', async () => {
    let r = await boot();
    r.enter('/p/a.json');
    say(r, 'da A');
    r.enter(null);
    expect(texts(r)).toEqual([]);
    say(r, 'do novo');
    const uid = r.current().uid;
    // Um arquivo com o mesmo nome, apagado por fora, tinha deixado conversa: não é deste projeto.
    store.setItem('diretor.chat.projeto:/p/projeto 2.json', JSON.stringify({ claude: { entries: [msg('velha')] } }));
    r.savedAs('/p/Projeto 2.json');
    r.savedAs('/p/Viagem.json');
    expect(r.current().uid).toBe(uid);
    r.moved('/p/a.json', '/p/b.json');
    r = await boot();
    r.enter('/p/viagem.json');
    expect(texts(r)).toEqual(['do novo']);
    r.enter('/p/projeto 2.json');
    expect(texts(r)).toEqual([]);
    r.enter('/p/a.json');
    expect(texts(r)).toEqual([]);
    r.enter('/p/b.json');
    expect(texts(r)).toEqual(['da A']);
  });

  it('excluir o projeto apaga a conversa, e uma resposta atrasada não traz ela de volta', async () => {
    const r = await boot();
    r.enter('/p/a.json');
    say(r, 'segredo');
    const gone = r.drop('/p/a.json');
    expect(gone.convos.claude.entries).toHaveLength(1);
    gone.convos.claude.entries.push(msg('atrasada'));
    r.save(gone);
    expect(Object.keys(store)).toEqual([]);
    r.enter('/p/a.json');
    expect(texts(r)).toEqual([]);
  });

  const old = (owners: unknown[]) => {
    store.setItem('diretor.chat', JSON.stringify({ claude: { sessionId: 's1', entries: [msg('conversa do GTA')] }, codex: { entries: [] }, owners }));
    store.setItem('diretor.propostas', JSON.stringify({ '/p/outro.json': { proposals: [{ id: 'prop_1' }] }, '/p/gta.json': { proposals: [{ id: 'prop_2' }] } }));
  };
  it('a conversa única de antes vai para o projeto em que a IA mexeu por último, não para o que abriu', async () => {
    old([['prop_1', 'claude'], ['prop_2', 'claude']]);
    const r = await boot();
    expect(r.hasOld()).toBe(true);
    r.enter('/p/Outro.json', ['/p/Outro.json', '/p/GTA.json']);
    expect(texts(r)).toEqual([]);
    r.enter('/p/GTA.json');
    expect(texts(r)).toEqual(['conversa do GTA']);
    expect(r.current().convos.claude.sessionId).toBe('s1');
    expect(r.hasOld()).toBe(false);
  });
  it('sem pista (ou com o projeto dela apagado), a conversa de antes vai para o primeiro que abrir, nunca para um novo', async () => {
    old([['prop_2', 'claude']]);
    const r = await boot();
    r.enter(null, ['/p/outro.json']);
    expect(texts(r)).toEqual([]);
    expect(r.hasOld()).toBe(true);
    r.enter('/p/outro.json', ['/p/outro.json']);
    expect(texts(r)).toEqual(['conversa do GTA']);
  });

  it('sem espaço, saem os prints e as mensagens mais antigas dos outros projetos; a conversa aberta é gravada', async () => {
    const r = await boot();
    r.enter('/p/a.json');
    for (let i = 0; i < 100; i++) r.current().convos.claude.entries.push(msg(`a${i} ${'x'.repeat(80)}`));
    r.save(r.current());
    store.setItem('diretor.chat.prints:/p/a.json', 'y'.repeat(2000));
    store.limit = 18_000;
    r.enter('/p/b.json');
    say(r, 'z'.repeat(9000));
    expect(store.getItem('diretor.chat.projeto:/p/b.json')).toContain('zzz');
    expect(store.getItem('diretor.chat.prints:/p/a.json')).toBeNull();
    const a = JSON.parse(store.getItem('diretor.chat.projeto:/p/a.json')!);
    expect(a.claude.entries).toHaveLength(30);
    expect(a.claude.entries.at(-1).text).toMatch(/^a99/);
  });
});
