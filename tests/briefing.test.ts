// Briefing antes da IA editar: pedidos vagos de criar um vídeo viram um resumo completo.
import { describe, expect, it } from 'vitest';
import { analyzeRequest, BRIEF_HEADER, type BriefContext, composeBriefedPrompt, COVER_BEFORE, durationFromText, isCreationRequest, MAX_QUESTIONS, nameScore } from '../src/core/briefing';
import { INSTRUCTIONS } from '../src/main/assistant';

/** O pedido do Bruno que motivou o briefing. */
const BRUNO =
  'use o video editor showreel que está em midia para me criar um parecido de 15 segundos, o video tem que seguir toda a receita do editor showreel, as animações as cores e imagens proprias para edição de video, não pegue icones apenas imagens relacionadas a edição como computador, também pode enfeitar com algumas imagens cinematográficas, só use video ok, faça uma correção de contraste e saturação para ficar profissional o video tem que ter bastante legendas e efeitos mostrando a edição profissional antes de terminar compare com o da midia e veja se eles estão realmente parecidos';

const ctx = (over: Partial<BriefContext> = {}): BriefContext => ({
  width: 1080,
  height: 1920,
  formatChosen: true,
  clipCount: 0,
  media: [
    { name: 'Video-Editor-Showreel.mp4', duration: 31.2, width: 1080, height: 1920, hasAudio: true },
    { name: 'praia.mp4', duration: 12, width: 1920, height: 1080, hasAudio: false },
  ],
  ...over,
});

describe('quando o cartão aparece', () => {
  it('edições pontuais seguem direto', () => {
    for (const t of ['anima o título entrando suave, igual à imagem', 'agora mais devagar', 'exporta para o TikTok e para o YouTube', 'faz uma entrada suave no título', 'corta as respirações']) {
      expect(isCreationRequest(t), t).toBe(false);
      expect(analyzeRequest(t, ctx()).needed, t).toBe(false);
    }
  });
  it('pedido de criar um vídeo inteiro passa pelo resumo', () => {
    expect(isCreationRequest('cria um vídeo de 15 segundos sobre café')).toBe(true);
    expect(isCreationRequest('faça uma vinheta para o meu canal')).toBe(true);
    expect(analyzeRequest('cria um vídeo sobre café', ctx()).needed).toBe(true);
  });
});

describe('o pedido do Bruno', () => {
  const brief = analyzeRequest(BRUNO, ctx());
  const item = (id: string) => brief.items.find((i) => i.id === id);
  const question = (id: string) => brief.questions.find((q) => q.id === id);

  it('acha a referência na Mídia pelo nome', () => {
    expect(nameScore(BRUNO, 'Video-Editor-Showreel.mp4')).toBe(1);
    expect(item('referencia')?.value).toContain('Video-Editor-Showreel.mp4');
    expect(item('referencia')?.source).toBe('midia');
  });
  it('lê a duração, a cor, o tema, o que evitar e a conferência', () => {
    expect(item('duracao')?.value).toBe('15 s exatos.');
    expect(item('cor')?.value).toMatch(/contraste.*saturação/);
    expect(item('tema')?.value).toMatch(/edição/);
    expect(item('evitar')?.value).toBe('icones');
    expect(item('conferir')?.value).toContain('Video-Editor-Showreel.mp4');
    expect(item('formato')?.value).toMatch(/9:16/);
  });
  it('4:3 escrito vale mais que o nome da rede, mas não que outra proporção escrita', () => {
    const fmt = (t: string) => analyzeRequest(t, ctx()).items.find((i) => i.id === 'formato')?.value;
    expect(fmt('Cria um vídeo para o Reels em 4:3 com 15 segundos')).toMatch(/4:3 deitado, 1440×1080/);
    expect(fmt('Cria um vídeo em 9:16 a partir desse 4:3')).toMatch(/9:16/);
  });
  it('"imagens cinematográficas" com "só use vídeo" vira pergunta', () => {
    const q = question('midia');
    expect(q).toBeDefined();
    expect(q!.options.map((o) => o.label)).toEqual(expect.arrayContaining(['Só os vídeos da Mídia']));
    expect(item('midia')).toBeUndefined();
  });
  it('"bastante legendas" sem texto escrito vira pergunta, com quantidade em número', () => {
    const q = question('textos');
    expect(q).toBeDefined();
    expect(q!.options[q!.recommended].value).toMatch(/\d+ a \d+ textos/);
    expect(item('efeitos')?.value).toMatch(/Muitos efeitos/);
  });
  it('no máximo 3 perguntas', () => {
    expect(brief.questions.length).toBeLessThanOrEqual(MAX_QUESTIONS);
    expect(brief.needed).toBe(true);
  });
  it('o texto enviado leva o pedido e o resumo com as respostas', () => {
    const out = composeBriefedPrompt(BRUNO, brief, { midia: 'Só clipes de vídeo da Mídia: nenhuma foto baixada nem imagem parada.' }, { musica: '' });
    expect(out.startsWith(BRUNO)).toBe(true);
    expect(out).toContain(BRIEF_HEADER);
    expect(out).toContain('nenhuma foto baixada');
    expect(out).not.toContain('**Música:**');
    // Sem resposta, vale a opção recomendada.
    expect(out).toContain(question('textos')!.options[0].value);
  });
});

describe('lacunas de formato e referência', () => {
  it('projeto sem formato e sem mídia: pergunta o formato', () => {
    const b = analyzeRequest('cria um vídeo sobre café', ctx({ formatChosen: false, media: [] }));
    expect(b.questions.map((q) => q.id)).toContain('formato');
  });
  it('referência com outro formato do projeto escolhido: pergunta', () => {
    const b = analyzeRequest(BRUNO, ctx({ width: 1920, height: 1080 }));
    expect(b.questions.map((q) => q.id)).toContain('formato');
  });
  it('pede para ser parecido com um vídeo da Mídia sem dizer qual: pergunta qual', () => {
    const b = analyzeRequest('cria um vídeo parecido com o que está na mídia', ctx());
    const q = b.questions.find((x) => x.id === 'referencia');
    expect(q?.options.map((o) => o.label)).toContain('Video-Editor-Showreel.mp4');
  });
  it('texto já escrito não vira pergunta', () => {
    const b = analyzeRequest('cria um vídeo com a legenda "Edite como profissional"', ctx());
    expect(b.questions.find((q) => q.id === 'textos')).toBeUndefined();
  });
  it('preserva uma cena de luz sem impor letreiros, brilho geral ou ritmo de anúncio', () => {
    const pedido = 'Crie um vídeo de 10 s de uma TV de tubo em fundo preto. A tela acende e ilumina só a área próxima. Use brilho fraco e S suave.';
    const b = analyzeRequest(pedido, ctx());
    expect(b.items.some((item) => item.id === 'textos' || item.id === 'efeitos')).toBe(false);
    expect(b.items.find((item) => item.id === 'estilo')?.value).toContain('pausas intencionais');
    expect(composeBriefedPrompt(pedido, b, {})).toMatch(/^Crie um vídeo de 10 s.*S suave\./);
    const semTextos = analyzeRequest(`${pedido} Sem texto na tela.`, ctx());
    expect(semTextos.questions.some((q) => q.id === 'textos')).toBe(false);
    expect(semTextos.items.find((item) => item.id === 'textos')?.source).toBe('pedido');
  });
  it('duração em vários jeitos', () => {
    expect(durationFromText('um vídeo de 30s')).toBe(30);
    expect(durationFromText('um vídeo de 1 minuto')).toBe(60);
    expect(durationFromText('sem tempo')).toBeNull();
  });
});

describe('título e thumb antes do vídeo', () => {
  it('sem título nem thumb no projeto, é a primeira pergunta, fechada, com "Fazer antes" recomendado', () => {
    const b = analyzeRequest(BRUNO, ctx({ cover: { started: false } }));
    expect(b.questions[0]).toMatchObject({ id: 'capa', closed: true, recommended: 0 });
    expect(b.questions[0].options.map((o) => o.label)).toEqual(['Fazer antes', 'Depois']);
    expect(b.needed).toBe(true);
    // "Depois" não escreve nada no pedido; "Fazer antes" leva para a tela, e também não vai para a IA.
    expect(composeBriefedPrompt(BRUNO, b, { capa: '' })).not.toContain('Título e thumb');
    expect(composeBriefedPrompt(BRUNO, b, { capa: COVER_BEFORE })).not.toContain('Título e thumb');
  });
  it('não pergunta quando o pedido já fala da thumb, quando a pessoa já começou, ou em ajuste pontual', () => {
    expect(analyzeRequest('cria um vídeo de 15 segundos e depois a thumb', ctx({ cover: { started: false } })).questions.some((q) => q.id === 'capa')).toBe(false);
    expect(analyzeRequest(BRUNO, ctx({ cover: { started: true } })).questions.some((q) => q.id === 'capa')).toBe(false);
    expect(analyzeRequest(BRUNO, ctx()).questions.some((q) => q.id === 'capa')).toBe(false);
    expect(analyzeRequest('anima o título', ctx({ cover: { started: false } })).questions).toEqual([]);
  });
  it('vídeo curto: não pergunta; o título já escolhido continua valendo', () => {
    const capa = (c: Partial<BriefContext>, t = BRUNO) => analyzeRequest(t, ctx({ cover: { started: false }, ...c })).questions.some((q) => q.id === 'capa');
    expect(capa({ short: true })).toBe(false);
    expect(capa({ short: false })).toBe(true);
    expect(capa({ formatChosen: false }, 'cria um Reels de 15 segundos')).toBe(false);
    expect(analyzeRequest(BRUNO, ctx({ short: true, cover: { title: 'X', started: true } })).items.some((i) => i.id === 'capa')).toBe(true);
  });
  it('com o título escolhido, ele entra no resumo para o vídeo cumprir', () => {
    const b = analyzeRequest(BRUNO, ctx({ cover: { title: 'Comprei todos os salgados dessa loja', started: true } }));
    expect(b.questions.some((q) => q.id === 'capa')).toBe(false);
    expect(b.items.find((i) => i.id === 'capa')).toMatchObject({ source: 'projeto' });
    const out = composeBriefedPrompt(BRUNO, b, {});
    expect(out).toContain('**Título e thumb:** O vídeo já tem o título “Comprei todos os salgados dessa loja”');
  });
});

describe('a IA segue o resumo', () => {
  it('as instruções do chat explicam o resumo confirmado', () => {
    expect(INSTRUCTIONS).toContain(BRIEF_HEADER);
  });
});
