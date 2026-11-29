"use client";

import { type CatalogProvider } from "@delegate/runtime/catalog";
import { useState, type SyntheticEvent } from "react";

import { checkMessage, fieldsFor, pastedKeyPreview, type CheckLike } from "@/lib/models-settings";
import { cn } from "@/lib/utils";

import { fieldGrid, fieldStack, SettingsBody, SettingsFooter } from "../section";

import {
  errorText,
  inputClass,
  primaryButton,
  SavedCredentialSchema,
  send,
  toneClass,
} from "./shared";

export interface SavedCredential {
  summary: { id: string; keyTail: string; label: string };
  check: CheckLike;
}

export function CredentialForm({
  provider,
  onSaved,
  layout = "plain",
  disabled = false,
}: {
  provider: CatalogProvider;
  onSaved: (saved: SavedCredential) => void;
  layout?: "plain" | "card";
  disabled?: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SavedCredential | null>(null);
  const preview = pastedKeyPreview(provider, values.apiKey ?? "");

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    setBusy(true);
    setError(null);
    try {
      const saved = await send("/api/settings/models", "POST", SavedCredentialSchema, {
        providerId: provider.id,
        label: label.trim() === "" ? provider.name : label.trim(),
        values: Object.fromEntries(Object.entries(values).filter(([, value]) => value !== "")),
      });
      setResult(saved);
      setValues({});
      onSaved(saved);
    } catch (failure) {
      setError(errorText(failure, "The key could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  const message = result === null ? null : checkMessage(result.check);
  const card = layout === "card";

  const fields = fieldsFor(provider).map(({ field, requiredText }) => {
    const id = `field-${provider.id}-${field.name}`;
    const multiline = field.name === "serviceAccountJson";
    const wide = multiline || field.name === "apiKey" || field.secret;
    return (
      <div key={field.name} className={cn(fieldStack, card && wide ? "@md:col-span-2" : null)}>
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={id} className="field-label">
            {field.label}
          </label>
          <span id={`${id}-need`} className="field-hint">
            {requiredText ?? "Optional"}
          </span>
        </div>
        {multiline ? (
          <textarea
            id={id}
            aria-describedby={`${id}-need`}
            required={field.required}
            rows={4}
            spellCheck={false}
            autoComplete="off"
            className={`${inputClass} field-area font-mono`}
            value={values[field.name] ?? ""}
            onChange={(event) => {
              setValues({ ...values, [field.name]: event.target.value });
            }}
          />
        ) : (
          <input
            id={id}
            aria-describedby={`${id}-need`}
            required={field.required}
            type={field.secret ? "password" : "text"}
            spellCheck={false}
            autoComplete="off"
            className={`${inputClass} font-mono`}
            value={values[field.name] ?? ""}
            onChange={(event) => {
              setValues({ ...values, [field.name]: event.target.value });
            }}
          />
        )}
        {field.help === undefined ? null : <p className="field-hint">{field.help}</p>}
        {field.name === "apiKey" && preview !== null ? (
          <div className="flex flex-col gap-1" aria-live="polite">
            <p className="field-hint">Will be saved as …{preview.tail}</p>
            {preview.hints.map((hint) => (
              <p
                key={hint.message}
                className={hint.severity === "warn" ? "text-xs text-warning" : "field-hint"}
              >
                {hint.message}
              </p>
            ))}
          </div>
        ) : null}
      </div>
    );
  });

  const nameField = (
    <div className={fieldStack}>
      <label htmlFor={`label-${provider.id}`} className="field-label">
        Name
      </label>
      <input
        id={`label-${provider.id}`}
        className={inputClass}
        placeholder={provider.name}
        maxLength={60}
        value={label}
        onChange={(event) => {
          setLabel(event.target.value);
        }}
      />
    </div>
  );

  const notes = (
    <>
      {error === null ? null : (
        <p
          role="alert"
          className={`animate-fade-in rounded-lg border px-3 py-2 text-sm ${toneClass.error}`}
        >
          {error}
        </p>
      )}
      {message === null ? null : (
        <p
          role="status"
          className={`animate-fade-in rounded-lg border px-3 py-2 text-sm ${toneClass[message.tone]}`}
        >
          {message.text}
        </p>
      )}
    </>
  );

  const submitButton = (
    <button type="submit" className={primaryButton} disabled={busy}>
      {busy ? "Testing key…" : "Test key and save"}
    </button>
  );
  const checkHint = `One cheap request to ${provider.name} checks the key.`;

  if (card)
    return (
      <form
        onSubmit={(event) => {
          void submit(event);
        }}
        className="contents"
        aria-busy={busy ? "true" : undefined}
      >
        <fieldset disabled={disabled} className="contents">
          <SettingsBody className={cn("animate-fade-in", disabled ? "opacity-60" : null)}>
            <div className={fieldGrid}>
              {fields}
              {nameField}
            </div>
            {notes}
          </SettingsBody>
          <SettingsFooter hint={checkHint}>{submitButton}</SettingsFooter>
        </fieldset>
      </form>
    );

  return (
    <form
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex flex-col gap-4"
      aria-busy={busy ? "true" : undefined}
    >
      <fieldset
        disabled={disabled}
        className={cn("flex flex-col gap-4", disabled ? "opacity-60" : null)}
      >
        {fields}
        {nameField}
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          {submitButton}
          <p className="field-hint">{checkHint}</p>
        </div>
        {notes}
      </fieldset>
    </form>
  );
}
