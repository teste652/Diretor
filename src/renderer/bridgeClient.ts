import { handleBridge } from '../core/api';
import { chat } from './chat';
import { exportFromChat, exportStatusForChat } from './ExportPage';
import { session } from './store';
import { breaths } from './breaths';
import { compactItems, cutRanges, savedSeconds } from '../core/audio/breathCuts';

/** lastDesktopCallAt: só as chamadas do Claude Desktop (as do chat do painel vêm marcadas). */
export const bridgeStats = { lastCallAt: 0, lastDesktopCallAt: 0 };

const LABEL: Record<string, string> = {
  status: 'conferiu o editor',
  get_context: 'leu o projeto',
  propose_edit: 'enviou uma proposta',
  get_proposal: 'conferiu a proposta',
  cancel_proposal: 'cancelou a proposta',
  export_video: 'pôs um vídeo na fila de exportação',
  export_status: 'conferiu a fila de exportação',
  find_breaths: 'analisou o áudio',
};

/** Respirações e pausas do projeto gravado, para o Claude propor os cortes (removeRanges). */
async function findBreathsForChat(params: Record<string, unknown>): Promise<unknown> {
  const p = session.project;
  // Vídeo longo na primeira vez: a análise continua em segundo plano e o Claude pergunta de novo.
  const done = await Promise.race([breaths.analyze(p).then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 40_000))]);
  if (!done) return { state: 'pending', retryAfterSeconds: 15, message: 'Ainda analisando o som; chame de novo em alguns segundos.' };
  const errors = breaths.errors(p);
  const minConf = typeof params.minConfidence === 'number' ? params.minConfidence : 0;
  const kinds = Array.isArray(params.kinds) ? params.kinds : ['breath', 'pause'];
  const items = breaths.items(p).filter((it) => kinds.includes(it.kind) && it.conf >= minConf);
  const ranges = cutRanges(items);
  return {
    revision: p.revision,
    breaths: items.filter((i) => i.kind === 'breath').length,
    pauses: items.filter((i) => i.kind === 'pause').length,
    savedSeconds: Math.round(savedSeconds(ranges) * 100) / 100,
    crossfadeMs: p.audio.crossfadeMs,
    ...(errors.length ? { errors } : {}),
    // "início-fim:tipo:confiança" (r = respiração, p = pausa), em segundos da linha do tempo gravada: o trecho a apagar.
    items: compactItems(items),
    hint: 'Para cortar, proponha {"op":"removeRanges","ranges":[[início,fim],...]} com os trechos (os de confiança abaixo de 0,7 podem ser falas; deixe de fora se o usuário não pediu tudo). O som cruzado nas emendas é o crossfadeMs (setAudio).',
  };
}

/** Atende as chamadas do servidor MCP usando a mesma sessão da interface. */
export function connectBridge(): () => void {
  const api = window.diretor;
  if (!api) return () => undefined;
  // Chamadas em andamento: o Claude pode desistir de uma (botão parar, tempo esgotado).
  const inflight = new Map<number, AbortController>();
  const offCancel = api.onBridgeCancel((id) => inflight.get(id)?.abort());
  const offRequest = api.onBridgeRequest(async ({ id, method, params, client }) => {
    const ctrl = new AbortController();
    inflight.set(id, ctrl);
    let result: unknown;
    try {
      // Exportar mora na interface (fila, quadros, ffmpeg); o resto é da sessão.
      if (method === 'export_video') result = await exportFromChat((params ?? {}) as Record<string, unknown>, client === 'claude' || client === 'codex' ? client : null);
      else if (method === 'export_status') result = exportStatusForChat();
      else if (method === 'find_breaths') result = await findBreathsForChat((params ?? {}) as Record<string, unknown>);
      else result = await handleBridge(session, method, params, ctrl.signal);
    } catch (e) {
      result = { error: 'internal', message: e instanceof Error ? e.message : String(e) };
    } finally {
      inflight.delete(id);
    }
    // Ninguém espera mais esta resposta.
    if (ctrl.signal.aborted) return;
    bridgeStats.lastCallAt = Date.now();
    if (!client) bridgeStats.lastDesktopCallAt = Date.now();
    // Quem fez cada proposta: o "Refazer" pede a ele, e só a ele.
    const pid = (result as { id?: unknown } | null)?.id;
    if (method === 'propose_edit' && client && typeof pid === 'string') chat.markProposal(pid, client);
    session.log('tool', `${client === 'codex' ? 'Codex' : 'Claude'} ${LABEL[method] ?? method}`);
    api.bridgeRespond(id, result);
  });
  return () => {
    offRequest();
    offCancel();
    for (const c of inflight.values()) c.abort();
  };
}
