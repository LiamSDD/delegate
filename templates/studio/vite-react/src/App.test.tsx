import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { App } from "./App";

describe("App", () => {
  it("renders the first screen with a heading and its controls", () => {
    const html = renderToString(<App />);
    expect(html).toContain("<h1");
    expect(html).toContain("<button");
  });
});
