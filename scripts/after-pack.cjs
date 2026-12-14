// Depois de empacotar (electron-builder): confere que o ffmpeg do sistema de destino foi junto.
// O ffmpeg-static baixa o ffmpeg do sistema onde o "npm install" rodou, então um instalador
// do Windows gerado no Linux levaria o ffmpeg errado e não exportaria nada.
const { existsSync } = require('node:fs');
const { join } = require('node:path');

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName;
  const resources =
    platform === 'darwin' ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources') : join(context.appOutDir, 'resources');
  const ffmpeg = join(resources, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const name = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platform] ?? platform;
  if (!existsSync(ffmpeg)) {
    throw new Error(`O ffmpeg para ${name} não está no pacote (${ffmpeg}). Gere o instalador no próprio ${name}, depois de "npm ci".`);
  }
  // O motor da voz (parakeet-cli do whisper.cpp) e as DLLs dele: sem eles, o microfone e o Legendar pela fala não funcionam.
  if (platform === 'win32') {
    for (const file of ['parakeet-cli.exe', 'parakeet.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu-x64.dll', 'vcruntime140.dll']) {
      const p = join(resources, 'whisper', file);
      if (!existsSync(p)) throw new Error(`O motor da voz não está no pacote (${p}). Rode "npm run fetch:whisper" antes.`);
    }
  }
  // O servidor do Claude e o que o desinstalador usa para desconectá-lo ficam fora do app.asar, para poderem ser executados.
  for (const file of ['server.cjs', 'desconectar.cjs']) {
    const p = join(resources, 'app.asar.unpacked', 'dist', 'mcp', file);
    if (!existsSync(p)) throw new Error(`${file} não está fora do app.asar (${p}). Rode "npm run build" antes.`);
  }
};
