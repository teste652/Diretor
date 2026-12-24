import { describe, expect, it } from 'vitest';
import { isWorkCall, REOPEN_WINDOW_MS, type ReadyContext, type UpdateMarker, readMarker, readyDecision, updateErrorText } from '../src/shared/update';

const ctx = (c: Partial<ReadyContext> = {}): ReadyContext => ({ home: false, projectOpen: true, untouched: false, busy: null, auto: true, ...c });

describe('readyDecision (versão nova pronta)', () => {
  it('na tela Projetos reinicia sozinho', () => {
    expect(readyDecision(ctx({ home: true }))).toBe('auto');
    // Com um projeto aberto atrás da tela Projetos também (ele já está salvo).
    expect(readyDecision(ctx({ home: true, projectOpen: true }))).toBe('auto');
  });

  it('com o projeto aberto e nada mexido ainda, reinicia sozinho (e reabre o projeto)', () => {
    expect(readyDecision(ctx({ untouched: true }))).toBe('auto');
  });

  it('no meio de uma edição, pergunta', () => {
    expect(readyDecision(ctx())).toBe('ask');
    expect(readyDecision(ctx({ busy: 'Exportando um vídeo' }))).toBe('ask');
  });

  it('com algo em andamento na tela Projetos, espera terminar', () => {
    expect(readyDecision(ctx({ home: true, busy: 'Exportando um vídeo' }))).toBe('wait');
    expect(readyDecision(ctx({ untouched: true, busy: 'Baixando vídeos' }))).toBe('wait');
  });

  it('uma versão que já não pegou uma vez só instala com a pessoa pedindo', () => {
    expect(readyDecision(ctx({ home: true, auto: false }))).toBe('ask');
  });
});

describe('readMarker (ao abrir, depois de reiniciar para atualizar)', () => {
  const now = 1_800_000_000_000;
  const spot = { project: 'C:\\Users\\Bruno\\Documents\\Diretor\\Projetos\\Projeto 1.diretor.json', page: 'cor', time: 12.5 };
  const m = (x: Partial<UpdateMarker> = {}): UpdateMarker => ({ from: '0.1.247', to: '0.1.248', installing: true, spot, at: now - 40_000, ...x });

  it('atualizou: avisa e volta ao mesmo projeto, tela e ponto', () => {
    expect(readMarker(m(), '0.1.248', now)).toEqual({ updatedTo: '0.1.248', reopen: spot, failed: null });
  });

  it('instalou ao fechar (horas depois): só avisa, sem reabrir', () => {
    expect(readMarker(m({ installing: false, spot: null, at: now - 5 * 3600_000 }), '0.1.248', now)).toEqual({ updatedTo: '0.1.248', reopen: null, failed: null });
    // Reinício para instalar, mas o Diretor só abriu muito depois: não reabre sozinho.
    expect(readMarker(m({ at: now - REOPEN_WINDOW_MS - 1 }), '0.1.248', now).reopen).toBeNull();
  });

  it('reiniciou para instalar e continua na versão antiga: não tenta sozinho de novo', () => {
    expect(readMarker(m(), '0.1.247', now)).toEqual({ updatedTo: null, reopen: spot, failed: '0.1.248' });
  });

  it('só baixou (sem reiniciar) e o Diretor abriu de novo sem instalar: nada', () => {
    expect(readMarker(m({ installing: false, spot: null }), '0.1.247', now)).toEqual({ updatedTo: null, reopen: null, failed: null });
  });

  it('marca estragada ou ausente: nada', () => {
    expect(readMarker(null, '0.1.248', now)).toEqual({ updatedTo: null, reopen: null, failed: null });
    expect(readMarker({} as UpdateMarker, '0.1.248', now)).toEqual({ updatedTo: null, reopen: null, failed: null });
  });
});

describe('updateErrorText', () => {
  it('sem internet', () => {
    expect(updateErrorText(new Error('net::ERR_INTERNET_DISCONNECTED'))).toMatch(/Sem internet/);
    expect(updateErrorText(new Error('getaddrinfo ENOTFOUND github.com'))).toMatch(/Sem internet/);
  });
  it('outros erros viram uma frase curta', () => {
    expect(updateErrorText(new Error('HttpError: 404 Not Found'))).toMatch(/GitHub/);
    expect(updateErrorText(new Error('sha512 checksum mismatch'))).toMatch(/defeito/);
    expect(updateErrorText('???')).toMatch(/Tente de novo/);
  });
});

describe('isWorkCall (o Claude de fora no meio de um trabalho segura a atualização)', () => {
  it('editar e conferir contam; ficar na escuta, não', () => {
    expect(['propose_edit', 'preview_visual_edit', 'check_behind_person', 'get_context'].map(isWorkCall)).toEqual([true, true, true, true]);
    expect(['get_user_messages', 'get_chat_history', 'status', 'export_status'].map(isWorkCall)).toEqual([false, false, false, false]);
  });
});
