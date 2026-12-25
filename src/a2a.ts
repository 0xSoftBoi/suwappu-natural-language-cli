export const A2A_PROTOCOL_VERSION = "0.3";
export const DEFAULT_A2A_URL = "https://api.suwappu.bot/a2a";
export const DEFAULT_AGENT_CARD_URL =
  "https://api.suwappu.bot/.well-known/agent-card.json";
export const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;

export function requestTimeoutMs(
  raw = process.env.SUWAPPU_OPERATION_TIMEOUT_MS,
): number {
  if (raw === undefined || raw === "") return DEFAULT_REQUEST_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 100 || parsed > 30_000) {
    throw new Error("SUWAPPU_OPERATION_TIMEOUT_MS must be an integer from 100 to 30000");
  }
  return parsed;
}

export type A2aTaskState =
  | "submitted"
  | "working"
  | "completed"
  | "failed"
  | "canceled";

export type A2aPart =
  | { type?: "text"; kind?: "text"; text: string }
  | { type?: "data"; kind?: "data"; data: unknown };

export interface A2aArtifact {
  parts?: A2aPart[];
}

export interface A2aTask {
  id: string;
  status: {
    state: A2aTaskState;
    message?: string;
    timestamp?: string;
  };
  artifacts?: A2aArtifact[];
}

export interface A2aTaskResult {
  task: A2aTask;
}

interface JsonRpcEnvelope<T> {
  jsonrpc?: string;
  id?: string | number | null;
  result?: T;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

export function buildMessageParams(text: string) {
  return {
    message: {
      kind: "message",
      role: "user",
      parts: [
        {
          type: "text",
          kind: "text",
          text,
        },
      ],
    },
  };
}

export function taskIdParams(id: string): { id: string } {
  return { id };
}

export function isTerminalState(state: string): boolean {
  return state === "completed" || state === "failed" || state === "canceled";
}

export function isSpecialCommand(input: string): boolean {
  return ["quit", "exit", "help", "history", "card"].includes(
    input.trim().toLowerCase(),
  );
}

export function formatArtifacts(artifacts: A2aArtifact[] = []): string {
  const output: string[] = [];

  for (const artifact of artifacts) {
    for (const part of artifact.parts ?? []) {
      const kind = part.kind ?? part.type;
      if (kind === "text" && "text" in part && part.text) {
        output.push(part.text);
      } else if (kind === "data" && "data" in part) {
        output.push(JSON.stringify(part.data, null, 2));
      }
    }
  }

  return output.join("\n");
}

/**
 * A refused request (for example a quote for an unknown token) arrives as a
 * `completed` task whose data part carries `error`. Returns the reason, or null.
 */
export function taskError(task: A2aTask): string | null {
  if (task.status.state !== "completed") {
    return `Task ${task.status.state}: ${task.status.message ?? task.status.state}`;
  }

  const parts = (task.artifacts ?? []).flatMap((artifact) => artifact.parts ?? []);
  for (const part of parts) {
    if ((part.kind ?? part.type) !== "data" || !("data" in part)) continue;
    const data = part.data as { error?: unknown; message?: unknown } | null;
    if (!data || typeof data.error !== "string" || !data.error) continue;

    const text = parts
      .flatMap((entry) => ("text" in entry && entry.text ? [entry.text] : []))
      .join("\n");
    const reason = text || (typeof data.message === "string" ? data.message : "");
    return `Request failed (${data.error})${reason ? `: ${reason}` : ""}`;
  }
  return null;
}

/** Symbols in a price question, read the way the hosted A2A route reads them. */
export function parsePriceSymbols(text: string): string[] {
  const lower = text.toLowerCase();
  if (/(?:swap|quote|convert|exchange)\s+[\d.]+\s+\w+\s+(?:to|for|into)\s+\w+/.test(lower)) {
    return [];
  }
  const match = lower.match(/prices?(?:\s+of)?\s+(.+)/);
  const symbols = (match?.[1] ?? "")
    .split(/[\s,]+/)
    .map((symbol) => symbol.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "").toUpperCase())
    .filter((symbol) => symbol && symbol !== "AND");
  return [...new Set(symbols)].slice(0, 20);
}

export interface PriceEntry {
  usd: number;
  change_24h: number | null;
}

function formatUsd(usd: number): string {
  return usd >= 1
    ? usd.toFixed(2)
    : usd.toLocaleString("en-US", { maximumSignificantDigits: 4, useGrouping: false });
}

export function formatPrices(
  symbols: string[],
  prices: Record<string, PriceEntry>,
): string {
  return symbols
    .map((symbol) => {
      const price = prices[symbol];
      if (typeof price?.usd !== "number") return `${symbol}: no price data`;
      const change = price.change_24h;
      return `${symbol}: $${formatUsd(price.usd)} (${
        typeof change === "number"
          ? `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`
          : "24h change unavailable"
      })`;
    })
    .join("\n");
}

/** Upstream text is printed as is, so it must not control the terminal. */
export function printable(text: string): string {
  return text.replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, "");
}

function parseJson<T>(raw: string, label: string): T {
  try {
    return JSON.parse(raw, (_key, value) =>
      typeof value === "string" ? printable(value) : value,
    ) as T;
  } catch {
    throw new Error(`${label} returned invalid JSON`);
  }
}

export class A2aClient {
  private requestId = 0;
  readonly url: string;
  readonly agentCardUrl: string;

  constructor(
    private readonly apiKey = "",
    url = process.env.SUWAPPU_A2A_URL ?? DEFAULT_A2A_URL,
    agentCardUrl = process.env.SUWAPPU_AGENT_CARD_URL ?? DEFAULT_AGENT_CARD_URL,
    private readonly timeoutMs = requestTimeoutMs(),
  ) {
    this.url = url;
    this.agentCardUrl = agentCardUrl;
  }

  private authorization(): Record<string, string> {
    if (!this.apiKey) return {};
    const { protocol, hostname } = new URL(this.url);
    if (protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
      throw new Error("SUWAPPU_A2A_URL must use HTTPS (HTTP is allowed only for localhost)");
    }
    return { Authorization: `Bearer ${this.apiKey}` };
  }

  private async rpc<T>(
    method: string,
    params: Record<string, unknown>,
  ): Promise<T> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...this.authorization(),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++this.requestId,
        method,
        params,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const raw = await response.text();
    const envelope = parseJson<JsonRpcEnvelope<T>>(raw, "Suwappu A2A");

    if (envelope.error) {
      throw new Error(
        `A2A error ${envelope.error.code ?? "unknown"}: ${
          envelope.error.message ?? "unknown error"
        } (HTTP ${response.status})`,
      );
    }
    if (!response.ok) {
      throw new Error(`Suwappu A2A HTTP ${response.status}`);
    }
    if (envelope.result === undefined) {
      throw new Error(`A2A method ${method} returned no result`);
    }

    return envelope.result;
  }

  async getAgentCard(): Promise<Record<string, unknown>> {
    const response = await fetch(this.agentCardUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const raw = await response.text();
    if (!response.ok) {
      throw new Error(`Agent Card HTTP ${response.status}`);
    }

    const card = parseJson<unknown>(raw, "Suwappu Agent Card");
    if (!card || typeof card !== "object" || Array.isArray(card)) {
      throw new Error("Suwappu Agent Card returned a non-object document");
    }
    return card as Record<string, unknown>;
  }

  /**
   * Read-only price lookup on the agent REST API, on the same host as A2A.
   * Used when the A2A price task fails on the server.
   */
  async getPrices(symbols: string[]): Promise<Record<string, PriceEntry>> {
    const url = new URL("/v1/agent/prices", this.url);
    url.searchParams.set("symbols", symbols.join(","));
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...this.authorization(),
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const raw = await response.text();
    if (!response.ok) {
      throw new Error(`Suwappu prices HTTP ${response.status}`);
    }

    const body = parseJson<{ prices?: Record<string, PriceEntry> } | null>(
      raw,
      "Suwappu prices",
    );
    if (!body?.prices || typeof body.prices !== "object") {
      throw new Error("Suwappu prices returned no price object");
    }
    return body.prices;
  }

  sendMessage(text: string): Promise<A2aTaskResult> {
    return this.rpc<A2aTaskResult>("message/send", buildMessageParams(text));
  }

  getTask(id: string): Promise<A2aTaskResult> {
    return this.rpc<A2aTaskResult>("tasks/get", taskIdParams(id));
  }

  cancelTask(id: string): Promise<A2aTaskResult> {
    return this.rpc<A2aTaskResult>("tasks/cancel", taskIdParams(id));
  }
}
