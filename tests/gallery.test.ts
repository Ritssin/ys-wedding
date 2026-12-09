import assert from "node:assert/strict";
import test from "node:test";
import { nextLike, parseVibrancy, rankFeatured, type RankPhoto } from "../src/gallery.ts";

test("the same device can like once and the next tap removes it", () => {
  const devices = new Set<string>();
  let likeCount = 0;

  function tap(deviceId: string) {
    const next = nextLike(devices.has(deviceId), likeCount);
    if (next.liked) devices.add(deviceId);
    else devices.delete(deviceId);
    likeCount = next.likeCount;
    return next;
  }

  assert.deepEqual(tap("phone-a"), { liked: true, likeCount: 1 });
  assert.deepEqual(tap("phone-a"), { liked: false, likeCount: 0 });
  assert.equal(devices.has("phone-a"), false);

  tap("phone-a");
  assert.deepEqual(tap("phone-b"), { liked: true, likeCount: 2 });
  assert.equal(devices.size, 2);
  assert.deepEqual(tap("phone-a"), { liked: false, likeCount: 1 });
});

test("featured ranking puts pins, then likes, then vibrancy", () => {
  const photos: RankPhoto[] = [
    { id: "quiet", likeCount: 0, vibrancy: 0.2, pinned: false, createdAt: 3 },
    { id: "loved", likeCount: 4, vibrancy: 0.3, pinned: false, createdAt: 1 },
    { id: "colourful", likeCount: 0, vibrancy: 0.95, pinned: false, createdAt: 2 },
    { id: "also-loved", likeCount: 4, vibrancy: 0.8, pinned: false, createdAt: 4 },
    { id: "pinned", likeCount: 0, vibrancy: 0.1, pinned: true, createdAt: 0 },
  ];
  assert.deepEqual(
    rankFeatured(photos, 4).map((photo) => photo.id),
    ["pinned", "also-loved", "loved", "colourful"],
  );
  assert.deepEqual(rankFeatured([], 8), []);
});

test("vibrancy accepts 0 to 1 and defaults when missing", () => {
  assert.equal(parseVibrancy(undefined), 0.5);
  assert.equal(parseVibrancy(""), 0.5);
  assert.equal(parseVibrancy("0"), 0);
  assert.equal(parseVibrancy("1"), 1);
  assert.equal(parseVibrancy("0.42"), 0.42);
  assert.throws(() => parseVibrancy("1.1"), RangeError);
  assert.throws(() => parseVibrancy("-0.01"), RangeError);
  assert.throws(() => parseVibrancy("nope"), RangeError);
});
