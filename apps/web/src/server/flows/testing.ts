import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { AgentSpecSchema, type AgentSpec } from "@delegate/runtime";
import { runMission } from "@delegate/runtime/server";
import { TEST_MODELS_CONFIG } from "@delegate/runtime/testing";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import type { MissionRunner } from "../mission-runner";
import { createRuntimeRunner } from "../runtime-runner";
import { createSecretBox } from "../secrets";
import { PUBLIC_TEST_ADDRESS, type TestBackground, testApiDeps } from "../v1/testing";
import type { FlowDeps } from "./deps";
import { createFlowHttp } from "./http";
import type { FlowMessage, FlowQueue } from "./queue";

export type ModelReply = (prompt: string) => string | { status: number };

function sse(text: string): Response {
  const pieces = text.match(/[\s\S]{1,40}/g) ?? [];
  const chunks = [
    ...pieces.map((piece) => ({ choices: [{ index: 0, delta: { content: piece } }] })),
    {
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 120, completion_tokens: 30 },
    },
  ];
  return new Response(
    chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n",
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

export function fakeModelFetch(reply: ModelReply): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://fake.test/"))
      return Promise.resolve(new Response("not found", { status: 404 }));
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as {
      messages?: { role: string; content: unknown }[];
    };
    const prompt = (body.messages ?? [])
      .filter((message) => message.role === "user")
      .map((message) =>
        typeof message.content === "string" ? message.content : JSON.stringify(message.content),
      )
      .join("\n");
    const answer = reply(prompt);
    if (typeof answer === "string") return Promise.resolve(sse(answer));
    return Promise.resolve(
      new Response(JSON.stringify({ error: { message: "upstream failed" } }), {
        status: answer.status,
        headers: { "content-type": "application/json" },
      }),
    );
  };
}

export function fakeProviderRunner(reply: ModelReply): MissionRunner {
  const fetchImpl = fakeModelFetch(reply);
  return createRuntimeRunner({
    env: {},
    runMission: (options) =>
      runMission({
        ...options,
        modelsConfig: TEST_MODELS_CONFIG,
        fetchImpl,
        sleep: () => Promise.resolve(),
      }),
  });
}

export function flowTestApi(
  app: AppDatabase,
  background: TestBackground,
  reply: ModelReply,
): ApiDeps {
  return testApiDeps(app, background, {
    runner: () => ({ execution: "live", run: fakeProviderRunner(reply) }),
  });
}

export interface RecordingQueue extends FlowQueue {
  sent: { message: FlowMessage; notBefore: Date | undefined }[];
}

export function recordingQueue(): RecordingQueue {
  const sent: RecordingQueue["sent"] = [];
  return {
    name: "in-process-timer",
    sent,
    enqueue(message, notBefore) {
      sent.push({ message, notBefore });
      return Promise.resolve();
    },
  };
}

export interface TestClock {
  now: () => Date;
  advance: (ms: number) => void;
  sleep: (ms: number) => Promise<void>;
}

export function testClock(start = Date.now()): TestClock {
  let at = start;
  return {
    now: () => new Date(at),
    advance: (ms) => {
      at += ms;
    },
    sleep: async (ms) => {
      at += ms;
      await new Promise((resolve) => setTimeout(resolve, 1));
    },
  };
}

export interface ReceivedRequest {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export interface LocalServer {
  origin: string;
  received: ReceivedRequest[];
  close: () => Promise<void>;
}

export async function localServer(
  respond: (request: ReceivedRequest) => { status: number; body: unknown },
): Promise<LocalServer> {
  const received: ReceivedRequest[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const entry = {
        method: request.method ?? "GET",
        path: request.url ?? "/",
        headers: request.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      received.push(entry);
      const answer = respond(entry);
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

export function localFetch(server: LocalServer, onRequest?: () => void): typeof fetch {
  return (input, init) => {
    onRequest?.();
    const url = new URL(input instanceof Request ? input.url : String(input));
    return fetch(`${server.origin}${url.pathname}${url.search}`, init);
  };
}

export function testFlowDeps(
  api: ApiDeps,
  overrides: Partial<Omit<FlowDeps, "api">> = {},
): FlowDeps & { queue: RecordingQueue } {
  const box = createSecretBox(randomBytes(32));
  const queue = recordingQueue();
  return {
    api,
    now: () => new Date(),
    sleep: () => new Promise((resolve) => setTimeout(resolve, 1)),
    http: createFlowHttp({ resolveDns: () => Promise.resolve([PUBLIC_TEST_ADDRESS]) }),
    secrets: () => box,
    email: null,
    data: () => null,
    sliceMs: 60_000,
    pollMs: 5,
    ...overrides,
    queue,
  };
}

export function agentSpec(slug: string, overrides: Partial<AgentSpec> = {}): AgentSpec {
  return AgentSpecSchema.parse({
    name: `Agent ${slug}`,
    slug,
    instructions: "Do what the message asks and answer in one short paragraph.",
    roles: { main: "worker" },
    tools: [],
    knowledge: [],
    triggers: [{ kind: "manual" }],
    evals: [],
    approvals: { sideEffects: "ask" },
    ...overrides,
  });
}
