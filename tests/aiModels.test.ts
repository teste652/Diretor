import { describe, expect, it } from 'vitest';
import { answeredByText, chosenModelLabel, CLAUDE_MODELS, CODEX_MODELS, cleanPref, codexOptions, EFFORTS, isModel, modelLabel, patience } from '../src/shared/aiModels';

describe('modelos da IA no chat', () => {
  it('nome curto do modelo que respondeu', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelLabel('claude-fable-5-2')).toBe('Fable 5.2');
    expect(modelLabel('claude-fable-5')).toBe('Fable 5');
    expect(modelLabel('claude-sonnet-4-6[1m]')).toBe('Sonnet 4.6');
    expect(modelLabel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5');
    expect(modelLabel('claude-opus-4-20250514')).toBe('Opus 4');
    expect(modelLabel('claude-3-5-sonnet-20241022')).toBe('Sonnet 3.5');
    expect(modelLabel('us.anthropic.claude-opus-5-5-v1:0')).toBe('Opus 5.5');
    expect(modelLabel('opus')).toBe('Opus');
    expect(modelLabel('gpt-6.2-sol')).toBe('gpt-6.2-sol');
  });

  it('só valores da lista valem; o resto volta para o padrão', () => {
    expect(CLAUDE_MODELS.map((m) => m.id)).toEqual(['default', 'fable', 'opus', 'sonnet', 'haiku']);
    expect(CLAUDE_MODELS.filter((m) => m.credits).map((m) => m.id)).toEqual(['fable']);
    expect(CODEX_MODELS[0].id).toBe('default');
    expect(EFFORTS.map((e) => e.label)).toEqual(['Rápido', 'Normal', 'Profundo', 'Máximo']);
    expect(isModel('claude', 'opus')).toBe(true);
    expect(isModel('codex', 'opus')).toBe(false);
    expect(isModel('claude', '--model')).toBe(false);
    expect(cleanPref('claude', { model: 'haiku', effort: 'low' })).toEqual({ model: 'haiku', effort: 'low' });
    expect(cleanPref('claude', { model: 'gpt-6.2-sol', effort: 'max' })).toEqual({ model: 'default', effort: 'auto' });
    expect(cleanPref('codex', null)).toEqual({ model: 'default', effort: 'auto' });
  });

  it('quem respondeu a análise, e mais tempo para quem pensa mais', () => {
    expect(answeredByText({ kind: 'claude', model: 'claude-opus-5-5', effort: 'xhigh' })).toBe('Opus 5.5 · raciocínio Máximo');
    expect(answeredByText({ kind: 'codex', model: null, effort: 'auto' })).toBe('Codex · raciocínio Normal');
    expect([patience({}), patience({ effort: 'high' }), patience({ effort: 'xhigh' }), patience({ model: 'fable', effort: 'low' })]).toEqual([1, 2, 3, 2]);
  });

  it('o botão Modelo mostra o modelo de fato, curto', () => {
    const [padrao, fable, opus, sonnet] = CLAUDE_MODELS;
    expect(chosenModelLabel(padrao)).toBe('Padrão');
    expect(chosenModelLabel(padrao, 'claude-opus-5-5')).toBe('Opus 5.5');
    expect(chosenModelLabel(sonnet, 'claude-opus-5-5', 'claude-sonnet-5-5')).toBe('Sonnet 5.5');
    // Trocou de modelo e ainda não mandou mensagem: fica o nome da família, sem a versão do anterior.
    expect(chosenModelLabel(opus, undefined, 'claude-sonnet-5-5')).toBe('Opus');
    expect(chosenModelLabel(fable, undefined, 'claude-fable-5-2')).toBe('Fable 5.2');
    expect(chosenModelLabel(codexOptions(null)[0], 'gpt-6.2-sol')).toBe('gpt-6.2-sol');
    expect(chosenModelLabel(CODEX_MODELS[1], undefined, 'claude-opus-5-5')).toBe('gpt-6.2-sol');
  });
});
