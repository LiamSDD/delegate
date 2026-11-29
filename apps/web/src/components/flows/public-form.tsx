"use client";

import { useState } from "react";
import { z } from "zod";

import {
  inputClass,
  noticeClass,
  primaryButton,
  textareaClass,
  toneClass,
} from "@/components/studio/agents/builder/fields";
import type { FormField } from "@/lib/flows/graph";

const ErrorBody = z.object({
  error: z.object({ message: z.string(), issues: z.array(z.string()).optional() }),
});

export function PublicForm({
  token,
  title,
  intro,
  fields,
}: {
  token: string;
  title: string;
  intro: string;
  fields: FormField[];
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [problems, setProblems] = useState<string[]>([]);
  if (state === "sent")
    return (
      <div className="card flex animate-fade-in flex-col gap-3 p-6 sm:p-8" aria-live="polite">
        <h1 className="title-page">{title}</h1>
        <p className="lead">Thanks, your answers were sent.</p>
      </div>
    );
  return (
    <form
      className="card flex flex-col gap-6 p-6 sm:p-8"
      onSubmit={(event) => {
        event.preventDefault();
        setState("sending");
        setProblems([]);
        fetch(`/api/forms/${encodeURIComponent(token)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(values),
        })
          .then(async (response) => {
            if (response.ok) {
              setState("sent");
              return;
            }
            const body = ErrorBody.safeParse(await response.json().catch(() => null));
            setProblems(
              body.success
                ? [body.data.error.message, ...(body.data.error.issues ?? [])]
                : ["The form could not be sent; try again."],
            );
            setState("idle");
          })
          .catch(() => {
            setProblems(["The form could not be sent; check your connection and try again."]);
            setState("idle");
          });
      }}
    >
      <div className="flex flex-col gap-2">
        <h1 className="title-page">{title}</h1>
        {intro === "" ? null : <p className="lead">{intro}</p>}
      </div>
      <div className="flex flex-col gap-4">
        {fields.map((field) => (
          <label key={field.name} htmlFor={`form-${field.name}`} className="flex flex-col gap-1.5">
            <span className="field-label">
              {field.label}
              {field.required ? null : (
                <span className="ml-1.5 font-normal text-text-subtle">Optional</span>
              )}
              {field.required ? <span className="sr-only">(required)</span> : null}
            </span>
            {field.type === "textarea" ? (
              <textarea
                id={`form-${field.name}`}
                className={textareaClass}
                required={field.required}
                maxLength={5000}
                value={values[field.name] ?? ""}
                onChange={(event) => {
                  setValues({ ...values, [field.name]: event.target.value });
                }}
              />
            ) : (
              <input
                id={`form-${field.name}`}
                className={inputClass}
                type={field.type}
                required={field.required}
                maxLength={500}
                value={values[field.name] ?? ""}
                onChange={(event) => {
                  setValues({ ...values, [field.name]: event.target.value });
                }}
              />
            )}
          </label>
        ))}
      </div>
      {problems.length === 0 ? null : (
        <ul className={`${noticeClass} flex flex-col gap-1 ${toneClass.error}`} role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <button type="submit" className={`${primaryButton} w-full`} disabled={state === "sending"}>
        {state === "sending" ? "Sending…" : "Send"}
      </button>
    </form>
  );
}
