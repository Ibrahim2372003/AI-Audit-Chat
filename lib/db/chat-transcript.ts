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

/**
 * The turn the visitor just sent: the newest user message, and nothing else.
 *
 * Saved as the request arrives rather than when the reply finishes, so a
 * question is in the transcript the moment it is asked. Closing the tab,
 * pressing Stop, or a reply that errors part-way cannot lose it.
 *
 * Returns an empty array when the newest user message carries no text (a bare
 * tool confirmation), so the result can go straight to recordChatTurns.
 */
export function latestUserTurn(messages: UIMessage[]): ChatTurnInput[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    return toChatTurns([message], 1);
  }
  return [];
}
