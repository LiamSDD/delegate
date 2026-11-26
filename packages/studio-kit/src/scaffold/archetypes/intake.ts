import { clip } from "../words";
import { type ArchetypeBuilder, page } from "../plan";

export const intake: ArchetypeBuilder = (ctx) => ({
  pages: [page("home", "/", "Apply")],
  blocks: [
    {
      pageId: "home",
      type: "page-header",
      variant: "band",
      slots: {
        title: clip(ctx.words.name, 80),
        intro: clip(`${ctx.words.subject}. It takes a few minutes, one section at a time.`, 320),
      },
    },
    {
      pageId: "home",
      type: "steps",
      variant: "numbered",
      slots: {
        heading: "What happens next",
        items: [
          {
            title: "Fill in the form",
            body: "Answer the questions in each section. You can go back at any point.",
          },
          { title: "Check and send", body: "Read your answers once more, then send them." },
          { title: "Hear back", body: "You get a reply by e-mail with the next step." },
        ],
      },
    },
    { pageId: "home", type: "intake-form", id: "apply", variant: "steps" },
    { pageId: "home", type: "faq", variant: "accordion" },
  ],
});
