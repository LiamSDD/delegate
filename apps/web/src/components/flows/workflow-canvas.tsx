"use client";

import "@xyflow/react/dist/base.css";

import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  type Connection,
  Controls,
  type Edge,
  type EdgeChange,
  Handle,
  type Node,
  type NodeChange,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import {
  Bell,
  Bot,
  Braces,
  Clock3,
  Database,
  FileText,
  GitBranch,
  Globe,
  ListChecks,
  type LucideIcon,
  MessageSquare,
  Play,
  Repeat,
  Send,
  Timer,
  Webhook,
} from "lucide-react";
import { useMemo } from "react";

import {
  type EdgePort,
  EDGE_PORTS,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  portsFor,
  type StepConfig,
  STEP_LABELS,
  type TriggerConfig,
  TRIGGER_LABELS,
} from "@/lib/flows/graph";

type CanvasNode = Node<{ flow: FlowNode; problem: boolean }, "flow">;

const PORT_LABEL: Record<EdgePort, string> = {
  next: "",
  true: "yes",
  false: "no",
  error: "on error",
};

const TRIGGER_ICON: Record<TriggerConfig["kind"], LucideIcon> = {
  manual: Play,
  schedule: Clock3,
  webhook: Webhook,
  form: FileText,
  message: MessageSquare,
  event: Bell,
  data: Database,
};

const STEP_ICON: Record<StepConfig["kind"], LucideIcon> = {
  agent: Bot,
  task: ListChecks,
  http: Globe,
  notify: Send,
  condition: GitBranch,
  loop: Repeat,
  transform: Braces,
  wait: Timer,
  data: Database,
};

function kindLabel(node: FlowNode): string {
  return node.kind === "trigger" ? TRIGGER_LABELS[node.trigger.kind] : STEP_LABELS[node.step.kind];
}

function FlowNodeCard({ data, selected }: NodeProps<CanvasNode>) {
  const node = data.flow;
  const ports = portsFor(node).filter((port) => port !== "error");
  const hasError = portsFor(node).includes("error");
  const Icon =
    node.kind === "trigger" ? TRIGGER_ICON[node.trigger.kind] : STEP_ICON[node.step.kind];
  return (
    <div
      className={`relative flex w-56 flex-col gap-1 rounded-lg border bg-surface px-3 py-2.5 text-left shadow-xs transition-[border-color,box-shadow] ${
        selected
          ? "border-ink ring-1 ring-ink"
          : data.problem
            ? "border-danger"
            : "border-border hover:border-border-strong hover:shadow-sm"
      }`}
    >
      {node.kind === "step" ? (
        <Handle
          type="target"
          position={Position.Left}
          className="!size-3 !border-2 !border-surface !bg-text-muted"
        />
      ) : null}
      <p
        className={`flex min-w-0 items-center gap-1.5 text-2xs ${
          data.problem
            ? "text-danger"
            : node.kind === "trigger"
              ? "text-accent"
              : "text-text-subtle"
        }`}
      >
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">
          {node.kind === "trigger" ? "Trigger" : "Step"} · {kindLabel(node)}
        </span>
      </p>
      <p className="title-card truncate">{node.label}</p>
      <code className="truncate text-2xs text-text-subtle">{node.id}</code>
      {ports.map((port, index) => (
        <Handle
          key={port}
          id={port}
          type="source"
          position={Position.Right}
          style={{ top: `${String(((index + 1) * 100) / (ports.length + 1))}%` }}
          className={`!size-3 !border-2 !border-surface ${port === "false" ? "!bg-warning" : port === "true" ? "!bg-success" : "!bg-accent"}`}
        >
          {PORT_LABEL[port] === "" ? null : (
            <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-2xs text-text-subtle">
              {PORT_LABEL[port]}
            </span>
          )}
        </Handle>
      ))}
      {hasError ? (
        <Handle
          id="error"
          type="source"
          position={Position.Bottom}
          className="!size-3 !border-2 !border-surface !bg-danger"
        />
      ) : null}
    </div>
  );
}

const NODE_TYPES = { flow: FlowNodeCard };

function edgeOf(edge: FlowEdge): Edge {
  const label = PORT_LABEL[edge.port];
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.port,
    ...(label === "" ? {} : { label }),
    style: {
      stroke:
        edge.port === "error"
          ? "var(--danger)"
          : edge.port === "false"
            ? "var(--warning)"
            : edge.port === "true"
              ? "var(--success)"
              : "var(--border-strong)",
      strokeWidth: 1.5,
    },
    labelStyle: { fill: "var(--text-muted)", fontSize: 12 },
    labelBgStyle: { fill: "var(--surface)" },
  };
}

function isPort(value: string | null | undefined): value is EdgePort {
  return EDGE_PORTS.some((port) => port === value);
}

export function WorkflowCanvas({
  graph,
  selectedId,
  problemIds,
  onSelect,
  onChange,
}: {
  graph: FlowGraph;
  selectedId: string | null;
  problemIds: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
  onChange: (graph: FlowGraph) => void;
}) {
  const nodes = useMemo<CanvasNode[]>(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        type: "flow",
        position: node.position,
        selected: node.id === selectedId,
        deletable: false,
        data: { flow: node, problem: problemIds.has(node.id) },
      })),
    [graph.nodes, selectedId, problemIds],
  );
  const edges = useMemo(() => graph.edges.map(edgeOf), [graph.edges]);

  const onNodesChange = (changes: NodeChange<CanvasNode>[]) => {
    const moved = applyNodeChanges(
      changes.filter((change) => change.type === "position"),
      nodes,
    );
    const positions = new Map(moved.map((node) => [node.id, node.position]));
    const changed = changes.some(
      (change) => change.type === "position" && change.position !== undefined,
    );
    if (changed)
      onChange({
        ...graph,
        nodes: graph.nodes.map((node) => {
          const position = positions.get(node.id);
          return position === undefined
            ? node
            : { ...node, position: { x: Math.round(position.x), y: Math.round(position.y) } };
        }),
      });
    const selection = changes.find((change) => change.type === "select" && change.selected);
    if (selection?.type === "select") onSelect(selection.id);
  };

  const onEdgesChange = (changes: EdgeChange[]) => {
    const removed = new Set(
      changes.flatMap((change) => (change.type === "remove" ? [change.id] : [])),
    );
    if (removed.size > 0)
      onChange({ ...graph, edges: graph.edges.filter((edge) => !removed.has(edge.id)) });
  };

  const onConnect = (connection: Connection) => {
    const port = isPort(connection.sourceHandle) ? connection.sourceHandle : "next";
    const exists = graph.edges.some(
      (edge) =>
        edge.source === connection.source &&
        edge.target === connection.target &&
        edge.port === port,
    );
    if (exists || connection.source === connection.target) return;
    onChange({
      ...graph,
      edges: [
        ...graph.edges,
        {
          id: `e_${connection.source}_${port}_${connection.target}`.slice(0, 80),
          source: connection.source,
          target: connection.target,
          port,
        },
      ],
    });
  };

  return (
    <div className="absolute inset-0 bg-surface-2/40">
      <ReactFlow<CanvasNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onPaneClick={() => {
          onSelect(null);
        }}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        minZoom={0.3}
        deleteKeyCode={["Backspace", "Delete"]}
        proOptions={{ hideAttribution: false }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          color="var(--border-strong)"
          gap={18}
          size={1}
        />
        <Controls
          showInteractive={false}
          className="!overflow-hidden !rounded-md !border !border-border !bg-surface !text-text !shadow-xs [&_button]:border-b [&_button]:border-border [&_button]:bg-surface [&_button]:text-text-muted [&_button]:transition-colors [&_button:hover]:bg-surface-2 [&_button:hover]:text-text [&_button:last-child]:border-b-0"
        />
      </ReactFlow>
    </div>
  );
}
