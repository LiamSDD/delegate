import {
  type Collection,
  type ProductBrief,
  type ProjectSpec,
  type RequirementKind,
  type SlotItem,
  type Slots,
} from "@delegate/studio";

import {
  clip,
  emailFromWords,
  offeringsFromWords,
  phoneFromWords,
  placeFromWords,
  pricesFromWords,
  sentenceCase,
  subjectOf,
  type PricedItem,
} from "./words";

export interface BriefWords {
  text: string;
  name: string;
  subject: string;
  place: string | null;
  email: string | null;
  phone: string | null;
  prices: PricedItem[];
  offerings: string[];
  kinds: RequirementKind[];
}

export interface DefaultContext {
  spec: ProjectSpec;
  brief: ProductBrief;
  words: BriefWords;
}

export function wordsFromBrief(brief: ProductBrief, text = brief.purpose): BriefWords {
  return {
    text,
    name: brief.name,
    subject: sentenceCase(subjectOf(text)),
    place: placeFromWords(text),
    email: emailFromWords(text),
    phone: phoneFromWords(text),
    prices: pricesFromWords(text),
    offerings: offeringsFromWords(text),
    kinds: brief.requirements.map((requirement) => requirement.kind),
  };
}

interface FeatureCopy {
  title: string;
  body: string;
  icon: string;
}

export const KIND_FEATURES: Partial<Record<RequirementKind, FeatureCopy>> = {
  booking: {
    title: "Request a booking",
    body: "Choose a service, a day and a time and send the request from this page.",
    icon: "calendar",
  },
  contact: {
    title: "Get in touch",
    body: "Send a message with the form on this page.",
    icon: "mail",
  },
  pricing: {
    title: "Prices up front",
    body: "See what each option costs before you ask.",
    icon: "tag",
  },
  services: {
    title: "What is on offer",
    body: "Every service, described in a sentence or two.",
    icon: "list",
  },
  faq: {
    title: "Answers first",
    body: "The questions people ask most, answered on the page.",
    icon: "info",
  },
  about: {
    title: "Who is behind it",
    body: "A short introduction, in plain words.",
    icon: "users",
  },
  testimonials: {
    title: "In their words",
    body: "What customers say, kept as they said it.",
    icon: "star",
  },
  team: { title: "The people", body: "Meet the people you will deal with.", icon: "users" },
  articles: { title: "Notes and news", body: "Short posts with updates and ideas.", icon: "book" },
  signup: {
    title: "Hear what is next",
    body: "Leave an e-mail address to get the news first.",
    icon: "bell",
  },
  gallery: {
    title: "Recent work",
    body: "A selection of projects with what was done.",
    icon: "layers",
  },
  docs: {
    title: "Clear documentation",
    body: "Start quickly and look things up later.",
    icon: "book",
  },
  assistant: {
    title: "Ask a question",
    body: "An assistant answers from what this site says.",
    icon: "chat",
  },
  "ai-feature": {
    title: "Built-in AI",
    body: "One focused AI feature, through a shared free gateway.",
    icon: "bolt",
  },
  tracker: {
    title: "Keep track",
    body: "Add, change and tick off entries in the browser.",
    icon: "check",
  },
  calendar: {
    title: "On the calendar",
    body: "See what happens when, by month.",
    icon: "calendar",
  },
};

export function featureItems(ctx: DefaultContext, extra: readonly FeatureCopy[] = []): SlotItem[] {
  const items: FeatureCopy[] = [];
  for (const offering of ctx.words.offerings.slice(0, 4))
    items.push({
      title: clip(offering, 60),
      body: `Ask about ${clip(offering.toLowerCase(), 80)} with the form on this site.`,
      icon: "check",
    });
  if (items.length < 2)
    for (const kind of ctx.words.kinds) {
      const copy = KIND_FEATURES[kind];
      if (copy !== undefined && !items.some((item) => item.title === copy.title)) items.push(copy);
    }
  if (ctx.words.place !== null && items.length < 6)
    items.push({
      title: `Based in ${ctx.words.place}`,
      body: `${clip(ctx.words.name, 60)} is local to ${ctx.words.place}.`,
      icon: "pin",
    });
  for (const copy of extra)
    if (items.length < 6 && !items.some((item) => item.title === copy.title)) items.push(copy);
  const fillers: FeatureCopy[] = [
    {
      title: "Everything on one page",
      body: "Read, compare and get in touch without hunting through menus.",
      icon: "layers",
    },
    {
      title: "Plain answers",
      body: "What it is, what it costs and how to start, without the jargon.",
      icon: "info",
    },
    {
      title: "Works on any phone",
      body: "The page is quick to load and easy to read on a small screen.",
      icon: "phone",
    },
  ];
  for (const copy of fillers) if (items.length < 3) items.push(copy);
  return items.slice(0, 6).map((item) => ({ title: item.title, body: item.body, icon: item.icon }));
}

export function faqItems(ctx: DefaultContext): SlotItem[] {
  const items: SlotItem[] = [];
  const kinds = ctx.words.kinds;
  const name = clip(ctx.words.name, 60);
  if (kinds.includes("booking"))
    items.push({
      question: "How do I book?",
      answer:
        "Use the booking form: choose a service, a day and a time, and send it. Nothing is booked until you get a reply to confirm.",
    });
  if (ctx.words.place !== null)
    items.push({
      question: "Which areas do you cover?",
      answer: `${name} is based in ${ctx.words.place}. Ask about nearby areas with the form on this site.`,
    });
  if (kinds.includes("pricing") || ctx.words.prices.length > 0)
    items.push({
      question: "How much does it cost?",
      answer: "Prices are listed on this site. Ask if you need something that is not listed.",
    });
  items.push({
    question: "How do I get in touch?",
    answer:
      ctx.words.email === null
        ? "Use the form on this site and you will get a reply by e-mail."
        : `Use the form on this site, or write to ${ctx.words.email.slice(7)}.`,
  });
  if (items.length < 3)
    items.push({ question: `What is ${name}?`, answer: clip(`${ctx.words.subject}.`, 400) });
  return items.slice(0, 6);
}

function heroInvitation(words: BriefWords): string {
  if (words.kinds.includes("booking"))
    return " Choose a day and send a booking request in a minute.";
  if (words.kinds.includes("signup")) return " Leave your e-mail address to hear what comes next.";
  if (words.kinds.includes("contact")) return " Send a message from this page.";
  return "";
}

export function contactTarget(spec: ProjectSpec): string | null {
  const order = [
    "booking-form",
    "contact-form",
    "intake-form",
    "signup",
    "entry-form",
    "contact-details",
  ];
  for (const type of order)
    for (const page of spec.pages) {
      const block = page.blocks.find((candidate) => candidate.type === type);
      if (block !== undefined) return `page:${page.id}#${block.id}`;
    }
  const contact = spec.pages.find((page) => /contact/i.test(page.id));
  return contact === undefined ? null : `page:${contact.id}`;
}

function firstCollection(
  spec: ProjectSpec,
  need?: (collection: Collection) => boolean,
): Collection | undefined {
  return spec.collections.find((collection) => need === undefined || need(collection));
}

function fieldOfType(collection: Collection, type: string) {
  return collection.fields.find((field) => field.type === type && field.computed === undefined);
}

function contactFields(): SlotItem[] {
  return [
    { label: "Your name", type: "text", required: true },
    { label: "E-mail", type: "email", required: true },
    { label: "Message", type: "longtext", required: true },
  ];
}

export function defaultSlots(type: string, ctx: DefaultContext): Slots | null {
  const { spec, words } = ctx;
  const name = clip(words.name, 80);
  const purpose = clip(words.subject === "" ? ctx.brief.purpose : `${words.subject}.`, 240);
  const target = contactTarget(spec);
  const firstPage = spec.pages[0];
  const recipient = words.email === null ? {} : { recipient: words.email };
  switch (type) {
    case "section-nav": {
      const page = spec.pages[0];
      const anchors = (page?.blocks ?? [])
        .filter((block) => typeof block.slots.heading === "string")
        .slice(0, 6);
      if (anchors.length >= 2)
        return {
          heading: "On this page",
          items: anchors.map((block) => ({
            label: clip(typeof block.slots.heading === "string" ? block.slots.heading : "", 40),
            target: `#${block.id}`,
          })),
        };
      if (spec.pages.length >= 2)
        return {
          heading: "Pages",
          items: spec.pages.slice(0, 8).map((candidate) => ({
            label: clip(candidate.title, 40),
            target: `page:${candidate.id}`,
          })),
        };
      return null;
    }
    case "hero":
      return {
        ...(words.place === null ? {} : { eyebrow: clip(words.place, 48) }),
        headline: clip(name, 90),
        subline: clip(`${purpose}${heroInvitation(words)}`, 260),
        ...(target === null
          ? {}
          : {
              ctaLabel: words.kinds.includes("booking") ? "Request a booking" : "Get in touch",
              ctaHref: target,
            }),
        motif: "rings",
      };
    case "page-header":
      return { title: clip(name, 80), intro: clip(purpose, 320) };
    case "announcement":
      return { text: clip(purpose, 140) };
    case "features":
      return { heading: "What you can do here", items: featureItems(ctx) };
    case "text":
      return {
        heading: `About ${clip(name, 80)}`,
        body: clip(
          `${words.subject}.${ctx.brief.audience === "" ? "" : `\n\nFor ${ctx.brief.audience}.`}`,
          1_800,
        ),
      };
    case "steps":
      return {
        heading: "How it works",
        items: words.kinds.includes("booking")
          ? [
              { title: "Choose", body: "Pick the service you want and a day that suits you." },
              { title: "Send a request", body: "Fill in the short form. It takes about a minute." },
              { title: "Get a reply", body: "You get an answer by e-mail to confirm the details." },
            ]
          : [
              { title: "Read", body: "Find out what is on offer and how it works." },
              { title: "Ask", body: "Send a question or a request from this site." },
              { title: "Start", body: "Agree the details and get going." },
            ],
      };
    case "faq":
      return { heading: "Questions", items: faqItems(ctx) };
    case "cta-band": {
      const href = target ?? (firstPage === undefined ? null : `page:${firstPage.id}`);
      if (href === null) return null;
      return {
        heading: "Ready when you are",
        body: clip(purpose, 240),
        ctaLabel: "Get in touch",
        ctaHref: href,
      };
    }
    case "split":
      return {
        heading: clip(name, 90),
        body: clip(purpose, 700),
        points: featureItems(ctx)
          .slice(0, 3)
          .map((item) => ({ text: clip(String(item.title), 120) })),
        motif: "grid",
      };
    case "projects":
      return {
        heading: "Selected work",
        items: [
          {
            title: "A recent project",
            summary: "What the brief was, what you did and what changed because of it.",
            meta: "Role and year",
          },
          {
            title: "Another project",
            summary:
              "A second piece of work, told the same way: the problem, the work, the result.",
            meta: "Role and year",
          },
          {
            title: "A personal project",
            summary: "Something you made for yourself, and what you learned.",
            meta: "Year",
          },
        ],
      };
    case "team":
      return {
        heading: "The team",
        members: [
          { name: "Team member", role: "Role", bio: "A sentence about what they do." },
          { name: "Team member", role: "Role", bio: "A sentence about what they do." },
        ],
      };
    case "contact-details":
      return {
        heading: "Contact",
        ...(words.email === null ? {} : { email: words.email }),
        ...(words.phone === null ? {} : { phone: words.phone }),
        ...(words.place === null ? {} : { area: words.place }),
        intro:
          words.email === null && words.phone === null
            ? "Use the form to get in touch."
            : "Write or call, whichever suits you.",
      };
    case "timeline":
      return {
        heading: "Experience",
        items: [
          { period: "Now", title: "Current role", org: "Organisation", body: "What you do there." },
          {
            period: "Before",
            title: "Previous role",
            org: "Organisation",
            body: "What you did there.",
          },
        ],
      };
    case "articles":
      return {
        heading: "Notes",
        items: [
          { title: "A first post", summary: "A short summary of what the post says." },
          { title: "A second post", summary: "A short summary of what the post says." },
        ],
      };
    case "testimonials":
      return {
        heading: "What people say",
        items: [
          {
            quote: "Add a short quote from someone you have worked with, in their own words.",
            name: "Their name",
            detail: "Where they are from",
          },
          { quote: "A second quote. Only use words a real customer said.", name: "Their name" },
        ],
      };
    case "logos":
      return {
        heading: "Worked with",
        names: [
          { name: "First client" },
          { name: "Second client" },
          { name: "Third client" },
          { name: "Fourth client" },
        ],
      };
    case "stats":
      return {
        items: [
          { value: "—", label: "Example: years doing this" },
          { value: "—", label: "Example: people helped" },
          { value: "—", label: "Example: reply time" },
        ],
      };
    case "pricing":
      return {
        heading: "Prices",
        tiers: [
          {
            name: "Standard",
            price: "On request",
            description: "The usual option.",
            features: "What is included\nHow long it takes",
          },
          {
            name: "Extended",
            price: "On request",
            description: "For more involved jobs.",
            features: "Everything in Standard\nWhat else is included",
            highlight: true,
          },
        ],
        ...(target === null ? {} : { ctaLabel: "Ask about prices", ctaHref: target }),
      };
    case "price-list": {
      const items =
        words.prices.length > 0
          ? words.prices.map((item) => ({ name: item.name, price: item.price }))
          : (words.offerings.length > 0 ? words.offerings : ["Standard", "Extended"])
              .slice(0, 6)
              .map((offering) => ({ name: clip(offering, 60), price: "On request" }));
      return { heading: "Prices", items };
    }
    case "contact-form":
      return {
        heading: "Send a message",
        fields: contactFields(),
        submitLabel: "Send message",
        ...recipient,
      };
    case "booking-form":
      return {
        heading: "Request a booking",
        intro: `Choose what you need and when. ${clip(name, 60)} replies by e-mail to confirm.`,
        ...(words.offerings.length > 0 || words.prices.length > 0
          ? {
              services: [...words.offerings, ...words.prices.map((item) => item.name)]
                .slice(0, 8)
                .map((service) => ({ name: clip(service, 60) })),
            }
          : {}),
        askTime: true,
        submitLabel: "Request a booking",
        note: "Nothing is booked until you get a reply.",
        ...recipient,
      };
    case "signup":
      return {
        heading: "Hear what is next",
        body: `News about ${clip(name, 60)}, now and then.`,
        buttonLabel: "Join the list",
        ...recipient,
      };
    case "intake-form":
      return {
        heading: "Tell us about it",
        intro:
          "A few questions, one section at a time. You can check your answers before you send them.",
        questions: [
          { label: "Your name", type: "text", required: true, section: "About you" },
          { label: "E-mail", type: "email", required: true, section: "About you" },
          { label: "What do you need?", type: "longtext", required: true, section: "Your request" },
          {
            label: "When do you need it by?",
            type: "date",
            required: false,
            section: "Your request",
          },
          { label: "Anything else?", type: "longtext", required: false, section: "Anything else" },
        ],
        submitLabel: "Send",
        ...recipient,
      };
    case "chart":
    case "data-table":
    case "kpis": {
      const dataset = spec.datasets[0];
      if (dataset === undefined) return null;
      const numberColumn = dataset.columns.find((column) => column.type === "number");
      const groupColumn =
        dataset.columns.find((column) => column.type === "text") ??
        dataset.columns.find((column) => column.type === "date") ??
        dataset.columns[0];
      if (type === "data-table")
        return { heading: dataset.name, dataset: dataset.id, rowLimit: 25 };
      if (type === "kpis") {
        if (numberColumn === undefined)
          return {
            dataset: dataset.id,
            items: [{ label: "Rows", field: dataset.columns[0]?.id ?? "", aggregate: "count" }],
          };
        return {
          dataset: dataset.id,
          items: dataset.columns
            .filter((column) => column.type === "number")
            .slice(0, 4)
            .map((column) => ({ field: column.id, aggregate: "sum" })),
        };
      }
      if (groupColumn === undefined) return null;
      return {
        heading: dataset.name,
        dataset: dataset.id,
        x: groupColumn.id,
        ...(numberColumn === undefined
          ? { aggregate: "count" }
          : { y: numberColumn.id, aggregate: "sum" }),
      };
    }
    case "records":
    case "entry-form": {
      const collection = firstCollection(spec);
      if (collection === undefined) return null;
      return type === "records"
        ? { heading: collection.name, collection: collection.id }
        : {
            heading: `Add to ${collection.name.toLowerCase()}`,
            collection: collection.id,
            submitLabel: "Save",
          };
    }
    case "board": {
      const collection = firstCollection(
        spec,
        (candidate) => fieldOfType(candidate, "select") !== undefined,
      );
      const group = collection === undefined ? undefined : fieldOfType(collection, "select");
      const title = collection === undefined ? undefined : fieldOfType(collection, "text");
      if (collection === undefined || group === undefined || title === undefined) return null;
      return {
        heading: collection.name,
        collection: collection.id,
        groupBy: group.id,
        titleField: title.id,
      };
    }
    case "calendar": {
      const collection = firstCollection(
        spec,
        (candidate) => fieldOfType(candidate, "date") !== undefined,
      );
      const date = collection === undefined ? undefined : fieldOfType(collection, "date");
      const title = collection === undefined ? undefined : fieldOfType(collection, "text");
      if (collection === undefined || date === undefined || title === undefined) return null;
      return {
        heading: "Calendar",
        collection: collection.id,
        dateField: date.id,
        titleField: title.id,
      };
    }
    case "checklist": {
      const collection = firstCollection(
        spec,
        (candidate) => fieldOfType(candidate, "boolean") !== undefined,
      );
      const done = collection === undefined ? undefined : fieldOfType(collection, "boolean");
      const title = collection === undefined ? undefined : fieldOfType(collection, "text");
      if (collection === undefined || done === undefined || title === undefined) return null;
      return {
        heading: "Checklist",
        collection: collection.id,
        titleField: title.id,
        doneField: done.id,
      };
    }
    case "summary": {
      const collection = firstCollection(spec);
      if (collection === undefined) return null;
      const number = fieldOfType(collection, "number");
      return {
        collection: collection.id,
        items: [
          { label: "Entries", expression: "count()" },
          ...(number === undefined
            ? []
            : [{ label: `Total ${number.label.toLowerCase()}`, expression: `sum(${number.id})` }]),
        ],
      };
    }
    case "directory-list": {
      const collection = firstCollection(
        spec,
        (candidate) => fieldOfType(candidate, "text") !== undefined,
      );
      const title = collection === undefined ? undefined : fieldOfType(collection, "text");
      if (collection === undefined || title === undefined) return null;
      const category = fieldOfType(collection, "select");
      return {
        heading: collection.name,
        collection: collection.id,
        titleField: title.id,
        ...(category === undefined ? {} : { categoryField: category.id }),
      };
    }
    case "doc-section":
      return {
        heading: "Overview",
        body: clip(
          `${words.subject}.\n\nThis page explains what it is, how to start and where to look things up.`,
          2_000,
        ),
      };
    case "code-sample":
      return {
        heading: "Example",
        language: "shell",
        code: "# An example request. Replace it with your own.\ncurl https://api.example.com/v1/status",
      };
    case "endpoint":
      return {
        method: "get",
        path: "/v1/status",
        summary:
          "An example endpoint that reports whether the service is up. Replace it with one of your own.",
        params: [],
        response: '{\n  "ok": true\n}',
      };
    case "callout":
      return { title: "Note", body: clip(purpose, 480) };
    case "ai-tool": {
      const feature = spec.aiFeatures[0];
      if (feature === undefined) return null;
      return {
        heading: feature.label,
        feature: feature.id,
        inputLabel: "Your text",
        buttonLabel: "Run",
      };
    }
    case "assistant":
      return {
        heading: "Ask about this site",
        intro: "Answers come from what this site says, with the page each answer is from.",
      };
    case "footer":
      return { smallprint: clip(name, 160) };
    default:
      return null;
  }
}
