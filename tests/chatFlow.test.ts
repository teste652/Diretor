import { describe, expect, it } from 'vitest';
import { appliedSince, type FlowState, flowSteps, flowView, scrollForCard } from '../src/core/chatFlow';

const base: FlowState = { flow: null, briefPending: false, running: false, storyboard: null, proposal: null, contextRequest: false, applied: 0, ai: 'Claude' };
const video = (over: Partial<FlowState> = {}, steps = flowSteps({ brief: true, storyboard: true, autoApply: false })): FlowState => ({
  ...base,
  flow: { steps, startedAt: 1000 },
  ...over,
});
const states = (v: ReturnType<typeof flowView>) => v?.steps?.map((s) => `${s.id}:${s.state}`).join(' ');

describe('etapas do pedido no chat', () => {
  it('só entram as etapas ligadas', () => {
    expect(flowSteps({ brief: true, storyboard: true, autoApply: false })).toEqual(['resumo', 'roteiro', 'montagem', 'revisao']);
    expect(flowSteps({ brief: false, storyboard: true, autoApply: true })).toEqual(['roteiro', 'montagem']);
    expect(flowSteps({ brief: true, storyboard: false, autoApply: true })).toEqual(['resumo', 'montagem']);
  });

  it('nada para guiar: sem pedido em andamento e sem decisão pendente', () => {
    expect(flowView(base)).toBeNull();
    // Pedido simples com a IA trabalhando: os pontinhos do chat bastam.
    expect(flowView({ ...base, running: true })).toBeNull();
  });

  it('vídeo novo: resumo → roteiro → montagem → revisão, dizendo onde clicar', () => {
    const resumo = flowView(video({ briefPending: true }))!;
    expect(resumo.turn).toBe('you');
    expect(resumo.target).toBe('brief');
    expect(resumo.detail).toMatch(/Enviar com este resumo/);
    expect(states(resumo)).toBe('resumo:current roteiro:todo montagem:todo revisao:todo');

    const preparando = flowView(video({ running: true }))!;
    expect(preparando.turn).toBe('ai');
    expect(preparando.title).toBe('Claude está preparando o roteiro…');
    expect(states(preparando)).toBe('resumo:done roteiro:current montagem:todo revisao:todo');

    const roteiro = flowView(video({ storyboard: 'pending' }))!;
    expect(roteiro.target).toBe('storyboard');
    expect(roteiro.detail).toMatch(/Aprovar e montar/);
    expect(states(roteiro)).toBe('resumo:done roteiro:current montagem:todo revisao:todo');
    // Com os prints de cada momento, o guia pede para conferir os prints (e diz como pedir ajuste).
    const prints = flowView(video({ storyboard: 'pending', storyboardShots: true }))!;
    expect(prints.title).toBe('Confira os prints de cada momento');
    expect(prints.detail).toMatch(/Aprovar e montar.*ajuste embaixo do print/);
    expect(states(prints)).toBe(states(roteiro));

    const montando = flowView(video({ storyboard: 'approved', running: true, ai: 'Codex' }))!;
    expect(montando.title).toBe('Codex está montando o vídeo…');
    expect(states(montando)).toBe('resumo:done roteiro:done montagem:current revisao:todo');

    const revisao = flowView(video({ storyboard: 'approved', proposal: 'draft', proposalStep: { current: 2, total: 3 } }))!;
    expect(revisao.target).toBe('proposal');
    expect(revisao.title).toBe('Revise a edição (etapa 2 de 3)');
    expect(states(revisao)).toBe('resumo:done roteiro:done montagem:done revisao:current');

    const pronto = flowView(video({ storyboard: 'approved', applied: 1 }))!;
    expect(pronto.turn).toBe('done');
    expect(pronto.detail).toMatch(/clique num trecho do roteiro/);
    expect(pronto.detail).toMatch(/“Tudo pronto” faz o vídeo final/);
    expect(states(pronto)).toBe('resumo:done roteiro:done montagem:done revisao:done');
  });

  it('com Aplicar direto, a montagem já é o fim', () => {
    const steps = flowSteps({ brief: false, storyboard: true, autoApply: true });
    expect(states(flowView(video({ storyboard: 'approved', running: true }, steps)))).toBe('roteiro:done montagem:current');
    expect(flowView(video({ storyboard: 'approved', applied: 2 }, steps))!.turn).toBe('done');
  });

  it('a IA parou sem roteiro nem edição: a vez é da pessoa responder', () => {
    const v = flowView(video({}))!;
    expect(v.turn).toBe('you');
    expect(v.title).toBe('Claude respondeu');
    expect(v.target).toBeNull();
  });

  it('roteiro do Claude de fora: depois do ajuste mandado ou do roteiro aprovado, a vez é dele (não "responda na caixa")', () => {
    const steps = flowSteps({ brief: false, storyboard: true, autoApply: true });
    const sent = flowView(video({ storyboard: 'pending', storyboardShots: true, storyboardSent: true, outside: true }, steps))!;
    expect(sent.turn).toBe('ai');
    expect(sent.title).toBe('Esperando os prints novos');
    expect(sent.target).toBeNull();
    expect(states(sent)).toBe('roteiro:current montagem:todo');
    const approved = flowView(video({ storyboard: 'approved', outside: true }, steps))!;
    expect(approved.turn).toBe('ai');
    expect(approved.title).toBe('Esperando o Claude Desktop');
    expect(states(approved)).toBe('roteiro:done montagem:current');
    // Montado (os prints aprovados já aplicam as etapas): acabou, como no chat do Diretor.
    expect(flowView(video({ storyboard: 'approved', outside: true, applied: 1 }, steps))!.turn).toBe('done');
  });

  it('revisão que aparece no meio (Aplicar direto desligado depois) entra na ordem', () => {
    const steps = flowSteps({ brief: true, storyboard: false, autoApply: true });
    expect(states(flowView(video({ proposal: 'draft' }, steps)))).toBe('resumo:done montagem:done revisao:current');
  });

  it('pedido simples com rascunho ou pedido de licença: só o aviso, sem etapas', () => {
    const draft = flowView({ ...base, proposal: 'draft' })!;
    expect(draft.steps).toBeNull();
    expect(draft.target).toBe('proposal');
    const stale = flowView({ ...base, proposal: 'stale' })!;
    expect(stale.detail).toMatch(/Refazer com contexto atual/);
    const ctx = flowView({ ...base, running: true, contextRequest: true })!;
    expect(ctx.target).toBe('context');
    expect(ctx.turn).toBe('you');
  });

  it('conta só as edições aceitas ou aplicadas depois do início', () => {
    const log = [
      { time: 500, kind: 'decision', text: 'Aceito: Antes' },
      { time: 1500, kind: 'decision', text: 'Aplicado: Corte (Ctrl+Z desfaz)' },
      { time: 1600, kind: 'decision', text: 'Descartado: Outro' },
      { time: 1700, kind: 'tool', text: 'Aceito: não é decisão' },
      { time: 1800, kind: 'decision', text: 'Aceito: Fecho' },
    ];
    expect(appliedSince(log, 1000)).toBe(2);
  });
});

describe('rolar até o cartão', () => {
  const view = { scrollTop: 0, height: 400, reserved: 50 };
  it('cartão que cabe aparece inteiro, encostado embaixo', () => {
    expect(scrollForCard({ top: 900, bottom: 1100 }, view)).toBe(1100 + 8 - 400);
  });
  it('cartão maior que a área mostra o começo dele, abaixo da barra do alto', () => {
    expect(scrollForCard({ top: 900, bottom: 1600 }, view)).toBe(900 - 50 - 8);
  });
  it('nunca rola para antes do começo', () => {
    expect(scrollForCard({ top: 10, bottom: 100 }, view)).toBe(0);
  });
});
