import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const ENCRYPTION_ALGO = "aes-256-gcm";
const FALLBACK_SECRET = "badminton-local-center-payment-key";

function encryptionKeyBytes(): Buffer {
  const raw =
    process.env.CENTER_PAYMENT_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    FALLBACK_SECRET;
  return createHash("sha256").update(raw).digest();
}

export function encryptCenterSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ENCRYPTION_ALGO, encryptionKeyBytes(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptCenterSecret(ciphertext: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted center secret format");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(
    ENCRYPTION_ALGO,
    encryptionKeyBytes(),
    Buffer.from(ivB64, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function buildVietQrUrl(params: {
  bankBin: string;
  bankAccountNo: string;
  bankAccountName: string;
  amount: number;
  transferContent: string;
}): string {
  const bankBin = encodeURIComponent(params.bankBin.trim());
  const accountNo = encodeURIComponent(params.bankAccountNo.trim());
  const query = new URLSearchParams({
    amount: String(Math.max(0, Math.round(params.amount))),
    addInfo: params.transferContent.trim(),
    accountName: params.bankAccountName.trim(),
  });
  return `https://img.vietqr.io/image/${bankBin}-${accountNo}-compact2.png?${query.toString()}`;
}
