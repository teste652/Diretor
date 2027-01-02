// Teste de ponta a ponta do MCP: cliente MCP real (como o Claude Desktop) →
// servidor stdio compilado → ponte local com token → sessão do editor.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleBridge } from '../src/core/api';
import { findClip } from '../src/core/model';
import { keyframeGroups } from '../src/core/properties';
import { EditorSession } from '../src/core/session';
import { startBridge } from '../src/main/bridge';

const dir = mkdtempSync(join(tmpdir(), 'diretor-mcp-'));
const bridgeFile = join(dir, 'bridge.json');
const session = new EditorSession();
let close: () => void;
let client: Client;
const exportCalls: { m: string; p: unknown }[] = [];
const photoCalls: { m: string; p: unknown }[] = [];

const waitersOf = (s: EditorSession) => (s as unknown as { waiters: unknown[] }).waiters.length;
async function until(cond: () => boolean, ms = 3000) {
  for (const t0 = Date.now(); !cond(); ) {
    if (Date.now() - t0 > ms) throw new Error('condição não aconteceu a tempo');
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function tool(name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
  return JSON.parse(r.content[0].text);
}

beforeAll(async () => {
  execSync('node scripts/build-main.mjs', { stdio: 'ignore' });
  session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 't1', text: 'EM MOVIMENTO', duration: 5 } }]);
  session.setSelection({ clipIds: ['t1'] });
  // Exportar mora na interface do editor (fila e ffmpeg): aqui só se confere o que chega a ela.
  const b = await startBridge(bridgeFile, async (m, p, signal, client) => {
    if (m === 'export_video' || m === 'export_status') {
      exportCalls.push({ m, p });
      return { queued: true };
    }
    // Fotos da internet moram na interface (busca por IPC e importação): aqui só a forma do repasse.
    // Importar do computador mora na interface (o processo principal confere o caminho): aqui só o repasse.
    if (m === 'import_media') {
      photoCalls.push({ m, p });
      return { mediaId: 'med_logo', name: 'Brilho logo VI.mp4', kind: 'video', duration: 0.9, w: 1080, h: 1920, fps: 60, hasAudio: false };
    }
    if (m === 'search_photos' || m === 'add_photo') {
      photoCalls.push({ m, p });
      return m === 'search_photos' ? { provider: 'openverse', photos: [] } : { mediaId: 'med_x', name: 'foto.jpg' };
    }
    if (m === 'inspect_stock_photos') {
      photoCalls.push({ m, p });
      return { photos: [
        { photoId: 'openverse:abc', preview: { mimeType: 'image/png', data: 'cG5n' } },
        { photoId: 'openverse:stale', error: 'A miniatura não está disponível.' },
      ] };
    }
    if (m === 'inspect_image_media') return {
      media: { id: (p as { mediaId: string }).mediaId, name: 'TV.png', width: 600, height: 400 },
      transparency: { kind: 'checkerboard', alphaCoverage: 0, checkerboardEdges: 4 },
      png: 'cG5n',
    };
    // O Electron testa o PNG real. Aqui o servidor recebe a forma da resposta do renderer.
    if (m === 'create_visual_reference') return { times: [0], png: 'cG5n' };
    if (m === 'preview_visual_edit') {
      const { mediaIds } = p as { mediaIds?: string[] };
      return {
        times: [0], png: 'cG5n',
        // Todas as mídias entram com os pixels reais: uma que não abriu e ninguém pediu não trava a proposta.
        mediaErrors: [{ id: 'outra', message: 'Arquivo não encontrado' }, ...(mediaIds?.includes('missing') ? [{ id: 'missing', message: 'Arquivo não encontrado' }] : [])],
      };
    }
    if (m === 'inspect_reference_video') return {
      times: [0.5],
      media: { id: 'm1', name: (p as { video: string }).video, duration: 3 },
      png: 'cG5n',
    };
    if (m === 'analyze_reference_video') return { media: { id: 'm1', name: 'ref.mp4', duration: 9 }, analysis: { recipe: ['Ritmo rápido'] }, times: [1], png: 'cG5n' };
    if (m === 'review_edit') return { ok: false, issues: [{ kind: 'parado' }], echo: p, times: [4], png: 'cG5n' };
    if (m === 'render_draft') {
      const { checkId } = p as { checkId?: string };
      if (!checkId) return { state: 'pending', checkId: 'chk_1', progress: 40, retryAfterSeconds: 5 };
      return { state: 'done', checkId, ok: false, issues: [{ n: 1, kind: 'troca', t: 5 }], pairs: [1], png: 'c2hlZXQ=', pairsPng: 'cGFpcnM=' };
    }
    if (m === 'propose_edit' && (p as { requestId?: string }).requestId === 'visual-check') return { forwarded: true };
    // O roteiro com etapas: a interface tira os prints e devolve a folha junto.
    if (m === 'propose_storyboard') return { id: 'rot_1', status: 'shown', echo: p, ...((p as { steps?: unknown }).steps ? { prints: 2, png: 'cHJpbnRz' } : {}) };
    // A caixa do Claude de fora mora na interface: aqui só a forma do repasse.
    if (m === 'get_user_messages') return { messages: [{ kind: 'prints_adjust', minutesAgo: 0, text: 'Ajuste os prints: menos glitch' }], echo: p };
    // A conversa do chat também mora na interface.
    if (m === 'get_chat_history') return { messages: [{ who: 'usuário → Claude do Diretor', minutesAgo: 3, text: 'deixa a logo maior' }], echo: p, client };
    return handleBridge(session, m, p, signal);
  });
  close = b.close;
  client = new Client({ name: 'teste', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ['dist/mcp/server.cjs'], env: { ...process.env, DIRETOR_BRIDGE_FILE: bridgeFile } as Record<string, string> }),
  );
}, 30_000);

afterAll(async () => {
  await client?.close();
  close?.();
});

describe('servidor MCP', () => {
  it('lista as ferramentas', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_photo', 'add_sound', 'add_style', 'analyze_reference_video', 'answer_phone_change', 'bring_moment', 'cancel_proposal', 'check_behind_person', 'check_short_script', 'check_short_video', 'compare_videos', 'create_cover', 'create_project', 'create_visual_reference', 'editor_status', 'export_status', 'export_video',
      'find_beats', 'find_breaths', 'find_flashes', 'find_moments', 'get_chat_history', 'get_context', 'get_moments', 'get_phone_marks', 'get_proposal', 'get_short_checks', 'get_speech', 'get_styles', 'get_user_messages', 'import_media', 'inspect_color_key', 'inspect_image_media', 'inspect_reference_video', 'inspect_stock_photos', 'list_projects', 'load_corners',
      'open_project', 'preview_visual_edit', 'propose_edit', 'propose_storyboard', 'render_draft', 'review_edit', 'save_sound', 'search_photos', 'search_sounds', 'send_to_phone', 'separate_photo', 'set_phone_progress', 'suggest_covers', 'track_mask_edge', 'track_object', 'track_point', 'track_scene3d',
    ]);
  });

  it('nenhuma ferramenta usa lista de formatos em items (o Claude de fora recusa a ferramenta inteira)', async () => {
    const bad: string[] = [];
    const walk = (v: unknown, where: string) => {
      if (!v || typeof v !== 'object') return;
      for (const [k, x] of Object.entries(v)) {
        if ((k === 'items' && Array.isArray(x)) || k === 'prefixItems') bad.push(`${where}.${k}`);
        walk(x, `${where}.${k}`);
      }
    };
    const { tools } = await client.listTools();
    for (const t of tools) walk(t.inputSchema, t.name);
    expect(bad).toEqual([]);
    const region = (tools.find((t) => t.name === 'review_edit')!.inputSchema.properties as Record<string, unknown>).region;
    expect(region).toMatchObject({ type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 });
  });

  it('preview_visual_edit e review_edit recebem o pedaço do quadro (region) e recusam um pedaço pequeno demais', async () => {
    expect(await tool('review_edit', { region: [0, 0, 1080, 1920] })).toMatchObject({ echo: { region: [0, 0, 1080, 1920] } });
    const small = (await client.callTool({ name: 'review_edit', arguments: { region: [0, 0, 4, 1920] } })) as { isError?: boolean };
    expect(small.isError).toBe(true);
  });

  it('Claude de fora: lê o que o usuário fez no Diretor para ele (get_user_messages), e as instruções ensinam a esperar por ali', async () => {
    expect(client.getInstructions()).toMatch(/get_user_messages/);
    expect(await tool('get_user_messages', { waitSeconds: 30 })).toEqual({
      messages: [{ kind: 'prints_adjust', minutesAgo: 0, text: 'Ajuste os prints: menos glitch' }],
      echo: { waitSeconds: 30 },
    });
    expect(await tool('get_user_messages', { recent: true })).toMatchObject({ echo: { recent: true } });
    // O chat do painel recebe essas coisas como mensagens da conversa: a ferramenta nem aparece para ele.
    const panel = new Client({ name: 'chat-de-teste', version: '1' });
    await panel.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['dist/mcp/server.cjs'],
      env: { ...process.env, DIRETOR_BRIDGE_FILE: bridgeFile, DIRETOR_CLIENT: 'claude' } as Record<string, string>,
    }));
    try {
      const names = (await panel.listTools()).tools.map((t) => t.name);
      for (const only of ['get_user_messages', 'list_projects', 'create_project', 'open_project']) expect(names).not.toContain(only);
      expect(panel.getInstructions()).not.toMatch(/get_user_messages/);
    } finally {
      await panel.close();
    }
  });

  it('os dois Claudes leem a mesma conversa do chat do Diretor (get_chat_history), cada um marcado como é', async () => {
    // O Claude de fora: as instruções dizem que a conversa com o Claude do Diretor chega em chatWithDiretor e no get_chat_history.
    expect(client.getInstructions()).toMatch(/get_chat_history/);
    expect(client.getInstructions()).toMatch(/chatWithDiretor/);
    expect(await tool('get_chat_history', { last: 5 })).toEqual({
      messages: [{ who: 'usuário → Claude do Diretor', minutesAgo: 3, text: 'deixa a logo maior' }],
      echo: { last: 5 },
    });
    // O Claude do Diretor também tem a ferramenta (e a chamada vai marcada como dele).
    const panel = new Client({ name: 'chat-de-teste', version: '1' });
    await panel.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['dist/mcp/server.cjs'],
      env: { ...process.env, DIRETOR_BRIDGE_FILE: bridgeFile, DIRETOR_CLIENT: 'claude' } as Record<string, string>,
    }));
    try {
      expect((await panel.listTools()).tools.map((t) => t.name)).toContain('get_chat_history');
      const r = await panel.callTool({ name: 'get_chat_history', arguments: {} });
      expect(JSON.parse((r.content as { text: string }[])[0].text)).toMatchObject({ client: 'claude' });
    } finally {
      await panel.close();
    }
  });

  it('roteiro com etapas: repassa as etapas e o instante de cada print, e devolve a folha dos prints como imagem', async () => {
    const scenes = [
      { start: 0, end: 1.5, title: 'TV escura', what: 'A TV desligada', at: 0.5 },
      { duration: 2, title: 'TV ligada', what: 'A tela acesa com a palavra', text: 'AO VIVO', at: 2.5 },
    ];
    const steps = [{ label: 'TV', ops: [{ op: 'addClip', clip: { kind: 'title', text: 'AO VIVO', start: 1.5, duration: 2 } }] }];
    const r = (await client.callTool({ name: 'propose_storyboard', arguments: { title: 'TV ligando', scenes, baseRevision: 3, steps } })) as { content: { type: string; text?: string; data?: string }[] };
    const body = JSON.parse(r.content[0].text!);
    expect(body).toMatchObject({ id: 'rot_1', status: 'shown', prints: 2, echo: { baseRevision: 3, steps, scenes: [{ at: 0.5 }, { at: 2.5 }] } });
    expect(body.png).toBeUndefined();
    expect(r.content[1]).toEqual({ type: 'image', mimeType: 'image/png', data: 'cHJpbnRz' });
    // Sem etapas, só o roteiro (sem imagem).
    const plain = (await client.callTool({ name: 'propose_storyboard', arguments: { title: 'TV', scenes } })) as { content: { type: string }[] };
    expect(plain.content.map((c) => c.type)).toEqual(['text']);
  });

  it('entrega a receita do vídeo de referência e a autoavaliação com a imagem à parte', async () => {
    const ref = await client.callTool({ name: 'analyze_reference_video', arguments: { video: 'ref' } });
    expect(ref.content).toEqual([
      { type: 'text', text: JSON.stringify({ media: { id: 'm1', name: 'ref.mp4', duration: 9 }, analysis: { recipe: ['Ritmo rápido'] }, times: [1] }) },
      { type: 'image', mimeType: 'image/png', data: 'cG5n' },
    ]);
    const args = { proposalId: 'prp_1', reference: 'ref', maxStillSeconds: 4, times: [1, 4], mediaIds: ['med_x'] };
    const review = (await client.callTool({ name: 'review_edit', arguments: args })) as { content: { type: string; text?: string }[] };
    expect(JSON.parse(review.content[0].text!)).toEqual({ ok: false, issues: [{ kind: 'parado' }], echo: args, times: [4] });
    expect(review.content[1].type).toBe('image');
  });

  it('render de rascunho: "pending" com o checkId, depois o JSON, a folha do vídeo inteiro e os quadros dos avisos', async () => {
    expect(await tool('render_draft', { proposalId: 'prp_1' })).toEqual({ state: 'pending', checkId: 'chk_1', progress: 40, retryAfterSeconds: 5 });
    const done = await client.callTool({ name: 'render_draft', arguments: { checkId: 'chk_1' } });
    expect(done.content).toEqual([
      { type: 'text', text: JSON.stringify({ state: 'done', checkId: 'chk_1', ok: false, issues: [{ n: 1, kind: 'troca', t: 5 }], pairs: [1] }) },
      { type: 'image', mimeType: 'image/png', data: 'c2hlZXQ=' },
      { type: 'text', text: JSON.stringify({ image: 'Quadros de antes e depois dos avisos', pairs: [1] }) },
      { type: 'image', mimeType: 'image/png', data: 'cGFpcnM=' },
    ]);
  });

  it('entrega os quadros do vídeo indicado com os tempos e dados da biblioteca', async () => {
    const result = await client.callTool({ name: 'inspect_reference_video', arguments: { video: 'Vídeo de inspiração', times: [0.5] } });
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify({ times: [0.5], media: { id: 'm1', name: 'Vídeo de inspiração', duration: 3 } }) },
      { type: 'image', mimeType: 'image/png', data: 'cG5n' },
    ]);
  });

  it('exige que o chat confira as mesmas operações visuais antes de enviar a proposta', async () => {
    const chat = new Client({ name: 'chat-de-teste', version: '1' });
    await chat.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['dist/mcp/server.cjs'],
      env: { ...process.env, DIRETOR_BRIDGE_FILE: bridgeFile, DIRETOR_CLIENT: 'codex' } as Record<string, string>,
    }));
    const send = (name: string, args: Record<string, unknown>) => chat.callTool({ name, arguments: args }) as Promise<{ content: { type: string; text: string }[] }>;
    const body = async (name: string, args: Record<string, unknown>) => JSON.parse((await send(name, args)).content[0].text);
    const revision = session.project.revision;
    const ops = [{ op: 'animate', clipId: 't1', preset: 'slideUpIn' }];
    const preview = { baseRevision: revision, times: [0], ops };
    const proposal = { requestId: 'visual-check', baseRevision: revision, title: 'Entrada', steps: [{ label: 'Entrada', ops }] };
    try {
      expect(await body('preview_visual_edit', preview)).toMatchObject({ error: 'visual_reference_required' });
      expect(await body('propose_edit', proposal)).toMatchObject({ error: 'visual_preview_required' });
      expect((await send('create_visual_reference', { frames: [{ time: 0, layers: [] }] })).content.at(-1)?.type).toBe('image');
      expect(await body('preview_visual_edit', { ...preview, mediaIds: ['missing'] })).toMatchObject({ mediaErrors: expect.arrayContaining([expect.objectContaining({ id: 'missing' })]) });
      expect(await body('propose_edit', proposal)).toMatchObject({ error: 'visual_preview_required' });
      expect((await send('preview_visual_edit', preview)).content.at(-1)?.type).toBe('image');
      const modified = { ...proposal, steps: [{ label: 'Entrada', ops: [{ ...ops[0], preset: 'fadeIn' }] }] };
      expect(await body('propose_edit', modified)).toMatchObject({ error: 'visual_preview_required' });
      expect(await body('propose_edit', { ...proposal, appendTo: 'outro-rascunho' })).toMatchObject({ error: 'visual_preview_required' });
      expect(await body('propose_edit', proposal)).toEqual({ forwarded: true });
    } finally {
      await chat.close();
    }
  });

  it('exportar: o pedido chega ao editor como foi feito; formato que não existe nem chega', async () => {
    expect(await tool('export_video', { format: 'youtube', quality: 'media', name: 'Vídeo do dia' })).toEqual({ queued: true });
    expect(exportCalls.at(-1)).toEqual({ m: 'export_video', p: { format: 'youtube', quality: 'media', name: 'Vídeo do dia' } });
    await tool('export_status');
    expect(exportCalls.at(-1)?.m).toBe('export_status');
    const n = exportCalls.length;
    let refused = false;
    try {
      refused = !!((await client.callTool({ name: 'export_video', arguments: { format: 'tiktok' } })) as { isError?: boolean }).isError;
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
    expect(exportCalls.length).toBe(n);
    // Só o áudio em WAV, com o volume Confortável; e só o vídeo, sem som.
    await tool('export_video', { content: 'audio', audioFormat: 'wav', volume: 'confortavel' });
    expect(exportCalls.at(-1)).toEqual({ m: 'export_video', p: { content: 'audio', audioFormat: 'wav', volume: 'confortavel' } });
    await tool('export_video', { content: 'video', format: 'vertical' });
    expect(exportCalls.at(-1)).toEqual({ m: 'export_video', p: { content: 'video', format: 'vertical' } });
    const m = exportCalls.length;
    for (const bad of [{ content: 'som' }, { audioFormat: 'flac' }, { volume: 'muito alto' }]) {
      let no = false;
      try {
        no = !!((await client.callTool({ name: 'export_video', arguments: bad })) as { isError?: boolean }).isError;
      } catch {
        no = true;
      }
      expect(no).toBe(true);
    }
    expect(exportCalls.length).toBe(m);
  });

  it('fotos: a busca e o download chegam ao editor como foram pedidos', async () => {
    const search = { query: 'barbearia escura', orientation: 'vertical', category: 'photograph', perPage: 5 };
    expect(await tool('search_photos', search)).toEqual({ provider: 'openverse', photos: [] });
    expect(photoCalls.at(-1)).toEqual({ m: 'search_photos', p: search });
    expect(await tool('add_photo', { photoId: 'openverse:abc' })).toEqual({ mediaId: 'med_x', name: 'foto.jpg' });
    expect(photoCalls.at(-1)).toEqual({ m: 'add_photo', p: { photoId: 'openverse:abc' } });
    // Sem photoId, o pedido nem chega ao editor.
    const n = photoCalls.length;
    let refused = false;
    try {
      refused = !!((await client.callTool({ name: 'add_photo', arguments: {} })) as { isError?: boolean }).isError;
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
    expect(photoCalls.length).toBe(n);
  });

  it('import_media: o caminho e o nome chegam ao editor como foram pedidos; sem caminho, nem chega', async () => {
    const args = { path: 'C:\\Users\\Bruno\\Downloads\\Brilho logo VI (5,42 a 6,30).mp4', name: 'Brilho logo VI.mp4' };
    expect(await tool('import_media', args)).toMatchObject({ mediaId: 'med_logo', kind: 'video', w: 1080, h: 1920, fps: 60 });
    expect(photoCalls.at(-1)).toEqual({ m: 'import_media', p: args });
    // As instruções ensinam a usar (o que era "só do usuário" virou ferramenta).
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'import_media')?.description).toMatch(/Adicionar mídia.*mp4.*png.*mp3/);
    const n = photoCalls.length;
    let refused = false;
    try {
      refused = !!((await client.callTool({ name: 'import_media', arguments: { path: '' } })) as { isError?: boolean }).isError;
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
    expect(photoCalls.length).toBe(n);
  });

  it('envia as miniaturas com seus IDs e separa o recorte inspecionado dos dados de transparência', async () => {
    const photoIds = ['openverse:abc', 'openverse:stale'];
    const stock = await client.callTool({ name: 'inspect_stock_photos', arguments: { photoIds } });
    expect(photoCalls.at(-1)).toEqual({ m: 'inspect_stock_photos', p: { photoIds } });
    expect(stock.content).toEqual([
      { type: 'text', text: JSON.stringify({ photoId: 'openverse:abc' }) },
      { type: 'image', mimeType: 'image/png', data: 'cG5n' },
      { type: 'text', text: JSON.stringify({ photoId: 'openverse:stale', error: 'A miniatura não está disponível.' }) },
    ]);
    const inspection = await client.callTool({ name: 'inspect_image_media', arguments: { mediaId: 'med_x' } });
    expect(inspection.content).toEqual([
      { type: 'text', text: JSON.stringify({
        media: { id: 'med_x', name: 'TV.png', width: 600, height: 400 },
        transparency: { kind: 'checkerboard', alphaCoverage: 0, checkerboardEdges: 4 },
      }) },
      { type: 'image', mimeType: 'image/png', data: 'cG5n' },
    ]);
  });

  it('a ajuda das operações ensina a dividir e a apagar trechos', async () => {
    const { tools } = await client.listTools();
    const d = tools.find((t) => t.name === 'propose_edit')!.description!;
    expect(d).toContain('"op":"splitClip"');
    expect(d).toContain('"op":"removeRanges"');
    expect(d).toMatch(/até 500/);
    // Dividir de novo a parte da direita na mesma etapa: o newId aparece na ajuda.
    expect(d).toContain('{"op":"splitClip","clipId","at","newId"?}');
    // Etapas seguidas de corte: os tempos de cada uma são os da linha do tempo que as anteriores deixam.
    expect(d).toContain('como as etapas anteriores a deixam');
  });

  it('fluxo: contexto → proposta em rascunho → decisão do usuário → estado', async () => {
    const ctx = await tool('get_context');
    expect(ctx.selection[0]).toMatchObject({ id: 't1', kind: 'title' });
    const args = {
      requestId: 'abc',
      baseRevision: ctx.revision,
      title: 'Subir suavemente e desaparecer',
      steps: [
        { label: 'Entrada', ops: [{ op: 'animate', clipId: 't1', preset: 'slideUpIn', duration: 0.8 }] },
        { label: 'Saída', ops: [{ op: 'animate', clipId: 't1', preset: 'fadeOut' }] },
      ],
    };
    const p = await tool('propose_edit', args);
    expect(p.status).toBe('active');
    expect(p.current.label).toBe('Entrada');
    // Nada gravado ainda
    expect(session.project.revision).toBe(ctx.revision);

    // Repetir a chamada não duplica
    const again = await tool('propose_edit', args);
    expect(again.id).toBe(p.id);
    expect(again.reused).toBe(true);

    // O usuário aceita a entrada no editor enquanto o Claude espera
    setTimeout(() => session.acceptStep(), 50);
    const st = await tool('get_proposal', { proposalId: p.id, waitSeconds: 5, sinceVersion: p.version });
    expect(st.steps[0].status).toBe('accepted');
    expect(st.current.label).toBe('Saída');

    session.discardStep();
    const end = await tool('get_proposal', { proposalId: p.id });
    expect(end.status).toBe('done');
    expect(keyframeGroups(findClip(session.project, 't1')!).map((g) => g.group)).toEqual(['entrada']);

    // Contexto da mesma revisão é reaproveitado
    const c2 = await tool('get_context', {});
    const c3 = await tool('get_context', { knownRevision: c2.revision });
    expect(c3.unchanged).toBe(true);
  });

  it('acrescenta etapas com appendTo pelo MCP (o usuário vê cada etapa assim que fica pronta)', async () => {
    const ctx = await tool('get_context');
    const first = await tool('propose_edit', {
      requestId: 'inc-1',
      baseRevision: ctx.revision,
      title: 'Animação em partes',
      steps: [{ label: 'Pop', ops: [{ op: 'animate', clipId: 't1', preset: 'popIn', duration: 0.5 }] }],
    });
    expect(first.status).toBe('active');
    const more = await tool('propose_edit', {
      requestId: 'inc-2',
      baseRevision: ctx.revision,
      title: 'Animação em partes',
      appendTo: first.id,
      steps: [{ label: 'Some', ops: [{ op: 'animate', clipId: 't1', preset: 'popOut', duration: 0.5 }] }],
    });
    expect(more.id).toBe(first.id);
    expect(more.steps.map((s: { label: string }) => s.label)).toEqual(['Pop', 'Some']);
    session.discardStep();
    session.discardStep();
    const end = await tool('get_proposal', { proposalId: first.id });
    expect(end.status).toBe('done');
  });

  it('o Claude para de esperar (botão parar): o editor desiste na hora e a nota fica para a próxima chamada', async () => {
    const ctx = await tool('get_context');
    const p = await tool('propose_edit', {
      requestId: 'parar-1',
      baseRevision: ctx.revision,
      title: 'Esperar decisão',
      steps: [{ label: 'Entrada', ops: [{ op: 'animate', clipId: 't1', preset: 'fadeIn' }] }],
    });
    const ctrl = new AbortController();
    const waiting = client.callTool({ name: 'get_proposal', arguments: { proposalId: p.id, waitSeconds: 30, sinceVersion: p.version } }, undefined, { signal: ctrl.signal });
    await until(() => waitersOf(session) === 1);
    ctrl.abort();
    await expect(waiting).rejects.toThrow();
    // O cancelamento atravessa servidor MCP → ponte → editor.
    await until(() => waitersOf(session) === 0);
    session.addNote('mais devagar, por favor');
    const st = await tool('get_proposal', { proposalId: p.id });
    expect(st.userNotes).toEqual(['mais devagar, por favor']);
    session.discardStep();
  });

  it('erros de validação voltam curtos para o Claude', async () => {
    const ctx = await tool('get_context');
    const bad = await tool('propose_edit', {
      requestId: 'bad1',
      baseRevision: ctx.revision ?? session.project.revision,
      title: 'x',
      steps: [{ label: 'x', ops: [{ op: 'setKeyframe', clipId: 'nao-existe', prop: 'x', t: 0, v: 1 }] }],
    });
    expect(bad.error).toBe('invalid_ops');
  });
});
