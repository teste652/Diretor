// O Claude de fora pediu para abrir um projeto (open_project): como isso troca o que está na tela, a pessoa responde neste
// cartão. Ele não toma o foco nem prende o editor: dá para terminar o que se está fazendo antes de responder.
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ProjectCard } from '../core/projectList';
import { fmtDuration, formatLabel } from '../core/projectList';
import { activity } from './activity';
import { autonomy } from './autonomy';
import { openSaved, projects, samePath } from './projects';
import { session } from './store';
import { Icon } from './ui';

export type OpenAnswer = { state: 'opened' } | { state: 'denied' } | { state: 'replaced' } | { state: 'failed'; message: string };

type Ask = { card: ProjectCard; phase: 'asking' | 'opening'; answer: Promise<OpenAnswer>; reply: (a: OpenAnswer) => void };

let ask: Ask | null = null;
/** A resposta que ninguém esperou chegar (a chamada do Claude acabou antes): vale na próxima chamada para o mesmo projeto. */
let last: { path: string; answer: OpenAnswer; at: number } | null = null;
const LAST_MS = 5 * 60_000;
/** Com o "Editar sozinho", o cartão só aparece se a pessoa mexeu no Diretor há menos que isto. */
const ALONE_IDLE_MS = 120_000;
const listeners = new Set<() => void>();
const emit = () => {
  for (const fn of listeners) fn();
};

function settle(a: Ask, answer: OpenAnswer): void {
  if (ask === a) ask = null;
  last = { path: a.card.path, answer, at: Date.now() };
  a.reply(answer);
  emit();
}

export const openRequests = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: (): Ask | null => ask,
  /** Mostra o cartão (ou continua o que já está na tela para o mesmo projeto) e devolve a resposta. */
  request(card: ProjectCard): Promise<OpenAnswer> {
    if (ask && samePath(ask.card.path, card.path)) return ask.answer;
    if (last && samePath(last.path, card.path) && last.answer.state === 'denied' && Date.now() - last.at < LAST_MS) {
      const answer = last.answer;
      last = null;
      return Promise.resolve(answer);
    }
    // Um pedido por vez: o novo toma o lugar do que ainda esperava.
    if (ask?.phase === 'opening') return ask.answer.then(() => openRequests.request(card));
    if (ask) settle(ask, { state: 'replaced' });
    let reply: (a: OpenAnswer) => void = () => undefined;
    const answer = new Promise<OpenAnswer>((r) => (reply = r));
    ask = { card, phase: 'asking', answer, reply };
    emit();
    // "Editar sozinho" ligado e ninguém mexendo no Diretor: abre sem perguntar (o de agora é salvo antes).
    if (autonomy.alone && !autonomy.working && activity.idleFor(ALONE_IDLE_MS)) void openRequests.accept();
    return answer;
  },
  /** A resposta chegou a quem perguntou: a próxima chamada pergunta de novo. */
  heard(): void {
    last = null;
  },
  async accept(): Promise<void> {
    const a = ask;
    if (!a || a.phase !== 'asking') return;
    ask = { ...a, phase: 'opening' };
    const mine = ask;
    emit();
    const r = await openSaved(a.card.path);
    settle(mine, 'error' in r ? { state: 'failed', message: r.error } : { state: 'opened' });
  },
  deny(): void {
    if (ask?.phase === 'asking') settle(ask, { state: 'denied' });
  },
};

export function OpenRequestCard() {
  const a = useSyncExternalStore(openRequests.subscribe, openRequests.get);
  const path = a?.card.path;
  // Trava curta: um clique que já vinha para outro lugar não responde o cartão que acabou de aparecer.
  const [locked, setLocked] = useState(true);
  useEffect(() => {
    setLocked(true);
    const t = setTimeout(() => setLocked(false), 500);
    return () => clearTimeout(t);
  }, [path]);
  if (!a) return null;
  const { card: c } = a;
  const opening = a.phase === 'opening';
  const about = [formatLabel(c.width, c.height), c.fps ? `${Math.round(c.fps)} fps` : '', c.duration > 0 ? fmtDuration(c.duration) : 'vazio'].filter(Boolean).join(' · ');
  return (
    <div className="open-request" role="alertdialog" aria-labelledby="open-request-title" aria-describedby="open-request-text" data-testid="open-request">
      <span className="open-request-icon">{Icon.spark}</span>
      <div className="open-request-text">
        <strong id="open-request-title">O Claude quer abrir o projeto “{c.name}”</strong>
        <span className="hint">{about}</span>
        <p id="open-request-text">
          {projects.isOpen() ? `“${session.project.name}” é salvo antes e continua na tela Projetos, do jeito que está.` : 'Ele abre na tela Editar.'}
        </p>
      </div>
      <div className="open-request-actions">
        <button type="button" className="btn" disabled={locked || opening} onClick={() => openRequests.deny()} data-testid="open-request-deny">
          Agora não
        </button>
        <button type="button" className="btn primary" disabled={locked || opening} onClick={() => void openRequests.accept()} data-testid="open-request-accept">
          {opening ? 'Abrindo…' : 'Salvar e abrir'}
        </button>
      </div>
    </div>
  );
}
