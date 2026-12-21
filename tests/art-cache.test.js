const test = require("node:test");
const assert = require("node:assert/strict");
const ArtCache = require("../art-cache");

test("negative results count toward the entry limit", () => {
  const cache = new ArtCache(60, 1024);
  for (let i = 0; i < 10000; i++) cache.set(i, null);
  assert.equal(cache.has(9939), false);
  assert.equal(cache.get(9940), null);
  assert.equal(cache.get(9999), null);
});

test("artwork budget handles eviction, replacement, oversized entries and clear", () => {
  const cache = new ArtCache(10, 6);
  cache.set("a", "1234");
  cache.set("b", "567");
  assert.equal(cache.has("a"), false);
  cache.set("b", "1");
  cache.set("c", "23456");
  cache.set("d", "1234567");
  assert.equal(cache.get("b"), "1");
  assert.equal(cache.has("d"), false);
  cache.clear();
  assert.equal(cache.has("c"), false);
  cache.set("e", "123456");
  assert.equal(cache.get("e"), "123456");
});
