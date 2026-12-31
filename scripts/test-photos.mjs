// npm run test:photos
//
// Checks how requests to the photo storage are signed (src/lib/s3.ts) against
// the two worked examples in Amazon's documentation, "Signature Calculations
// for the Authorization Header: Transferring Payload in a Single Chunk"
// (docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html). The
// keys below are the ones printed there, not real ones. No network.
import { regionOf, signedHeaders } from "../src/lib/s3.ts";

const EXAMPLE = { keyId: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", now: new Date("2013-05-24T00:00:00Z") };
let failures = 0;
const ok = (cond, label, extra = "") => {
  if (!cond) failures++;
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${label}${cond ? "" : ` ${extra}`}`);
};
const signature = (headers) => headers.authorization.match(/Signature=([0-9a-f]{64})$/)?.[1];

const get = signedHeaders({ ...EXAMPLE, method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"), headers: { range: "bytes=0-9" } });
ok(signature(get) === "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41", "reading a file, as in Amazon's example", get.authorization);
ok(get.authorization.includes("Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request") && !("host" in get), "names the key, the day and the region");

const put = signedHeaders({
  ...EXAMPLE,
  method: "PUT",
  url: new URL("https://examplebucket.s3.amazonaws.com/test%24file.text"),
  headers: { date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
  body: "Welcome to Amazon S3.",
});
ok(signature(put) === "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd", "saving a file, as in Amazon's example", put.authorization);
ok(put["x-amz-content-sha256"] === "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072", "... with the file's own checksum");
ok(signature(signedHeaders({ ...EXAMPLE, method: "PUT", url: new URL("https://examplebucket.s3.amazonaws.com/test%24file.text"), body: new TextEncoder().encode("Welcome to Amazon S3.") })) ===
   signature(signedHeaders({ ...EXAMPLE, method: "PUT", url: new URL("https://examplebucket.s3.amazonaws.com/test%24file.text"), body: "Welcome to Amazon S3." })), "bytes and text are signed alike");

ok(regionOf("br-winter-pond-aptw82ef.storage.c-5.ap-southeast-1.aws.neon.tech") === "ap-southeast-1", "the region comes from Neon's address");
ok(regionOf("0123456789abcdef.r2.cloudflarestorage.com") === "auto", "... and is \"auto\" for a storage without regions");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
