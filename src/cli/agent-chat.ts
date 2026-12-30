import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSdkMcpServer, query, tool, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ChatTool } from "./chat-tools.js";
import { ChatTurnError, MAX_TOOL_STEPS, modelUnavailable, SYSTEM_PROMPT, type ChatModel } from "./chat.js";
import type { ChatModelInfo } from "./chat-models.js";

const SERVER = "archsmith";

export type QueryFn = (args: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

export function subscriptionAuthHelp(reason: string): string {
  return `${reason} Run \`claude setup-token\`, set CLAUDE_CODE_OAUTH_TOKEN to the token it prints, then restart \`archsmith studio\`.`;
}

// How Claude Code reports a model the account can't use, e.g. "There's an issue with the selected model (…)".
const MODEL_FAILURE = /selected model|model .*(not found|not available|may not exist|access to it)|not_found_error/i;

const AUTH_FAILURE =
  /not logged in|please run \/login|invalid api key|authentication_error|oauth token (has expired|has been revoked)|API Error: 401/i;

/** Environment for the Claude Code process: the subscription token only, without API credentials that would outrank it. */
export function subscriptionEnv(src: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (v !== undefined && k !== "ANTHROPIC_API_KEY" && k !== "ANTHROPIC_AUTH_TOKEN") env[k] = v;
  }
  return {
    ...env,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    DISABLE_AUTOUPDATER: "1",
  };
}

export function mcpTools(tools: ChatTool[]) {
  return tools.map((t) =>
    tool(t.name, t.description, t.input.shape, async (args) => {
      try {
        return { content: [{ type: "text" as const, text: await t.run(args) }] };
      } catch (e) {
        return { content: [{ type: "text" as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
      }
    }),
  );
}

/**
 * Claude through the Claude Agent SDK, which runs Claude Code and so accepts a
 * Claude subscription token (CLAUDE_CODE_OAUTH_TOKEN). Claude Code keeps the
 * conversation; the model resumes it by session id on each turn.
 */
export class AgentSdkChatModel implements ChatModel {
  private readonly queryFn: QueryFn;
  private readonly env: NodeJS.ProcessEnv;
  private sessionId: string | undefined;
  private generation = 0;
  private workDir: string | undefined;

  constructor(options: { queryFn?: QueryFn; env?: NodeJS.ProcessEnv } = {}) {
    this.queryFn = options.queryFn ?? ((args) => query(args));
    this.env = options.env ?? process.env;
  }

  reset(): void {
    this.generation++;
    this.sessionId = undefined;
  }

  async runTurn({ message, model, tools, signal, onText }: Parameters<ChatModel["runTurn"]>[0]) {
    // An empty working directory: Claude Code has no built-in tools here, and its transcripts stay out of real projects.
    this.workDir ??= mkdtempSync(join(tmpdir(), "archsmith-chat-"));
    const generation = this.generation;
    const abortController = new AbortController();
    if (signal.aborted) abortController.abort();
    signal.addEventListener("abort", () => abortController.abort(), { once: true });

    const options: Options = {
      tools: [],
      settingSources: [],
      mcpServers: { [SERVER]: createSdkMcpServer({ name: SERVER, tools: mcpTools(tools) }) },
      allowedTools: [`mcp__${SERVER}__*`],
      permissionMode: "dontAsk",
      // Set on every query, resumed ones included, so a model chosen mid-conversation takes effect.
      model: model.id,
      systemPrompt: SYSTEM_PROMPT,
      thinking: { type: "adaptive" },
      effort: model.effort,
      maxTurns: MAX_TOOL_STEPS,
      includePartialMessages: true,
      cwd: this.workDir,
      env: subscriptionEnv(this.env),
      abortController,
    };
    if (this.sessionId) options.resume = this.sessionId;

    try {
      return await this.consume(this.queryFn({ prompt: message, options }), generation, onText, model);
    } catch (e) {
      if (e instanceof ChatTurnError || signal.aborted) throw e;
      // Failures of the Claude Code process itself, such as a missing login, arrive as thrown errors.
      const text = e instanceof Error ? e.message : String(e);
      if (AUTH_FAILURE.test(text)) throw new ChatTurnError("auth", subscriptionAuthHelp("Claude Code isn't signed in."));
      if (MODEL_FAILURE.test(text)) throw new ChatTurnError("model_unavailable", modelUnavailable(model, text));
      throw e;
    }
  }

  private async consume(messages: AsyncIterable<SDKMessage>, generation: number, onText: (text: string) => void, model: ChatModelInfo) {
    for await (const m of messages) {
      if (generation === this.generation && "session_id" in m && typeof m.session_id === "string") this.sessionId = m.session_id;
      if (m.type === "stream_event") {
        const e = m.event;
        if (e.type === "content_block_delta" && e.delta.type === "text_delta") onText(e.delta.text);
      } else if (m.type === "result") {
        if (m.subtype === "success" && !m.is_error) return { stopReason: "end_turn" };
        if (m.subtype === "error_max_turns") {
          throw new ChatTurnError("step_limit", `Stopped early after ${MAX_TOOL_STEPS} steps. The edits so far are kept; ask again to continue.`);
        }
        const detail = m.subtype === "success" ? m.result : m.errors.join("; ");
        throw classify(detail, model);
      }
    }
    throw new ChatTurnError("other", "Claude Code ended the turn without a result.");
  }
}

function classify(detail: string, model: ChatModelInfo): ChatTurnError {
  if (AUTH_FAILURE.test(detail)) return new ChatTurnError("auth", subscriptionAuthHelp("Claude Code rejected the subscription token."));
  if (MODEL_FAILURE.test(detail) || detail.includes(model.id)) return new ChatTurnError("model_unavailable", modelUnavailable(model, detail));
  return new ChatTurnError("other", `Claude Code reported an error: ${detail}`);
}
