export interface Note {
  id: number;
  text: string;
  createdAt: string;
}

export function createNoteStore(now: () => Date = () => new Date()) {
  const notes: Note[] = [];
  let next = 1;
  return {
    list(): readonly Note[] {
      return notes;
    },
    get(id: number): Note | undefined {
      return notes.find((note) => note.id === id);
    },
    add(text: string): Note {
      const note = { id: next, text, createdAt: now().toISOString() };
      next += 1;
      notes.push(note);
      return note;
    },
    remove(id: number): boolean {
      const index = notes.findIndex((note) => note.id === id);
      if (index === -1) return false;
      notes.splice(index, 1);
      return true;
    },
  };
}

export type NoteStore = ReturnType<typeof createNoteStore>;
