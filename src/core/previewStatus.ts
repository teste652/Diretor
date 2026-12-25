// A frase embaixo da prévia: em palavras simples, se ela está lisa e, quando não está, por quê. Puro: a prévia mede e
// a interface só mostra.

export interface PreviewFacts {
  playing: boolean;
  /** Quadros por segundo mostrados (null: ainda medindo) e os do projeto. */
  shown: number | null;
  target: number;
  /** A imagem está parada esperando um vídeo abrir ou achar o ponto. */
  waiting: boolean;
  /** Mostrando um trecho já preparado. */
  fromCache: boolean;
  /** Por que o ponto da agulha pesa (null: não pesa, ou está pronto). */
  heavy: string[] | null;
  /** Cópias leves sendo feitas: quantas e o andamento da atual (0 a 1). */
  proxies: number;
  proxyProgress: number;
  /** Um vídeo que aparece agora ainda está sem a cópia leve. */
  proxyHere: boolean;
  /** Andamento da exportação (null: nada exportando). */
  exporting: number | null;
  /** Pedaços pesados: total, prontos, esperando a cópia leve e desistidos (falharam ou foram cancelados). */
  prep: { total: number; done: number; waitingProxy: number; given: number; running: boolean; held: boolean; progress: number; polishing?: number };
  /** O preparo automático está ligado. */
  auto: boolean;
}

export type StatusTone = 'good' | 'work' | 'warn' | 'bad' | 'idle';

export interface PreviewStatus {
  tone: StatusTone;
  text: string;
  /** Uma frase a mais, para a dica. */
  hint: string;
}

const pct = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;

/** Fração dos quadros que conta como lisa (a mesma do medidor). */
const SMOOTH = 0.9;

export function previewStatus(f: PreviewFacts): PreviewStatus {
  const missing = f.prep.total - f.prep.done;
  const todo = missing - f.prep.given;
  if (f.playing) {
    const slow = f.shown !== null && f.shown < SMOOTH * f.target;
    if (!f.waiting && !slow) {
      if (f.shown === null) return { tone: 'idle', text: 'Medindo…', hint: 'Contando os quadros que a prévia mostra.' };
      return f.fromCache
        ? { tone: 'good', text: 'Lisa (trecho pronto)', hint: 'Este trecho já foi preparado: a prévia toca o arquivo pronto.' }
        : { tone: 'good', text: 'Lisa', hint: 'A prévia está mostrando todos os quadros.' };
    }
    const tone: StatusTone = f.waiting || f.shown! < 0.6 * f.target ? 'bad' : 'warn';
    if (f.exporting !== null) return { tone, text: `Exportando ${pct(f.exporting)}`, hint: 'A exportação usa o computador inteiro. A prévia volta ao normal quando ela terminar.' };
    if (f.proxyHere) return { tone, text: `Cópia leve sendo feita ${pct(f.proxyProgress)}`, hint: 'Até a cópia leve deste vídeo ficar pronta, a prévia toca o original, que pesa mais.' };
    if (f.waiting) return { tone, text: 'Abrindo o vídeo', hint: 'O vídeo ainda está abrindo ou procurando este ponto. A imagem volta sozinha.' };
    if (f.heavy) return { tone, text: f.heavy.length ? `Pesado: ${f.heavy[0]}` : 'Trecho pesado', hint: `${f.heavy.length > 1 ? `Este trecho tem ${f.heavy.join(', ')}. ` : ''}${f.auto ? 'Pause um pouco: o Diretor prepara o trecho sozinho.' : 'O preparo automático está desligado.'}` };
    if (f.proxies) return { tone, text: 'Fazendo cópia leve', hint: 'O Diretor está fazendo a cópia leve de outro vídeo, e isso divide o computador com a prévia.' };
    return { tone, text: 'Computador ocupado', hint: 'O computador não acompanhou aqui. Uma qualidade de prévia mais leve ajuda.' };
  }
  if (f.exporting !== null) return { tone: 'work', text: `Exportando ${pct(f.exporting)}`, hint: 'O preparo dos trechos pesados continua depois da exportação.' };
  if (todo > 0 && !f.auto && !f.prep.running) return { tone: 'idle', text: 'Preparo desligado', hint: `${n(missing, 'pedaço pesado', 'pedaços pesados')} sem preparar. Clique para o Diretor preparar sozinho.` };
  if (todo > 0 && todo <= f.prep.waitingProxy && !f.prep.running) return { tone: 'work', text: `Cópia leve ${pct(f.proxyProgress)}`, hint: 'Primeiro a cópia leve do vídeo. Depois dela, a prévia deve ficar lisa.' };
  if (todo > 0 || f.prep.running) {
    const now = Math.min(f.prep.total, f.prep.done + 1);
    return {
      tone: 'work',
      text: f.prep.running && !f.prep.held ? `Preparando ${now} de ${f.prep.total}` : `Vai preparar ${n(Math.max(1, todo), 'trecho', 'trechos')}`,
      hint: 'O Diretor prepara os trechos pesados quando você para de mexer, e espera quando você dá play ou edita. Clique para desligar.',
    };
  }
  if (f.proxies) return { tone: 'work', text: `Cópia leve ${pct(f.proxyProgress)}`, hint: 'Fazendo a cópia leve dos vídeos, para a prévia tocar mais lisa.' };
  if (missing > 0) return { tone: 'warn', text: `${n(missing, 'trecho', 'trechos')} sem preparar`, hint: 'Foram cancelados ou falharam. Clique no trecho laranja da linha do tempo para tentar de novo.' };
  if (f.prep.polishing)
    return { tone: 'good', text: 'Prévia pronta', hint: `Dá para tocar tudo no tempo certo. Quando você para de mexer, o Diretor põe o Rastro ao andar (${n(f.prep.polishing, 'trecho falta', 'trechos faltam')}).` };
  if (f.prep.total > 0) return { tone: 'good', text: 'Prévia pronta', hint: 'Todos os trechos pesados já estão preparados.' };
  return { tone: 'idle', text: '', hint: '' };
}
