// Conversa (Adicionar › Peças de aplicativo › Conversa): a lista das mensagens, o topo e o visual. Cada mudança passa por
// setChat (src/core/chat.ts), que arruma os balões de baixo e deixa o que a pessoa ajustou à mão; quando a mudança cai em
// cima de um ajuste, pergunta qual dos dois fica.

import { useState } from 'react';
import { chatColor, type ChatConflict, chatHalf, planChat } from '../core/chat';
import { CHAT_ENTERS, CHAT_HEIGHT, CHAT_LOOKS, CHAT_MAX, type ChatChanges, type ChatColors, type ChatMessage, type ChatMessageSpec, chatStatus } from '../core/chatInfo';
import type { MediaItem, ShapeClip } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { round } from '../core/time';
import { importPaths } from './MediaPanel';
import { playback, session } from './store';
import { ColorField, Icon, NumberField, run, showToast, TextField } from './ui';
import { mediaUrl } from './video';

const COLORS: [keyof ChatColors, string][] = [
  ['me', 'Balão da direita'],
  ['meText', 'Texto da direita'],
  ['them', 'Balão da esquerda'],
  ['themText', 'Texto da esquerda'],
  ['back', 'Fundo'],
  ['accent', 'Detalhes'],
];

/** Escolher uma foto da Mídia, ou trazer uma do computador. */
function PhotoPick({ value, onPick, none, testId }: { value: string | undefined; onPick: (id: string | null) => void; none: string; testId: string }) {
  const photos = session.view.media.filter((m) => m.still);
  const cur = photos.find((m) => m.id === value);
  const fresh = async () => {
    const before = new Set(session.view.media.map((m) => m.id));
    await importPaths((await window.diretor?.openMediaDialog()) ?? [], { timeline: 'never' });
    const got = session.view.media.find((m) => m.still && !before.has(m.id));
    if (got) onPick(got.id);
  };
  return (
    <div className="row chat-photo">
      {cur && <img src={mediaUrl(cur.path)} alt="" />}
      <select className="input" value={cur?.id ?? ''} onChange={(e) => (e.target.value === '+' ? void fresh() : onPick(e.target.value || null))} data-testid={testId}>
        <option value="">{none}</option>
        {photos.map((m: MediaItem) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
        <option value="+">Do computador...</option>
      </select>
    </div>
  );
}

export function ConversationSection({ clip: c }: { clip: ShapeClip }) {
  const chat = c.group!.chat!;
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ op: Extract<Op, { op: 'setChat' }>; label: string; conflicts: ChatConflict[] } | null>(null);
  const [colors, setColors] = useState(false);
  const save = (ch: ChatChanges, label: string) => {
    const op: Extract<Op, { op: 'setChat' }> = { op: 'setChat', clipId: c.id, ...ch };
    let conflicts: ChatConflict[] = [];
    try {
      conflicts = planChat(session.view, op, (p, ops) => applyOps(p, ops).project).conflicts;
    } catch {
      // O motivo aparece ao aplicar.
    }
    if (conflicts.length) return void setAsk({ op, label, conflicts });
    setAsk(null);
    run([op], label);
  };
  /** Para a agulha onde a mensagem já está na tela. */
  const show = (m: ChatMessage) => playback.seek(round(c.start + m.at + 0.6));
  const list = (patch: (m: ChatMessage) => ChatMessageSpec | null): ChatMessageSpec[] => chat.messages.flatMap((m) => patch(m) ?? []);
  const edit = (id: string, ch: ChatMessageSpec, label: string) => save({ messages: list((m) => (m.id === id ? { id, ...ch } : { id: m.id })) }, label);
  const people = Object.keys(chat.people ?? {});
  /** O nome de uma pessoa do grupo muda em todas as mensagens dela, com a mesma cor. */
  const rename = (from: string, raw: string) => {
    const name = raw.trim();
    if (!name) return showToast('Escreva o nome, ou troque quem fala.');
    if (name === from) return;
    save({ messages: list((m) => (m.from === from ? { id: m.id, from: name } : { id: m.id })), ...(people.includes(name) ? {} : { people: { [name]: chat.people![from] } }) }, 'Nome de quem mandou');
  };
  const speak = (m: ChatMessage, v: string) => {
    if (v === '+') {
      let n = 1;
      while (people.includes(`Pessoa ${n}`)) n++;
      setOpen(m.id);
      return edit(m.id, { who: 'them', from: `Pessoa ${n}` }, 'Nova pessoa');
    }
    edit(m.id, v.startsWith('p:') ? { who: 'them', from: v.slice(2) } : { who: v as ChatMessage['who'], from: null, ...(v === 'notice' && !m.text ? { text: 'Hoje' } : {}) }, 'Quem fala');
  };
  const add = () => {
    const last = chat.messages[chat.messages.length - 1];
    const at = round((last?.at ?? 0) + 2);
    const who = last?.who === 'me' || people.length ? 'them' : 'me';
    // Num grupo, fala a próxima pessoa.
    const spoke = [...chat.messages].reverse().find((m) => m.from)?.from;
    const from = people.length ? people[(people.indexOf(spoke ?? '') + 1) % people.length] : undefined;
    save({ messages: [...list((m) => ({ id: m.id })), { who, ...(from ? { from } : {}), text: who === 'me' ? 'Nova mensagem' : 'Nova resposta', at }] }, 'Adicionar mensagem');
    playback.seek(round(c.start + at + 0.6));
  };
  const pick = <T extends string>(label: string, items: { id: T; label: string }[], value: T, onPick: (v: T) => void, id: string) => (
    <div className="field">
      <label>{label}</label>
      <div className="row wrap">
        {items.map((x) => (
          <button key={x.id} className={`btn small ${value === x.id ? 'on' : ''}`} aria-pressed={value === x.id} onClick={() => onPick(x.id)} data-testid={`chat-${id}-${x.id}`}>
            {x.label}
          </button>
        ))}
      </div>
    </div>
  );
  const yes = (label: string, on: boolean, onPick: (v: boolean) => void, id: string, title?: string) => (
    <div className="field" title={title}>
      <label>{label}</label>
      <button className={`btn small ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onPick(!on)} data-testid={`chat-${id}`}>
        {on ? 'Sim' : 'Não'}
      </button>
    </div>
  );
  const num = (label: string, title: string, value: number, min: number, max: number, onCommit: (v: number) => void, id: string) => (
    <div className="field" title={title}>
      <label>{label}</label>
      <div className="unit-field">
        <NumberField value={value} min={min} max={max} step={0.1} digits={2} onCommit={onCommit} testId={`chat-${id}`} />
        <span>s</span>
      </div>
    </div>
  );
  const row = (m: ChatMessage, i: number) => (
    <div className="chat-row" key={m.id} data-testid={`chat-row-${i + 1}`}>
      <div className="row">
        <select className="input grow" title="Quem fala" value={m.from ? `p:${m.from}` : m.who} onChange={(e) => speak(m, e.target.value)} data-testid={`chat-who-${i + 1}`}>
          <option value="me">Eu →</option>
          <option value="them">← Contato</option>
          {people.map((name) => (
            <option key={name} value={`p:${name}`}>
              ← {name}
            </option>
          ))}
          <option value="+">← Nova pessoa...</option>
          <option value="notice">Aviso no meio</option>
        </select>
        <button className="btn small icon" title="Ver no vídeo" onClick={() => show(m)}>
          {Icon.play}
        </button>
        {m.who !== 'notice' && (
          <button className={`btn small ${open === m.id ? 'on' : ''}`} title="Nome, pontinhos, digitação, hora e vistos" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)} data-testid={`chat-more-${i + 1}`}>
            Mais
          </button>
        )}
        <button className="btn small icon" title="Tirar a mensagem" disabled={chat.messages.length < 2} onClick={() => save({ messages: list((x) => (x.id === m.id ? null : { id: x.id })) }, 'Tirar mensagem')} data-testid={`chat-remove-${i + 1}`}>
          {Icon.trash}
        </button>
      </div>
      {num('Aparece em', 'O segundo da conversa em que a mensagem aparece', m.at, 0, 3600, (at) => edit(m.id, { at }, 'Segundo da mensagem'), `at-${i + 1}`)}
      {m.at === 0 && yes('Já na tela', !!m.shown, (shown) => edit(m.id, { shown }, 'Já na tela'), `shown-${i + 1}`, 'A conversa começa com ela na tela, sem animação nem som')}
      {!m.photo && <TextField multiline value={m.text} onCommit={(v) => (v.trim() ? edit(m.id, { text: v.trim() }, 'Texto da mensagem') : showToast('Escreva algo, ou tire a mensagem na lixeira.'))} testId={`chat-text-${i + 1}`} />}
      {m.from && open === m.id && (
        <div className="field" title="O nome e a cor valem para todas as mensagens desta pessoa">
          <label>Nome</label>
          <div className="row">
            <ColorField value={chat.people![m.from]} title="Cor do nome" onCommit={(v) => save({ people: { [m.from!]: v } }, 'Cor do nome')} />
            <TextField value={m.from} onCommit={(v) => rename(m.from!, v)} testId={`chat-from-${i + 1}`} />
          </div>
        </div>
      )}
      {(m.photo || open === m.id) && m.who !== 'notice' && <PhotoPick value={m.photo} none={m.photo ? 'Voltar para texto' : 'Só texto (sem foto)'} onPick={(photo) => edit(m.id, { photo, ...(photo || m.text ? {} : { text: 'Mensagem' }) }, 'Foto da mensagem')} testId={`chat-photo-${i + 1}`} />}
      {open === m.id && m.who !== 'notice' && (
        <>
          {m.who === 'them' && !m.shown && num('Pontinhos', 'Quanto os três pontinhos aparecem antes dela. 0: sem pontinhos.', m.dots, 0, 20, (dots) => edit(m.id, { dots }, 'Pontinhos'), `dots-${i + 1}`)}
          {m.who === 'me' && !m.photo && !m.shown && !chat.height && yes('Digitada antes', m.typed, (typed) => edit(m.id, { typed }, 'Digitada no campo'), `typed-${i + 1}`, 'Aparece sendo escrita no campo, com o teclado, antes de enviar')}
          <div className="field">
            <label>Hora</label>
            <TextField value={m.time ?? chat.clock} onCommit={(time) => edit(m.id, { time: time.trim() }, 'Hora da mensagem')} testId={`chat-time-${i + 1}`} />
          </div>
          {m.who === 'me' && (
            <>
              {pick('Vistos', [{ id: '0', label: 'Sem' }, { id: '1', label: 'Um' }, { id: '2', label: 'Dois' }], String(m.ticks), (v) => edit(m.id, { ticks: Number(v) as ChatMessage['ticks'] }, 'Vistos'), `ticks-${i + 1}`)}
              {m.ticks > 0 && pick('Ficam azuis', [{ id: 'auto', label: 'Sozinhos' }, { id: 'at', label: 'No segundo' }, { id: 'never', label: 'Nunca' }], m.read === null ? 'never' : m.read === undefined ? 'auto' : 'at', (v) => edit(m.id, { read: v === 'never' ? null : v === 'at' ? round(m.at + 1) : -1 }, 'Vistos azuis'), `read-${i + 1}`)}
              {m.ticks > 0 && typeof m.read === 'number' && num('Segundo', 'O segundo da conversa em que os vistos ficam azuis.', m.read, 0, 3600, (read) => edit(m.id, { read }, 'Vistos azuis'), `read-at-${i + 1}`)}
            </>
          )}
        </>
      )}
    </div>
  );
  return (
    <div className="section" data-testid="chat-section">
      <h4 title="Escreva as mensagens: os balões se arrumam sozinhos. Cada balão continua uma camada, que dá para ajustar.">Conversa</h4>
      {ask && (
        <div className="group-kept" data-testid="chat-ask">
          <p className="hint">
            Você ajustou à mão: {ask.conflicts.slice(0, 4).map((x) => x.what).join('; ')}
            {ask.conflicts.length > 4 ? ` e mais ${ask.conflicts.length - 4}` : ''}. Esta mudança mexe no mesmo lugar.
          </p>
          <div className="row wrap">
            {(['keep', 'replace'] as const).map((hand) => (
              <button
                key={hand}
                className="btn small"
                onClick={() => {
                  setAsk(null);
                  run([{ ...ask.op, hand }], ask.label);
                }}
                data-testid={`chat-ask-${hand}`}
              >
                {hand === 'keep' ? 'Manter o meu ajuste' : 'Usar o novo'}
              </button>
            ))}
            <button className="btn small" onClick={() => setAsk(null)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      {chat.messages.map(row)}
      <button className="btn small" disabled={chat.messages.length >= CHAT_MAX} onClick={add} data-testid="chat-add">
        {Icon.plus} Adicionar mensagem
      </button>
      <h4>Topo</h4>
      <div className="field">
        <label>Nome</label>
        <TextField value={chat.name} onCommit={(name) => save({ name: name.trim() }, 'Nome do contato')} testId="chat-name" />
      </div>
      <div className="field">
        <label>Foto</label>
        <PhotoPick value={chat.photo} none="A letra do nome" onPick={(photo) => save({ photo }, 'Foto do contato')} testId="chat-photo" />
      </div>
      <div className="field">
        <label title="Embaixo do nome; vira digitando... nos pontinhos. Vazio: sem.">Situação</label>
        <TextField value={chatStatus(chat)} onCommit={(status) => save({ status: status.trim() }, 'Situação do contato')} testId="chat-status" />
      </div>
      <div className="field">
        <label title="A do celular e a das mensagens">Hora</label>
        <TextField value={chat.clock} onCommit={(clock) => save({ clock: clock.trim() }, 'Hora da conversa')} testId="chat-clock" />
      </div>
      <h4>Visual</h4>
      {pick('Cor', CHAT_LOOKS, chat.look, (look) => save({ look }, 'Cor da conversa'), 'look')}
      {pick('Tema', [{ id: 'light', label: 'Claro' }, { id: 'dark', label: 'Escuro' }], chat.dark ? 'dark' : 'light', (v) => save({ dark: v === 'dark' }, 'Tema da conversa'), 'theme')}
      <div className="field">
        <label>Cores próprias</label>
        <div className="row">
          <button className={`btn small ${colors ? 'on' : ''}`} aria-expanded={colors} onClick={() => setColors(!colors)} data-testid="chat-colors">
            Escolher
          </button>
          {chat.colors && (
            <button className="btn small" onClick={() => save({ colors: null }, 'Cores da conversa')}>
              Voltar
            </button>
          )}
        </div>
      </div>
      {colors &&
        COLORS.map(([k, label]) => (
          <div className="field" key={k}>
            <label>{label}</label>
            <ColorField value={chatColor(chat, k)} title={label} onCommit={(v) => save({ colors: { [k]: v } }, label)} />
          </div>
        ))}
      {pick('Entrada', CHAT_ENTERS, chat.enter, (enter) => save({ enter }, 'Entrada do balão'), 'enter')}
      {yes('Sons', chat.sounds, (sounds) => save({ sounds }, 'Sons da conversa'), 'sounds', 'Enviar, receber e as teclas')}
      {pick('Formato', [{ id: 'phone', label: 'Celular' }, { id: 'full', label: 'Só a tela' }, { id: 'card', label: 'Cartão' }], chat.height ? 'card' : chat.frame ? 'phone' : 'full', (v) => save(v === 'card' ? { height: Math.round(chatHalf(chat).h) } : { frame: v === 'phone', height: null }, 'Formato da conversa'), 'format')}
      {!!chat.height && (
        <div className="field" title="A altura do cartão">
          <label>Altura</label>
          <div className="unit-field">
            <NumberField value={chat.height} min={CHAT_HEIGHT[0]} max={CHAT_HEIGHT[1]} step={10} digits={0} onCommit={(height) => save({ height }, 'Altura do cartão')} testId="chat-height" />
            <span>px</span>
          </div>
        </div>
      )}
    </div>
  );
}
