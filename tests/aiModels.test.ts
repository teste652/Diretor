import { describe, expect, it } from 'vitest';
import { CLAUDE_MODELS, CODEX_MODELS, cleanPref, EFFORTS, isModel, modelLabel } from '../src/shared/aiModels';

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
});
