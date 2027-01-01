import { describe, expect, it } from 'vitest';
import { freeSoundName, kindBySeconds, matchMySounds, type MySound, mySoundForAi, mySoundIdOf, mySoundRef, parseMySounds, soundNameFromFile } from '../src/core/mySounds';

const sound = (id: string, name: string, secs = 3): MySound => ({ id, name, file: `C:\\sons\\${id}.wav`, kind: kindBySeconds(secs), secs, at: 1 });
const LIST = [sound('meu_aaa111', 'Tension Riser'), sound('meu_bbb222', 'Deep Impact'), sound('meu_ccc333', 'Câmera shutter'), sound('meu_ddd444', 'Trilha calma', 95)];

describe('meus sons', () => {
  it('o nome vem do arquivo, e nome repetido ganha número', () => {
    expect(soundNameFromFile('C:\\Users\\x\\Downloads\\tension_riser-01.wav')).toBe('tension riser 01');
    expect(soundNameFromFile('/tmp/.mp3')).toBe('Som');
    expect(freeSoundName('Riser', ['riser', 'Riser 2'])).toBe('Riser 3');
    expect(freeSoundName('  ', [])).toBe('Som');
  });
  it('som comprido é música, curto é efeito', () => {
    expect(LIST.map((s) => s.kind)).toEqual(['sound_effect', 'sound_effect', 'sound_effect', 'music']);
  });
  it('"põe o meu riser" acha pelo nome, sem acento e sem as palavras vazias', () => {
    expect(matchMySounds('põe o meu riser', LIST).map((s) => s.name)).toEqual(['Tension Riser']);
    expect(matchMySounds('o som de camera', LIST).map((s) => s.name)).toEqual(['Câmera shutter']);
    expect(matchMySounds('deep impact', LIST)[0].name).toBe('Deep Impact');
    expect(matchMySounds('chuva no telhado', LIST)).toEqual([]);
    // Sem dizer qual: todos.
    expect(matchMySounds('os meus sons', LIST)).toHaveLength(4);
  });
  it('o id que a IA usa vai e volta, e não aceita outro formato', () => {
    expect(mySoundIdOf(mySoundRef('meu_aaa111'))).toBe('meu_aaa111');
    expect(mySoundIdOf('batida')).toBeNull();
    expect(mySoundIdOf('meu:../../x')).toBeNull();
    expect(mySoundForAi(LIST[0])).toEqual({ soundId: 'meu:meu_aaa111', name: 'Tension Riser', kind: 'sound_effect', secs: 3 });
  });
  it('a lista lida do disco ignora lixo e id repetido', () => {
    const raw = [LIST[0], { ...LIST[1], kind: 'outro', secs: 'x' }, { id: 'x', name: 'a', file: 'b' }, { ...LIST[0], name: 'De novo' }, null, { id: 'meu_eee555', name: '', file: 'c' }];
    const got = parseMySounds(raw);
    expect(got.map((s) => s.id)).toEqual(['meu_aaa111', 'meu_bbb222']);
    expect(got[1]).toMatchObject({ kind: 'sound_effect', secs: 0 });
    expect(parseMySounds('nada')).toEqual([]);
  });
});
