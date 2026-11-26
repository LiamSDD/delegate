import { ALL, block, slot } from "./define";

export const FIELD_KINDS = [
  "text",
  "email",
  "tel",
  "number",
  "date",
  "time",
  "longtext",
  "select",
  "checkbox",
];

const fieldItem = () => [
  slot.text("label", "Label", 60),
  slot.choice("type", "Kind of answer", FIELD_KINDS),
  slot.boolean("required", "Required", { by: "model" }),
  slot.text("options", "Choices, separated by commas", 240, { required: false }),
  slot.text("help", "Help text", 140, { required: false }),
];

export const contactForm = block({
  type: "contact-form",
  family: "form",
  title: "Contact form",
  description:
    "A short form. In a preview it sends nothing; an exported site hands the message to the visitor's e-mail app.",
  variants: ["stacked", "split"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list("fields", "Fields", [1, 8], fieldItem()),
    slot.text("submitLabel", "Button label", 32, { fallback: "Send message" }),
    slot.link("recipient", "Send to e-mail address", { required: false }),
  ],
  satisfies: ["contact"],
  archetypes: ALL,
  interactive: true,
  mayBeSample: false,
  maxPerPage: 1,
});

export const bookingForm = block({
  type: "booking-form",
  family: "form",
  title: "Booking request",
  description:
    "Visitors choose a service, a day and a time and send a request. Nothing is booked automatically.",
  variants: ["stacked", "split"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list("services", "Services to choose from", [0, 8], [slot.text("name", "Service", 60)], {
      required: false,
    }),
    slot.boolean("askTime", "Ask for a time of day", { fallback: true }),
    slot.list("extra", "Extra questions", [0, 4], fieldItem(), { required: false }),
    slot.text("submitLabel", "Button label", 32, { fallback: "Request a booking" }),
    slot.longtext("note", "What happens next", 240, { required: false }),
    slot.link("recipient", "Send to e-mail address", { required: false }),
  ],
  satisfies: ["booking", "contact"],
  archetypes: ["landing", "business", "portfolio", "directory", "intake"],
  interactive: true,
  mayBeSample: false,
  maxPerPage: 1,
});

export const signup = block({
  type: "signup",
  family: "form",
  title: "Sign-up",
  description: "Join a list or a waitlist with an e-mail address.",
  variants: ["inline", "card"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("body", "Sentence", 240, { required: false }),
    slot.text("buttonLabel", "Button label", 32, { fallback: "Join the list" }),
    slot.text("note", "Small print", 160, { required: false }),
    slot.link("recipient", "Send to e-mail address", { required: false }),
  ],
  satisfies: ["signup"],
  archetypes: ALL,
  interactive: true,
  mayBeSample: false,
  maxPerPage: 1,
});

export const intakeForm = block({
  type: "intake-form",
  family: "form",
  title: "Multi-step form",
  description:
    "An application or questionnaire in sections, one section at a time, with a review before sending.",
  variants: ["steps", "single"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 300, { required: false }),
    slot.list(
      "questions",
      "Questions",
      [1, 16],
      [...fieldItem(), slot.text("section", "Section", 40, { required: false })],
    ),
    slot.text("submitLabel", "Button label", 32, { fallback: "Send" }),
    slot.link("recipient", "Send to e-mail address", { required: false }),
  ],
  satisfies: ["signup", "contact"],
  archetypes: ALL,
  interactive: true,
  mayBeSample: false,
  maxPerPage: 1,
});

export const FORM_BLOCKS = [contactForm, bookingForm, signup, intakeForm];
