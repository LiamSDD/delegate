import { greeting } from "../lib/greeting";

export default function Page() {
  return (
    <main className="page">
      <p className="eyebrow">Starter project</p>
      <h1>{greeting("there")}</h1>
      <p className="lede">
        This is the template's default page. The files written for your idea replace it.
      </p>
    </main>
  );
}
