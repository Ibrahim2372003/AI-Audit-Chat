import type { UIMessage } from 'ai';
import { describe, expect, it } from 'vitest';

import { toChatTurns } from '../chat-transcript';

function message(id: string, role: UIMessage['role'], parts: unknown[]): UIMessage {
  return { id, role, parts } as unknown as UIMessage;
}

describe('toChatTurns', () => {
  it('keeps the text of each turn and drops tool-only turns', () => {
    const turns = toChatTurns([
      message('m1', 'user', [{ type: 'text', text: 'Audit example.com' }]),
      message('m2', 'assistant', [
        { type: 'tool-fetchMetaTags', state: 'output-available' },
        { type: 'text', text: 'The title tag is fine; the description is missing.' },
      ]),
      message('m3', 'assistant', [{ type: 'tool-fetchMetaTags', state: 'output-available' }]),
    ]);

    expect(turns).toEqual([
      { id: 'm1', role: 'user', content: 'Audit example.com' },
      { id: 'm2', role: 'assistant', content: 'The title tag is fine; the description is missing.' },
    ]);
  });

  it('joins several text parts and skips blank ones', () => {
    const turns = toChatTurns([
      message('m1', 'assistant', [
        { type: 'text', text: 'First paragraph.' },
        { type: 'text', text: '   ' },
        { type: 'text', text: 'Second paragraph.' },
      ]),
    ]);

    expect(turns[0].content).toBe('First paragraph.\n\nSecond paragraph.');
  });

  it('ignores system messages', () => {
    const turns = toChatTurns([
      message('s1', 'system', [{ type: 'text', text: 'You are the audit assistant.' }]),
      message('m1', 'user', [{ type: 'text', text: 'hi' }]),
    ]);

    expect(turns.map((turn) => turn.id)).toEqual(['m1']);
  });

  it('keeps only the last N turns', () => {
    const turns = toChatTurns(
      [
        message('m1', 'user', [{ type: 'text', text: 'one' }]),
        message('m2', 'assistant', [{ type: 'text', text: 'two' }]),
        message('m3', 'user', [{ type: 'text', text: 'three' }]),
      ],
      2,
    );

    expect(turns.map((turn) => turn.id)).toEqual(['m2', 'm3']);
  });
});
