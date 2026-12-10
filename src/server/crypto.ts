import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** sha256 hex */
export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** Device API key: sv_live_ + 32 random chars (from 32 random bytes). */
export function newDeviceKey(): string {
  const bytes = randomBytes(32);
  let s = "";
  for (let i = 0; i < 32; i++) s += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  return `sv_live_${s}`;
}

function encKey(): Buffer {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set");
  return createHash("sha256").update(`scanvista-smtp:${secret}`).digest();
}

/** AES-256-GCM, output "v1:<iv>:<tag>:<ciphertext>" base64 parts */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", encKey(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decryptSecret(blob: string): string {
  const [v, iv, tag, ct] = blob.split(":");
  if (v !== "v1") throw new Error("unknown secret format");
  const d = createDecipheriv("aes-256-gcm", encKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}
