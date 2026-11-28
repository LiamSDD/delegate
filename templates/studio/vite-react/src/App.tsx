import { useState } from "react";

export function App() {
  const [count, setCount] = useState(0);
  return (
    <main className="page">
      <header className="hero">
        <p className="eyebrow">Starter project</p>
        <h1>Your app starts here</h1>
        <p className="lede">
          This is the template's default screen. The files written for your idea replace it.
        </p>
      </header>
      <section className="card" aria-label="Counter">
        <p className="count" aria-live="polite">
          {count}
        </p>
        <div className="actions">
          <button type="button" onClick={() => setCount((value) => value + 1)}>
            Add one
          </button>
          <button type="button" className="secondary" onClick={() => setCount(0)}>
            Reset
          </button>
        </div>
      </section>
    </main>
  );
}
