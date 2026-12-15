import { describe, expect, it } from 'vitest';
import { eventsForAi, OutsideInbox } from '../src/core/outsideInbox';

describe('caixa do Claude de fora', () => {
  it('guarda o pedido até ele ler, entrega uma vez só e lembra quando leu', () => {
    const box = new OutsideInbox();
    const ev = box.push({ kind: 'prints_adjust', text: '  Ajuste os prints: 4. menos glitch  ', storyboardId: 'rot_1' }, 1000);
    expect(ev).toMatchObject({ id: 1, time: 1000, text: 'Ajuste os prints: 4. menos glitch', storyboardId: 'rot_1' });
    expect(box.unread()).toHaveLength(1);
    expect(box.take(2000).map((e) => e.id)).toEqual([1]);
    expect(box.unread()).toEqual([]);
    expect(box.get(1)?.readAt).toBe(2000);
    // Reler: as últimas continuam lá, sem mudar a hora em que ele leu.
    box.markRead(box.recent(), 9000);
    expect(box.get(1)?.readAt).toBe(2000);
  });

  it('acorda quem está esperando assim que chega um pedido; sem pedido, o tempo acaba; quem desistiu sai na hora', async () => {
    const box = new OutsideInbox();
    const waiting = box.wait(5000);
    box.push({ kind: 'message', text: 'deixa o neon mais forte' });
    expect(await waiting).toBe('event');
    // Já tem mensagem não lida: nem espera.
    expect(await box.wait(5000)).toBe('event');
    box.take();
    expect(await box.wait(20)).toBe('timeout');
    const ctrl = new AbortController();
    const cancelled = box.wait(5000, ctrl.signal);
    ctrl.abort();
    expect(await cancelled).toBe('cancelled');
  });

  it('volta como estava depois de reiniciar (o Diretor reinicia sozinho ao se atualizar) e continua a contagem', () => {
    const box = new OutsideInbox();
    box.push({ kind: 'storyboard_approved', text: 'Roteiro aprovado', storyboardId: 'rot_1' }, 1000);
    box.push({ kind: 'message', text: 'e a música?' }, 2000);
    box.markRead([box.events[0]], 1500);
    const again = new OutsideInbox(JSON.parse(JSON.stringify(box)));
    expect(again.unread().map((e) => e.text)).toEqual(['e a música?']);
    expect(again.push({ kind: 'message', text: 'outra' }).id).toBe(3);
    // Lixo no armazenamento não quebra nada.
    expect(new OutsideInbox({ events: [null, { id: 'x' }, 3] }).events).toEqual([]);
    expect(new OutsideInbox('lixo').events).toEqual([]);
  });

  it('guarda só as últimas 40', () => {
    const box = new OutsideInbox();
    for (let i = 0; i < 45; i++) box.push({ kind: 'message', text: `m${i}` });
    expect(box.events).toHaveLength(40);
    expect(box.events[0].text).toBe('m5');
  });

  it('para a IA: o tipo, há quantos minutos, o pedido inteiro e os ids', () => {
    const box = new OutsideInbox();
    box.push({ kind: 'prints_approved', text: 'Prints aprovados (rot_1)', storyboardId: 'rot_1', proposalId: 'prop_9' }, 0);
    box.push({ kind: 'message', text: 'mais rápido' }, 170_000);
    expect(eventsForAi(box.unread(), 200_000)).toEqual([
      { kind: 'prints_approved', minutesAgo: 3, text: 'Prints aprovados (rot_1)', storyboardId: 'rot_1', proposalId: 'prop_9' },
      { kind: 'message', minutesAgo: 1, text: 'mais rápido' },
    ]);
  });
});
