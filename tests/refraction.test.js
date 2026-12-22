const test = require("node:test");
const assert = require("node:assert/strict");
const { paint, scale } = require("../renderer/refraction");

for (const [w, h, radius] of [[170, 170, 35], [356, 170, 23], [371, 365, 23]]) {
  test(`Clear displacement field ${w}×${h}, radius ${radius}`, () => {
    const bleed = 48, stride = w + 2 * bleed;
    const pixels = new Uint8ClampedArray(stride * (h + 2 * bleed) * 4);
    paint(pixels, w, h, radius, bleed);
    function offset(x, y) {
      const i = 4 * ((y + bleed) * stride + x + bleed);
      assert.equal(pixels[i + 3], 255);
      return [pixels[i], pixels[i + 1]].map(v => (v / 255 - .5) * scale);
    }
    const mid = Math.floor(h / 2);
    const near = offset(0, mid)[0];
    assert.ok(near > 6 && near < 8);
    assert.ok(offset(5, mid)[0] < near && offset(5, mid)[0] > 1);
    assert.ok(Math.abs(offset(w - 1, mid)[0] + near) < .07);
    assert.ok(offset(70, 0)[1] > 6);
    assert.ok(offset(70, h - 1)[1] < -6);
    const corner = Math.round(radius * .22);
    const [dx, dy] = offset(corner, corner);
    assert.ok(dx > 2 && dx === dy);
    assert.ok(offset(w - 1 - corner, h - 1 - corner).every(d => d < -2));
    // Half of a quantization step in an 8-bit SVG displacement channel.
    for (let y = radius; y < h - radius; y += 3)
      for (let x = 12; x < w - 12; x += 3)
        assert.ok(offset(x, y).every(d => Math.abs(d) < .032));
  });
}
