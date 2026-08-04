// ─────────────────────────────────────────────────────────────────────────────
// LLM Provider Abstraction
// Swap providers by changing LLM_PROVIDER in .env — no code changes needed.
// ─────────────────────────────────────────────────────────────────────────────

export type LLMRole = 'user' | 'assistant' | 'system';

export interface LLMMessage {
  role: LLMRole;
  content: string;
}

export interface LLMTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema object
}

export interface LLMToolCall {
  toolName: string;
  args: Record<string, unknown>;
}

export interface LLMResponse {
  text: string | null;
  toolCalls: LLMToolCall[];
}

// ── Abstract provider interface ────────────────────────────────────────────

export interface LLMProvider {
  chat(messages: LLMMessage[], tools?: LLMTool[]): Promise<LLMResponse>;
}

// ── OpenAI provider ────────────────────────────────────────────────────────

class OpenAIProvider implements LLMProvider {
  private model: string;

  constructor() {
    this.model = process.env.OPENAI_MODEL ?? 'gpt-4o';
  }

  async chat(messages: LLMMessage[], tools?: LLMTool[]): Promise<LLMResponse> {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

    const oaiTools = tools?.map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const response = await client.chat.completions.create({
      model: this.model,
      messages: messages as any,
      tools: oaiTools,
      tool_choice: oaiTools ? 'auto' : undefined,
    });

    const choice = response.choices[0];
    const toolCalls: LLMToolCall[] = (choice.message.tool_calls ?? [])
      .filter((tc): tc is typeof tc & { type: 'function'; function: { name: string; arguments: string } } => tc.type === 'function')
      .map((tc) => ({
        toolName: tc.function.name,
        args: JSON.parse(tc.function.arguments),
      }));

    return {
      text: choice.message.content ?? null,
      toolCalls,
    };
  }
}

// ── Groq provider (Free — llama-3.3-70b) ────────────────────────────────────

class GroqProvider implements LLMProvider {
  private model: string;
  private client: any = null;

  constructor() {
    this.model = process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile';
  }

  private async getClient() {
    if (this.client) return this.client;
    const Groq = await import('groq-sdk');
    this.client = new Groq.default({ apiKey: process.env.GROQ_API_KEY });
    return this.client;
  }

  async chat(messages: LLMMessage[], _tools?: LLMTool[]): Promise<LLMResponse> {
    const client = await this.getClient();

    const response = await client.chat.completions.create({
      model: this.model,
      messages: messages as any,
      max_tokens: 512,
      temperature: 0.85,
    });

    const choice = response.choices[0];
    return {
      text: choice.message.content ?? null,
      toolCalls: [],
    };
  }
}

// ── Google Gemini provider ────────────────────────────────────────────────

class GeminiProvider implements LLMProvider {
  private model: string;

  constructor() {
    this.model = process.env.GEMINI_MODEL ?? 'gemini-1.5-flash';
  }

  async chat(messages: LLMMessage[], _tools?: LLMTool[]): Promise<LLMResponse> {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY ?? '');

    // Extract system prompt — Gemini takes it separately
    const systemMsg = messages.find((m) => m.role === 'system');
    const chatMessages = messages.filter((m) => m.role !== 'system');

    const model = genAI.getGenerativeModel({
      model: this.model,
      systemInstruction: systemMsg?.content,
    });

    // Convert to Gemini's history + latest user message format
    // Gemini requires alternating user/model turns
    const history = chatMessages.slice(0, -1).map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }],
    }));

    const latestMessage = chatMessages[chatMessages.length - 1];

    const chat = model.startChat({ history });
    const result = await chat.sendMessage(latestMessage?.content ?? '');
    const text = result.response.text();

    return { text: text ?? null, toolCalls: [] };
  }
}

// ── Anthropic (Claude) provider ────────────────────────────────────────────

class AnthropicProvider implements LLMProvider {
  private model: string;

  constructor() {
    this.model = process.env.ANTHROPIC_MODEL ?? 'claude-opus-4-5';
  }

  async chat(messages: LLMMessage[], tools?: LLMTool[]): Promise<LLMResponse> {
    const Anthropic = await import('@anthropic-ai/sdk');
    const client = new Anthropic.default({ apiKey: process.env.ANTHROPIC_API_KEY });

    // Anthropic separates system messages from the messages array
    const systemMsg = messages.find((m) => m.role === 'system');
    const chatMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    const anthropicTools = tools?.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters as any,
    }));

    const response = await client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: systemMsg?.content,
      messages: chatMessages,
      tools: anthropicTools,
    });

    const toolCalls: LLMToolCall[] = response.content
      .filter((b) => b.type === 'tool_use')
      .map((b: any) => ({ toolName: b.name, args: b.input }));

    const textBlock = response.content.find((b) => b.type === 'text') as any;

    return {
      text: textBlock?.text ?? null,
      toolCalls,
    };
  }
}

// ── Factory ────────────────────────────────────────────────────────────────

let _provider: LLMProvider | null = null;

export function getLLMProvider(): LLMProvider {
  if (_provider) return _provider;

  const providerName = (process.env.LLM_PROVIDER ?? 'openai').toLowerCase();

  if (providerName === 'anthropic' || providerName === 'claude') {
    _provider = new AnthropicProvider();
  } else if (providerName === 'gemini' || providerName === 'google') {
    _provider = new GeminiProvider();
  } else if (providerName === 'groq') {
    _provider = new GroqProvider();
  } else {
    _provider = new OpenAIProvider();
  }

  return _provider;
}
