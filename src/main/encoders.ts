// Quick Sync (h264_qsv, o codificador do processador Intel): funciona neste
// computador? Testa uma vez, codificando alguns quadros pretos, e guarda a resposta.
// Os proxies e a exportação usam a mesma resposta.
//
// DIRETOR_FORCE_QSV=1 (testes): responde que funciona sem testar, para conferir
// a volta ao x264 quando o Quick Sync falha de verdade na hora de codificar.
import { type ChildProcess, spawn } from 'node:child_process';

let cached: Promise<boolean> | null = null;

export function detectQsv(ffmpeg: string): Promise<boolean> {
  if (process.env.DIRETOR_FORCE_QSV === '1') return Promise.resolve(true);
  return (cached ??= new Promise<boolean>((done) => {
    let p: ChildProcess;
    try {
      p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=30:d=0.2', '-c:v', 'h264_qsv', '-f', 'null', '-'], { windowsHide: true });
    } catch {
      done(false);
      return;
    }
    // Um driver travado não segura o Diretor: 15 s e fica sem Quick Sync.
    const timer = setTimeout(() => p.kill('SIGKILL'), 15_000);
    p.on('error', () => (clearTimeout(timer), done(false)));
    p.on('close', (code) => (clearTimeout(timer), done(code === 0)));
  }));
}
