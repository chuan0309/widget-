// Bound both negative results and the ASCII data URLs retained by the cache.
module.exports = class ArtCache {
  #entries = new Map();
  #bytes = 0;

  constructor(maxEntries, maxBytes) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  has(key) { return this.#entries.has(key); }
  get(key) { return this.#entries.get(key); }

  clear() {
    this.#entries.clear();
    this.#bytes = 0;
  }

  #remove(key) {
    this.#bytes -= this.get(key)?.length ?? 0;
    this.#entries.delete(key);
  }

  set(key, data) {
    this.#remove(key);
    const bytes = data?.length ?? 0;
    if (bytes > this.maxBytes) return;
    this.#entries.set(key, data);
    this.#bytes += bytes;
    while (this.#entries.size > this.maxEntries || this.#bytes > this.maxBytes) {
      this.#remove(this.#entries.keys().next().value);
    }
  }
};
