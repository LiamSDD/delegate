import {
  AI_FEATURE_KINDS,
  ASSISTANT_FEATURE_ID,
  AiFeatureSchema,
  STUDIO_LIMITS,
  type TONES,
  type AiFeature,
  type AiFeatureKind,
} from "@delegate/studio";

export const SUMMARY_LENGTHS = ["sentence", "short", "bullets"] as const;
export const DRAFT_PURPOSES = ["reply", "description", "message", "outline"] as const;
export const INPUT_LIMITS = [300, 500, 1_000, 2_000] as const;

export const KIND_COPY: Record<AiFeatureKind, { title: string; body: string; inputLabel: string }> =
  {
    summarise: {
      title: "Summarise",
      body: "Turns a text a visitor pastes into a short summary.",
      inputLabel: "Text to summarise",
    },
    classify: {
      title: "Classify",
      body: "Puts a visitor's message into one of the labels you choose, and nothing else.",
      inputLabel: "Message to sort",
    },
    draft: {
      title: "Draft",
      body: "Writes a first draft from a visitor's notes, with the purpose and tone you choose.",
      inputLabel: "Notes for the draft",
    },
    extract: {
      title: "Extract",
      body: "Copies named fields out of a visitor's text, and leaves a field empty when the text does not say.",
      inputLabel: "Text to read",
    },
  };

export const LENGTH_COPY: Record<(typeof SUMMARY_LENGTHS)[number], string> = {
  sentence: "One sentence",
  short: "Two or three sentences",
  bullets: "Three to five bullet points",
};

export const PURPOSE_COPY: Record<(typeof DRAFT_PURPOSES)[number], string> = {
  reply: "A reply",
  description: "A description",
  message: "A message",
  outline: "An outline",
};

export interface FeatureDraft {
  kind: AiFeatureKind;
  label: string;
  inputMaxChars: number;
  length: (typeof SUMMARY_LENGTHS)[number];
  labels: string;
  purpose: (typeof DRAFT_PURPOSES)[number];
  tone: (typeof TONES)[number];
  fields: string;
}

export const EMPTY_DRAFT: FeatureDraft = {
  kind: "summarise",
  label: "",
  inputMaxChars: 1_000,
  length: "short",
  labels: "",
  purpose: "reply",
  tone: "warm",
  fields: "",
};

export function featureIdFor(label: string, taken: readonly string[]): string {
  const base =
    label
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+/, "")
      .replace(/-+$/, "")
      .slice(0, 28)
      .replace(/-+$/, "") || "feature";
  const reserved = new Set([...taken, ASSISTANT_FEATURE_ID]);
  if (!reserved.has(base)) return base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const candidate = `${base}-${String(suffix)}`;
    if (!reserved.has(candidate)) return candidate;
  }
  return `${base.slice(0, 24)}-${String(Date.now() % 10_000)}`;
}

export function fieldNameFor(text: string): string {
  const words = text
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const joined = words
    .map((word, index) =>
      index === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join("")
    .replace(/^[^a-z]+/, "");
  return joined.slice(0, 40);
}

export function listItems(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter((item) => item !== ""),
    ),
  ];
}

export type DraftResult = { ok: true; feature: AiFeature } | { ok: false; issues: string[] };

export function draftToFeature(draft: FeatureDraft, existing: readonly AiFeature[]): DraftResult {
  const issues: string[] = [];
  const label = draft.label.trim();
  if (label === "") issues.push("Give the feature a name visitors will see.");
  if (existing.length >= STUDIO_LIMITS.aiFeatures)
    issues.push(`A project can declare ${String(STUDIO_LIMITS.aiFeatures)} AI features.`);
  const base = {
    id: featureIdFor(
      label,
      existing.map((feature) => feature.id),
    ),
    label: label.slice(0, 60),
    inputMaxChars: draft.inputMaxChars,
  };
  let candidate: unknown;
  switch (draft.kind) {
    case "summarise":
      candidate = { ...base, kind: "summarise", length: draft.length };
      break;
    case "classify": {
      const labels = listItems(draft.labels);
      if (labels.length < 2 || labels.length > 8) issues.push("Classify needs 2 to 8 labels.");
      if (labels.some((item) => item.length > 40))
        issues.push("Each label is at most 40 characters.");
      candidate = { ...base, kind: "classify", labels };
      break;
    }
    case "draft":
      candidate = { ...base, kind: "draft", purpose: draft.purpose, tone: draft.tone };
      break;
    case "extract": {
      const fields = [
        ...new Set(
          listItems(draft.fields)
            .map(fieldNameFor)
            .filter((name) => name !== ""),
        ),
      ];
      if (fields.length < 1 || fields.length > 8) issues.push("Extract needs 1 to 8 field names.");
      candidate = { ...base, kind: "extract", fields };
      break;
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  const parsed = AiFeatureSchema.safeParse(candidate);
  return parsed.success
    ? { ok: true, feature: parsed.data }
    : { ok: false, issues: ["This feature does not fit the allowed settings."] };
}

export function describeFeature(feature: AiFeature): string {
  switch (feature.kind) {
    case "summarise":
      return `${LENGTH_COPY[feature.length]}, from up to ${feature.inputMaxChars.toLocaleString("en")} characters`;
    case "classify":
      return `One of: ${feature.labels.join(", ")}`;
    case "draft":
      return `${PURPOSE_COPY[feature.purpose]}, ${feature.tone} tone`;
    case "extract":
      return `Fields: ${feature.fields.join(", ")}`;
  }
}

export const FEATURE_KINDS = AI_FEATURE_KINDS;
