import type { UIMessage } from 'ai';

import type { ChatTurnInput } from './history-store';

/**
 * Chat UI messages -> the turns worth keeping.
 *
 * Only text is kept: a tool-only assistant turn has nothing to read back, and
 * the tool cards are rebuilt from the report the visitor can already reopen
 * from their history. Re-saving the same transcript is harmless because each
 * turn carries the client's message id.
 */
export function toChatTurns(messages: UIMessage[], maxTurns = 100): ChatTurnInput[] {
  const turns: ChatTurnInput[] = [];

  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue;

    const content = message.parts
      .filter((part) => part.type === 'text')
      .map((part) => (part as { text: string }).text.trim())
      .filter((text) => text.length > 0)
      .join('\n\n')
      .trim();

    if (!content) continue;
    turns.push({ id: message.id, role: message.role, content });
  }

  return turns.slice(-maxTurns);
}
