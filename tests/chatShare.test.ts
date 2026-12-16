import { describe, expect, it } from 'vitest';
import { CONTEXT_END, CONTEXT_START, contextForDiretor, diretorTalkSince, historyForAi, type SharedChatEntry, withContext } from '../src/core/chatShare';

// Um chat como o do Bruno: falou com o Claude do Diretor, depois com o Claude Desktop pelo mesmo chat.
const t0 = new Date(2026, 11, 15, 15, 50).getTime();
const min = (n: number) => t0 + n * 60_000;
const chat: SharedChatEntry[] = [
  { time: min(0), role: 'user', text: 'põe um título escrito GTA VI' },
  { time: min(1), role: 'assistant', text: 'Pus o título no começo.' },
  { time: min(2), role: 'info', text: 'O modelo mudou.' },
  { time: min(6), role: 'user', text: 'a bolinha do neon está atrasada, o glitch mais fino', outside: 1 },
  { time: min(7), role: 'error', text: 'O Claude Code parou.' },
  { time: min(8), role: 'user', text: 'e a logo 3D sem o pulo', outside: 2 },
];

describe('a conversa dos dois Claudes no chat do Diretor', () => {
  it('o Claude do Diretor recebe, antes da mensagem, o que a pessoa escreveu ao Claude Desktop depois da última resposta dele', () => {
    const ctx = contextForDiretor(chat, { fresh: false, since: min(1) });
    expect(ctx.startsWith(CONTEXT_START)).toBe(true);
    expect(ctx.endsWith(CONTEXT_END)).toBe(true);
    expect(ctx).toContain('Claude Desktop');
    expect(ctx).toContain('- (15:56) a bolinha do neon está atrasada, o glitch mais fino');
    expect(ctx).toContain('- (15:58) e a logo 3D sem o pulo');
    // O que ele mesmo viu (a conversa com ele), avisos e erros não se repetem.
    expect(ctx).not.toContain('GTA VI');
    expect(ctx).not.toContain('parou');
    // Já leu tudo: nada a contar.
    expect(contextForDiretor(chat, { fresh: false, since: min(8) })).toBe('');
  });

  it('se a conversa dele começa agora (a antiga sumiu), recebe a conversa até aqui, com quem falou com quem', () => {
    const ctx = contextForDiretor(chat, { fresh: true, since: min(8) });
    expect(ctx).toContain('Você não se lembra dela');
    expect(ctx).toContain('usuário → Claude do Diretor: põe um título escrito GTA VI');
    expect(ctx).toContain('Claude do Diretor: Pus o título no começo.');
    expect(ctx).toContain('usuário → Claude Desktop: e a logo 3D sem o pulo');
    expect(ctx).not.toContain('O modelo mudou');
    // Chat vazio: a mensagem vai sozinha.
    expect(contextForDiretor([], { fresh: true, since: 0 })).toBe('');
    expect(withContext('', 'oi')).toBe('oi');
    expect(withContext(ctx, 'faz o que eu pedi')).toMatch(/\[Fim do contexto\]\n\nMensagem do usuário agora:\nfaz o que eu pedi$/);
  });

  it('o contexto não cresce sem limite: mensagens longas são cortadas e ficam as mais novas', () => {
    const many: SharedChatEntry[] = Array.from({ length: 80 }, (_, i) => ({ time: min(i), role: 'user', text: `pedido ${i} ${'x'.repeat(900)}`, outside: i }));
    const ctx = contextForDiretor(many, { fresh: false, since: 0 });
    expect(ctx.length).toBeLessThan(9000);
    expect(ctx).toContain('pedido 79 ');
    expect(ctx).not.toContain('pedido 0 ');
    const long = contextForDiretor([{ time: min(1), role: 'user', text: 'y'.repeat(5000), outside: 1 }], { fresh: false, since: 0 });
    expect(long).toContain('…');
    expect(long.length).toBeLessThan(2000);
  });

  it('get_chat_history: as últimas mensagens, da mais antiga para a mais nova, sem avisos', () => {
    const h = historyForAi(chat, 20, min(10));
    expect(h.map((m) => m.who)).toEqual(['usuário → Claude do Diretor', 'Claude do Diretor', 'usuário → Claude Desktop', 'usuário → Claude Desktop']);
    expect(h[0]).toEqual({ who: 'usuário → Claude do Diretor', minutesAgo: 10, text: 'põe um título escrito GTA VI' });
    expect(historyForAi(chat, 1, min(10)).map((m) => m.text)).toEqual(['e a logo 3D sem o pulo']);
  });

  it('o Claude Desktop recebe só a conversa com o Claude do Diretor que ainda não viu', () => {
    const later: SharedChatEntry[] = [...chat, { time: min(12), role: 'user', text: 'agora deixa a logo maior' }, { time: min(13), role: 'assistant', text: 'Deixei a logo 20% maior.' }];
    expect(diretorTalkSince(later, min(8), min(14))).toEqual([
      { who: 'usuário → Claude do Diretor', minutesAgo: 2, text: 'agora deixa a logo maior' },
      { who: 'Claude do Diretor', minutesAgo: 1, text: 'Deixei a logo 20% maior.' },
    ]);
    // O que ele mesmo recebeu pela caixa dele não volta como conversa do outro.
    expect(diretorTalkSince(later, min(1), min(14)).some((m) => m.who === 'usuário → Claude Desktop')).toBe(false);
    expect(diretorTalkSince(later, min(13), min(14))).toEqual([]);
  });
});
