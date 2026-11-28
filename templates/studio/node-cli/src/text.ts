export function greet(name: string, shout: boolean): string {
  const line = `Hello, ${name.trim() === "" ? "world" : name.trim()}!`;
  return shout ? line.toUpperCase() : line;
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => word !== "").length;
}
