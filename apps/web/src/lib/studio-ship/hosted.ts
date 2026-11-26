import {
  decideHostedRender,
  HostedBundleSchema,
  hostedBasePath,
  PUBLICATION_SLUG_PATTERN,
  type HostedBundle,
  type ProjectCompiler,
  type PublicStudioReader,
  type PublishGate,
  type SpecChecker,
} from "@delegate/studio";

export interface SharedPageParts {
  reader: () => Promise<PublicStudioReader>;
  compiler: () => ProjectCompiler;
  checker: (compiler: ProjectCompiler) => SpecChecker;
  gate: () => PublishGate;
  now: () => Date;
}

export type SharedPage =
  | {
      kind: "live";
      bundle: HostedBundle;
      author: string;
      expiresAt: string;
      reports: number;
      rechecked: boolean;
    }
  | { kind: "missing" };

const MISSING: SharedPage = { kind: "missing" };

export async function resolveSharedPage(slug: string, parts: SharedPageParts): Promise<SharedPage> {
  if (!PUBLICATION_SLUG_PATTERN.test(slug)) return MISSING;
  let resolved: Awaited<ReturnType<PublicStudioReader["resolvePublication"]>>;
  try {
    resolved = await (await parts.reader()).resolvePublication(slug);
  } catch {
    return MISSING;
  }
  if (resolved === null) return MISSING;
  const { publication, spec, datasets } = resolved;
  if (publication.status !== "live" || publication.slug !== slug) return MISSING;
  if (Date.parse(publication.expiresAt) <= parts.now().getTime()) return MISSING;
  try {
    const compiler = parts.compiler();
    const compiled = compiler.compile(spec, "preview", { datasets });
    if (!compiled.ok) return MISSING;
    const render = decideHostedRender({
      approved: { outputHash: publication.outputHash, kitVersion: publication.kitVersion },
      rendered: { outputHash: compiled.manifest.outputHash, kitVersion: compiler.kitVersion },
      recheck: () => {
        const report = parts.checker(compiler).check({
          spec,
          files: compiled.files,
          manifest: compiled.manifest,
          datasets,
          round: 0,
        });
        const verdict = parts.gate().evaluate({
          spec,
          files: compiled.files,
          manifest: compiled.manifest,
          report,
        });
        return { gate: report.gate, allowed: verdict.allowed };
      },
    });
    if (render === "withhold") return MISSING;
    const entry = compiled.manifest.pages.find((page) => page.path === "/")?.file ?? "index.html";
    const bundle = HostedBundleSchema.parse({
      slug,
      basePath: hostedBasePath(slug),
      entry,
      pages: compiled.manifest.pages,
      outputHash: compiled.manifest.outputHash,
      kitVersion: compiler.kitVersion,
      expiresAt: publication.expiresAt,
    });
    return {
      kind: "live",
      bundle,
      author: publication.publishedByGithubLogin,
      expiresAt: publication.expiresAt,
      reports: publication.reports,
      rechecked: render === "serve_rechecked",
    };
  } catch {
    return MISSING;
  }
}
