import { describe, expect, it } from "vitest";
import { imageType, signS3 } from "./photo-store";

describe("signS3", () => {
  // The expected signature came from botocore, Amazon's own Python client.
  it("matches Amazon's client", () => {
    const headers = signS3(
      { region: "us-east-1", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" },
      "PUT",
      new URL("https://store.example.com/photos/a/b.jpg"),
      "hello",
      new Date("2026-12-31T01:02:03Z"),
    );
    expect(headers["x-amz-date"]).toBe("20261231T010203Z");
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261231/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=f1eba11906ff1a892fabeeae5bbb0f35634b382179ca1981423a666ba2d688f2",
    );
  });
});

describe("imageType", () => {
  it("goes by the bytes", () => {
    expect(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.mime).toBe("image/jpeg");
    expect(imageType(Buffer.from("RIFF0000WEBPVP8 "))?.ext).toBe("webp");
    expect(imageType(Buffer.from("<svg></svg>"))).toBeNull();
    expect(imageType(Buffer.alloc(0))).toBeNull();
  });
});
