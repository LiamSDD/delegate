"use client";

import { Check, Copy } from "lucide-react";
import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { highlight, languageLabel, type TokenKind } from "@/lib/studio/highlight";
import {
  parseMarkdownSections,
  type MdAlign,
  type MdBlock,
  type MdInline,
  type MdListItem,
} from "@/lib/studio/markdown";
import { cn } from "@/lib/utils";

export const COLLAPSED_CODE_LINES = 18;

const CODE_LINE_HEIGHT_REM = 1.25;
const CODE_PADDING_TOP_REM = 0.625;
const COPIED_MS = 1500;
const FLOW = "[&>*+*]:mt-3";

export const TOKEN_CLASSES: Readonly<Record<TokenKind, string | null>> = {
  plain: null,
  keyword: "text-syntax-keyword",
  string: "text-syntax-string",
  comment: "text-syntax-comment",
  number: "text-syntax-number",
  function: "text-syntax-function",
  tag: "text-syntax-tag",
  attr: "text-syntax-attr",
  punct: "text-syntax-punct",
  inserted: "text-syntax-inserted",
  deleted: "text-syntax-deleted",
};

const HEADING_TAGS = { 1: "h3", 2: "h4", 3: "h5", 4: "h6" } as const;

const ALIGN_CLASSES: Readonly<Record<Exclude<MdAlign, null>, string>> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function alignClass(align: MdAlign | undefined): string | undefined {
  return align ? ALIGN_CLASSES[align] : undefined;
}

function countLines(code: string): number {
  let lines = 1;
  for (let index = code.indexOf("\n"); index !== -1; index = code.indexOf("\n", index + 1))
    lines += 1;
  return lines;
}

function renderInline(node: MdInline, key: number): ReactNode {
  switch (node.type) {
    case "text":
      return node.text;
    case "strong":
      return (
        <strong key={key} className="font-semibold">
          {renderInlines(node.children)}
        </strong>
      );
    case "em":
      return <em key={key}>{renderInlines(node.children)}</em>;
    case "strike":
      return <del key={key}>{renderInlines(node.children)}</del>;
    case "code":
      return (
        <code
          key={key}
          className="rounded-sm border border-border bg-surface-2 px-1 py-px font-mono text-[0.85em]"
        >
          {node.text}
        </code>
      );
    case "break":
      return <br key={key} />;
    case "link":
      return node.external ? (
        <a
          key={key}
          href={node.href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="link underline decoration-accent/35 hover:decoration-accent"
        >
          {renderInlines(node.children)}
        </a>
      ) : (
        <a
          key={key}
          href={node.href}
          className="link underline decoration-accent/35 hover:decoration-accent"
        >
          {renderInlines(node.children)}
        </a>
      );
  }
}

function renderInlines(nodes: readonly MdInline[]): ReactNode[] {
  return nodes.map((node, index) => renderInline(node, index));
}

function renderBlocks(blocks: readonly MdBlock[]): ReactNode[] {
  return blocks.map((block, index) => <BlockView key={index} block={block} />);
}

function ListItemView({ item }: { item: MdListItem }) {
  if (item.checked === null)
    return <li className="pl-0.5 [&>*+*]:mt-1">{renderBlocks(item.children)}</li>;
  return (
    <li className="relative list-none pl-0.5 [&>*+*]:mt-1">
      <input
        type="checkbox"
        checked={item.checked}
        readOnly
        disabled
        aria-label={item.checked ? "Done" : "Not done"}
        className="absolute top-[5px] -left-5 m-0 size-3.5 accent-accent"
      />
      {renderBlocks(item.children)}
    </li>
  );
}

function ListView({ block }: { block: Extract<MdBlock, { type: "list" }> }) {
  const items = block.items.map((item, index) => <ListItemView key={index} item={item} />);
  if (!block.ordered) {
    return (
      <ul className="list-disc pl-5 marker:text-text-subtle [&_ul]:list-[circle] [&>li+li]:mt-1">
        {items}
      </ul>
    );
  }
  return (
    <ol
      start={block.start === 1 ? undefined : block.start}
      className="list-decimal pl-5 marker:text-text-subtle [&>li+li]:mt-1"
    >
      {items}
    </ol>
  );
}

function TableView({ block }: { block: Extract<MdBlock, { type: "table" }> }) {
  return (
    <div className="table-wrap">
      <table className="table-ui">
        <thead>
          <tr>
            {block.header.map((cell, index) => (
              <th key={index} scope="col" className={alignClass(block.align[index])}>
                {renderInlines(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td key={index} className={alignClass(block.align[index])}>
                  {renderInlines(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockView({ block }: { block: MdBlock }): ReactNode {
  switch (block.type) {
    case "heading": {
      const Tag = HEADING_TAGS[block.level];
      return (
        <Tag
          className={cn(
            "font-semibold text-text first:pt-0",
            block.level <= 2 ? "pt-2 text-base" : "pt-1 text-sm",
          )}
        >
          {renderInlines(block.children)}
        </Tag>
      );
    }
    case "paragraph":
      return <p>{renderInlines(block.children)}</p>;
    case "list":
      return <ListView block={block} />;
    case "code":
      return (
        <CodeBlock
          code={block.code}
          lang={block.lang}
          filename={block.filename}
          open={block.open}
        />
      );
    case "blockquote":
      return (
        <blockquote className="border-l-2 border-border-strong pl-3 text-text-muted [&>*+*]:mt-2">
          {renderBlocks(block.children)}
        </blockquote>
      );
    case "table":
      return <TableView block={block} />;
    case "hr":
      return <hr className="border-border" />;
  }
}

interface SectionProps {
  block: MdBlock;
  source: string;
}

const Section = memo(
  function Section({ block }: SectionProps) {
    return <BlockView block={block} />;
  },
  (previous, next) => previous.source === next.source,
);

export function Markdown({ text, className }: { text: string; className?: string | undefined }) {
  const sections = useMemo(() => parseMarkdownSections(text), [text]);
  return (
    <div
      className={cn("min-w-0 text-sm leading-6 text-pretty break-words text-text", FLOW, className)}
    >
      {sections.map((section, index) => (
        <Section key={index} block={section.block} source={section.source} />
      ))}
    </div>
  );
}

function CopyCodeButton({
  code,
  label,
  disabled,
}: {
  code: string;
  label: string;
  disabled: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      setCopied(false);
      return;
    }
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        void copy();
      }}
      className="btn btn-ghost btn-xs focus-visible:outline-offset-0"
    >
      {copied ? (
        <Check className="text-success" strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <Copy strokeWidth={1.5} aria-hidden="true" />
      )}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      <span className="sr-only">{label}</span>
    </button>
  );
}

export function CodeBlock({
  code,
  lang,
  filename = null,
  open = false,
}: {
  code: string;
  lang: string | null;
  filename?: string | null | undefined;
  open?: boolean | undefined;
}) {
  const tokens = useMemo(() => highlight(code, lang), [code, lang]);
  const lineCount = useMemo(() => countLines(code), [code]);
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const name = filename?.trim() ?? "";
  const label = name === "" ? (languageLabel(lang) ?? "Code") : name;
  const collapsible = !open && lineCount > COLLAPSED_CODE_LINES;
  const collapsed = collapsible && !expanded;

  return (
    <figure className="min-w-0 overflow-hidden rounded-lg border border-border bg-surface">
      <figcaption className="flex h-8 items-center justify-between gap-2 border-b border-border pr-0.5 pl-3 text-xs text-text-muted">
        <span className={cn("min-w-0 truncate", name !== "" && "font-mono")}>{label}</span>
        <CopyCodeButton code={code} label={label} disabled={open} />
      </figcaption>
      <pre
        id={bodyId}
        tabIndex={0}
        className={cn(
          "overflow-x-auto px-3 py-2.5 font-mono text-xs leading-5 [tab-size:2] focus-visible:-outline-offset-2",
          collapsed && "overflow-y-hidden",
        )}
        style={
          collapsed
            ? {
                maxHeight: `${COLLAPSED_CODE_LINES * CODE_LINE_HEIGHT_REM + CODE_PADDING_TOP_REM}rem`,
              }
            : undefined
        }
      >
        <code>
          {tokens.map((token, index) => {
            const tokenClass = TOKEN_CLASSES[token.kind];
            return tokenClass === null ? (
              token.text
            ) : (
              <span key={index} className={tokenClass}>
                {token.text}
              </span>
            );
          })}
        </code>
      </pre>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => {
            setExpanded((value) => !value);
          }}
          className="flex h-8 w-full items-center justify-center border-t border-border text-xs text-text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:-outline-offset-2"
        >
          {expanded ? "Show less" : `Show all ${lineCount} lines`}
        </button>
      ) : null}
    </figure>
  );
}
