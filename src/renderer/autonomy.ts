// "Notebook sempre pronto": o que a IA pode fazer sem a pessoa responder nada na tela. Ligado na tela do Celular.
import { activity } from './activity';

export const autonomy = {
  /** A pessoa ligou o "Notebook sempre pronto". */
  alone: false,
  /** Um pedido do celular está sendo feito agora pela IA do Diretor. */
  working: false,
  /** Sem ninguém mexer por este tempo, o notebook conta como sozinho. */
  idleMs: 120_000,
  /** Ligado e ninguém mexendo no Diretor: o Claude de fora abre projeto e edita sem esperar um clique. */
  free: (): boolean => autonomy.alone && !autonomy.working && activity.idleFor(autonomy.idleMs),
};
