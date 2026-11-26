import { ASSISTANT_FEATURE_ID } from "@delegate/studio";

import { KIT_COPY } from "../../runtime/copy";
import { type BlockView, fieldId, itemBoolean, itemText, slotItems, slotText } from "../context";
import { html, type SafeHtml } from "../html";
import { icon, type IconId } from "../icons";
import { heading, prose, section, sectionHead, wrap } from "../parts";

const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  shell: "Shell",
  http: "HTTP",
  json: "JSON",
  javascript: "JavaScript",
  typescript: "TypeScript",
  python: "Python",
  text: "Text",
};

export function renderDocSection(view: BlockView): SafeHtml {
  const points = slotItems(view, "points").map((item) => html`<li>${itemText(item, "text")}</li>`);
  return section(
    view,
    wrap(
      html`<div class="k-doc">
        ${heading(view, slotText(view, "heading"))}${prose(slotText(view, "body"))}${
          points.length === 0
            ? null
            : html`<ul class="k-doc-points">
                ${points}
              </ul>`
        }
      </div>`,
      "k-wrap--doc",
    ),
  );
}

function codeBlock(view: BlockView, code: string, language: string, label: string): SafeHtml {
  const id = fieldId(view, "code");
  return html`<div class="k-code">
    <div class="k-code-bar">
      <span class="k-code-lang">${label}</span
      ><button class="k-code-copy" type="button" data-kit-copy="${id}">
        <span>${KIT_COPY.copy}</span>
      </button>
    </div>
    <pre class="k-pre" tabindex="0"><code id="${id}" class="k-lang-${language}">${code}</code></pre>
  </div>`;
}

export function renderCodeSample(view: BlockView): SafeHtml {
  const title = slotText(view, "heading");
  const caption = slotText(view, "caption");
  const language = slotText(view, "language") || "text";
  return section(
    view,
    wrap(
      html`${title === "" ? null : heading(view, title, 2, "k-h3")}${codeBlock(
        view,
        slotText(view, "code"),
        language,
        LANGUAGE_NAMES[language] ?? "Code",
      )}${caption === "" ? null : html`<p class="k-meta">${caption}</p>`}`,
      "k-wrap--doc",
    ),
  );
}

export function renderEndpoint(view: BlockView): SafeHtml {
  const method = slotText(view, "method") || "get";
  const params = slotItems(view, "params");
  const response = slotText(view, "response");
  const table =
    params.length === 0
      ? null
      : html`<table class="k-table k-table--compact k-params">
          <thead>
            <tr>
              <th scope="col">Parameter</th>
              <th scope="col">Type</th>
              <th scope="col">Description</th>
            </tr>
          </thead>
          <tbody>
            ${params.map(
              (item) =>
                html`<tr>
                  <th scope="row">
                    <code>${itemText(item, "name")}</code>${
                      itemBoolean(item, "required")
                        ? html`<span class="k-param-req">required</span>`
                        : null
                    }
                  </th>
                  <td><code>${itemText(item, "type")}</code></td>
                  <td>${itemText(item, "description")}</td>
                </tr>`,
            )}
          </tbody>
        </table>`;
  return section(
    view,
    wrap(
      html`<article class="k-endpoint">
        <h2 class="k-endpoint-head" id="${view.block.id}_h">
          <span class="k-method k-method--${method}">${method.toUpperCase()}</span
          ><code class="k-endpoint-path">${slotText(view, "path")}</code>
        </h2>
        ${prose(slotText(view, "summary"))}${table}${
          response === ""
            ? null
            : html`<p class="k-endpoint-label">Example response</p>
                ${codeBlock(view, response, "json", "JSON")}`
        }
      </article>`,
      "k-wrap--doc",
    ),
  );
}

const CALLOUT_ICONS: Readonly<Record<string, IconId>> = {
  note: "info",
  tip: "check",
  warning: "alert",
};

export function renderCallout(view: BlockView): SafeHtml {
  const variant = view.block.variant ?? "note";
  const title = slotText(view, "title");
  return section(
    view,
    wrap(
      html`<aside
        class="k-callout"
        ${title === "" ? null : html` aria-labelledby="${view.block.id}_h"`}
      >
        <span class="k-callout-icon">${icon(CALLOUT_ICONS[variant] ?? "info")}</span>
        <div>
          ${title === "" ? null : html`<p class="k-callout-title" id="${view.block.id}_h">${title}</p>`}${prose(slotText(view, "body"))}
        </div>
      </aside>`,
      "k-wrap--doc",
    ),
  );
}

function aiForm(
  view: BlockView,
  featureId: string,
  inputLabel: string,
  buttonLabel: string,
  maxChars: number,
  disabled: string | null,
): SafeHtml {
  const id = fieldId(view, "input");
  return html`<form
    class="k-ai"
    method="dialog"
    novalidate
    data-kit-ai="${featureId}"
    ${disabled === null ? null : html` data-kit-ai-off`}
  >
    <label class="k-ai-label" for="${id}">${inputLabel}</label
    ><textarea
      class="k-input"
      id="${id}"
      name="input"
      rows="${featureId === ASSISTANT_FEATURE_ID ? 2 : 5}"
      maxlength="${maxChars}"
      required${disabled === null ? null : html` disabled`}
    ></textarea>
    <div class="k-form-foot">
      <button class="k-btn" type="submit" ${disabled === null ? null : html` disabled`}>
        <span>${buttonLabel}</span>
      </button>
      <p class="k-ai-state" data-kit-ai-state>${disabled}</p>
    </div>
    <div class="k-ai-out" data-kit-ai-out aria-live="polite" hidden></div>
  </form>`;
}

export function renderAiTool(view: BlockView): SafeHtml {
  const featureId = slotText(view, "feature");
  const feature = view.ctx.spec.aiFeatures.find((candidate) => candidate.id === featureId);
  return section(
    view,
    wrap(
      html`<div class="k-ai-panel">
        ${sectionHead(view)}${
          feature === undefined
            ? html`<p class="k-empty">This AI feature is not part of the project.</p>`
            : html`<p class="k-ai-badge">${icon("bolt")}<span>AI · ${feature.label}</span></p>
                ${aiForm(
                  view,
                  feature.id,
                  slotText(view, "inputLabel"),
                  slotText(view, "buttonLabel"),
                  feature.inputMaxChars,
                  null,
                )}`
        }
      </div>`,
    ),
  );
}

export function renderAssistant(view: BlockView): SafeHtml {
  const enabled = view.ctx.spec.assistant.enabled;
  const greeting = view.ctx.spec.assistant.greeting ?? "";
  return section(
    view,
    wrap(
      html`<div class="k-ai-panel k-ai-panel--assistant">
        ${sectionHead(view)}${
          greeting === ""
            ? null
            : html`<p class="k-ai-greeting">${icon("chat")}<span>${greeting}</span></p>`
        }${aiForm(view, ASSISTANT_FEATURE_ID, slotText(view, "inputLabel"), slotText(view, "buttonLabel"), 500, enabled ? null : KIT_COPY.aiOff)}
      </div>`,
    ),
  );
}
