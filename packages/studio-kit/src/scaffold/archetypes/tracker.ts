import { type Collection } from "@delegate/studio";

import { clip, sentenceCase } from "../words";
import {
  type ArchetypeBuilder,
  type ArchetypeContext,
  page,
  type PlannedBlock,
  wants,
} from "../plan";

interface TrackerTemplate {
  collection: Collection;
  blocks: (ctx: ArchetypeContext) => PlannedBlock[];
}

function habits(): TrackerTemplate {
  return {
    collection: {
      id: "habits",
      name: "Habits",
      sample: true,
      fields: [
        { id: "name", label: "Habit", type: "text", required: true },
        {
          id: "cadence",
          label: "How often",
          type: "select",
          options: ["Daily", "Weekly"],
          required: true,
        },
        { id: "goal", label: "Goal per week", type: "number" },
        { id: "done", label: "Done this week", type: "number" },
        { id: "today", label: "Done today", type: "boolean" },
        { id: "streak", label: "Streak (days)", type: "number" },
        {
          id: "progress",
          label: "Progress (%)",
          type: "number",
          computed: "if(goal > 0, min(round(done / goal * 100), 100), 0)",
        },
      ],
      seed: [
        { name: "Read for 20 minutes", cadence: "Daily", goal: 7, done: 4, today: true, streak: 4 },
        { name: "Walk 8,000 steps", cadence: "Daily", goal: 7, done: 5, today: false, streak: 2 },
        { name: "Call a friend", cadence: "Weekly", goal: 1, done: 0, today: false, streak: 0 },
      ],
    },
    blocks: () => [
      {
        pageId: "home",
        type: "summary",
        variant: "cards",
        slots: {
          collection: "habits",
          items: [
            { label: "Done today", expression: "count(today)" },
            { label: "Average progress", expression: "round(avg(progress))", format: "percent" },
            { label: "Longest streak", expression: "max(streak)" },
          ],
        },
      },
      {
        pageId: "home",
        type: "checklist",
        variant: "list",
        slots: { heading: "Today", collection: "habits", titleField: "name", doneField: "today" },
      },
      {
        pageId: "home",
        type: "records",
        variant: "table",
        slots: {
          heading: "All habits",
          collection: "habits",
          addLabel: "Add a habit",
          emptyText: "No habits yet. Add the first one.",
        },
      },
    ],
  };
}

function tasks(ctx: ArchetypeContext): TrackerTemplate {
  const label = sentenceCase(ctx.noun === "item" ? "task" : ctx.noun);
  return {
    collection: {
      id: "tasks",
      name: `${label}s`.slice(0, 60),
      sample: true,
      fields: [
        { id: "title", label, type: "text", required: true },
        {
          id: "status",
          label: "Status",
          type: "select",
          options: ["To do", "Doing", "Done"],
          required: true,
        },
        { id: "due", label: "Due", type: "date" },
        { id: "owner", label: "Who", type: "text" },
        { id: "notes", label: "Notes", type: "text" },
      ],
      seed: [
        { title: `First ${label.toLowerCase()}`, status: "To do", due: "2026-12-04", owner: "Me" },
        { title: `Second ${label.toLowerCase()}`, status: "Doing", due: "2026-12-08" },
        { title: `A finished ${label.toLowerCase()}`, status: "Done", due: "2026-11-30" },
      ],
    },
    blocks: (context) => [
      {
        pageId: "home",
        type: "summary",
        variant: "row",
        slots: {
          collection: "tasks",
          items: [
            { label: "Open", expression: 'count(status != "Done")' },
            { label: "Done", expression: 'count(status == "Done")' },
            { label: "All", expression: "count()" },
          ],
        },
      },
      {
        pageId: "home",
        type: "board",
        variant: "columns",
        slots: { heading: "Board", collection: "tasks", groupBy: "status", titleField: "title" },
      },
      ...(wants(context, "calendar")
        ? [
            {
              pageId: "home",
              type: "calendar",
              variant: "month",
              slots: {
                heading: "Calendar",
                collection: "tasks",
                dateField: "due",
                titleField: "title",
              },
            },
          ]
        : []),
      {
        pageId: "home",
        type: "records",
        variant: "table",
        slots: {
          heading: "Everything",
          collection: "tasks",
          addLabel: `Add a ${label.toLowerCase()}`.slice(0, 32),
        },
      },
    ],
  };
}

function expenses(): TrackerTemplate {
  return {
    collection: {
      id: "expenses",
      name: "Expenses",
      sample: true,
      fields: [
        { id: "item", label: "What", type: "text", required: true },
        {
          id: "category",
          label: "Category",
          type: "select",
          options: ["Food", "Transport", "Home", "Fun", "Other"],
          required: true,
        },
        { id: "amount", label: "Amount", type: "number", required: true },
        { id: "date", label: "Date", type: "date" },
      ],
      seed: [
        { item: "Groceries", category: "Food", amount: 42.5, date: "2026-11-21" },
        { item: "Train ticket", category: "Transport", amount: 18, date: "2026-11-22" },
        { item: "Cinema", category: "Fun", amount: 12, date: "2026-11-23" },
      ],
    },
    blocks: () => [
      {
        pageId: "home",
        type: "summary",
        variant: "cards",
        slots: {
          collection: "expenses",
          items: [
            { label: "Spent", expression: "sum(amount)", format: "decimal" },
            { label: "Average", expression: "avg(amount)", format: "decimal" },
            { label: "Entries", expression: "count()" },
          ],
        },
      },
      {
        pageId: "home",
        type: "entry-form",
        variant: "card",
        slots: { heading: "Add an expense", collection: "expenses", submitLabel: "Add expense" },
      },
      {
        pageId: "home",
        type: "records",
        variant: "table",
        slots: { heading: "All expenses", collection: "expenses", addLabel: "Add" },
      },
    ],
  };
}

function reading(): TrackerTemplate {
  return {
    collection: {
      id: "books",
      name: "Books",
      sample: true,
      fields: [
        { id: "title", label: "Title", type: "text", required: true },
        { id: "author", label: "Author", type: "text" },
        {
          id: "status",
          label: "Status",
          type: "select",
          options: ["To read", "Reading", "Finished"],
          required: true,
        },
        { id: "rating", label: "Rating (1-5)", type: "number" },
        { id: "finished", label: "Finished on", type: "date" },
      ],
      seed: [
        { title: "A novel to start", status: "Reading" },
        { title: "A book a friend recommended", status: "To read" },
        { title: "A finished book", status: "Finished", rating: 4, finished: "2026-11-10" },
      ],
    },
    blocks: () => [
      {
        pageId: "home",
        type: "summary",
        variant: "row",
        slots: {
          collection: "books",
          items: [
            { label: "Finished", expression: 'count(status == "Finished")' },
            { label: "Reading now", expression: 'count(status == "Reading")' },
            { label: "Average rating", expression: "round(avg(rating), 1)", format: "decimal" },
          ],
        },
      },
      {
        pageId: "home",
        type: "board",
        variant: "columns",
        slots: { heading: "Shelf", collection: "books", groupBy: "status", titleField: "title" },
      },
      {
        pageId: "home",
        type: "records",
        variant: "cards",
        slots: { heading: "All books", collection: "books", addLabel: "Add a book" },
      },
    ],
  };
}

function workouts(): TrackerTemplate {
  return {
    collection: {
      id: "workouts",
      name: "Workouts",
      sample: true,
      fields: [
        { id: "activity", label: "Activity", type: "text", required: true },
        { id: "date", label: "Date", type: "date", required: true },
        { id: "minutes", label: "Minutes", type: "number", required: true },
        { id: "distance", label: "Distance (km)", type: "number" },
      ],
      seed: [
        { activity: "Run", date: "2026-11-20", minutes: 32, distance: 5.2 },
        { activity: "Yoga", date: "2026-11-22", minutes: 45 },
        { activity: "Cycle", date: "2026-11-24", minutes: 60, distance: 21 },
      ],
    },
    blocks: () => [
      {
        pageId: "home",
        type: "summary",
        variant: "cards",
        slots: {
          collection: "workouts",
          items: [
            { label: "Minutes", expression: "sum(minutes)" },
            { label: "Sessions", expression: "count()" },
            { label: "Distance (km)", expression: "sum(distance)", format: "decimal" },
          ],
        },
      },
      {
        pageId: "home",
        type: "calendar",
        variant: "month",
        slots: {
          heading: "This month",
          collection: "workouts",
          dateField: "date",
          titleField: "activity",
        },
      },
      {
        pageId: "home",
        type: "records",
        variant: "table",
        slots: { heading: "All workouts", collection: "workouts", addLabel: "Log a workout" },
      },
    ],
  };
}

function generic(ctx: ArchetypeContext): TrackerTemplate {
  const label = sentenceCase(ctx.noun);
  return {
    collection: {
      id: "items",
      name: `${label}s`.slice(0, 60),
      sample: true,
      fields: [
        { id: "name", label: "Name", type: "text", required: true },
        {
          id: "status",
          label: "Status",
          type: "select",
          options: ["Planned", "In progress", "Done"],
          required: true,
        },
        { id: "date", label: "Date", type: "date" },
        { id: "notes", label: "Notes", type: "text" },
      ],
      seed: [
        { name: `First ${label.toLowerCase()}`, status: "Planned", date: "2026-12-01" },
        { name: `Second ${label.toLowerCase()}`, status: "In progress", date: "2026-12-05" },
        { name: `Third ${label.toLowerCase()}`, status: "Done", date: "2026-11-28" },
      ],
    },
    blocks: (context) => [
      {
        pageId: "home",
        type: "summary",
        variant: "row",
        slots: {
          collection: "items",
          items: [
            { label: "In progress", expression: 'count(status == "In progress")' },
            { label: "Done", expression: 'count(status == "Done")' },
            { label: "All", expression: "count()" },
          ],
        },
      },
      {
        pageId: "home",
        type: wants(context, "board") ? "board" : "records",
        variant: wants(context, "board") ? "columns" : "table",
        slots: wants(context, "board")
          ? { heading: "Board", collection: "items", groupBy: "status", titleField: "name" }
          : {
              heading: `All ${label.toLowerCase()}s`.slice(0, 70),
              collection: "items",
              addLabel: "Add",
            },
      },
      ...(wants(context, "calendar")
        ? [
            {
              pageId: "home",
              type: "calendar",
              variant: "month",
              slots: {
                heading: "Calendar",
                collection: "items",
                dateField: "date",
                titleField: "name",
              },
            },
          ]
        : []),
      ...(wants(context, "board")
        ? [
            {
              pageId: "home",
              type: "records",
              variant: "table",
              slots: {
                heading: `All ${label.toLowerCase()}s`.slice(0, 70),
                collection: "items",
                addLabel: "Add",
              },
            },
          ]
        : []),
    ],
  };
}

function template(ctx: ArchetypeContext): TrackerTemplate {
  const text = ctx.words.text;
  if (/\bhabits?\b/i.test(text)) return habits();
  if (/\b(expenses?|budget|spending|money)\b/i.test(text)) return expenses();
  if (/\b(books?|reading)\b/i.test(text)) return reading();
  if (/\b(workouts?|fitness|exercise|training|running|gym)\b/i.test(text)) return workouts();
  if (/\b(tasks?|to-?dos?|kanban|projects?|chores)\b/i.test(text)) return tasks(ctx);
  return generic(ctx);
}

export const tracker: ArchetypeBuilder = (ctx) => {
  const chosen = template(ctx);
  return {
    pages: [page("home", "/", clip(ctx.words.name, 80))],
    collections: [chosen.collection],
    blocks: [
      {
        pageId: "home",
        type: "page-header",
        variant: "plain",
        slots: {
          title: clip(ctx.words.name, 80),
          intro:
            `Everything is saved in this browser. Add, change and tick off ${chosen.collection.name.toLowerCase()} as you go.`.slice(
              0,
              320,
            ),
        },
      },
      ...chosen.blocks(ctx),
    ],
  };
};
