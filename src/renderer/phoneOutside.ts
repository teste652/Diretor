// O Claude de fora e o celular: a pessoa marca os pontos no celular e explica por áudio no chat dele. Aqui ele lê as
// marcações, edita sem esperar um clique no notebook (com o "Editar sozinho" ligado) e manda o vídeo novo para o celular.
import { phoneClock } from '../shared/phone';
import { autonomy } from './autonomy';
import type { CoverTile } from './coverStudio';
import { outside } from './outside';
import { makeCover } from './phoneCover';
import { phoneStudio } from './phoneStudio';
import { flush, projects, samePath } from './projects';
import { session } from './store';

const info = () => phoneStudio.get().info;
/** O projeto aberto, na lista do celular. */
const openId = (): string | null => (projects.isOpen() ? (projects.get().items.find((i) => samePath(i.path, session.filePath))?.id ?? null) : null);
const OFF = { error: 'phone_off', message: 'O celular não está ligado ao Diretor. O usuário liga no notebook: tela Projetos › Celular.' };

/** get_phone_marks: o que a pessoa marcou no celular e ainda não foi atendido. */
export function marksForAi(): unknown {
  const i = info();
  if (!i?.connected) return OFF;
  const here = openId();
  return {
    projects: i.talks.map((t) => ({
      name: t.projectName,
      ...(t.project === here ? { open: true } : {}),
      sentAt: new Date(t.at).toLocaleString('pt-BR'),
      ...(t.version ? { seenVersion: t.version } : {}),
      marks: t.marks.map((m) => ({ n: m.n, time: m.at, clock: phoneClock(m.at), ...(m.text ? { text: m.text } : {}) })),
      ...(t.general ? { general: t.general } : {}),
    })),
    editAlone: i.alone,
    next: !i.talks.length
      ? 'Nenhuma marcação nova. Se o usuário citou um número, peça para ele tocar em "Falar com o Claude" no projeto, no celular.'
      : `O usuário está longe do notebook, vendo o vídeo no celular, e explica cada número no chat (em geral por áudio). time é o segundo do vídeo. Uma marcação sem text só vale com a explicação dele: se ela não veio, pergunte. Abra o projeto com open_project, leia get_context e edite com propose_edit, sem roteiro nem print para ele aprovar. ${i.alone ? 'Com o "Editar sozinho" ligado e ninguém no notebook, a edição entra direto e a versão de antes fica guardada.' : 'O "Editar sozinho" está desligado: as edições esperam um clique no notebook. Avise o usuário.'} No fim, send_to_phone manda o vídeo novo para o celular.`,
  };
}

/** O que vai de carona nas respostas ao Claude de fora, enquanto houver marcação esperando. */
export function marksHint(): { phoneMarks?: string } {
  const t = info()?.talks ?? [];
  return t.length ? { phoneMarks: `O usuário mandou marcações do celular em: ${t.map((x) => x.projectName).join(', ')}. Leia com get_phone_marks.` } : {};
}

/** A última edição direta de cada projeto: uma sequência de edições guarda só a versão de antes da primeira. */
const edited = new Map<string, number>();
const SERIES_MS = 30 * 60_000;

/** Antes de uma edição que entra direto: guarda o projeto como está, para a pessoa poder voltar pelo celular. */
export async function keepBefore(): Promise<void> {
  const id = openId();
  if (!id || !info()?.connected) return;
  if (Date.now() - (edited.get(id) ?? 0) > SERIES_MS) {
    const r = await window.diretor!.phoneKeep(id, session.project, 'Antes do Claude');
    if ('error' in r) throw new Error(`Não consegui guardar a versão de antes: ${r.error}`);
  }
  edited.set(id, Date.now());
}

/** send_to_phone: o projeto aberto, como está, vira o vídeo do celular. */
export async function sendToPhone(params: Record<string, unknown>): Promise<unknown> {
  if (!info()?.connected) return OFF;
  const note = typeof params.note === 'string' ? params.note.trim().slice(0, 1500) : '';
  const draft = session.openProposal;
  if (draft?.status === 'active') {
    // Feita quando a pessoa ainda estava no notebook, e ela já saiu.
    if (!autonomy.free() || !outside.get().proposals.has(draft.id)) return { error: 'draft_open', message: 'Há um rascunho esperando o usuário aceitar no notebook: o vídeo iria sem ele. Espere a decisão (get_proposal) e chame de novo.' };
    await keepBefore();
    while (session.acceptStep(draft.id, true));
    if (session.openProposal?.status === 'active' || session.proposals.find((x) => x.id === draft.id)?.status === 'stale') return { error: 'draft_stale', message: 'A proposta que esperava não se aplica mais. Leia get_context, refaça com propose_edit e chame de novo.' };
  }
  if (!(await flush())) return { error: 'save_failed', message: 'Não consegui salvar o projeto.' };
  const id = openId();
  if (!id) return { error: 'not_found', message: 'O projeto aberto não está na lista da tela Projetos.' };
  const r = await window.diretor!.phoneShow(id, note);
  if ('error' in r) return { error: 'phone_failed', message: r.error };
  edited.delete(id);
  return { state: 'queued', message: 'O Diretor gera o vídeo leve agora e manda para o celular sozinho, com o seu recado. Leva de um a alguns minutos. As marcações deste projeto contam como atendidas.' };
}

/** A capa que o Claude de fora fez também vai para o celular. Se não der, a capa continua no arquivo. */
export async function coverToPhone(tile: CoverTile): Promise<boolean> {
  const id = openId();
  if (!id || !info()?.connected) return false;
  const made = await makeCover(session.project, `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, tile);
  return !('error' in (await window.diretor!.phoneCovers(id, [made])));
}
