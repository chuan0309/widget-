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

function hoursAt(now, times) {
  const current = { temperature_2m: 23, weather_code: 3, is_day: 1 };
  const hourly = { time: times, temperature_2m: times.map((_, i) => 25 + i), weather_code: [61, 3, 2, 1, 0], is_day: [1, 1, 1, 1, 0] };
  return weather.forecastHours({ current, hourly }, now.getTime());
}

test("at 11:30 a forecast that starts at noon keeps noon and uses current conditions first", () => {
  const times = [12, 13, 14, 15, 16].map(h => new Date(2026, 11, 23, h).toISOString());
  const slots = hoursAt(new Date(2026, 11, 23, 11, 30), times);
  assert.deepEqual(Array.from(slots, s => s.time?.getHours()), [undefined, 12, 13, 14, 15]);
  assert.deepEqual(Array.from(slots, s => s.temperature), [23, 25, 26, 27, 28]);
  assert.equal(slots[0].code, 3);
  assert.equal(slots[1].code, 61);
});

test("exact hour, duplicates and gaps keep their original forecast data", () => {
  const times = ["2026-12-23T11:00", "2026-12-23T12:00", "2026-12-23T13:00", "2026-12-23T13:00", "2026-12-23T16:00"];
  const slots = hoursAt(new Date(2026, 11, 23, 12), times);
  assert.deepEqual(Array.from(slots, s => s.time?.getHours()), [undefined, 13, 16]);
  assert.equal(slots[2].night, true);
  assert.equal(slots[2].temperature, 29);
});

test("midnight is included and expired or missing forecasts never wrap to the past", () => {
  const times = ["invalid", null, "2026-12-24T00:00", "2026-12-24T01:00"];
  const slots = hoursAt(new Date(2026, 11, 23, 23, 30), times);
  assert.deepEqual(Array.from(slots, s => s.time?.getHours()), [undefined, 0, 1]);
  assert.equal(hoursAt(new Date(2026, 11, 24, 5), times).length, 1);
  assert.equal(hoursAt(new Date(2026, 11, 24, 5), []).length, 1);
});
