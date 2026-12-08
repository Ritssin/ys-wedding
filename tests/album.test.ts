import assert from "node:assert/strict";
import test from "node:test";
import { mintSessionToken, readSession, roleForCode } from "../src/auth.ts";
import { suggestedFunctionId } from "../src/functions.ts";
import { detectImage } from "../src/images.ts";

const GUEST = "table-card-guest";
const ADMIN = "hosts-only-code";

test("guest and admin codes stay distinct", async () => {
  assert.equal(await roleForCode("  table-card-guest  ", GUEST, ADMIN), "guest");
  assert.equal(await roleForCode(ADMIN, GUEST, ADMIN), "admin");
  assert.equal(await roleForCode("nope", GUEST, ADMIN), null);
  assert.equal(await roleForCode("", GUEST, ADMIN), null);
  assert.equal(await roleForCode(GUEST, "", ADMIN), null);
});

test("admin wins when both codes are the same string", async () => {
  assert.equal(await roleForCode("same", "same", "same"), "admin");
});

test("session cookie round-trips and rejects tampering", async () => {
  const token = await mintSessionToken("guest", ADMIN, Date.parse("2026-12-13T06:00:00Z"));
  const request = new Request("http://localhost/", { headers: { Cookie: `ys_session=${token}` } });
  const session = await readSession(request, ADMIN, Date.parse("2026-12-13T06:00:00Z"));
  assert.deepEqual(session?.role, "guest");

  const forged = new Request("http://localhost/", { headers: { Cookie: `ys_session=${token}x` } });
  assert.equal(await readSession(forged, ADMIN, Date.parse("2026-12-13T06:00:00Z")), null);

  const expired = await readSession(request, ADMIN, Date.parse("2027-06-01T00:00:00Z"));
  assert.equal(expired, null);
});

test("image sniff accepts photos and rejects markup", () => {
  assert.equal(detectImage(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0)), "image/jpeg");
  assert.equal(
    detectImage(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0)),
    "image/png",
  );
  const heic = new Uint8Array(20);
  heic.set(new TextEncoder().encode("ftyp"), 4);
  heic.set(new TextEncoder().encode("heic"), 8);
  assert.equal(detectImage(heic), "image/heic");
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  assert.equal(detectImage(html), null);
  assert.equal(detectImage(Uint8Array.of(1, 2, 3)), null);
});

test("suggested album follows the wedding clock", () => {
  assert.equal(suggestedFunctionId(new Date("2026-12-10T06:30:00Z")), "mehendi");
  assert.equal(suggestedFunctionId(new Date("2026-12-11T04:00:00Z")), "candid");
  assert.equal(suggestedFunctionId(new Date("2026-12-13T05:30:00Z")), "haldi");
  assert.equal(suggestedFunctionId(new Date("2026-12-13T12:30:00Z")), "sangeet");
  assert.equal(suggestedFunctionId(new Date("2026-12-14T05:30:00Z")), "chandan");
  assert.equal(suggestedFunctionId(new Date("2026-12-14T09:30:00Z")), "baraat");
  assert.equal(suggestedFunctionId(new Date("2026-12-14T12:00:00Z")), "varmala");
  assert.equal(suggestedFunctionId(new Date("2026-12-14T14:30:00Z")), "pheras");
  assert.equal(suggestedFunctionId(new Date("2026-12-15T04:00:00Z")), "candid");
  assert.equal(suggestedFunctionId(new Date("2027-12-13T05:30:00Z")), "candid");
});
