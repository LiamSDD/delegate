import { type DatasetTables } from "../datasets";
import {
  type PublicLinkRefusal,
  type PublicLinkStore,
  type PublicLinkStoreResult,
  type PublicPageScanner,
} from "../ports";
import {
  PUBLIC_LINK_LIMITS,
  publicLinkExpiry,
  publicScanVerdict,
  type PublicLink,
  type PublicScanFinding,
} from "../public";
import { type ProjectSpec } from "../spec";
import { sequentialUuids } from "./code";

export interface MemoryPublicLinksOptions {
  workspaceId?: string;
  now?: () => Date;
  kitVersion?: (projectId: string, versionId: string) => ProjectSpec | null;
}

export interface MemoryPublicLinks {
  links: PublicLinkStore;
  takedown(slug: string): boolean;
  all(): PublicLink[];
}

export function createMemoryPublicLinks(options: MemoryPublicLinksOptions = {}): MemoryPublicLinks {
  const workspaceId = options.workspaceId ?? "00000000-0000-4000-8000-000000000001";
  const now = options.now ?? (() => new Date());
  const kitVersion = options.kitVersion ?? (() => null);
  const links = new Map<string, PublicLink & { guestSubject: string; address: string }>();
  const reporters = new Map<string, Set<string>>();
  const published: { at: number; guestSubject: string; address: string }[] = [];
  const ids = sequentialUuids("55555555-5555-4555-8555-");
  const DAY_MS = 86_400_000;
  const live = (link: PublicLink) =>
    link.status === "live" && Date.parse(link.expiresAt) > now().getTime();
  const refuse = <T>(refusal: PublicLinkRefusal): PublicLinkStoreResult<T> => ({
    ok: false,
    refusal,
  });

  const store: PublicLinkStore = {
    publish(input) {
      const spec = kitVersion(input.projectId, input.versionId);
      if (spec === null) return Promise.resolve(refuse("not_kit_version"));
      if (input.scan.verdict !== "publish" || input.scan.outputHash !== input.outputHash)
        return Promise.resolve(refuse("scan_failed"));
      const all = [...links.values()];
      if (all.some((link) => link.projectId === input.projectId && link.status === "suspended"))
        return Promise.resolve(refuse("suspended_project"));
      const current = all.filter(live);
      if (
        current.filter((link) => link.guestSubject === input.guestSubject).length >=
        PUBLIC_LINK_LIMITS.livePerGuest
      )
        return Promise.resolve(refuse("guest_live_limit"));
      if (
        current.filter((link) => link.address === input.address).length >=
        PUBLIC_LINK_LIMITS.livePerAddress
      )
        return Promise.resolve(refuse("address_live_limit"));
      if (current.length >= PUBLIC_LINK_LIMITS.liveGlobal)
        return Promise.resolve(refuse("global_live_limit"));
      const recent = published.filter((entry) => entry.at > now().getTime() - DAY_MS);
      if (
        recent.filter((entry) => entry.guestSubject === input.guestSubject).length >=
          PUBLIC_LINK_LIMITS.publishPerGuestDay ||
        recent.filter((entry) => entry.address === input.address).length >=
          PUBLIC_LINK_LIMITS.publishPerAddressDay ||
        recent.length >= PUBLIC_LINK_LIMITS.publishGlobalDay
      )
        return Promise.resolve(refuse("quota"));
      const link: PublicLink = {
        id: ids(),
        slug: input.slug,
        projectId: input.projectId,
        versionId: input.versionId,
        workspaceId,
        specHash: input.specHash,
        outputHash: input.outputHash,
        kitVersion: input.kitVersion,
        runId: input.runId,
        status: "live",
        reports: 0,
        createdAt: now().toISOString(),
        expiresAt: publicLinkExpiry(now()).toISOString(),
      };
      links.set(link.slug, { ...link, guestSubject: input.guestSubject, address: input.address });
      published.push({
        at: now().getTime(),
        guestSubject: input.guestSubject,
        address: input.address,
      });
      return Promise.resolve({ ok: true, value: link });
    },
    resolve(slug) {
      const link = links.get(slug);
      if (link === undefined || !live(link)) return Promise.resolve(null);
      const spec = kitVersion(link.projectId, link.versionId);
      if (spec === null) return Promise.resolve(null);
      const { guestSubject: _subject, address: _address, ...visible } = link;
      const datasets: DatasetTables = new Map();
      return Promise.resolve({ link: visible, spec, datasets });
    },
    report(input) {
      const link = links.get(input.slug);
      if (link === undefined || (link.status !== "live" && link.status !== "suspended"))
        return Promise.resolve({ recorded: false, suspended: false });
      const seen = reporters.get(link.id) ?? new Set<string>();
      const recorded =
        !seen.has(input.reporterHash) && seen.size < PUBLIC_LINK_LIMITS.reportsStored;
      if (recorded) seen.add(input.reporterHash);
      reporters.set(link.id, seen);
      const suspended =
        link.status === "suspended" || seen.size >= PUBLIC_LINK_LIMITS.reportsToSuspend;
      links.set(link.slug, {
        ...link,
        reports: seen.size,
        status: suspended ? "suspended" : link.status,
      });
      return Promise.resolve({ recorded, suspended });
    },
    remove(linkId) {
      const link = [...links.values()].find((candidate) => candidate.id === linkId);
      if (link?.status !== "live") return Promise.resolve(false);
      links.set(link.slug, { ...link, status: "removed" });
      return Promise.resolve(true);
    },
  };

  return {
    links: store,
    takedown(slug) {
      const link = links.get(slug);
      if (link === undefined) return false;
      links.set(slug, { ...link, status: "suspended" });
      return true;
    },
    all: () => [...links.values()].map(({ guestSubject: _s, address: _a, ...link }) => link),
  };
}

export const FAKE_SCAN_RULES: readonly { rule: PublicScanFinding["rule"]; pattern: RegExp }[] = [
  { rule: "credential-input", pattern: /type=["']?password|\bpassword\b|one-time code/i },
  { rule: "payment-input", pattern: /card number|\bcvv\b|\biban\b/i },
  { rule: "external-form-action", pattern: /<form[^>]+action=["']?https?:/i },
  { rule: "remote-script", pattern: /<script[^>]+src=["']?(?:https?:)?\/\//i },
  { rule: "inline-handler", pattern: /\son[a-z]+=/i },
  {
    rule: "brand-impersonation",
    pattern:
      /\b(?:paypal|microsoft|apple id|google account)\b[^<]{0,80}\b(?:sign in|verify|log in)\b/i,
  },
];

export function createFakePublicScanner(): PublicPageScanner {
  return {
    scannerVersion: "0.0.1",
    scan({ spec, files, manifest, verdict }) {
      const findings: PublicScanFinding[] = [];
      for (const file of files) {
        if (file.encoding !== "utf8") continue;
        for (const { rule, pattern } of FAKE_SCAN_RULES) {
          const match = pattern.exec(file.content);
          if (match !== null)
            findings.push({
              rule,
              path: file.path,
              pageId: null,
              blockId: null,
              evidence: match[0].slice(0, 200),
            });
        }
      }
      if (!verdict.allowed)
        findings.push({
          rule: "not-kit-output",
          path: "index.html",
          pageId: null,
          blockId: null,
          evidence: "publish gate refused",
        });
      return {
        scannerVersion: "0.0.1",
        specHash: manifest.specHash,
        outputHash: manifest.outputHash,
        kitVersion: spec.kitVersion,
        verdict: publicScanVerdict(findings),
        findings,
      };
    },
  };
}
