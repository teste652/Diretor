// Modelo de voz (Parakeet v3 no whisper.cpp): o arquivo, o caminho seguro e o download que continua de onde parou e confere o SHA-256.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  VOICE_MODEL,
  VOICE_MODEL_CHECK,
  VOICE_MODEL_FILE,
  type VoiceProgress,
  ensureVoiceModel,
  removeOldVoiceModels,
  safeChildPath,
  voiceModelDir,
  voiceModelFiles,
  voiceModelRoot,
  voiceModelUrl,
} from '../src/main/voiceModel';

const bodyOf = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });

const res = (status: number, text: string, headers: Record<string, string>) => ({ ok: status < 400, status, headers: new Headers(headers), body: bodyOf(text) }) as unknown as Response;
const okRes = (text: string) => res(200, text, { 'content-length': String(text.length) });

describe('Modelo de voz: arquivo e caminhos', () => {
  it('o Parakeet v3 q8_0 do repositório oficial do ggml, com tamanho e SHA-256 conferidos', () => {
    expect(VOICE_MODEL_FILE).toBe('ggml-parakeet-tdt-0.6b-v3-q8_0.bin');
    expect(voiceModelFiles()).toEqual([VOICE_MODEL_FILE]);
    expect(voiceModelUrl(VOICE_MODEL_FILE)).toBe('https://huggingface.co/ggml-org/parakeet-GGUF/resolve/main/ggml-parakeet-tdt-0.6b-v3-q8_0.bin');
    expect(VOICE_MODEL_CHECK).toEqual({ bytes: 668757119, sha256: '4d64e9e96c2792186d072fde0034df0ad670cf680a2f53069052ead827fd600e' });
    expect(voiceModelRoot('/dados')).toBe(join('/dados', 'modelos', ...VOICE_MODEL.split('/')));
  });

  it('caminho seguro: fica dentro da raiz; "..", absoluto, barra invertida e vazio são negados', () => {
    const root = resolve('/srv/modelos');
    expect(safeChildPath(root, 'a/b.json')).toBe(join(root, 'a', 'b.json'));
    expect(safeChildPath(root, '../fora.txt')).toBe(null);
    expect(safeChildPath(root, 'a/../../fora.txt')).toBe(null);
    expect(safeChildPath(root, '/etc/passwd')).toBe(null);
    expect(safeChildPath(root, 'a\\b')).toBe(null);
    expect(safeChildPath(root, '')).toBe(null);
    expect(safeChildPath(root, 'a\0b')).toBe(null);
  });

  it('o modelo antigo (transformers.js) sai; o novo fica', () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-antigo-'));
    mkdirSync(join(voiceModelDir(ud), 'onnx-community', 'whisper-small', 'onnx'), { recursive: true });
    writeFileSync(join(voiceModelDir(ud), 'onnx-community', 'whisper-small', 'config.json'), '{}');
    mkdirSync(voiceModelRoot(ud), { recursive: true });
    writeFileSync(join(voiceModelRoot(ud), VOICE_MODEL_FILE), 'modelo');
    removeOldVoiceModels(ud);
    expect(existsSync(join(voiceModelDir(ud), 'onnx-community'))).toBe(false);
    expect(readFileSync(join(voiceModelRoot(ud), VOICE_MODEL_FILE), 'utf8')).toBe('modelo');
  });
});

describe('Modelo de voz: download', () => {
  it('baixa com andamento, grava via .part e não baixa de novo o que já existe', async () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-modelo-'));
    const asked: string[] = [];
    const progress: VoiceProgress[] = [];
    const got = await ensureVoiceModel(
      ud,
      async (url) => {
        asked.push(url);
        return okRes('conteudo do modelo');
      },
      (p) => progress.push(p),
      null,
    );
    expect(got).toEqual({ ok: true });
    expect(asked).toEqual([voiceModelUrl(VOICE_MODEL_FILE)]);
    expect(readFileSync(join(voiceModelRoot(ud), VOICE_MODEL_FILE), 'utf8')).toBe('conteudo do modelo');
    expect(progress.at(-1)).toMatchObject({ gotBytes: 18, totalBytes: 18 });
    expect(readdirSync(voiceModelRoot(ud)).some((f) => f.endsWith('.part'))).toBe(false);
    // Já no disco: nada é pedido.
    const again = await ensureVoiceModel(
      ud,
      async () => {
        throw new Error('não devia baixar');
      },
      () => undefined,
      null,
    );
    expect(again).toEqual({ ok: true });
  });

  it('a internet cai no meio: o que chegou fica, e a próxima tentativa pede só o resto', async () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-retoma-'));
    const full = '0123456789abcdefghij';
    // 1ª vez: o servidor promete 20 bytes e manda 8.
    const first = await ensureVoiceModel(ud, async () => res(200, full.slice(0, 8), { 'content-length': '20' }), () => undefined, null);
    expect(first.ok).toBe(false);
    expect(!first.ok && first.error).toMatch(/incompleto.*continua de onde parou/);
    const part = join(voiceModelRoot(ud), `${VOICE_MODEL_FILE}.part`);
    expect(readFileSync(part, 'utf8')).toBe('01234567');
    // 2ª vez: pede a partir do byte 8 e recebe só o resto (206).
    let range = '';
    const second = await ensureVoiceModel(
      ud,
      async (_url, init) => {
        range = init?.headers?.range ?? '';
        return res(206, full.slice(8), { 'content-length': '12', 'content-range': 'bytes 8-19/20' });
      },
      () => undefined,
      { bytes: 20, sha256: createHash('sha256').update(full).digest('hex') },
    );
    expect(range).toBe('bytes=8-');
    expect(second).toEqual({ ok: true });
    expect(readFileSync(join(voiceModelRoot(ud), VOICE_MODEL_FILE), 'utf8')).toBe(full);
    expect(existsSync(part)).toBe(false);
  });

  it('o servidor ignora o pedaço e manda tudo (200): começa do zero, sem emendar', async () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-200-'));
    mkdirSync(voiceModelRoot(ud), { recursive: true });
    writeFileSync(join(voiceModelRoot(ud), `${VOICE_MODEL_FILE}.part`), 'lixo');
    const got = await ensureVoiceModel(ud, async () => okRes('modelo inteiro'), () => undefined, null);
    expect(got).toEqual({ ok: true });
    expect(readFileSync(join(voiceModelRoot(ud), VOICE_MODEL_FILE), 'utf8')).toBe('modelo inteiro');
  });

  it('erro do servidor, 416 e rede fora: mensagem clara, sem arquivo final pela metade', async () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-erros-'));
    const e503 = await ensureVoiceModel(ud, async () => ({ ok: false, status: 503, headers: new Headers(), body: null }) as unknown as Response, () => undefined, null);
    expect(!e503.ok && e503.error).toMatch(/503/);

    mkdirSync(voiceModelRoot(ud), { recursive: true });
    const part = join(voiceModelRoot(ud), `${VOICE_MODEL_FILE}.part`);
    writeFileSync(part, 'pedaço velho');
    const e416 = await ensureVoiceModel(ud, async () => ({ ok: false, status: 416, headers: new Headers(), body: null }) as unknown as Response, () => undefined, null);
    expect(!e416.ok && e416.error).toMatch(/recomeçar/);
    expect(existsSync(part)).toBe(false);

    const rede = await ensureVoiceModel(
      ud,
      async () => {
        throw new Error('sem internet');
      },
      () => undefined,
      null,
    );
    expect(!rede.ok && rede.error).toMatch(/sem internet/);
    expect(existsSync(join(voiceModelRoot(ud), VOICE_MODEL_FILE))).toBe(false);
  });

  it('o arquivo chega diferente do esperado (SHA-256): é apagado e não vira o modelo', async () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-sha-'));
    const got = await ensureVoiceModel(ud, async () => okRes('modelo adulterado'), () => undefined, { bytes: 17, sha256: '0'.repeat(64) });
    expect(!got.ok && got.error).toMatch(/diferente do esperado/);
    expect(existsSync(join(voiceModelRoot(ud), VOICE_MODEL_FILE))).toBe(false);
    expect(existsSync(join(voiceModelRoot(ud), `${VOICE_MODEL_FILE}.part`))).toBe(false);
  });
});
