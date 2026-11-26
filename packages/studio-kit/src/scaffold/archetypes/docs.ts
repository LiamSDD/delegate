import { clip } from "../words";
import { type ArchetypeBuilder, page, type PlannedBlock, type PlannedPage } from "../plan";

export const docs: ArchetypeBuilder = (ctx) => {
  const api = /\b(api|endpoints?|rest|sdk|developers?|http|graphql|webhooks?)\b/i.test(
    ctx.words.text,
  );
  const subject = clip(ctx.words.subject, 200);
  const pages: PlannedPage[] = [
    page("home", "/", "Overview"),
    page("quickstart", "/quickstart", "Quickstart"),
  ];
  const blocks: PlannedBlock[] = [
    {
      pageId: "home",
      type: "page-header",
      slots: {
        eyebrow: "Documentation",
        title: clip(ctx.words.name, 80),
        intro: clip(`${subject}.`, 320),
      },
    },
    {
      pageId: "home",
      type: "doc-section",
      id: "overview",
      slots: {
        heading: "What it is",
        body: clip(
          `${subject}.\n\nThese pages explain how to get started, how the main parts work and where to find the details.`,
          2_000,
        ),
        points: [
          { text: "Start with the quickstart to get something working." },
          {
            text: api
              ? "Look up each endpoint in the API reference."
              : "Read the guides for each part in turn.",
          },
          { text: "Check the questions page when something is unclear." },
        ],
      },
    },
    {
      pageId: "home",
      type: "callout",
      variant: "tip",
      slots: { title: "New here?", body: "Start with the quickstart. It takes a few minutes." },
    },
    {
      pageId: "quickstart",
      type: "page-header",
      slots: { title: "Quickstart", intro: "Everything you need for a first working result." },
    },
    {
      pageId: "quickstart",
      type: "steps",
      variant: "timeline",
      slots: {
        heading: "Get started",
        items: api
          ? [
              {
                title: "Get access",
                body: "Sign up for access and create a key for your account.",
              },
              {
                title: "Make a first request",
                body: "Call the status endpoint to check that everything is connected.",
              },
              {
                title: "Build on it",
                body: "Use the API reference to add the calls your project needs.",
              },
            ]
          : [
              { title: "Set up", body: "Get what you need ready before you begin." },
              { title: "Try it", body: "Follow one short example from start to finish." },
              { title: "Go further", body: "Read the guides for the parts you use most." },
            ],
      },
    },
    {
      pageId: "quickstart",
      type: "code-sample",
      variant: api ? "terminal" : "block",
      sample: true,
    },
  ];
  if (api) {
    pages.push(page("reference", "/reference", "API reference"));
    blocks.push(
      {
        pageId: "reference",
        type: "page-header",
        slots: {
          title: "API reference",
          intro: "Each endpoint with its parameters and an example response.",
        },
      },
      {
        pageId: "reference",
        type: "callout",
        variant: "warning",
        slots: {
          title: "Example endpoints",
          body: "The endpoints on this page are examples. Replace them with your own before you publish.",
        },
      },
      { pageId: "reference", type: "endpoint", id: "status", sample: true },
      {
        pageId: "reference",
        type: "endpoint",
        id: "items",
        sample: true,
        slots: {
          method: "get",
          path: "/v1/items",
          summary:
            "An example endpoint that lists items, newest first. Replace it with one of your own.",
          params: [
            {
              name: "limit",
              type: "integer",
              required: false,
              description: "How many items to return, at most 100.",
            },
            {
              name: "cursor",
              type: "string",
              required: false,
              description: "Where to continue from, taken from the previous response.",
            },
          ],
          response: '{\n  "items": [],\n  "next": null\n}',
        },
      },
    );
  } else {
    pages.push(page("guides", "/guides", "Guides"));
    blocks.push(
      {
        pageId: "guides",
        type: "page-header",
        slots: { title: "Guides", intro: "How each part works, one topic at a time." },
      },
      {
        pageId: "guides",
        type: "doc-section",
        id: "basics",
        variant: "numbered",
        slots: {
          heading: "The basics",
          body: "Explain the main idea here, in the words your readers use.",
        },
      },
      {
        pageId: "guides",
        type: "doc-section",
        id: "details",
        variant: "numbered",
        slots: {
          heading: "The details",
          body: "Cover the settings, options and edge cases readers ask about.",
        },
      },
    );
  }
  pages.push(page("faq", "/faq", "Questions"));
  blocks.push(
    { pageId: "faq", type: "page-header", slots: { title: "Questions" } },
    { pageId: "faq", type: "faq", variant: "accordion" },
  );
  return { pages, blocks };
};
