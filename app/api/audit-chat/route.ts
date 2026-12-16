import { streamText, convertToModelMessages, tool, type UIMessage } from 'ai';
import { z } from 'zod';
import { fetchMetaTags } from '@/lib/ai/tools/fetch-meta-tags';
import { confirmRescan } from '@/lib/ai/tools/confirm-rescan';
import { rateLimit, getClientKey } from '@/lib/security/rate-limit';
import { validateMessages } from '@/lib/security/validate-input';
import { resolveModel, MAX_OUTPUT_TOKENS } from '@/lib/ai/model';
import {
  classifyAiError,
  describeAiError,
  findSiteFetchError,
  toClientError,
  toClientErrorText,
} from '@/lib/ai/errors';
import { latestUserTurn, toChatTurns } from '@/lib/db/chat-transcript';
import { recordChatTurns } from '@/lib/db/history';
import { ensureSession, withSessionCookie } from '@/lib/session/visitor-session';

// Same schema, deliberately broken output — for testing that the UI
// doesn't crash when a tool "succeeds" but hands back an unusable shape.
const fetchMetaTagsMalformed = tool({
  description: fetchMetaTags.description,
  inputSchema: z.object({ url: z.string().url() }),
  execute: async ({ url }) => ({ url, tags: null, findings: undefined }) as any,
});

// 30s: generous enough for a real audit turn (fetch + tool call + a full
// streamed response) without leaving a hung request billing serverless
// time indefinitely if something upstream stalls. Vercel's Hobby tier
// caps functions at 60s regardless — this stays comfortably under that
// even on the free tier, and Pro/Enterprise can raise it if a specific
// slow-loading page needs more headroom.
export const maxDuration = 30;
// Prisma needs Node, not the edge runtime.
export const runtime = 'nodejs';

/**
 * Sabotage switch for manual QA — NOT a real feature, strip before shipping
 * (or gate behind `process.env.NODE_ENV !== 'production'`, done below).
 * Drive it with ?sabotage=<mode> on the client request. Modes match the
 * mentor-suggested test order:
 *   429        -> simulate a rate limit before the model is even called
 *   mid-stream -> let text start, then throw partway through
 *   malformed  -> tool "succeeds" but returns a shape the UI can't use
 */
function sabotageMode(req: Request): string | null {
  if (process.env.NODE_ENV === 'production') return null;
  return new URL(req.url).searchParams.get('sabotage');
}

export async function POST(req: Request) {
  // Rate limit first — the cheapest possible rejection, before we even
  // parse the request body.
  const clientKey = getClientKey(req);
  const limit = rateLimit(clientKey);
  if (!limit.ok) {
    return new Response(
      JSON.stringify({ error: 'Rate limit exceeded. Try again shortly.' }),
      {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(limit.retryAfterSeconds),
        },
      }
    );
  }

  const { messages }: { messages: UIMessage[] } = await req.json();

  const validation = validateMessages(messages);
  if (!validation.ok) {
    return new Response(JSON.stringify({ error: validation.reason }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const sabotage = sabotageMode(req);

  if (sabotage === '429') {
    return new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Provider/model come from server-side env (see lib/ai/model.ts). Checked
  // up front so a missing key/model gives a clear, designed error instead of
  // an opaque failure from inside the provider SDK. `detail` names the
  // variable only, never a value.
  const resolved = resolveModel();
  if (resolved.status === 'misconfigured') {
    console.error(`[audit-chat] AI configuration error: ${resolved.detail}`);
    return new Response(JSON.stringify({ error: toClientError('config_missing') }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Minted before the reply starts rather than in the page, so the visitor's
  // own message can be saved against the same visitor the report pages use.
  const session = ensureSession(req);

  // Saved as the message arrives, not after the reply finishes: a visitor who
  // closes the tab, presses Stop, or gets a reply that errors part-way still
  // finds their own question in history. recordChatTurns never throws and gives
  // up after a few seconds, so a database that is down adds a short pause and
  // never fails the reply.
  await recordChatTurns(session?.visitorId ?? null, latestUserTurn(messages));

  const result = streamText({
    model: resolved.model,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // Cancels the upstream provider call when the client disconnects or hits Stop.
    abortSignal: req.signal,
    system:
      'You are the FlyRank audit assistant. When the user gives a URL, call fetchMetaTags ' +
      'on it before commenting. The UI already renders the raw findings as a table, so your ' +
      'reply should add plain-language interpretation, not repeat the data. If a URL was ' +
      'already audited earlier in this conversation and the user asks to check it again, ' +
      'call confirmRescan first instead of fetching directly.',
    messages : await convertToModelMessages(messages),
    tools: {
      fetchMetaTags: sabotage === 'malformed' ? fetchMetaTagsMalformed : fetchMetaTags,
      confirmRescan,
    },
    onChunk:
      sabotage === 'mid-stream'
        ? ({ chunk }) => {
            // Let a couple of chunks through so the happy-path UI is visible
            // first, then blow up — this is what a dropped connection or an
            // Anthropic-side interruption mid-stream looks like downstream.
            if (chunk.type === 'text-delta' && Math.random() < 0.3) {
              throw new Error('Simulated mid-stream interruption');
            }
          }
        : undefined,
    onError: ({ error }) => {
      // A target-website failure is not an AI-provider failure; the tool logs
      // it itself, so don't mislabel it here.
      if (findSiteFetchError(error)) return;
      // Redacted summary only: no request bodies, headers, keys, or raw error
      // object (provider errors can carry the prompt and response headers).
      console.error('[audit-chat] AI request failed:', {
        provider: resolved.provider,
        model: resolved.modelId,
        code: classifyAiError(error),
        ...describeAiError(error),
      });
    },
  });

  const response = result.toUIMessageStreamResponse({
    // Forwarded to the client. Tool failures arrive here too (they become the
    // tool card's errorText), so website-fetch errors are told apart from
    // provider errors: a fetch failure sends its own user-safe message; any
    // other error sends only a fixed `ai_error:<code>` token, never a raw
    // provider message, stack trace, or anything key-shaped.
    onError: (error) => toClientErrorText(error),
    // The visitor's turn is already saved above; this adds the assistant's
    // reply once the stream ends, and is awaited so a serverless function is
    // not torn down mid-write. An aborted reply keeps no assistant turn: half
    // an answer is not something the visitor would recognise in their history.
    onFinish: async ({ messages: all, isAborted }) => {
      if (isAborted) return;
      await recordChatTurns(session?.visitorId ?? null, toChatTurns(all));
    },
  });

  return withSessionCookie(response, session);
}
