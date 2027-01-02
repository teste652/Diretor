// O pedido do celular vira a mensagem para a IA do Diretor, e a resposta dela volta como um recado por marcação.
import { PHONE_EFFECTS, PHONE_GOP, phoneClock, type PhoneAnswer, type PhoneRequest } from '../shared/phone';

/** O nome da etiqueta que marca cada ponto na linha do tempo enquanto a IA trabalha (ela anda junto com os cortes). */
export const phoneTagName = (n: number): string => `Celular ${n}`;

/** `version`: a versão de agora do projeto (a pessoa pode ter marcado olhando uma mais antiga). */
export function phoneMessage(r: PhoneRequest, version: number | null): string {
  const marks = r.marks ?? [];
  const sent = (r.files?.length ?? 0) + (r.link ? 1 : 0);
  const out = ['[Pedido feito pelo celular. A pessoa está longe do computador: ninguém vai responder nem aprovar nada.]'];
  if (r.fresh)
    out.push(
      '',
      sent
        ? 'O projeto é novo, criado no celular. O material que a pessoa mandou já está na linha do tempo, sem edição nenhuma: os vídeos em sequência, depois as fotos (3 s cada) e o som na Música. Olhe o material antes de editar. Ele é a matéria-prima: corte, reordene e ajuste o tamanho das fotos conforme o pedido.'
        : 'O projeto é novo, criado no celular, e está vazio: a pessoa não mandou vídeo nem foto. Monte o vídeo do zero com os recursos do Diretor.',
    );
  if (marks.length) {
    out.push('', 'Marcações no vídeo (cada uma tem uma etiqueta na linha do tempo com o nome entre aspas; se você cortar antes dela, ela anda junto):');
    for (const m of marks) out.push(`${m.n}. Em ${phoneClock(m.at)} (${m.at.toFixed(2)} s), "${phoneTagName(m.n)}": ${m.text}`);
    if (r.version && version && r.version !== version) out.push(`As marcações foram feitas olhando a versão ${r.version}, e o projeto agora está na ${version}: confira se cada ponto ainda é o mesmo trecho.`);
  }
  if (r.general) out.push('', `Pedido para o vídeo todo: ${r.general}`);
  if (r.style) out.push('', `Estilo escolhido: "${r.style}". Leia com get_styles (style "${r.style}") e siga o jeito dele, nunca o conteúdo.`);
  out.push(
    '',
    'Como fazer:',
    '- Faça agora, direto, com propose_edit: cada etapa entra sozinha no projeto. Não faça perguntas, não mande roteiro e não espere aprovação.',
    '- Na dúvida, escolha o mais provável e diga o que escolheu. Mude só o que foi pedido.',
    '- Música ou som pedido: com um link, traga só o áudio com add_sound (link). Sem link, veja primeiro os sons guardados da pessoa (search_sounds, mine true) e depois as músicas livres da busca. Ponha na linha do tempo começando no segundo da marcação, na faixa Música, e diga o nome da que escolheu (e o crédito, se vier). Se ela pediu uma música pelo nome e não achar essa mesma, não troque por outra: NÃO DEU, e peça o link.',
    '- Confira o resultado com render_draft e corrija antes de terminar. Não exporte: o Diretor gera o vídeo do celular sozinho.',
    '',
    'Termine com uma linha para cada pedido, curta e sem termos técnicos, exatamente assim:',
    ...marks.map((m) => `${m.n}: o que mudou`),
    ...(r.general || r.style ? ['Geral: o que mudou'] : []),
    'Se algum não deu para fazer, a linha dele começa com NÃO DEU e o motivo (ex.: "2: NÃO DEU: o texto faz parte do vídeo gravado").',
  );
  return out.join('\n');
}

/** O que aparece na conversa do projeto no lugar da mensagem inteira. */
export function phoneShown(r: PhoneRequest): string {
  const out = ['Pedido do celular'];
  for (const m of r.marks ?? []) out.push(`${m.n}. ${phoneClock(m.at)}: ${m.text}`);
  if (r.general) out.push(r.general);
  if (r.style) out.push(`Estilo: ${r.style}`);
  return out.join('\n');
}

/** "2 marcações e pedido geral": o nome da versão que sai deste pedido. */
export function phoneLabel(r: PhoneRequest): string {
  if (r.fresh) return 'Primeira edição';
  if (r.kind === 'quick') {
    const n = r.cuts?.length ?? 0;
    return [n ? (n === 1 ? '1 corte' : `${n} cortes`) : '', PHONE_EFFECTS.find((e) => e.id === r.fx?.id)?.label ?? '', r.sound?.add || r.sound?.set ? 'música' : r.sound ? 'volume' : ''].filter(Boolean).join(' e ');
  }
  const n = r.marks?.length ?? 0;
  const all = r.general ? 'pedido geral' : r.style ? `estilo ${r.style}` : '';
  return [n ? (n === 1 ? '1 marcação' : `${n} marcações`) : '', all].filter(Boolean).join(' e ') || 'Pedido do celular';
}

const LINE = /^[\s>*•-]*\**(\d{1,2}|geral)\**\s*[:.)]\**\s*(.+)$/i;

/** Lê as linhas "1: o que mudou". A última de cada número vale (a IA pode corrigir depois de conferir). */
export function readAnswers(text: string, r: PhoneRequest): PhoneAnswer[] {
  const wanted = new Set([...(r.marks ?? []).map((m) => m.n), ...(r.general || r.style ? [0] : [])]);
  const found = new Map<number, PhoneAnswer>();
  for (const line of text.split('\n')) {
    const m = LINE.exec(line);
    if (!m) continue;
    const n = /geral/i.test(m[1]) ? 0 : Number(m[1]);
    if (!wanted.has(n)) continue;
    const said = m[2].replace(/\*\*/g, '').trim();
    const no = /^n[ãa]o deu\b[\s:.,-]*/i.exec(said);
    const t = (no ? said.slice(no[0].length) : said).slice(0, 400);
    found.set(n, { n, ok: !no, text: t || (no ? 'a IA não disse o motivo.' : 'Feito.') });
  }
  // Na ordem do vídeo, com o pedido geral por último.
  return [...found.values()].sort((a, b) => (a.n || 1000) - (b.n || 1000));
}

/** O uso da assinatura acabou: o pedido espera e tenta de novo sozinho. */
export const isLimit = (message: string): boolean =>
  /(usage|session|weekly|5-hour|opus|sonnet|fable) limit|hit your (\w+ )?limit|limit (reached|will reset)|out of (extra )?usage|limite de uso|credit balance is too low/i.test(message);
/** Um tropeço da internet ou do servidor: vale tentar mais uma vez. */
export const isHiccup = (message: string): boolean => /overloaded|\b(500|502|503|504|529)\b|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|connection error|network|timed? ?out/i.test(message);

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
/** O teto do arquivo na caixa: um envio só, no plano grátis da Cloudflare, vai até 100 MB. */
const MAX_BYTES = 85_000_000;
const AUDIO_BPS = 96_000;

/** O vídeo leve para o celular: 540 linhas, até 30 quadros por segundo. null: longo demais para caber. */
export function lightVideo(p: { width: number; height: number; fps: number }, duration: number): { width: number; height: number; fps: number; videoBitrate: number; audioBitrate: number; gop: number } | null {
  const room = (MAX_BYTES * 8) / Math.max(1, duration) - AUDIO_BPS;
  if (room < 180_000) return null;
  const videoBitrate = Math.round(Math.min(1_500_000, room));
  const k = Math.min(1, (videoBitrate < 600_000 ? 360 : 540) / Math.min(p.width, p.height));
  return { width: even(p.width * k), height: even(p.height * k), fps: p.fps > 30 ? p.fps / 2 : p.fps, videoBitrate, audioBitrate: AUDIO_BPS, gop: PHONE_GOP };
}
