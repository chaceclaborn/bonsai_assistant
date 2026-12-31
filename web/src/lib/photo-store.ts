import { createHash, createHmac } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Where photo files live. The database only holds each file's key.
 *
 * Any S3-compatible store works, through the PHOTO_STORE_* settings. Without
 * them, development writes to web/.photos and production has no store, so
 * uploads are refused rather than lost on a server's temporary disk.
 */
export type PhotoStore = {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** null when the file isn't there. */
  get(key: string): Promise<Buffer | null>;
  /** Succeeds when the file is already gone. */
  remove(key: string): Promise<void>;
};

const TIMEOUT_MS = 20_000;

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();

type S3Config = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };

/** AWS Signature Version 4, for requests with no query string. */
export function signS3(
  config: Pick<S3Config, "region" | "accessKeyId" | "secretAccessKey">,
  method: string,
  url: URL,
  body: Buffer | string,
  now = new Date(),
): Record<string, string> {
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256(body);
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonical = [
    method,
    url.pathname,
    "",
    `host:${url.host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
    "",
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${day}/${config.region}/s3/aws4_request`;
  const key = ["s3", "aws4_request"].reduce<Buffer>(
    (k, part) => hmac(k, part),
    hmac(hmac(`AWS4${config.secretAccessKey}`, day), config.region),
  );
  const signature = hmac(key, ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n")).toString("hex");
  return {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function s3Store(config: S3Config): PhotoStore {
  async function send(method: "GET" | "PUT" | "DELETE", key: string, body?: Buffer, contentType?: string) {
    const url = new URL(`${config.endpoint.replace(/\/+$/, "")}/${config.bucket}/${key}`);
    const res = await fetch(url, {
      method,
      headers: { ...signS3(config, method, url, body ?? ""), ...(contentType ? { "content-type": contentType } : {}) },
      body: body && new Uint8Array(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Photo store ${method} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    }
    return res;
  }

  return {
    async put(key, body, contentType) {
      const res = await send("PUT", key, body, contentType);
      if (!res.ok) throw new Error(`Photo store PUT failed: ${res.status}. Does the bucket exist?`);
    },
    async get(key) {
      const res = await send("GET", key);
      return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    },
    async remove(key) {
      await send("DELETE", key);
    },
  };
}

function diskStore(root: string): PhotoStore {
  return {
    async put(key, body) {
      const file = path.join(root, key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, body);
    },
    async get(key) {
      try {
        return await readFile(path.join(root, key));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async remove(key) {
      await rm(path.join(root, key), { force: true });
    },
  };
}

/** null when this server has nowhere to keep photos. */
export function photoStore(): PhotoStore | null {
  const {
    PHOTO_STORE_ENDPOINT: endpoint,
    PHOTO_STORE_REGION: region,
    PHOTO_STORE_BUCKET: bucket,
    PHOTO_STORE_ACCESS_KEY_ID: accessKeyId,
    PHOTO_STORE_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  if (endpoint && bucket && accessKeyId && secretAccessKey) {
    return s3Store({ endpoint, region: region || "auto", bucket, accessKeyId, secretAccessKey });
  }
  if (process.env.NODE_ENV === "production") return null;
  return diskStore(path.join(/* turbopackIgnore: true */ process.cwd(), ".photos"));
}

/** Delete files whose rows are already gone. A failure only leaves an unused file. */
export async function removePhotoFiles(keys: string[]): Promise<void> {
  const store = keys.length > 0 ? photoStore() : null;
  if (!store) return;
  for (let i = 0; i < keys.length; i += 20) {
    const results = await Promise.allSettled(keys.slice(i, i + 20).map((key) => store.remove(key)));
    for (const r of results) if (r.status === "rejected") console.error("Could not delete a photo file:", r.reason);
  }
}

/** What the bytes really are, whatever the upload claims. null when not accepted. */
export function imageType(b: Buffer): { ext: "jpg" | "png" | "webp"; mime: string } | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return { ext: "png", mime: "image/png" };
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}
