import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The visitor's own message is saved the moment it arrives, not when the reply
 * finishes: closing the tab, pressing Stop, or a reply that errors part-way
 * must not lose the question they asked.
 *
 * The stream itself is stubbed, so these tests are about the order of the two
 * writes and what each one contains.
 */

const state = vi.hoisted(() => ({
  events: [] as string[],
  model: 'ok' as 'ok' | 'misconfigured',
  streamOptions: null as null | {
    onFinish?: (input: { messages: unknown[]; isAborted: boolean }) => Promise<void>;
  },
}));

vi.mock('ai', () => ({
  tool: (definition: unknown) => definition,
  convertToModelMessages: (messages: unknown) => messages,
  streamText: () => ({
    toUIMessageStreamResponse: (options: typeof state.streamOptions) => {
      state.streamOptions = options;
      state.events.push('stream:created');
      return new Response('stream', { headers: { 'content-type': 'text/plain' } });
    },
  }),
}));

vi.mock('@/lib/ai/model', () => ({
  MAX_OUTPUT_TOKENS: 100,
  resolveModel: () =>
    state.model === 'ok'
      ? { status: 'ok', model: 'stub-model', provider: 'google', modelId: 'stub-model' }
      : { status: 'misconfigured', detail: 'GOOGLE_GENERATIVE_AI_API_KEY' },
}));

vi.mock('@/lib/db/history', () => ({
  recordChatTurns: vi.fn(async (_visitorId: string | null, turns: { id: string }[]) => {
    state.events.push(`save:${turns.map((turn) => turn.id).join(',')}`);
    return { enabled: true, saved: true, id: null };
  }),
}));

vi.mock('@/lib/session/visitor-session', () => ({
  ensureSession: () => ({ visitorId: 'visitor-1', setCookie: null }),
  withSessionCookie: (response: Response) => response,
}));

const { POST } = await import('../route');
const { recordChatTurns } = await import('@/lib/db/history');
const mockedRecordChatTurns = vi.mocked(recordChatTurns);

let clientCounter = 0;

function message(id: string, role: 'user' | 'assistant', text: string) {
  return { id, role, parts: [{ type: 'text', text }] };
}

function request(messages: unknown[]): Request {
  clientCounter += 1;
  return new Request('http://localhost/api/audit-chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': `chat-test-${clientCounter}`,
    },
    body: JSON.stringify({ messages }),
  });
}

beforeEach(() => {
  state.events.length = 0;
  state.model = 'ok';
  state.streamOptions = null;
  mockedRecordChatTurns.mockClear();
});

describe('POST /api/audit-chat: saving the transcript', () => {
  it("saves the visitor's question before the reply starts streaming", async () => {
    const response = await POST(
      request([message('m1', 'user', 'Audit example.com')]),
    );

    expect(response.status).toBe(200);
    expect(mockedRecordChatTurns).toHaveBeenCalledTimes(1);
    expect(mockedRecordChatTurns).toHaveBeenCalledWith('visitor-1', [
      { id: 'm1', role: 'user', content: 'Audit example.com' },
    ]);
    // The write has landed before the model is asked for anything.
    expect(state.events).toEqual(['save:m1', 'stream:created']);
  });

  it('saves only the new question, not the whole conversation again', async () => {
    await POST(
      request([
        message('m1', 'user', 'Audit example.com'),
        message('m2', 'assistant', 'The description is missing.'),
        message('m3', 'user', 'What about the title tag?'),
      ]),
    );

    expect(mockedRecordChatTurns).toHaveBeenCalledWith('visitor-1', [
      { id: 'm3', role: 'user', content: 'What about the title tag?' },
    ]);
  });

  it('adds the assistant reply when the stream finishes', async () => {
    await POST(request([message('m1', 'user', 'Audit example.com')]));
    expect(state.streamOptions?.onFinish).toBeTypeOf('function');

    await state.streamOptions!.onFinish!({
      messages: [
        message('m1', 'user', 'Audit example.com'),
        message('m2', 'assistant', 'The description is missing.'),
      ],
      isAborted: false,
    });

    expect(mockedRecordChatTurns).toHaveBeenCalledTimes(2);
    expect(mockedRecordChatTurns).toHaveBeenLastCalledWith('visitor-1', [
      { id: 'm1', role: 'user', content: 'Audit example.com' },
      { id: 'm2', role: 'assistant', content: 'The description is missing.' },
    ]);
  });

  it('keeps the question and no half-written reply when the stream is aborted', async () => {
    await POST(request([message('m1', 'user', 'Audit example.com')]));

    await state.streamOptions!.onFinish!({
      messages: [
        message('m1', 'user', 'Audit example.com'),
        message('m2', 'assistant', 'The description is'),
      ],
      isAborted: true,
    });

    // Only the question was saved, and it was saved before the stream began.
    expect(mockedRecordChatTurns).toHaveBeenCalledTimes(1);
    expect(state.events).toEqual(['save:m1', 'stream:created']);
  });

  it('saves nothing when the model is not configured, since no reply is attempted', async () => {
    state.model = 'misconfigured';

    const response = await POST(request([message('m1', 'user', 'Audit example.com')]));

    expect(response.status).toBe(503);
    expect(mockedRecordChatTurns).not.toHaveBeenCalled();
  });
});
