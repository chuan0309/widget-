const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// 模擬已從磁碟初始化但還沒連線的 PairedNode，不需要區域網路。
function restoredHome(withPower = false) {
  const reports = [], connections = [], listeners = [];
  const thermostat = {
    getSystemModeAttribute: async () => 0,
    getLocalTemperatureAttribute: async () => 2600,
    getOccupiedCoolingSetpointAttribute: async () => 2300,
    getOccupiedHeatingSetpointAttribute: async () => 2000,
    getControlSequenceOfOperationAttribute: async () => 4,
  };
  const clients = { thermostat };
  if (withPower) clients.power = { getOnOffAttribute: async () => false };
  const node = {
    initialized: true,
    events: {
      attributeChanged: { on: cb => listeners.push(cb) },
      initializedFromRemote: { on() {} },
    },
    connect: options => connections.push(options),
    parts: new Map([[3, { getNumber: () => 3, getClusterClient: key => clients[key] }]]),
    close() {},
  };
  const modules = {
    path: require("node:path"),
    "@matter/main": { Environment: { default: { vars: { set() {} } } } },
    "@matter/main/types": {},
    "@matter/main/clusters/thermostat": { Thermostat: "thermostat" },
    "@matter/main/clusters/on-off": { OnOff: "power" },
    "@matter/main/clusters/fan-control": { FanControl: "fan" },
    "@matter/main/clusters/bridged-device-basic-information": { BridgedDeviceBasicInformation: "label" },
    "@matter/main/clusters/general-commissioning": {},
    "@project-chip/matter.js": { CommissioningController: class {
      async start() {}
      getCommissionedNodes() { return [1n]; }
      async getNode() { return node; }
      async close() {}
    } },
  };
  const mod = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../matter-home"), "utf8"), {
    module: mod, require: key => modules[key], setTimeout, clearTimeout,
  });
  const home = mod.exports.createMatterHome({ storageDir: ".", onChange: report => reports.push(report) });
  const emit = value => listeners.forEach(cb => cb({ path: { endpointId: 3, attributeName: "systemMode" }, value }));
  return { home, reports, connections, thermostat, emit };
}

test("a restored bridge subscribes once and newer phone reports survive a slow read and timeout", async t => {
  const { home, reports, connections, thermostat, emit } = restoredHome();
  t.after(() => home.close());
  await Promise.all([home.state(), home.state()]);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].autoSubscribe, true);
  thermostat.getLocalTemperatureAttribute = async () => { emit(3); return 2600; };
  const [ac] = await home.state();
  assert.equal(ac.on, true);
  assert.equal(reports.length, 1);
  assert.deepEqual({ ...reports[0] }, { id: "m1-3", mode: 3, on: true });
  thermostat.getSystemModeAttribute = async () => { throw new Error("timeout"); };
  assert.equal((await home.state())[0].on, true);
  emit(0);
  assert.equal((await home.state())[0].on, false);
  await home.close();
  emit(4);
  assert.equal(reports.length, 2);
});

test("a separate OnOff cluster takes precedence over the selected mode", async t => {
  const { home, reports, thermostat, emit } = restoredHome(true);
  t.after(() => home.close());
  thermostat.getSystemModeAttribute = async () => 3;
  const [ac] = await home.state();
  emit(3);
  assert.equal(ac.on, false);
  assert.equal(reports.length, 0);
});
