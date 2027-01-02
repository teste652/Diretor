import { describe, expect, it } from 'vitest';
import { callTimeoutMs, editorTimeoutMs } from '../src/shared/bridgeTimeouts';

describe('tempos limite das chamadas ao editor', () => {
  const methods = [
    'get_context', 'propose_edit', 'preview_visual_edit', 'propose_storyboard', 'review_edit', 'render_draft', 'analyze_reference_video',
    'find_breaths', 'find_flashes', 'track_object', 'track_scene3d', 'track_point', 'track_mask_edge', 'check_behind_person', 'search_photos', 'inspect_stock_photos', 'add_photo', 'search_sounds', 'add_sound', 'find_beats', 'compare_videos', 'import_media', 'open_project', 'separate_photo', 'find_moments', 'bring_moment', 'add_style', 'check_short_video', 'check_short_script', 'suggest_covers', 'create_cover', 'send_to_phone',
  ];

  it('o editor sempre desiste antes do MCP, e o MCP antes dos ~60 s do Claude Desktop', () => {
    for (const m of methods) {
      expect(editorTimeoutMs(m, {}), m).toBeLessThan(callTimeoutMs(m, {}));
      expect(callTimeoutMs(m, {}), m).toBeLessThan(60_000);
    }
    for (const m of ['get_proposal', 'get_user_messages'])
      for (const waitSeconds of [0, 10, 45, 999]) {
        expect(editorTimeoutMs(m, { waitSeconds })).toBeLessThan(callTimeoutMs(m, { waitSeconds }));
        expect(callTimeoutMs(m, { waitSeconds })).toBeLessThan(60_000);
        // A espera inteira cabe antes do editor desistir.
        expect(editorTimeoutMs(m, { waitSeconds })).toBeGreaterThan(Math.min(waitSeconds, 45) * 1000);
      }
  });

  it('dá tempo para a interface esperar ~40 s e responder "pending" nos trabalhos longos', () => {
    for (const m of ['open_project', 'render_draft', 'review_edit', 'analyze_reference_video', 'find_breaths', 'track_object']) {
      expect(editorTimeoutMs(m, {}), m).toBeGreaterThanOrEqual(45_000);
    }
    // A prévia lê todas as mídias nos pixels reais (até 30 s) antes de montar a folha.
    expect(editorTimeoutMs('preview_visual_edit', {})).toBeGreaterThan(30_000);
    // O roteiro com etapas tira um print real de cada momento (a mesma leitura das mídias).
    expect(editorTimeoutMs('propose_storyboard', {})).toBeGreaterThan(30_000);
  });
});
