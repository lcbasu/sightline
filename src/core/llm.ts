// Nebius Token Factory client (OpenAI-compatible Chat Completions) plus a
// replay client so tests and CI run without an API key.

export const TOKEN_FACTORY_BASE = "https://api.tokenfactory.nebius.com/v1";

/** Models used. Verified on nebius.com/models/<id> on 2026-12-19. */
export const MODELS = {
  vision: "nvidia/Nemotron-3.5-Super-VL",
  patch: "nvidia/Nemotron-3_5-Lightning",
} as const;

/** USD per 1M tokens: input, cached input, output (public endpoint, base flavor). */
export const PRICES: Record<string, { input: number; cached: number; output: number }> = {
  "nvidia/Nemotron-3.5-Super-VL": { input: 0.3, cached: 0.06, output: 0.9 },
  "nvidia/Nemotron-3_5-Lightning": { input: 0.06, cached: 0.03, output: 0.24 },
  "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": { input: 0.06, cached: 0.012, output: 0.24 },
};

export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  response_format?: unknown;
  chat_template_kwargs?: Record<string, unknown>;
}
export interface ChatResponse {
  content: string;
  usage: { prompt_tokens: number; completion_tokens: number; cached_tokens: number };
  ms: number;
}
/** Extra context a replay client may use; never sent over the network. */
export interface CallMeta {
  key: string; // recording key, e.g. "cafe/vision"
  /** Resolves "@gt:<label>" / "@name:<accessible name>" references in recordings to mark ids. */
  resolve?: (kind: "gt" | "name", value: string) => number;
}
export interface ChatClient {
  readonly source: "token-factory" | "recording";
  chat(req: ChatRequest, meta: CallMeta): Promise<ChatResponse>;
}

export function costUsd(model: string, u: ChatResponse["usage"]): number {
  const p = PRICES[model];
  if (!p) return 0;
  const uncached = Math.max(0, u.prompt_tokens - u.cached_tokens);
  return (uncached * p.input + u.cached_tokens * p.cached + u.completion_tokens * p.output) / 1e6;
}

export class TokenFactoryError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Direct call to Nebius Token Factory. THE REAL KEY IS NEEDED HERE:
 * `apiKey` comes from the NEBIUS_API_KEY Worker secret or environment variable.
 */
export class TokenFactoryClient implements ChatClient {
  readonly source = "token-factory" as const;
  constructor(
    private apiKey: string,
    private opts: { baseUrl?: string; fetch?: typeof fetch; retries?: number; timeoutMs?: number } = {},
  ) {
    if (!apiKey) throw new Error("NEBIUS_API_KEY is not set");
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const f = this.opts.fetch ?? fetch;
    const retries = this.opts.retries ?? 2;
    const t0 = Date.now();
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 90_000);
      try {
        const res = await f(`${this.opts.baseUrl ?? TOKEN_FACTORY_BASE}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
          body: JSON.stringify(req),
          signal: ctrl.signal,
        });
        if (res.status === 429 || res.status === 529 || res.status >= 500) {
          lastErr = new TokenFactoryError(res.status, `Token Factory busy (${res.status})`);
          await sleep(500 * 2 ** attempt + Math.random() * 300);
          continue;
        }
        if (!res.ok) {
          const body = await res.text();
          throw new TokenFactoryError(res.status, `Token Factory ${res.status}: ${body.slice(0, 300)}`);
        }
        const j = (await res.json()) as {
          choices: { message: { content: string | null; reasoning_content?: string } }[];
          usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } };
        };
        return {
          content: j.choices?.[0]?.message?.content ?? "",
          usage: {
            prompt_tokens: j.usage?.prompt_tokens ?? 0,
            completion_tokens: j.usage?.completion_tokens ?? 0,
            cached_tokens: j.usage?.prompt_tokens_details?.cached_tokens ?? 0,
          },
          ms: Date.now() - t0,
        };
      } catch (e) {
        if (e instanceof TokenFactoryError && e.status < 500 && e.status !== 429) throw e;
        lastErr = e;
        if (attempt < retries) await sleep(500 * 2 ** attempt);
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}

export interface Recording {
  content: unknown; // JSON object or string the model returned
  usage: ChatResponse["usage"];
  ms?: number;
}

/**
 * Replays recorded model responses. A recording may refer to elements as
 * "@gt:<label>" or "@name:<accessible name>" instead of a mark number; those
 * are resolved per run so recordings survive changes to mark numbering.
 */
export class ReplayClient implements ChatClient {
  readonly source = "recording" as const;
  constructor(private recordings: Record<string, Recording>) {}

  async chat(_req: ChatRequest, meta: CallMeta): Promise<ChatResponse> {
    const r = this.recordings[meta.key];
    if (!r) throw new Error(`no recording for ${meta.key}`);
    let text = typeof r.content === "string" ? r.content : JSON.stringify(r.content);
    const res = (kind: "gt" | "name", v: string) => String(meta.resolve?.(kind, v) ?? -1);
    text = text
      .replace(/"@(gt|name):([^"]+)"/g, (_m, kind: "gt" | "name", v: string) => res(kind, v))
      .replace(/\{(gt|name):([^}]+)\}/g, (_m, kind: "gt" | "name", v: string) => res(kind, v));
    return { content: text, usage: r.usage, ms: r.ms ?? 0 };
  }
}

/** Wraps a live client and keeps every response, for `npm run record`. */
export class RecordingClient implements ChatClient {
  readonly source = "token-factory" as const;
  readonly recorded: Record<string, Recording> = {};
  constructor(private inner: ChatClient) {}
  async chat(req: ChatRequest, meta: CallMeta): Promise<ChatResponse> {
    const r = await this.inner.chat(req, meta);
    let content: unknown = r.content;
    try {
      content = JSON.parse(extractJson(r.content));
    } catch {
      /* keep raw text */
    }
    this.recorded[meta.key] = { content, usage: r.usage, ms: r.ms };
    return r;
  }
}

/** Pull the JSON object out of a model reply (strips <think> blocks and code fences). */
export function extractJson(s: string): string {
  let t = s.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
