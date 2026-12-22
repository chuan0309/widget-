const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const weather = {};
vm.runInNewContext(fs.readFileSync(require.resolve("../renderer/wxicons.js"), "utf8"), weather);

function scale(low, high) {
  return weather.forecastScale({ time: low.map((_, i) => i), temperature_2m_min: low, temperature_2m_max: high });
}

test("weather bars share the visible five-day range", () => {
  const { dates, pos, wide } = scale([17, 17, 18, 11, 9, -18], [19, 26, 24, 19, 12, 40]);
  assert.equal(dates.length, 5);
  assert.equal(pos(9), 0);
  assert.equal(pos(26), 100);
  assert.equal(pos(17.5), 50);
  assert.equal(wide, false);
});

test("identical temperatures stay centered and missing data does not skew the scale", () => {
  assert.equal(scale([18], [18]).pos(18), 50);
  const forecast = scale([null, -12], [null, -6]);
  assert.equal(forecast.wide, true);
  assert.equal(forecast.pos(-6), 100);
  assert.doesNotMatch(forecast.gradient, /NaN|Infinity/);
});

test("day and night symbols provide a single-color option for Clear", () => {
  for (const code of [0, 2, 3, 45, 51, 57, 61, 65, 71, 95]) {
    for (const night of [true, false]) {
      assert.match(weather.wxIcon(weather.wxKind(code), night), /var\(--wx-ink,/);
    }
  }
});
