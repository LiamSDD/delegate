"use client";

import { type AiGatewayResponse } from "@delegate/studio";
import { useId, useState } from "react";

import { AiResult, type BlockRef } from "./ai-result";
import { callGateway } from "./client";
import { fieldClass, labelClass, primaryClass } from "./ui";

export function TryBox({
  token,
  featureId,
  label,
  placeholder,
  maxChars,
  action,
  multiline,
  onHighlight,
}: {
  token: string;
  featureId: string;
  label: string;
  placeholder: string;
  maxChars: number;
  action: string;
  multiline: boolean;
  onHighlight?: (ref: BlockRef) => void;
}) {
  const id = useId();
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<AiGatewayResponse | null>(null);
  const trimmed = input.trim();
  const over = input.length > maxChars;

  const run = async () => {
    if (trimmed === "" || over) return;
    setPending(true);
    setResult(await callGateway(token, featureId, trimmed));
    setPending(false);
  };

  const shared = {
    id,
    value: input,
    placeholder,
    "aria-describedby": `${id}-count`,
    className: fieldClass,
    onChange: (event: { target: { value: string } }) => {
      setInput(event.target.value);
    },
  };

  return (
    <form
      className="flex min-w-0 animate-fade-in flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}
    >
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {multiline ? (
        <textarea {...shared} className={`${fieldClass} field-area`} rows={3} />
      ) : (
        <input {...shared} type="text" />
      )}
      <div className="flex items-center justify-between gap-3">
        <span
          id={`${id}-count`}
          className={`text-xs tabular ${over ? "text-danger" : "text-text-subtle"}`}
        >
          {input.length.toLocaleString("en")} / {maxChars.toLocaleString("en")}
        </span>
        <button type="submit" className={primaryClass} disabled={pending || trimmed === "" || over}>
          {pending ? "Asking…" : action}
        </button>
      </div>
      {result === null ? null : (
        <AiResult result={result} {...(onHighlight === undefined ? {} : { onHighlight })} />
      )}
    </form>
  );
}
