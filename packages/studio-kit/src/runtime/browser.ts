/// <reference lib="dom" />
import {
  APP_ROW_LIMIT,
  reduceState,
  restoreRows,
  type CoreAction,
  type CoreCollection,
  type CoreField,
  type CoreRow,
} from "../app/core";
import { evaluateExpression, type ExprValue } from "../expr/expression";
import { formatNumber } from "../render/numbers";
import { KIT_COPY } from "./copy";
import { watchEmbedHeight } from "./embed-resize";

type KitMode = "pending" | "preview" | "hosted" | "export";
type Json = Record<string, unknown>;
type Listener = () => void;

interface KitStore {
  collection: CoreCollection;
  rows: CoreRow[];
  listeners: Set<Listener>;
}

const KIT_CHANNEL = "delegate-studio";
const KIT_SLUG = /^[a-z][a-z0-9-]{0,31}$/;
const KIT_PATH = /^\/(?:[a-z0-9][a-z0-9-]{0,31})?$/;
const KIT_HASH = /^[0-9a-f]{64}$/;
const KIT_GATEWAY = /^https:\/\/[a-z0-9.-]+(?::\d{2,5})?\/api\/studio\/ai\/v1$/;
const KIT_KEY = /^dpk_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{32}$/;
const KIT_EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[A-Za-z]{2,24}$/;
const KIT_NUMBER = /^-?\d{1,15}(?:[.,]\d{1,6})?$/;
const KIT_MODE_WAIT_MS = 1_500;
const KIT_STORAGE_WAIT_MS = 3_000;
const KIT_AI_WAIT_MS = 45_000;
const KIT_VALUE_MAX = 65_536;
const KIT_REPORTS_MAX = 40;

function kitIsObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function kitEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined && className !== "") node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function kitText(value: unknown): string {
  if (typeof value === "string") return value;
  return typeof value === "number" ? String(value) : "";
}

function kitDisplay(_field: CoreField | undefined, value: ExprValue | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return formatNumber(value);
  return value;
}

export function boot(): void {
  const doc = document;
  const root = doc.documentElement;
  root.classList.add("k-js");
  watchEmbedHeight(window);
  const started = performance.now();
  const pageId = root.getAttribute("data-page-id") ?? "";
  const pagePath = root.getAttribute("data-page-path") ?? "/";
  const pageRootPath = root.getAttribute("data-root") === "../" ? "../" : "";
  const projectId = root.getAttribute("data-project") ?? "site";
  const framed = window.parent !== window;
  const opaque = window.origin === "null";
  let mode: KitMode = framed && opaque ? "pending" : "export";
  let outputHash: string | null = null;
  let selecting = false;
  let consoleErrors = 0;
  let counter = 0;
  const interactions: { blockId: string; name: string; passed: boolean }[] = [];
  const waitingStorage = new Map<string, (ok: boolean, value: string | null) => void>();
  const waitingAi = new Map<string, (response: unknown) => void>();
  const memory = new Map<string, string>();
  const modeWaiters: ((value: KitMode) => void)[] = [];

  const early: Json[] = [];
  const settleMode = (value: KitMode) => {
    if (mode !== "pending") return;
    mode = value;
    for (const resolve of modeWaiters.splice(0)) resolve(value);
    for (const body of early.splice(0)) post(body);
  };
  const modeReady = (): Promise<KitMode> =>
    mode === "pending"
      ? new Promise((resolve) => modeWaiters.push(resolve))
      : Promise.resolve(mode);
  if (mode === "pending")
    window.setTimeout(() => {
      settleMode("export");
    }, KIT_MODE_WAIT_MS);

  const bridged = () => mode === "preview" || mode === "hosted";
  const post = (message: Json) => {
    if (!framed || !opaque || mode === "export") return;
    window.parent.postMessage({ channel: KIT_CHANNEL, v: 1, ...message }, "*");
  };
  const requestId = () => {
    counter += 1;
    return `k${counter.toString(36)}${Math.random().toString(36).slice(2, 10)}`
      .slice(0, 24)
      .padEnd(6, "0");
  };
  const record = (blockId: string, name: string, passed: boolean) => {
    if (KIT_SLUG.test(blockId) && interactions.length < 40)
      interactions.push({ blockId, name: name.slice(0, 60), passed });
  };

  let reported = 0;
  const report = (kind: string, message: string, extra: Json = {}) => {
    if (mode === "export" || reported >= KIT_REPORTS_MAX) return;
    reported += 1;
    const body = {
      type: "error",
      kind,
      message: (message === "" ? "Error" : message).slice(0, 300),
      ...extra,
    };
    if (mode === "pending") early.push(body);
    else post(body);
  };
  const blockOf = (node: unknown): Json => {
    if (typeof Element === "undefined" || !(node instanceof Element)) return {};
    const id = node.closest("[data-block-id]")?.getAttribute("data-block-id") ?? "";
    return KIT_SLUG.test(id) ? { blockId: id } : {};
  };
  const describe = (value: unknown): string => {
    if (typeof value === "string") return value;
    if (kitIsObject(value) && typeof value.message === "string") return value.message;
    if (!kitIsObject(value) && !Array.isArray(value)) return String(value);
    try {
      return JSON.stringify(value);
    } catch {
      return "A value that could not be shown";
    }
  };
  const sourceOf = (value: string): Json => (value === "" ? {} : { source: value.slice(0, 200) });

  window.addEventListener(
    "error",
    (event: Event) => {
      consoleErrors += 1;
      if (typeof ErrorEvent !== "undefined" && event instanceof ErrorEvent) {
        report("runtime", event.message === "" ? "Script error" : event.message, {
          ...(event.lineno > 0 ? { line: Math.floor(event.lineno) } : {}),
        });
        return;
      }
      const target = event.target;
      if (typeof Element === "undefined" || !(target instanceof Element)) return;
      const source = target.getAttribute("src") ?? target.getAttribute("href") ?? "";
      report("resource", `A ${target.tagName.toLowerCase()} could not be loaded`, {
        ...sourceOf(source),
        ...blockOf(target),
      });
    },
    true,
  );
  window.addEventListener("unhandledrejection", (event) => {
    consoleErrors += 1;
    report("rejection", describe(event.reason));
  });
  doc.addEventListener("securitypolicyviolation", (event: SecurityPolicyViolationEvent) => {
    report(
      "blocked",
      `The page tried to load ${event.blockedURI === "" ? "a resource" : event.blockedURI} and the preview's rules blocked it (${event.effectiveDirective})`,
      {
        ...sourceOf(event.blockedURI),
        ...blockOf(event.target),
      },
    );
  });
  if (typeof console === "object" && typeof console.error === "function") {
    const nativeError = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      consoleErrors += 1;
      report("console", args.map(describe).join(" "));
      nativeError(...args);
    };
  }
  if (typeof window.fetch === "function") {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      try {
        const response = await nativeFetch(input, init);
        if (!response.ok)
          report("resource", `A request answered ${String(response.status)}`, sourceOf(url));
        return response;
      } catch (error) {
        report("resource", `A request failed: ${describe(error)}`, sourceOf(url));
        throw error;
      }
    };
  }

  const storageKey = (key: string) => `delegate:${projectId}:${key}`;
  const storageGet = async (key: string): Promise<string | null> => {
    const current = await modeReady();
    if (current === "export") {
      try {
        return window.localStorage.getItem(storageKey(key));
      } catch {
        return memory.get(key) ?? null;
      }
    }
    return new Promise((resolve) => {
      const id = requestId();
      const timer = window.setTimeout(() => {
        waitingStorage.delete(id);
        resolve(null);
      }, KIT_STORAGE_WAIT_MS);
      waitingStorage.set(id, (ok, value) => {
        window.clearTimeout(timer);
        resolve(ok ? value : null);
      });
      post({ type: "storage.get", requestId: id, key });
    });
  };
  const storageSet = async (key: string, value: string): Promise<boolean> => {
    if (value.length > KIT_VALUE_MAX) return false;
    const current = await modeReady();
    if (current === "export") {
      try {
        window.localStorage.setItem(storageKey(key), value);
        return true;
      } catch {
        memory.set(key, value);
        return true;
      }
    }
    return new Promise((resolve) => {
      const id = requestId();
      const timer = window.setTimeout(() => {
        waitingStorage.delete(id);
        resolve(false);
      }, KIT_STORAGE_WAIT_MS);
      waitingStorage.set(id, (ok) => {
        window.clearTimeout(timer);
        resolve(ok);
      });
      post({ type: "storage.set", requestId: id, key, value });
    });
  };

  const sendProbe = () => {
    if (outputHash === null || !bridged()) return;
    const width = Math.max(240, Math.min(3840, Math.round(window.innerWidth || 1024)));
    post({
      type: "probe",
      probe: {
        outputHash,
        width,
        consoleErrors: Math.min(999, consoleErrors),
        overflowing: root.scrollWidth > window.innerWidth + 1,
        readyMs: Math.max(0, Math.min(600_000, Math.round(performance.now() - started))),
        interactions: interactions.slice(0, 40),
      },
    });
  };

  const setSelecting = (enabled: boolean) => {
    selecting = enabled;
    root.classList.toggle("k-select-mode", enabled);
  };
  const highlight = (blockId: unknown) => {
    for (const node of doc.querySelectorAll(".k-highlight")) node.classList.remove("k-highlight");
    if (typeof blockId !== "string" || !KIT_SLUG.test(blockId)) return;
    const target = doc.getElementById(blockId);
    if (target?.getAttribute("data-block-id") !== blockId) return;
    target.classList.add("k-highlight");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  };

  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (!framed || !opaque || event.source !== window.parent) return;
    const data = event.data;
    if (!kitIsObject(data) || data.channel !== KIT_CHANNEL || data.v !== 1) return;
    if (data.type === "init") {
      if (mode !== "pending" || (data.mode !== "preview" && data.mode !== "hosted")) return;
      if (typeof data.outputHash === "string" && KIT_HASH.test(data.outputHash))
        outputHash = data.outputHash;
      settleMode(data.mode);
      if (outputHash !== null) post({ type: "ready", outputHash, path: pagePath });
      window.setTimeout(sendProbe, 400);
      return;
    }
    if (!bridged()) return;
    if (data.type === "select.mode") setSelecting(data.enabled === true);
    else if (data.type === "highlight") highlight(data.blockId);
    else if (data.type === "navigate" && typeof data.path === "string" && KIT_PATH.test(data.path))
      window.location.href = `${pageRootPath}${data.path === "/" ? "index.html" : `${data.path.slice(1)}/index.html`}`;
    else if (data.type === "storage.result" && typeof data.requestId === "string") {
      const resolve = waitingStorage.get(data.requestId);
      waitingStorage.delete(data.requestId);
      resolve?.(data.ok === true, typeof data.value === "string" ? data.value : null);
    } else if (data.type === "ai.result" && typeof data.requestId === "string") {
      const resolve = waitingAi.get(data.requestId);
      waitingAi.delete(data.requestId);
      resolve?.(data.response);
    }
  });

  doc.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null) return;
      if (selecting) {
        const block = target.closest("[data-block-id]");
        const blockId = block?.getAttribute("data-block-id") ?? "";
        event.preventDefault();
        event.stopPropagation();
        if (KIT_SLUG.test(blockId) && KIT_SLUG.test(pageId))
          post({ type: "selected", pageId, blockId });
        return;
      }
      const link = target.closest('a[data-kit-link="external"]');
      if (link === null || mode === "export") return;
      event.preventDefault();
      const href = link.getAttribute("href") ?? "";
      if (bridged() && href !== "" && href.length <= 500) post({ type: "link.open", href });
    },
    true,
  );

  const setupNav = () => {
    const toggle = doc.querySelector<HTMLButtonElement>(".k-nav-toggle");
    const nav = doc.getElementById("kit_nav");
    if (toggle === null || nav === null) return;
    toggle.hidden = false;
    const set = (open: boolean) => {
      nav.classList.toggle("k-nav--open", open);
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    };
    toggle.addEventListener("click", () => {
      set(toggle.getAttribute("aria-expanded") !== "true");
    });
    doc.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        set(false);
        toggle.focus();
      }
    });
  };

  const status = (node: Element | null, text: string, tone: "ok" | "note" | "error") => {
    if (node === null) return;
    node.textContent = text;
    node.setAttribute("data-tone", tone);
  };

  const fieldControls = (scope: ParentNode) =>
    [
      ...scope.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "input, select, textarea",
      ),
    ].filter((control) => control.type !== "search" && control.name !== "");

  const labelOf = (control: Element): string => {
    const id = control.getAttribute("id");
    const label = id === null ? null : doc.querySelector(`label[for="${id}"]`);
    return (label?.textContent ?? control.getAttribute("name") ?? "").replace(/\*$/, "").trim();
  };

  const validateControl = (
    control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  ): boolean => {
    const error = doc.getElementById(`${control.id}_err`);
    let message = "";
    const value =
      control instanceof HTMLInputElement && control.type === "checkbox"
        ? control.checked
          ? "on"
          : ""
        : control.value.trim();
    if (control.required && value === "") message = KIT_COPY.fieldRequired;
    else if (value !== "" && control instanceof HTMLInputElement) {
      if (control.type === "email" && !KIT_EMAIL.test(value)) message = KIT_COPY.fieldEmail;
      else if (control.getAttribute("data-kit-type") === "number" && !KIT_NUMBER.test(value))
        message = KIT_COPY.fieldNumber;
      else if (control.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value))
        message = KIT_COPY.fieldDate;
    }
    control.setAttribute("aria-invalid", message === "" ? "false" : "true");
    if (error !== null) {
      error.textContent = message;
      error.hidden = message === "";
    }
    return message === "";
  };

  const validateAll = (
    controls: readonly (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[],
  ) => {
    let first: HTMLElement | null = null;
    for (const control of controls)
      if (!validateControl(control) && first === null) first = control;
    first?.focus();
    return first === null;
  };

  const controlValue = (
    control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  ): string =>
    control instanceof HTMLInputElement && control.type === "checkbox"
      ? control.checked
        ? "Yes"
        : "No"
      : control.value.trim();

  const setupForm = (form: HTMLFormElement) => {
    const block = form.closest("[data-block-id]");
    const blockId = block?.getAttribute("data-block-id") ?? "";
    const statusNode = form.querySelector(".k-form-status");
    const steps = [...form.querySelectorAll<HTMLFieldSetElement>("fieldset[data-kit-step]")];
    const foot = form.querySelector<HTMLElement>(".k-form-foot");
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    let step = 0;
    let review: HTMLElement | null = null;
    const controlsNav = kitEl("div", "k-form-foot");
    const back = kitEl("button", "k-btn k-btn--quiet", KIT_COPY.back);
    const next = kitEl("button", "k-btn", KIT_COPY.next);
    back.type = "button";
    next.type = "button";
    const showStep = () => {
      steps.forEach((fieldset, index) => {
        fieldset.hidden = index !== step;
      });
      const reviewing = step >= steps.length;
      if (review !== null) review.hidden = !reviewing;
      back.hidden = step === 0;
      next.hidden = reviewing;
      if (submit !== null) submit.hidden = !reviewing;
    };
    if (steps.length > 1 && foot !== null) {
      controlsNav.append(back, next);
      foot.before(controlsNav);
      review = kitEl("div");
      review.hidden = true;
      controlsNav.before(review);
      back.addEventListener("click", () => {
        step = Math.max(0, step - 1);
        showStep();
      });
      next.addEventListener("click", () => {
        const current = steps[step];
        if (current !== undefined && !validateAll(fieldControls(current))) return;
        step += 1;
        if (step >= steps.length && review !== null) {
          review.replaceChildren(kitEl("p", "k-h3", KIT_COPY.review));
          const list = kitEl("dl", "k-review");
          for (const control of fieldControls(form)) {
            list.append(
              kitEl("dt", "", labelOf(control)),
              kitEl("dd", "", controlValue(control) || "—"),
            );
          }
          review.append(list);
        }
        showStep();
      });
      showStep();
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void (async () => {
        const controls = fieldControls(form);
        if (!validateAll(controls)) {
          status(statusNode, KIT_COPY.formInvalid, "error");
          return;
        }
        const current = await modeReady();
        const labels = controls.map((control) => labelOf(control).slice(0, 40)).slice(0, 24);
        if (current === "preview" || current === "hosted") {
          status(
            statusNode,
            current === "preview" ? KIT_COPY.previewForm : KIT_COPY.hostedForm,
            "note",
          );
          if (KIT_SLUG.test(blockId)) post({ type: "form.submitted", blockId, fields: labels });
          return;
        }
        const recipient = form.querySelector("a[data-kit-recipient]")?.getAttribute("href") ?? "";
        if (!/^mailto:[^?#\s]+$/i.test(recipient)) {
          status(statusNode, KIT_COPY.formNoRecipient, "note");
          return;
        }
        const subject = (block?.querySelector("h2, h1")?.textContent ?? doc.title)
          .trim()
          .slice(0, 120);
        const body = controls
          .map((control) => `${labelOf(control)}: ${controlValue(control)}`)
          .join("\n")
          .slice(0, 1_800);
        status(statusNode, KIT_COPY.formMailto, "ok");
        window.location.href = `${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      })();
    });
    record(blockId, steps.length > 1 ? "multi-step form" : "form", true);
  };

  const setupCopy = (button: HTMLButtonElement) => {
    const code = doc.getElementById(button.getAttribute("data-kit-copy") ?? "");
    const label = button.querySelector("span") ?? button;
    button.addEventListener("click", () => {
      const text = code?.textContent ?? "";
      const done = (message: string) => {
        label.textContent = message;
        window.setTimeout(() => {
          label.textContent = KIT_COPY.copy;
        }, 1_600);
      };
      const fallback = () => {
        const selection = window.getSelection();
        if (code !== null && selection !== null) {
          const range = doc.createRange();
          range.selectNodeContents(code);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        done(KIT_COPY.copyFailed);
      };
      try {
        navigator.clipboard.writeText(text).then(() => {
          done(KIT_COPY.copied);
        }, fallback);
      } catch {
        fallback();
      }
    });
  };

  const numericText = (text: string): number | null => {
    const cleaned = text.replace(/,/g, "").replace("−", "-").replace(/%$/, "").trim();
    return /^-?\d+(?:\.\d+)?$/.test(cleaned) ? Number(cleaned) : null;
  };

  const setupTable = (holder: Element) => {
    const block = holder.closest("[data-block-id]");
    const table = holder.querySelector("table");
    const body = table?.tBodies[0];
    if (table === null || body === undefined) return;
    const tools = block?.querySelector<HTMLElement>("[data-kit-table-tools]") ?? null;
    const search = block?.querySelector<HTMLInputElement>("[data-kit-table-search]") ?? null;
    const empty = block?.querySelector<HTMLElement>("[data-kit-no-matches]") ?? null;
    if (tools !== null) tools.hidden = false;
    const rows = [...body.rows];
    search?.addEventListener("input", () => {
      const query = search.value.trim().toLowerCase();
      let shown = 0;
      for (const row of rows) {
        const match = query === "" || row.textContent.toLowerCase().includes(query);
        row.hidden = !match;
        if (match) shown += 1;
      }
      if (empty !== null) empty.hidden = shown > 0;
    });
    table.querySelectorAll<HTMLButtonElement>("button[data-kit-sort]").forEach((button) => {
      button.addEventListener("click", () => {
        const index = Number(button.getAttribute("data-kit-sort"));
        const header = button.closest("th");
        const ascending = header?.getAttribute("aria-sort") !== "ascending";
        table.querySelectorAll("th[aria-sort]").forEach((cell) => {
          cell.setAttribute("aria-sort", "none");
        });
        header?.setAttribute("aria-sort", ascending ? "ascending" : "descending");
        const sorted = [...rows].sort((a, b) => {
          const left = a.cells[index]?.textContent ?? "";
          const right = b.cells[index]?.textContent ?? "";
          const ln = numericText(left);
          const rn = numericText(right);
          const order = ln !== null && rn !== null ? ln - rn : left.localeCompare(right);
          return ascending ? order : -order;
        });
        body.append(...sorted);
      });
    });
    record(block?.getAttribute("data-block-id") ?? "", "table", true);
  };

  const stores = new Map<string, KitStore>();
  const loadModels = () => {
    for (const template of doc.querySelectorAll<HTMLTemplateElement>("template[data-kit-model]")) {
      try {
        const model: unknown = JSON.parse(template.content.textContent);
        if (!kitIsObject(model) || typeof model.id !== "string" || !Array.isArray(model.fields))
          continue;
        const fields: CoreField[] = (model.fields as unknown[])
          .filter(kitIsObject)
          .map((field) => ({
            id: String(field.id),
            label: String(field.label),
            type: (["text", "number", "date", "boolean", "select"].includes(String(field.type))
              ? field.type
              : "text") as CoreField["type"],
            required: field.required === true,
            options: Array.isArray(field.options) ? field.options.map(String) : [],
            computed: typeof field.computed === "string" ? field.computed : undefined,
          }));
        const collection: CoreCollection = { id: model.id, fields, seed: [] };
        const rows = restoreRows(collection, model.rows) ?? [];
        stores.set(model.id, { collection, rows, listeners: new Set() });
      } catch {
        continue;
      }
    }
  };

  const persist = async (store: KitStore) => {
    const value = JSON.stringify({ v: 1, rows: store.rows });
    return storageSet(`c.${store.collection.id}`, value);
  };

  const dispatch = async (
    store: KitStore,
    action: CoreAction,
  ): Promise<"ok" | "invalid" | "full"> => {
    const before = { [store.collection.id]: store.rows };
    const after = reduceState(before, action, [store.collection]);
    if (after === before)
      return store.rows.length >= APP_ROW_LIMIT && action.type === "add" ? "full" : "invalid";
    const previous = store.rows;
    store.rows = [...(after[store.collection.id] ?? [])];
    if (!(await persist(store))) {
      store.rows = previous;
      return "full";
    }
    store.listeners.forEach((listener) => {
      listener();
    });
    return "ok";
  };

  const hydrate = async () => {
    for (const store of stores.values()) {
      const stored = await storageGet(`c.${store.collection.id}`);
      if (stored === null) continue;
      try {
        const parsed: unknown = JSON.parse(stored);
        const rows =
          kitIsObject(parsed) && parsed.v === 1 ? restoreRows(store.collection, parsed.rows) : null;
        if (rows !== null) {
          store.rows = rows;
          store.listeners.forEach((listener) => {
            listener();
          });
        }
      } catch {
        continue;
      }
    }
  };

  const newRowId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  const formValues = (form: HTMLFormElement, store: KitStore): Record<string, unknown> => {
    const values: Record<string, unknown> = {};
    for (const field of store.collection.fields) {
      if (field.computed !== undefined) continue;
      const control = form.elements.namedItem(field.id);
      if (control instanceof HTMLInputElement && control.type === "checkbox")
        values[field.id] = control.checked;
      else if (
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
      )
        values[field.id] =
          field.type === "number" ? control.value.replace(",", ".") : control.value;
    }
    return values;
  };

  const fillForm = (form: HTMLFormElement, store: KitStore, row: CoreRow | null) => {
    for (const field of store.collection.fields) {
      const control = form.elements.namedItem(field.id);
      const value = row === null ? null : row.values[field.id];
      if (control instanceof HTMLInputElement && control.type === "checkbox")
        control.checked = value === true;
      else if (
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
      )
        control.value = value === null || value === undefined ? "" : String(value);
    }
  };

  const setupApp = (app: HTMLElement) => {
    const kind = app.getAttribute("data-kit-app") ?? "";
    const store = stores.get(app.getAttribute("data-collection") ?? "");
    const block = app.closest("[data-block-id]");
    const blockId = block?.getAttribute("data-block-id") ?? "";
    if (store === undefined) {
      record(blockId, kind, false);
      return;
    }
    const fields = store.collection.fields;
    const fieldById = (id: string | null) => fields.find((field) => field.id === id);
    const titleField = fieldById(app.getAttribute("data-title")) ?? fields[0];
    const statusNode = app.querySelector("[data-kit-status]");
    const rowsNode = app.querySelector<HTMLElement>("[data-kit-rows]");
    const search = app.querySelector<HTMLInputElement>("[data-kit-search]");
    const filter = block?.querySelector<HTMLSelectElement>("[data-kit-filter]") ?? null;
    const empty = app.querySelector<HTMLElement>("[data-kit-empty]");
    const noMatches = app.querySelector<HTMLElement>("[data-kit-no-matches]");
    const form = app.querySelector<HTMLFormElement>("form[data-kit-row-form]");
    let editing: string | null = null;
    const titleOf = (row: CoreRow) => kitDisplay(titleField, row.values[titleField?.id ?? ""]);
    const matches = (row: CoreRow) => {
      const query = search?.value.trim().toLowerCase() ?? "";
      const category = app.getAttribute("data-category");
      if (
        filter !== null &&
        filter.value !== "" &&
        category !== null &&
        row.values[category] !== filter.value
      )
        return false;
      if (query === "") return true;
      return fields.some((field) =>
        kitDisplay(field, row.values[field.id]).toLowerCase().includes(query),
      );
    };

    const actionButtons = (row: CoreRow) => {
      const wrapper = kitEl("div", "k-row-actions");
      const edit = kitEl("button", "k-btn k-btn--quiet k-btn--small", KIT_COPY.edit);
      const remove = kitEl("button", "k-btn k-btn--quiet k-btn--small", KIT_COPY.delete);
      edit.type = "button";
      remove.type = "button";
      edit.append(kitEl("span", "k-visually-hidden", ` ${titleOf(row)}`));
      remove.append(kitEl("span", "k-visually-hidden", ` ${titleOf(row)}`));
      edit.addEventListener("click", () => {
        openForm(row);
      });
      remove.addEventListener("click", () => void removeRow(row));
      wrapper.append(edit, remove);
      return wrapper;
    };

    const openForm = (row: CoreRow | null) => {
      if (form === null) return;
      editing = row === null ? null : row.id;
      fillForm(form, store, row);
      form.hidden = false;
      form.querySelector<HTMLElement>("input, select, textarea")?.focus();
    };

    const removeRow = async (row: CoreRow) => {
      const result = await dispatch(store, {
        type: "remove",
        collectionId: store.collection.id,
        rowId: row.id,
      });
      if (result !== "ok" || statusNode === null) return;
      status(statusNode, KIT_COPY.removed, "ok");
      const undo = kitEl("button", "k-btn k-btn--quiet k-btn--small", KIT_COPY.undo);
      undo.type = "button";
      undo.addEventListener("click", () => {
        void dispatch(store, {
          type: "add",
          collectionId: store.collection.id,
          rowId: row.id,
          values: row.values,
        }).then(() => {
          statusNode.textContent = "";
        });
      });
      statusNode.append(" ", undo);
    };

    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!validateAll(fieldControls(form))) return;
      const values = formValues(form, store);
      const action: CoreAction =
        editing === null || kind === "entry"
          ? { type: "add", collectionId: store.collection.id, rowId: newRowId(), values }
          : { type: "update", collectionId: store.collection.id, rowId: editing, values };
      void dispatch(store, action).then((result) => {
        if (result === "ok") {
          if (kind === "entry") {
            const success =
              block?.querySelector<HTMLTemplateElement>("template[data-kit-success]")?.content
                .textContent ?? KIT_COPY.saved;
            status(statusNode, success.trim() === "" ? KIT_COPY.saved : success, "ok");
            form.reset();
          } else {
            form.hidden = true;
            status(statusNode, KIT_COPY.saved, "ok");
          }
        } else status(statusNode, result === "full" ? KIT_COPY.full : KIT_COPY.invalidRow, "error");
      });
    });
    form?.querySelector("[data-kit-cancel]")?.addEventListener("click", () => {
      form.hidden = true;
    });
    app.querySelector("[data-kit-add]")?.addEventListener("click", () => {
      openForm(null);
    });

    const renderRecords = () => {
      if (rowsNode === null) return;
      const visible = store.rows.filter(matches);
      const cards = app.getAttribute("data-view") === "cards";
      rowsNode.replaceChildren(
        ...visible.map((row) => {
          if (cards) {
            const item = kitEl("li", "k-record-card");
            item.append(kitEl("h3", "k-h3", titleOf(row)));
            const list = kitEl("dl");
            for (const field of fields) {
              if (field.id === titleField?.id) continue;
              const pair = kitEl("div");
              pair.append(
                kitEl("dt", "", field.label),
                kitEl("dd", "", kitDisplay(field, row.values[field.id])),
              );
              list.append(pair);
            }
            item.append(list, actionButtons(row));
            return item;
          }
          const tr = kitEl("tr");
          for (const field of fields)
            tr.append(
              kitEl(
                "td",
                field.type === "number" ? "k-num" : "",
                kitDisplay(field, row.values[field.id]),
              ),
            );
          const cell = kitEl("td", "k-row-cell");
          cell.append(actionButtons(row));
          tr.append(cell);
          return tr;
        }),
      );
      if (empty !== null) empty.hidden = store.rows.length > 0;
      if (noMatches !== null) noMatches.hidden = visible.length > 0 || store.rows.length === 0;
    };

    const renderBoard = () => {
      const group = fieldById(app.getAttribute("data-group"));
      const options = group?.options ?? [];
      for (const column of app.querySelectorAll<HTMLElement>("[data-group-index]")) {
        const index = Number(column.getAttribute("data-group-index"));
        const list = column.querySelector("[data-kit-cards]");
        const rows = store.rows.filter((row) => {
          const value = group === undefined ? null : row.values[group.id];
          return (
            (typeof value === "string" ? options.indexOf(value) : -1) === index && matches(row)
          );
        });
        const count = column.querySelector(".k-count");
        if (count !== null) count.textContent = String(rows.length);
        if (index === -1) column.hidden = rows.length === 0;
        list?.replaceChildren(
          ...rows.map((row) => {
            const card = kitEl("li", "k-board-card");
            card.append(kitEl("p", "k-board-title", titleOf(row)));
            const move = kitEl("select", "k-input k-board-move");
            move.setAttribute("aria-label", `${KIT_COPY.moveTo}…`);
            [...options, ""].forEach((option) => {
              const node = kitEl("option", "", option === "" ? KIT_COPY.noGroup : option);
              node.value = option;
              if ((row.values[group?.id ?? ""] ?? "") === option) node.selected = true;
              move.append(node);
            });
            move.addEventListener("change", () => {
              if (group !== undefined)
                void dispatch(store, {
                  type: "update",
                  collectionId: store.collection.id,
                  rowId: row.id,
                  values: { [group.id]: move.value },
                });
            });
            card.append(move, actionButtons(row));
            return card;
          }),
        );
      }
    };

    let monthOffset = 0;
    const renderCalendar = () => {
      const dateField = fieldById(app.getAttribute("data-date"));
      const dated = store.rows
        .filter((row) => typeof row.values[dateField?.id ?? ""] === "string")
        .sort((a, b) =>
          String(a.values[dateField?.id ?? ""]).localeCompare(
            String(b.values[dateField?.id ?? ""]),
          ),
        );
      const monthNode = app.querySelector<HTMLElement>("[data-kit-month]");
      const nav = app.querySelector<HTMLElement>("[data-kit-month-nav]");
      const today = new Date();
      const first = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
      const key = (date: Date) =>
        `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const monthKey = key(first).slice(0, 7);
      const inMonth = app.getAttribute("data-view") === "month";
      if (monthNode !== null && nav !== null && inMonth) {
        monthNode.hidden = false;
        nav.hidden = false;
        const title = app.querySelector("[data-kit-month-title]");
        if (title !== null)
          title.textContent = first.toLocaleDateString(root.lang || undefined, {
            month: "long",
            year: "numeric",
          });
        const cells: HTMLElement[] = [];
        const weekStart = new Date(first);
        weekStart.setDate(1 - ((first.getDay() + 6) % 7));
        for (let index = 0; index < 7; index += 1) {
          const day = new Date(weekStart);
          day.setDate(weekStart.getDate() + index);
          cells.push(
            kitEl(
              "div",
              "k-month-dow",
              day.toLocaleDateString(root.lang || undefined, { weekday: "short" }),
            ),
          );
        }
        for (let index = 0; index < 42; index += 1) {
          const day = new Date(weekStart);
          day.setDate(weekStart.getDate() + index);
          const dayKey = key(day);
          const cell = kitEl(
            "div",
            `k-day${dayKey.slice(0, 7) !== monthKey ? " k-day--out" : ""}${dayKey === key(today) ? " k-day--today" : ""}`,
          );
          cell.append(kitEl("span", "k-day-number", String(day.getDate())));
          for (const row of dated
            .filter((entry) => entry.values[dateField?.id ?? ""] === dayKey)
            .slice(0, 3))
            cell.append(kitEl("span", "k-day-entry", titleOf(row)));
          cells.push(cell);
          if (index === 34 && day.getMonth() !== first.getMonth()) break;
        }
        monthNode.replaceChildren(...cells);
      }
      const listed = inMonth
        ? dated.filter((row) => String(row.values[dateField?.id ?? ""]).startsWith(monthKey))
        : dated;
      rowsNode?.replaceChildren(
        ...listed.map((row) => {
          const item = kitEl("li", "k-agenda-item");
          item.append(
            kitEl(
              "span",
              "k-agenda-date",
              String(row.values[dateField?.id ?? ""] ?? KIT_COPY.noDate),
            ),
            kitEl("span", "", titleOf(row)),
            actionButtons(row),
          );
          return item;
        }),
      );
    };
    app.querySelector("[data-kit-prev]")?.addEventListener("click", () => {
      monthOffset -= 1;
      renderCalendar();
    });
    app.querySelector("[data-kit-next]")?.addEventListener("click", () => {
      monthOffset += 1;
      renderCalendar();
    });

    const renderChecklist = () => {
      const done = fieldById(app.getAttribute("data-done"));
      const count = store.rows.filter((row) => row.values[done?.id ?? ""] === true).length;
      const text = app.querySelector("[data-kit-progress-text]");
      if (text !== null) {
        const strong = kitEl("strong", "", String(count));
        text.replaceChildren(
          strong,
          ` ${KIT_COPY.of} ${String(store.rows.length)} ${KIT_COPY.done}`,
        );
      }
      const bar = app.querySelector("progress");
      if (bar !== null) {
        bar.max = Math.max(store.rows.length, 1);
        bar.value = count;
      }
      rowsNode?.replaceChildren(
        ...store.rows.map((row) => {
          const item = kitEl("li", "k-check-item");
          const box = kitEl("input", "k-check");
          box.type = "checkbox";
          box.id = `${blockId}_r_${row.id}`;
          box.checked = row.values[done?.id ?? ""] === true;
          box.addEventListener("change", () => {
            if (done !== undefined)
              void dispatch(store, {
                type: "update",
                collectionId: store.collection.id,
                rowId: row.id,
                values: { [done.id]: box.checked },
              });
          });
          const label = kitEl("label", "", titleOf(row));
          label.htmlFor = box.id;
          item.append(box, label);
          return item;
        }),
      );
    };

    const renderSummary = () => {
      const template = block?.querySelector<HTMLTemplateElement>("template[data-kit-summary]");
      let items: unknown = [];
      try {
        items = JSON.parse(template?.content.textContent ?? "[]");
      } catch {
        items = [];
      }
      if (!Array.isArray(items)) return;
      const empty: CoreRow = { id: "summary", values: {} };
      app.querySelectorAll("[data-kit-figure]").forEach((figure) => {
        const item: unknown = items[Number(figure.getAttribute("data-kit-figure"))];
        const value = figure.querySelector("[data-kit-value]");
        if (!kitIsObject(item) || typeof item.expression !== "string" || value === null) return;
        const result = evaluateExpression(item.expression, store.rows[0] ?? empty, store.rows);
        value.textContent = result.ok
          ? typeof result.value === "number"
            ? formatNumber(result.value, typeof item.format === "string" ? item.format : "number")
            : kitDisplay(undefined, result.value)
          : "—";
      });
    };

    const renderDirectory = () => {
      if (rowsNode === null) return;
      const category = fieldById(app.getAttribute("data-category"));
      const visible = store.rows.filter(matches);
      rowsNode.replaceChildren(
        ...visible.map((row) => {
          const item = kitEl("li", "k-dir-card");
          const article = kitEl("article");
          if (
            category !== undefined &&
            row.values[category.id] !== null &&
            row.values[category.id] !== undefined
          )
            article.append(kitEl("p", "k-chip", kitDisplay(category, row.values[category.id])));
          article.append(kitEl("h3", "k-h3", titleOf(row)));
          const list = kitEl("dl");
          for (const field of fields) {
            const value = row.values[field.id];
            if (
              field.id === titleField?.id ||
              field.id === category?.id ||
              value === null ||
              value === undefined
            )
              continue;
            const pair = kitEl("div");
            pair.append(kitEl("dt", "", field.label), kitEl("dd", "", kitDisplay(field, value)));
            list.append(pair);
          }
          article.append(list);
          item.append(article);
          return item;
        }),
      );
      if (noMatches !== null) noMatches.hidden = visible.length > 0;
    };

    const renderers: Record<string, () => void> = {
      records: renderRecords,
      board: renderBoard,
      calendar: renderCalendar,
      checklist: renderChecklist,
      summary: renderSummary,
      directory: renderDirectory,
      entry: () => undefined,
    };
    const render = renderers[kind];
    if (render === undefined) {
      record(blockId, kind, false);
      return;
    }
    store.listeners.add(render);
    search?.addEventListener("input", render);
    filter?.addEventListener("change", render);
    render();
    record(blockId, kind, true);
  };

  let aiConfig: Promise<{ gateway: string; key: string } | null> | null = null;
  const loadAiConfig = () => {
    aiConfig ??= fetch(`${pageRootPath}delegate-ai.json`, {
      credentials: "omit",
      cache: "no-store",
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((config: unknown) => {
        if (!kitIsObject(config) || config.v !== 1) return null;
        if (typeof config.gateway !== "string" || !KIT_GATEWAY.test(config.gateway)) return null;
        if (typeof config.key !== "string" || !KIT_KEY.test(config.key)) return null;
        return { gateway: config.gateway, key: config.key };
      })
      .catch(() => null);
    return aiConfig;
  };

  const askAi = async (featureId: string, input: string): Promise<unknown> => {
    const current = await modeReady();
    if (current === "preview" || current === "hosted")
      return new Promise((resolve) => {
        const id = requestId();
        const timer = window.setTimeout(() => {
          waitingAi.delete(id);
          resolve(null);
        }, KIT_AI_WAIT_MS);
        waitingAi.set(id, (response) => {
          window.clearTimeout(timer);
          resolve(response);
        });
        post({ type: "ai.request", requestId: id, featureId, input });
      });
    const config = await loadAiConfig();
    if (config === null) return "not-set-up";
    try {
      const response = await fetch(config.gateway, {
        method: "POST",
        credentials: "omit",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ credential: { via: "key", key: config.key }, featureId, input }),
      });
      return (await response.json()) as unknown;
    } catch {
      return null;
    }
  };

  const showAiOutput = (out: HTMLElement, response: unknown) => {
    out.hidden = false;
    out.removeAttribute("data-tone");
    if (!kitIsObject(response)) {
      out.setAttribute("data-tone", "error");
      out.textContent = KIT_COPY.aiFailed;
      return;
    }
    if (response.ok !== true) {
      const error = kitIsObject(response.error) ? response.error : {};
      out.setAttribute("data-tone", "error");
      out.textContent =
        typeof error.message === "string" ? error.message.slice(0, 300) : KIT_COPY.aiFailed;
      return;
    }
    const output = kitIsObject(response.output) ? response.output : {};
    const parts: Node[] = [];
    if (output.kind === "classify") {
      parts.push(kitEl("strong", "", kitText(output.label)));
      parts.push(doc.createTextNode(` · ${KIT_COPY.aiConfidence}: ${kitText(output.confidence)}`));
    } else if (output.kind === "extract" && kitIsObject(output.fields)) {
      const list = kitEl("dl", "k-review");
      for (const [name, value] of Object.entries(output.fields).slice(0, 8))
        list.append(
          kitEl("dt", "", name),
          kitEl("dd", "", typeof value === "string" ? value : "—"),
        );
      parts.push(list);
    } else parts.push(doc.createTextNode(typeof output.text === "string" ? output.text : ""));
    if (
      output.kind === "answer" &&
      Array.isArray(output.citations) &&
      output.citations.length > 0
    ) {
      const list = kitEl("ul", "k-ai-cite");
      for (const citation of output.citations.slice(0, 6)) {
        if (!kitIsObject(citation)) continue;
        const item = kitEl("li");
        item.append(
          kitEl("strong", "", `${KIT_COPY.aiSources} ${kitText(citation.title)}: `),
          doc.createTextNode(`“${kitText(citation.quote)}”`),
        );
        list.append(item);
      }
      parts.push(list);
    }
    if (kitIsObject(response.servedBy))
      parts.push(
        kitEl(
          "p",
          "k-ai-meta",
          `${KIT_COPY.aiServedBy} ${kitText(response.servedBy.provider)} · ${kitText(response.servedBy.model)}`,
        ),
      );
    out.replaceChildren(...parts);
  };

  const setupAi = (form: HTMLFormElement) => {
    const featureId = form.getAttribute("data-kit-ai") ?? "";
    const blockId = form.closest("[data-block-id]")?.getAttribute("data-block-id") ?? "";
    const input = form.querySelector("textarea");
    const state = form.querySelector("[data-kit-ai-state]");
    const out = form.querySelector<HTMLElement>("[data-kit-ai-out]");
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (
      form.hasAttribute("data-kit-ai-off") ||
      input === null ||
      out === null ||
      !KIT_SLUG.test(featureId)
    )
      return;
    void modeReady().then(async (current) => {
      if (current !== "export") return;
      if ((await loadAiConfig()) === null) {
        if (state !== null) state.textContent = KIT_COPY.aiNotSetUp;
        if (submit !== null) submit.disabled = true;
        input.disabled = true;
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (text === "" || text.length > 2_000) {
        input.focus();
        return;
      }
      if (submit !== null) submit.disabled = true;
      if (state !== null) state.textContent = KIT_COPY.aiWorking;
      void askAi(featureId, text).then((response) => {
        if (submit !== null) submit.disabled = false;
        if (state !== null) state.textContent = "";
        if (response === "not-set-up") {
          if (state !== null) state.textContent = KIT_COPY.aiNotSetUp;
          return;
        }
        showAiOutput(out, response);
      });
    });
    record(blockId, "ai", true);
  };

  setupNav();
  doc.querySelectorAll<HTMLFormElement>("form[data-kit-form]").forEach(setupForm);
  doc.querySelectorAll<HTMLButtonElement>("button[data-kit-copy]").forEach(setupCopy);
  doc.querySelectorAll("[data-kit-table]").forEach(setupTable);
  loadModels();
  doc.querySelectorAll<HTMLElement>("[data-kit-app]").forEach(setupApp);
  doc.querySelectorAll<HTMLFormElement>("form[data-kit-ai]").forEach(setupAi);
  void hydrate();
  if (mode === "pending")
    post({ type: "navigated", path: KIT_PATH.test(pagePath) ? pagePath : "/" });
}
