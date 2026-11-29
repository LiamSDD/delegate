"use client";

import { AGENT_SPEC_LIMITS, type AgentEvalCase } from "@delegate/runtime";

import { FieldError, inputClass, quietButton, textareaClass } from "./fields";

function phrases(text: string): string[] {
  return text
    .split(",")
    .map((phrase) => phrase.trim())
    .filter((phrase) => phrase !== "")
    .slice(0, 10);
}

export function EvalEditor({
  evals,
  onChange,
  errors = {},
}: {
  evals: readonly AgentEvalCase[];
  onChange: (evals: AgentEvalCase[]) => void;
  errors?: Readonly<Record<string, string>>;
}) {
  const update = (index: number, next: AgentEvalCase) => {
    onChange(evals.map((current, other) => (other === index ? next : current)));
  };
  return (
    <div className="flex flex-col gap-3">
      {evals.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong bg-surface-2/60 px-4 py-3 text-sm text-pretty text-text-muted">
          No checks yet. Each check is a message and the phrases its reply must and must not
          contain.
        </p>
      ) : (
        evals.map((check, index) => {
          const key = `evals.${String(index)}`;
          return (
            <div
              key={key}
              className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-border bg-surface-2/40 p-4"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <label htmlFor={`${key}-input`} className="field-label">
                    {`Check ${String(index + 1)}: message`}
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs -my-1"
                    onClick={() => {
                      onChange(evals.filter((_, other) => other !== index));
                    }}
                  >
                    Remove check
                  </button>
                </div>
                <textarea
                  id={`${key}-input`}
                  className={textareaClass}
                  maxLength={2000}
                  value={check.input}
                  aria-invalid={errors[`${key}.input`] !== undefined}
                  onChange={(event) => {
                    update(index, { ...check, input: event.target.value });
                  }}
                />
                <FieldError id={`${key}-input-error`} message={errors[`${key}.input`]} />
              </div>
              <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${key}-include`} className="field-label">
                    The reply must mention
                  </label>
                  <input
                    id={`${key}-include`}
                    className={inputClass}
                    placeholder="Comma-separated phrases"
                    defaultValue={check.mustInclude.join(", ")}
                    onBlur={(event) => {
                      update(index, { ...check, mustInclude: phrases(event.target.value) });
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${key}-exclude`} className="field-label">
                    The reply must not mention
                  </label>
                  <input
                    id={`${key}-exclude`}
                    className={inputClass}
                    placeholder="Comma-separated phrases"
                    defaultValue={check.mustNotInclude.join(", ")}
                    onBlur={(event) => {
                      update(index, { ...check, mustNotInclude: phrases(event.target.value) });
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })
      )}
      <button
        type="button"
        className={`${quietButton} self-start`}
        disabled={evals.length >= AGENT_SPEC_LIMITS.evals}
        onClick={() => {
          onChange([...evals, { input: "", mustInclude: [], mustNotInclude: [] }]);
        }}
      >
        Add a check
      </button>
    </div>
  );
}
