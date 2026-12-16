import type { UIMessage } from 'ai';
import { describe, expect, it } from 'vitest';

import { latestUserTurn, toChatTurns } from '../chat-transcript';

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

describe('latestUserTurn', () => {
  it('keeps only the question that was just asked', () => {
    const turns = latestUserTurn([
      message('m1', 'user', [{ type: 'text', text: 'Audit example.com' }]),
      message('m2', 'assistant', [{ type: 'text', text: 'The description is missing.' }]),
      message('m3', 'user', [{ type: 'text', text: 'What about the title tag?' }]),
    ]);

    expect(turns).toEqual([{ id: 'm3', role: 'user', content: 'What about the title tag?' }]);
  });

  it('still finds the question when the request ends on an assistant turn', () => {
    const turns = latestUserTurn([
      message('m1', 'user', [{ type: 'text', text: 'Audit example.com' }]),
      message('m2', 'assistant', [{ type: 'text', text: 'The description is missing.' }]),
    ]);

    expect(turns.map((turn) => turn.id)).toEqual(['m1']);
  });

  it('returns nothing when the newest question carries no text', () => {
    const turns = latestUserTurn([
      message('m1', 'user', [{ type: 'text', text: 'Audit example.com' }]),
      message('m2', 'user', [{ type: 'tool-confirmRescan', state: 'output-available' }]),
    ]);

    expect(turns).toEqual([]);
  });

  it('returns nothing for a conversation with no user message', () => {
    expect(latestUserTurn([])).toEqual([]);
    expect(
      latestUserTurn([message('s1', 'system', [{ type: 'text', text: 'You are the audit assistant.' }])]),
    ).toEqual([]);
  });
});
