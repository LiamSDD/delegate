import { COUNT_KEY, label, readCount } from "./counter";

async function render(root: HTMLElement): Promise<void> {
  const heading = document.createElement("h1");
  heading.textContent = "Studio extension";
  const status = document.createElement("p");
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Count a click";
  let count = readCount(await chrome.storage.local.get(COUNT_KEY));
  status.textContent = label(count);
  button.addEventListener("click", () => {
    count += 1;
    status.textContent = label(count);
    void chrome.storage.local.set({ [COUNT_KEY]: count });
  });
  root.replaceChildren(heading, status, button);
}

const root = document.getElementById("app");
if (root !== null) void render(root);
