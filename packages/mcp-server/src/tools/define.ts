import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type CallToolResult, type ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

export interface StartedRun {
  runId: string;
  webUrl: string;
}

export interface DelegateTool {
  name: string;
  title: string;
  description: string;
  shape: z.ZodRawShape;
  annotations?: ToolAnnotations;
  call(input: Record<string, unknown>): Promise<CallToolResult>;
  startRun?: (input: Record<string, unknown>) => Promise<StartedRun>;
}

export type Guarded = (action: () => Promise<CallToolResult>) => Promise<CallToolResult>;

export function defineTool<Shape extends z.ZodRawShape>(spec: {
  name: string;
  title: string;
  description: string;
  shape: Shape;
  annotations?: ToolAnnotations;
  handler: (input: z.output<z.ZodObject<Shape>>) => Promise<CallToolResult>;
  startRun?: (input: z.output<z.ZodObject<Shape>>) => Promise<StartedRun>;
}): DelegateTool {
  const schema = z.object(spec.shape);
  const startRun = spec.startRun;
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    shape: spec.shape,
    ...(spec.annotations === undefined ? {} : { annotations: spec.annotations }),
    call: (input) => spec.handler(schema.parse(input)),
    ...(startRun === undefined ? {} : { startRun: (input) => startRun(schema.parse(input)) }),
  };
}

export function toolInputSchema(tool: DelegateTool): Record<string, unknown> {
  const json = z.toJSONSchema(z.object(tool.shape), { io: "input", unrepresentable: "any" });
  return Object.fromEntries(Object.entries(json).filter(([key]) => key !== "$schema"));
}

export function textResult(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

export function errorResult(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

export function registerTools(server: McpServer, tools: readonly DelegateTool[]): void {
  for (const tool of tools)
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.shape,
        ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
      },
      (input: Record<string, unknown>) => tool.call(input),
    );
}
