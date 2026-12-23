// The backdrop includes a gutter for blur. Coordinates here are CSS pixels,
// including that gutter. The foreground never passes through this filter.
const ClearLens = (() => {
  const scale = 16;
  const rim = 12;
  const filters = new Map();
  let defs;

  function paint(data, width, height, radius, bleed) {
    const w = width + 2 * bleed, h = height + 2 * bleed;
    const p = 2 ** 1.55; // corner-shape: superellipse(1.55)
    // R/G encode the source offset from the output pixel. Mirror a quadrant.
    // A neutral centre is important: textural detail there must stay aligned.
    for (let y = 0; y < Math.ceil(h / 2); y++) {
      for (let x = 0; x < Math.ceil(w / 2); x++) {
        const u = Math.max(0, radius + bleed - x - .5);
        const v = Math.max(0, radius + bleed - y - .5);
        let dx = 0, dy = 0;
        if (u || v) {
          const distance = radius - (u && v ? (u ** p + v ** p) ** (1 / p) : u + v);
          if (distance < rim && distance > -2) {
            // The surface normal turns smoothly around each corner. Sample
            // towards the centre, tapering the shift to zero at the inner rim.
            const nx = v ? u ** (p - 1) : 1, ny = u ? v ** (p - 1) : 1;
            const t = 1 - Math.max(0, distance) / rim;
            const gain = 118 * t * t / Math.sqrt(nx * nx + ny * ny);
            dx = Math.round(gain * nx);
            dy = Math.round(gain * ny);
          }
        }
        const i = (y * w + x) * 4, j = (y * w + w - x - 1) * 4;
        const k = ((h - y - 1) * w + x) * 4, l = ((h - y) * w - x - 1) * 4;
        data[i] = data[k] = 128 + dx;
        data[j] = data[l] = 128 - dx;
        data[i+1] = data[j+1] = 128 + dy;
        data[k+1] = data[l+1] = 128 - dy;
        data[i+3] = data[j+3] = data[k+3] = data[l+3] = 255;
      }
    }
  }

  function filter(width, height, radius, bleed, dark = false) {
    const baseId = `clear-rim-${width}-${height}-${radius}-${bleed}`;
    const id = dark ? baseId + "-dark" : baseId;
    if (filters.has(id)) return filters.get(id);
    // Dark panels use the same displacement map at a stronger scale.
    // Clone only the SVG filter, reusing the identical image URL.
    if (dark) {
      filter(width, height, radius, bleed);
      const base = document.getElementById(baseId);
      if (!base) return "";
      const node = base.cloneNode(true);
      node.id = id;
      node.querySelector("feDisplacementMap").setAttribute("scale", scale * 1.35);
      defs.append(node);
      const value = `url("#${id}")`;
      filters.set(id, value);
      return value;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width + bleed * 2;
    canvas.height = height + bleed * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    const image = ctx.createImageData(canvas.width, canvas.height);
    paint(image.data, width, height, radius, bleed);
    ctx.putImageData(image, 0, 0);
    const ns = "http://www.w3.org/2000/svg";
    if (!defs) {
      defs = document.createElementNS(ns, "svg");
      defs.setAttribute("width", "0");
      defs.setAttribute("height", "0");
      defs.setAttribute("aria-hidden", "true");
      defs.style.position = "absolute";
      document.body.append(defs);
    }
    const node = document.createElementNS(ns, "filter");
    const bounds = `x="0" y="0" width="${canvas.width}" height="${canvas.height}"`;
    node.id = id;
    node.setAttribute("filterUnits", "userSpaceOnUse");
    node.setAttribute("color-interpolation-filters", "sRGB");
    node.setAttribute("x", "0");
    node.setAttribute("y", "0");
    node.setAttribute("width", canvas.width);
    node.setAttribute("height", canvas.height);
    node.innerHTML = `<feImage ${bounds} href="${canvas.toDataURL()}" preserveAspectRatio="none" result="offsets"/>
      <feDisplacementMap in="SourceGraphic" in2="offsets" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/>`;
    defs.append(node);
    const value = `url("#${id}")`;
    filters.set(id, value);
    return value;
  }

  function reset() {
    defs?.remove();
    defs = null;
    filters.clear();
  }
  return { paint, scale, filter, reset };
})();

if (typeof module !== "undefined") module.exports = ClearLens;
