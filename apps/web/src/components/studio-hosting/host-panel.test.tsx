import type { HostedDeploy } from "@delegate/studio";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HOST_PANEL_COPY, HostConfirm, rollbackTargets } from "./host-panel";

const V0 = "11111111-1111-4111-8111-111111111111";
const V1 = "22222222-2222-4222-8222-222222222222";

function deploy(id: string, versionId: string, status: HostedDeploy["status"]): HostedDeploy {
  return {
    id,
    versionId,
    versionNumber: versionId === V0 ? 0 : 1,
    trigger: "manual",
    status,
    deploymentId: status === "ready" ? `dpl_${id}` : null,
    url: status === "ready" ? "https://dlg-shop.vercel.app" : null,
    error: null,
    createdAt: "2026-11-29T10:00:00.000Z",
    updatedAt: "2026-11-29T10:00:00.000Z",
  };
}

describe("hosted app controls", () => {
  it("offers a rollback once per earlier ready version, never for the live one", () => {
    const deploys = [
      deploy("33333333-3333-4333-8333-333333333333", V1, "ready"),
      deploy("44444444-4444-4444-8444-444444444444", V0, "failed"),
      deploy("55555555-5555-4555-8555-555555555555", V0, "ready"),
      deploy("66666666-6666-4666-8666-666666666666", V0, "ready"),
    ];
    expect([...rollbackTargets(deploys, V1)]).toEqual(["55555555-5555-4555-8555-555555555555"]);
    expect([...rollbackTargets(deploys, V0)]).toEqual(["33333333-3333-4333-8333-333333333333"]);
  });

  it("asks before hosting, naming the version, the public address and how to undo it", () => {
    const html = renderToString(
      <HostConfirm
        open
        version={4}
        address="https://dlg-shop.vercel.app"
        busy={false}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    ).replace(/<!-- -->/g, "");
    expect(html).toContain(HOST_PANEL_COPY.confirmTitle);
    expect(html).toContain("Version 4 goes to a permanent public address");
    expect(html).toContain("https://dlg-shop.vercel.app");
    expect(html).toContain("unhost it at any time");
    expect(html).toContain("Host version 4");
    expect(
      renderToString(
        <HostConfirm
          open={false}
          version={4}
          address="https://dlg-shop.vercel.app"
          busy={false}
          onCancel={() => undefined}
          onConfirm={() => undefined}
        />,
      ),
    ).not.toContain("Host version 4");
  });
});
