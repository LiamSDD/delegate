"use client";

import { useState, type SyntheticEvent } from "react";
import type { z } from "zod";

import { errorText, NoContent, sendJson as send } from "@/lib/client-request";

import {
  callout,
  checkboxClass,
  fieldGrid,
  fieldStack,
  monoChip,
  SettingsBody,
  SettingsEmpty,
  SettingsFooter,
  settingsList,
  SettingsSection as Section,
} from "../section";

import { deliveryState, ENDPOINTS_PATH, formatInstant, type DeliveryTone } from "./format";
import {
  EndpointWithSecretSchema,
  TestDeliverySchema,
  type WebhookDeliverySchema,
  type WebhookEndpointSchema,
  WebhooksOverviewSchema,
} from "./schemas";

type WebhookEndpointListing = z.infer<typeof WebhookEndpointSchema>;
type WebhookDeliveryListing = z.infer<typeof WebhookDeliverySchema>;
type WebhooksOverview = z.infer<typeof WebhooksOverviewSchema>;

const secondaryButton = "btn btn-secondary btn-sm";

const TONE_CLASS: Record<DeliveryTone, string> = {
  ok: "badge badge-success",
  waiting: "badge badge-warning",
  failed: "badge badge-danger",
};

const REFRESH_FAILED =
  "The change was saved, but this page could not be refreshed. Reload to see it.";

function ErrorLine({ message }: { message: string | null }) {
  return message === null ? null : (
    <p role="alert" className={`animate-fade-in ${callout.danger}`}>
      {message}
    </p>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      className={secondaryButton}
      aria-live="polite"
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => {
            setState("copied");
            setTimeout(() => {
              setState("idle");
            }, 1500);
          },
          () => {
            setState("failed");
          },
        );
      }}
    >
      {state === "copied"
        ? "Copied"
        : state === "failed"
          ? "Copy blocked: select the text and copy it"
          : label}
    </button>
  );
}

interface FreshSecret {
  endpointId: string;
  host: string;
  secret: string;
  rotated: boolean;
}

function SecretCallout({ fresh, onDismiss }: { fresh: FreshSecret; onDismiss: () => void }) {
  return (
    <div
      role="status"
      className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-accent/30 bg-accent-soft p-4"
    >
      <p className="text-sm font-medium break-words text-text">
        {fresh.rotated
          ? `New signing secret for ${fresh.host}. The previous secret stopped working just now.`
          : `Signing secret for ${fresh.host}.`}{" "}
        Copy it now: Delegate stores it encrypted and cannot show it again.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs break-all text-text">
          {fresh.secret}
        </code>
        <CopyButton text={fresh.secret} label="Copy secret" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>
          Done
        </button>
      </div>
    </div>
  );
}

function EndpointRow({
  endpoint,
  busy,
  confirming,
  onTest,
  onRotate,
  onDelete,
  onConfirm,
}: {
  endpoint: WebhookEndpointListing;
  busy: boolean;
  confirming: "rotate" | "delete" | null;
  onTest: () => void;
  onRotate: () => void;
  onDelete: () => void;
  onConfirm: (action: "rotate" | "delete" | null) => void;
}) {
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-4 @lg:px-5">
      <div className="flex min-w-0 flex-col gap-3 @xl:flex-row @xl:items-start @xl:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="font-mono text-sm break-all text-text">{endpoint.url}</p>
          {endpoint.description === "" ? null : (
            <p className="text-sm break-words text-text-muted">{endpoint.description}</p>
          )}
          <p className="text-xs text-text-subtle tabular">
            added {formatInstant(endpoint.createdAt)}
            {endpoint.secretRotatedAt === null
              ? ""
              : ` · secret rotated ${formatInstant(endpoint.secretRotatedAt)}`}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button type="button" className={secondaryButton} disabled={busy} onClick={onTest}>
            Send test
          </button>
          <button
            type="button"
            className={secondaryButton}
            disabled={busy}
            onClick={() => {
              onConfirm("rotate");
            }}
          >
            Rotate secret
          </button>
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            disabled={busy}
            onClick={() => {
              onConfirm("delete");
            }}
          >
            Delete
          </button>
        </div>
      </div>
      <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label="Subscribed events">
        {endpoint.events.map((type) => (
          <li key={type} className={monoChip}>
            {type}
          </li>
        ))}
      </ul>
      {confirming === null ? null : (
        <div
          className={`flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border p-3 @lg:flex-row @lg:items-center ${
            confirming === "delete"
              ? "border-danger/30 bg-danger-soft/50"
              : "border-border bg-surface-2"
          }`}
        >
          <p className="min-w-0 flex-1 text-sm text-text">
            {confirming === "rotate"
              ? "Rotating replaces the secret at once: deliveries signed with the old one stop verifying until your receiver has the new secret."
              : "Deleting stops deliveries to this URL and removes its delivery log."}
          </p>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                onConfirm(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className={confirming === "delete" ? "btn btn-danger btn-sm" : secondaryButton}
              disabled={busy}
              onClick={confirming === "rotate" ? onRotate : onDelete}
            >
              {confirming === "rotate" ? "Rotate now" : "Delete endpoint"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function DeliveryRow({
  delivery,
  host,
  maxAttempts,
}: {
  delivery: WebhookDeliveryListing;
  host: string;
  maxAttempts: number;
}) {
  const state = deliveryState(delivery, maxAttempts);
  return (
    <li className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1.5 px-4 py-3 @xl:grid-cols-[8rem_minmax(0,1fr)_auto] @xl:items-baseline @lg:px-5">
      <p className="text-xs text-text-subtle tabular">{formatInstant(delivery.createdAt)}</p>
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-sm break-words text-text">
          <code className="font-mono text-xs">{delivery.eventType}</code>{" "}
          <span className="text-text-muted">to {host}</span>
        </p>
        <p className="text-xs break-words text-text-subtle">{state.detail}</p>
        {delivery.lastResponseExcerpt === null || delivery.lastResponseExcerpt === "" ? null : (
          <p className="truncate text-xs text-text-subtle">
            response: <span className="font-mono">{delivery.lastResponseExcerpt}</span>
          </p>
        )}
        {delivery.runId === null ? null : (
          <a href={`/runs/${delivery.runId}`} className="link w-fit text-xs">
            run <span className="font-mono">{delivery.runId.slice(0, 8)}</span>
          </a>
        )}
      </div>
      <span className={`w-fit ${TONE_CLASS[state.tone]}`}>{state.label}</span>
    </li>
  );
}

export function WebhooksPanel({ initial }: { initial: WebhooksOverview }) {
  const [overview, setOverview] = useState(initial);
  const [fresh, setFresh] = useState<FreshSecret | null>(null);
  const [error, setError] = useState<{ section: string; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{
    id: string;
    action: "rotate" | "delete";
  } | null>(null);
  const [form, setForm] = useState({
    url: "",
    description: "",
    events: initial.eventTypes.map((entry) => entry.type as string),
  });

  const run = async (section: string, action: () => Promise<void>) => {
    setBusy(section);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (failure) {
      setError({ section, message: errorText(failure, "That did not work. Try again.") });
      setBusy(null);
      return;
    }
    try {
      setOverview(await send(ENDPOINTS_PATH, "GET", WebhooksOverviewSchema));
    } catch {
      setError({ section, message: REFRESH_FAILED });
    }
    setBusy(null);
  };
  const errorFor = (section: string) => (error?.section === section ? error.message : null);
  const hostOf = (endpointId: string) =>
    overview.endpoints.find((endpoint) => endpoint.id === endpointId)?.host ?? "a deleted endpoint";
  const atLimit = overview.endpoints.length >= overview.maxEndpoints;

  const addEndpoint = (event: SyntheticEvent) => {
    event.preventDefault();
    void run("endpoints", async () => {
      const created = await send(ENDPOINTS_PATH, "POST", EndpointWithSecretSchema, {
        url: form.url,
        events: form.events,
        description: form.description,
      });
      setFresh({
        endpointId: created.endpoint.id,
        host: created.endpoint.host,
        secret: created.secret,
        rotated: false,
      });
      setForm({ ...form, url: "", description: "" });
    });
  };

  return (
    <>
      <Section
        id="webhook-endpoints"
        title="Endpoints"
        lede={`Delegate sends a signed JSON POST to each endpoint when a run finishes, fails or is cancelled, or when it waits for a decision. Up to ${overview.maxEndpoints} endpoints per workspace; https only, public hosts only, redirects are not followed.`}
      >
        <form onSubmit={addEndpoint} className="contents">
          <SettingsBody>
            {overview.encryptionConfigured ? null : (
              <p className={callout.warning}>
                DELEGATE_ENCRYPTION_KEY is not set on this deployment, so endpoints cannot be added:
                the signing secret has to be stored encrypted. Generate a key with{" "}
                <code className="font-mono text-xs">openssl rand -hex 32</code>.
              </p>
            )}
            <div className={fieldGrid}>
              <label className={fieldStack}>
                <span className="field-label">Endpoint URL</span>
                <input
                  className="field font-mono"
                  required
                  type="url"
                  maxLength={2048}
                  pattern="https://.+"
                  title="An https:// URL"
                  placeholder="https://example.com/hooks/delegate"
                  value={form.url}
                  onChange={(event) => {
                    setForm({ ...form, url: event.target.value });
                  }}
                />
              </label>
              <label className={fieldStack}>
                <span className="field-label">Description (optional)</span>
                <input
                  className="field"
                  maxLength={120}
                  placeholder="e.g. Slack notifier"
                  value={form.description}
                  onChange={(event) => {
                    setForm({ ...form, description: event.target.value });
                  }}
                />
              </label>
              <fieldset className="flex min-w-0 flex-col @md:col-span-2">
                <legend className="field-label mb-2">Events</legend>
                <div className="grid min-w-0 grid-cols-1 gap-2 @xl:grid-cols-2">
                  {overview.eventTypes.map((entry) => (
                    <label
                      key={entry.type}
                      className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-2.5 transition-colors hover:bg-surface-2/60 has-checked:border-border-strong"
                    >
                      <input
                        type="checkbox"
                        className={`mt-0.5 ${checkboxClass}`}
                        checked={form.events.includes(entry.type)}
                        onChange={(event) => {
                          setForm({
                            ...form,
                            events: event.target.checked
                              ? [...form.events, entry.type]
                              : form.events.filter((type) => type !== entry.type),
                          });
                        }}
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <code className="font-mono text-xs break-all text-text">{entry.type}</code>
                        <span className="field-hint">{entry.meaning}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </SettingsBody>
          <SettingsFooter
            hint={
              atLimit || form.events.length === 0 ? (
                <>
                  {atLimit ? (
                    <p>This workspace has the maximum of {overview.maxEndpoints} endpoints.</p>
                  ) : null}
                  {form.events.length === 0 ? <p>Choose at least one event.</p> : null}
                </>
              ) : null
            }
          >
            <button
              type="submit"
              className="btn btn-primary"
              disabled={
                busy !== null ||
                atLimit ||
                !overview.encryptionConfigured ||
                form.events.length === 0
              }
            >
              {busy === "endpoints" ? "Checking the URL…" : "Add endpoint"}
            </button>
          </SettingsFooter>
        </form>
      </Section>

      <ErrorLine message={errorFor("endpoints")} />
      {fresh === null ? null : (
        <SecretCallout
          fresh={fresh}
          onDismiss={() => {
            setFresh(null);
          }}
        />
      )}
      {notice === null ? null : (
        <p role="status" className={`animate-fade-in break-words ${callout.neutral}`}>
          {notice}
        </p>
      )}

      <Section
        id="webhook-endpoint-list"
        title="Registered endpoints"
        actions={
          <span className="badge tabular">
            {overview.endpoints.length} of {overview.maxEndpoints}
          </span>
        }
      >
        {overview.endpoints.length === 0 ? (
          <SettingsBody>
            <SettingsEmpty>No endpoint is registered for this workspace yet.</SettingsEmpty>
          </SettingsBody>
        ) : (
          <ul className={`stagger ${settingsList}`} aria-label="Registered endpoints">
            {overview.endpoints.map((endpoint) => (
              <EndpointRow
                key={endpoint.id}
                endpoint={endpoint}
                busy={busy !== null}
                confirming={confirming?.id === endpoint.id ? confirming.action : null}
                onConfirm={(action) => {
                  setConfirming(action === null ? null : { id: endpoint.id, action });
                }}
                onTest={() => {
                  void run("endpoints", async () => {
                    const result = await send(
                      `${ENDPOINTS_PATH}/${endpoint.id}/test`,
                      "POST",
                      TestDeliverySchema,
                    );
                    const state = deliveryState(result.delivery, 1);
                    setNotice(`Test delivery to ${endpoint.host}: ${state.detail}.`);
                  });
                }}
                onRotate={() => {
                  setConfirming(null);
                  void run("endpoints", async () => {
                    const rotated = await send(
                      `${ENDPOINTS_PATH}/${endpoint.id}/rotate`,
                      "POST",
                      EndpointWithSecretSchema,
                    );
                    setFresh({
                      endpointId: endpoint.id,
                      host: rotated.endpoint.host,
                      secret: rotated.secret,
                      rotated: true,
                    });
                  });
                }}
                onDelete={() => {
                  setConfirming(null);
                  void run("endpoints", async () => {
                    await send(`${ENDPOINTS_PATH}/${endpoint.id}`, "DELETE", NoContent);
                    if (fresh?.endpointId === endpoint.id) setFresh(null);
                  });
                }}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="webhook-deliveries"
        title="Recent deliveries"
        lede={`The last 50 deliveries with their outcome. A failed attempt is retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 8 hours, ${overview.maxAttempts} attempts in all. Each retry is queued for its time, and a retry that is due is also sent on this workspace's next API request or visit to this page. Only a short, redacted excerpt of each response is kept.`}
        actions={
          <button
            type="button"
            className={secondaryButton}
            disabled={busy !== null}
            onClick={() => {
              void run("deliveries", () => Promise.resolve());
            }}
          >
            {busy === "deliveries" ? "Refreshing…" : "Refresh"}
          </button>
        }
      >
        {errorFor("deliveries") === null ? null : (
          <SettingsBody>
            <ErrorLine message={errorFor("deliveries")} />
          </SettingsBody>
        )}
        {overview.deliveries.length === 0 ? (
          <SettingsBody>
            <SettingsEmpty>
              Nothing delivered yet: add an endpoint above and send it a test.
            </SettingsEmpty>
          </SettingsBody>
        ) : (
          <ul className={`stagger ${settingsList}`} aria-label="Deliveries">
            {overview.deliveries.map((delivery) => (
              <DeliveryRow
                key={delivery.id}
                delivery={delivery}
                host={hostOf(delivery.endpointId)}
                maxAttempts={overview.maxAttempts}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="webhook-verification"
        title="Verify every delivery"
        lede="Each request carries Delegate-Timestamp (Unix seconds) and Delegate-Signature: v1= followed by the hex HMAC-SHA256 of the timestamp, a dot and the raw body, keyed with the endpoint's secret. Reject a delivery whose signature does not match or whose timestamp is more than five minutes from now: that is what stops a replay."
      >
        <SettingsBody>
          <pre className="code-block overflow-x-auto">
            {`import { verifyWebhook } from "@delegate/sdk/webhooks";

const event = await verifyWebhook({
  payload: rawBody,            // the bytes as received, before JSON.parse
  headers: request.headers,
  secret: process.env.DELEGATE_WEBHOOK_SECRET,
});`}
          </pre>
          <p className="max-w-2xl text-sm text-text-muted text-pretty">
            A dependency-free version for any runtime is in{" "}
            <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs text-text">
              docs/guides/webhooks.md
            </code>
            . Deliveries can arrive more than once; deduplicate on the event{" "}
            <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs text-text">
              id
            </code>
            .
          </p>
        </SettingsBody>
      </Section>
    </>
  );
}
