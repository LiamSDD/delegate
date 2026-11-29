import { cookies } from "next/headers";

import { type ExampleTarget, MissionInput } from "@/components/mission-input";
import { isByokEnabled } from "@/flags";
import { AUTO_APPROVE_COOKIE } from "@/lib/runs/preferences";

const EXAMPLES: readonly ExampleTarget[] = [
  { label: "stripe.com", value: "https://stripe.com" },
  { label: "github.com/sindresorhus/ky", value: "https://github.com/sindresorhus/ky" },
  {
    label: "Find where our docs contradict our pricing",
    value: "Map where our public docs contradict the pricing page",
  },
];

export async function GoalHome() {
  const autoApprove = (await cookies()).get(AUTO_APPROVE_COOKIE)?.value === "1";
  return (
    <div className="page flex flex-1 flex-col justify-center py-[clamp(2rem,1rem+4vw,4rem)]">
      <section
        aria-labelledby="hero-title"
        className="@container relative z-10 mx-auto flex w-full max-w-3xl flex-col gap-[clamp(1.75rem,1.25rem+2vw,2.75rem)]"
      >
        <header className="stagger flex flex-col items-center gap-4 text-center">
          <h1 id="hero-title" className="title-hero">
            Give it a goal.
            <br />
            Get back verified work.
          </h1>
          <p className="lead max-w-xl">
            Paste a company URL, a GitHub repo or a goal in plain words. Delegate plans the work,
            runs agents in parallel, checks every citation and asks before anything risky.
          </p>
        </header>
        <MissionInput
          examples={EXAMPLES}
          initialAutoApprove={autoApprove}
          models={isByokEnabled(process.env)}
        />
      </section>
    </div>
  );
}
