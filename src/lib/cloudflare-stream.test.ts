import { describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, createVerify } from "node:crypto";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

describe("signLocally", () => {
  it("makes an RS256 token Cloudflare can verify", async () => {
    const { signLocally } = await import("./cloudflare-stream");
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" }) as string).toString("base64");
    const token = signLocally({ id: "key123", pem }, "a".repeat(32), 2_000_000_000);
    const [h, p, sig] = token.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", kid: "key123" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ sub: "a".repeat(32), kid: "key123", exp: 2_000_000_000 });
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${p}`);
    expect(v.verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
  });
});
