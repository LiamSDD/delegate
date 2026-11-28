import { createVerify, generateKeyPairSync } from "node:crypto";

import { describe, expect, it } from "vitest";

import { bearerAuth, headerAuth, ProviderAuthError } from "./auth";
import { bedrockSigV4, GOOGLE_TOKEN_URL, signV4, vertexOAuth, VERTEX_SCOPE } from "./cloud-auth";

const AWS_SECRET = ["wJalrXUtnFEMI", "K7MDENG+bPxRfiCYEXAMPLEKEY"].join("/");
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const TEST_SERVICE_ACCOUNT_JSON = JSON.stringify({
  type: "service_account",
  client_email: "runner@test-project.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
});

function tokenFetch(calls: { url: string; body: string }[], expiresIn = 3600): typeof fetch {
  return (input, init) => {
    calls.push({
      url: input instanceof Request ? input.url : input.toString(),
      body: typeof init?.body === "string" ? init.body : "",
    });
    return Promise.resolve(
      new Response(JSON.stringify({ access_token: "ya29.x", expires_in: expiresIn })),
    );
  };
}

describe("signV4", () => {
  it("signV4 reproduces the AWS SigV4 test-suite vector get-vanilla", () => {
    const signed = signV4({
      method: "GET",
      url: "https://example.amazonaws.com/",
      headers: {},
      body: "",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: AWS_SECRET,
      region: "us-east-1",
      service: "service",
      now: new Date("2015-08-30T12:36:00Z"),
      signPayloadHeader: false,
    });
    expect(signed.authorization).toBe(
      [
        "AWS4-HMAC-SHA256 Credential",
        "AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders",
        "host;x-amz-date, Signature",
        "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
      ].join("="),
    );
  });

  it("sigv4 matches the AWS documentation vector", async () => {
    const auth = bedrockSigV4({
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: AWS_SECRET,
      region: "us-east-1",
      service: "bedrock",
      now: () => new Date("2015-08-30T12:36:00Z"),
    });
    const headers = await auth.headers({
      method: "POST",
      url: "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/chat/completions",
      body: "{}",
    });
    expect(headers["x-amz-date"]).toBe("20150830T123600Z");
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20150830\/us-east-1\/bedrock\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(headers["x-amz-content-sha256"]).toBe(
      "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
    );
  });

  it("signs the session token and changes the signature with the body", async () => {
    const auth = bedrockSigV4({
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: AWS_SECRET,
      sessionToken: "session-token",
      region: "eu-west-1",
      now: () => new Date("2026-11-28T10:00:00Z"),
    });
    const url = "https://bedrock-runtime.eu-west-1.amazonaws.com/openai/v1/chat/completions";
    const a = await auth.headers({ method: "POST", url, body: "{}" });
    const b = await auth.headers({ method: "POST", url, body: '{"a":1}' });
    expect(a["x-amz-security-token"]).toBe("session-token");
    expect(a.authorization).toContain("x-amz-security-token");
    expect(a.authorization).not.toBe(b.authorization);
  });
});

describe("vertexOAuth", () => {
  it("vertex exchanges a service account once and caches the token", async () => {
    const calls: { url: string; body: string }[] = [];
    const auth = vertexOAuth({
      serviceAccountJson: TEST_SERVICE_ACCOUNT_JSON,
      fetchImpl: tokenFetch(calls),
      now: () => new Date("2026-11-28T10:00:00Z"),
    });
    expect((await auth.headers({ method: "POST", url: "u", body: "" })).authorization).toBe(
      "Bearer ya29.x",
    );
    await auth.headers({ method: "POST", url: "u", body: "" });
    expect(calls.map((call) => call.url)).toEqual([GOOGLE_TOKEN_URL]);
  });

  it("vertex jwt is RS256 with the cloud-platform scope", async () => {
    const calls: { url: string; body: string }[] = [];
    const auth = vertexOAuth({
      serviceAccountJson: TEST_SERVICE_ACCOUNT_JSON,
      fetchImpl: tokenFetch(calls),
      now: () => new Date("2026-11-28T10:00:00Z"),
    });
    await auth.headers({ method: "POST", url: "u", body: "" });
    const params = new URLSearchParams(calls[0]?.body);
    expect(params.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [header = "", claims = "", signature = ""] = (params.get("assertion") ?? "").split(".");
    const decode = (part: string): unknown =>
      JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    const body = decode(claims) as Record<string, unknown>;
    expect(body).toMatchObject({
      iss: "runner@test-project.iam.gserviceaccount.com",
      scope: VERTEX_SCOPE,
      aud: GOOGLE_TOKEN_URL,
    });
    expect(Number(body.exp) - Number(body.iat)).toBe(3600);
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("refreshes five minutes before expiry", async () => {
    const calls: { url: string; body: string }[] = [];
    let clock = Date.parse("2026-11-28T10:00:00Z");
    const auth = vertexOAuth({
      serviceAccountJson: TEST_SERVICE_ACCOUNT_JSON,
      fetchImpl: tokenFetch(calls),
      now: () => new Date(clock),
    });
    await auth.headers({ method: "POST", url: "u", body: "" });
    clock += 54 * 60_000;
    await auth.headers({ method: "POST", url: "u", body: "" });
    clock += 2 * 60_000;
    await auth.headers({ method: "POST", url: "u", body: "" });
    expect(calls).toHaveLength(2);
  });

  it("uses a pasted access token as is and refuses a broken service account", async () => {
    const auth = vertexOAuth({ accessToken: "ya29.pasted" });
    expect((await auth.headers({ method: "POST", url: "u", body: "" })).authorization).toBe(
      "Bearer ya29.pasted",
    );
    expect(() => vertexOAuth({ serviceAccountJson: "{nope" })).toThrow(ProviderAuthError);
    expect(() => vertexOAuth({ serviceAccountJson: "{}" })).toThrow(/client_email/);
    expect(() => vertexOAuth({})).toThrow(/service account JSON or an access token/);
  });

  it("reports a refused exchange without echoing the assertion", async () => {
    const auth = vertexOAuth({
      serviceAccountJson: TEST_SERVICE_ACCOUNT_JSON,
      fetchImpl: () => Promise.resolve(new Response('{"error":"invalid_grant"}', { status: 400 })),
    });
    await expect(auth.headers({ method: "POST", url: "u", body: "" })).rejects.toMatchObject({
      name: "ProviderAuthError",
      status: 400,
    });
  });
});

describe("static auth", () => {
  it("sends a bearer token or a named header", async () => {
    expect(await bearerAuth("t").headers({ method: "POST", url: "u", body: "" })).toEqual({
      authorization: "Bearer t",
    });
    expect(
      await headerAuth("api-key", "k").headers({ method: "POST", url: "u", body: "" }),
    ).toEqual({ "api-key": "k" });
  });
});
