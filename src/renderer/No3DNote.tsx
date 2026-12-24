// O aviso de que o 3D parou (a placa de vídeo ficou sem memória ou reiniciou): as letras presas numa guia ou no 3D do vídeo
// ficam escondidas até ele voltar, e parecia que tinham sido apagadas. O 3D tenta voltar sozinho (scene3dPass.ts).
import { useSyncExternalStore } from 'react';
import { in3D, type Project } from '../core/model';
import { scene3dPass } from './scene3dPass';
import { showToast } from './ui';

/** O motivo de o 3D ter parado (null: funcionando). */
export const useNo3D = () => useSyncExternalStore(scene3dPass.subscribe, scene3dPass.problem);

export function No3DNote({ project, style }: { project: Project; style?: React.CSSProperties }) {
  const why = useNo3D();
  if (!why || !project.clips.some(in3D)) return null;
  return (
    <div className="no3d-note" style={style} role="status" title={why} data-testid="no3d-note">
      <span>
        <b>O 3D parou.</b> As letras em 3D estão escondidas ou fora do lugar só na tela, nada foi apagado. Tentando voltar sozinho.
      </span>
      <button className="btn small" onClick={() => !scene3dPass.retry() && showToast('Ainda não voltou. Feche outros programas pesados; se continuar, feche e abra o Diretor.', true, { ms: 6000 })} data-testid="no3d-retry">
        Tentar agora
      </button>
    </div>
  );
}
