// CI 用：開一台模擬的 Matter 冷氣＋電扇，用 matter-home.js 配對、讀狀態、控制，確認真的有變
// 執行：node tests/matter-selftest.js（需要 IPv6；GitHub 的 Windows 電腦有）
const os = require("os");
const fs = require("fs");
const path = require("path");
const { ServerNode, Environment, Endpoint } = require("@matter/main");
const { AggregatorEndpoint } = require("@matter/main/endpoints");
const { BridgedDeviceBasicInformationServer } = require("@matter/main/behaviors");
const { RoomAirConditionerDevice, FanDevice, ThermostatDevice } = require("@matter/main/devices");
const { ThermostatServer } = require("@matter/main/behaviors");
const { createMatterHome } = require("../matter-home");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gw-matter-"));
const fail = (m) => { console.error("FAIL:", m); process.exit(1); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  Environment.default.vars.set("storage.path", path.join(tmp, "device"));
  const dev = await ServerNode.create({
    id: "fake-ac", network: { port: 5550 },
    commissioning: { passcode: 20202021, discriminator: 3840 },
    productDescription: { name: "Fake AC", deviceType: RoomAirConditionerDevice.deviceType },
    basicInformation: { vendorName: "Test", vendorId: 0xfff1, productName: "Fake IR", productId: 0x8000, nodeLabel: "AC", serialNumber: "1" },
  });
  const ac = await dev.add(RoomAirConditionerDevice.with(ThermostatServer.with("Cooling", "Heating", "AutoMode")), {
    id: "ac",
    thermostat: { localTemperature: 2600, occupiedCoolingSetpoint: 2200, occupiedHeatingSetpoint: 2000, systemMode: 3, controlSequenceOfOperation: 4, minSetpointDeadBand: 0 },
  });
  const fan = await dev.add(FanDevice, { id: "fan", fanControl: { fanMode: 0, fanModeSequence: 0 /* 關／低／中／高（沒有「自動」，不用 Auto 功能） */, percentSetting: 0, percentCurrent: 0 } });
  // 像 Tapo 的橋接器：冷氣掛在 Aggregator 底下，名字放在 BridgedDeviceBasicInformation
  const bridge = await dev.add(AggregatorEndpoint, { id: "bridge" });
  const bridgedAc = new Endpoint(RoomAirConditionerDevice.with(BridgedDeviceBasicInformationServer, ThermostatServer.with("Cooling", "Heating", "AutoMode")), {
    id: "bridged-ac",
    bridgedDeviceBasicInformation: { nodeLabel: "Bedroom AC", reachable: true },
    thermostat: { localTemperature: 2700, occupiedCoolingSetpoint: 2400, occupiedHeatingSetpoint: 2000, systemMode: 3, controlSequenceOfOperation: 4, minSetpointDeadBand: 0 },
  });
  await bridge.add(bridgedAc);
  // 手機常透過橋接器操作沒有 OnOff 叢集的溫控器。
  const thermostat = new Endpoint(ThermostatDevice.with(BridgedDeviceBasicInformationServer, ThermostatServer.with("Cooling", "Heating", "AutoMode")), {
    id: "thermostat",
    bridgedDeviceBasicInformation: { nodeLabel: "Phone AC", reachable: true },
    thermostat: { localTemperature: 2600, occupiedCoolingSetpoint: 2300, occupiedHeatingSetpoint: 2000, systemMode: 0, controlSequenceOfOperation: 4, minSetpointDeadBand: 0 },
  });
  await bridge.add(thermostat);
  await dev.start();
  const code = dev.state.commissioning.pairingCodes.manualPairingCode;
  console.log("device up, code", code);

  const reports = [];
  let refreshes = 0;
  const home = createMatterHome({
    onChange: report => { if (report) reports.push(report); else refreshes++; },
    storageDir: path.join(tmp, "controller"),
    log: (...a) => console.log("[home]", ...a),
  });
  const r = await home.pair(code);
  if (!r.ok) fail("pair: " + r.error);
  let items = await home.state();
  console.log("state", JSON.stringify(items));
  const a = items.find((i) => i.kind === "ac" && !["Bedroom AC", "Phone AC"].includes(i.name)), f = items.find((i) => i.kind === "fan");
  if (!a || !f) fail("ac/fan not found");
  if (a.setpoint !== 22) fail("setpoint " + a.setpoint);
  if (/^MA-/.test(a.name) || /^MA-/.test(f.name) || a.name === f.name) fail("bad names: " + a.name + " / " + f.name);
  // 橋接器底下的冷氣也要找得到，而且名字用 BridgedDeviceBasicInformation 的
  const b = items.find((i) => i.kind === "ac" && i.name === "Bedroom AC");
  if (!b) fail("bridged AC not found: " + JSON.stringify(items.map((i) => i.name)));
  const phone = items.find(i => i.name === "Phone AC");
  if (!phone || phone.on) fail("thermostat must start off");
  for (const mode of [3, 0, 4]) {
    reports.length = 0;
    await thermostat.set({ thermostat: { systemMode: mode } });
    // 不能先呼叫 state()，必須由訂閱主動送出手機改動。
    const deadline = Date.now() + 9000;
    const reported = () => reports.some(r => r.id === phone.id && r.mode === mode && r.on === (mode !== 0));
    while (!reported() && Date.now() < deadline) await sleep(100);
    if (!reported()) fail("missed phone mode " + mode);
    if ((await home.state()).find(i => i.id === phone.id).on !== (mode !== 0)) fail("phone state " + mode);
    if (mode === 3) {
      const before = refreshes;
      await thermostat.set({ thermostat: { occupiedCoolingSetpoint: 2500 } });
      const until = Date.now() + 9000;
      while (refreshes === before && Date.now() < until) await sleep(100);
      if (refreshes === before) fail("missed phone setpoint");
      if ((await home.state()).find(i => i.id === phone.id).setpoint !== 25) fail("phone setpoint");
    }
  }
  console.log("PHONE SYNC OK");
  await home.set(b.id, { setpoint: 21 }); await sleep(500);
  if (bridgedAc.state.thermostat.occupiedCoolingSetpoint !== 2100) fail("bridged setpoint " + bridgedAc.state.thermostat.occupiedCoolingSetpoint);

  await home.set(a.id, { on: false }); await sleep(500);
  if (ac.state.onOff.onOff !== false) fail("ac off");
  await home.set(a.id, { on: true, setpoint: 25 }); await sleep(500);
  if (ac.state.onOff.onOff !== true || ac.state.thermostat.occupiedCoolingSetpoint !== 2500) fail("ac on/setpoint " + ac.state.thermostat.occupiedCoolingSetpoint);
  await home.set(f.id, { pct: 60 }); await sleep(500);
  if (fan.state.fanControl.percentSetting !== 60) fail("fan pct " + fan.state.fanControl.percentSetting);
  // 模擬「用手機關掉冷氣」：直接改設備的狀態，state() 要讀到新的
  await ac.set({ onOff: { onOff: false } }); await sleep(800);
  items = await home.state();
  console.log("after", JSON.stringify(items));
  if (items.find((i) => i.id === a.id).on !== false) fail("state did not follow a change made elsewhere");
  // 再從小組件打開、再關掉，每一次都要真的有變（以前第二次以後沒反應）
  for (const want of [true, false, true]) {
    await home.set(a.id, { on: want }); await sleep(500);
    if (ac.state.onOff.onOff !== want) fail("toggle " + want);
    if ((await home.state()).find((i) => i.id === a.id).on !== want) fail("state after toggle " + want);
  }
  console.log("MATTER SELFTEST OK");
  await home.close();
  await dev.close();
  process.exit(0);
})().catch((e) => {
  // AggregateError（例如 "Behaviors have errors"）把裡面每一個原因都印出來
  for (const x of e.errors || []) console.error(" -", x.message, x.cause?.message || "");
  fail(e.stack || e);
});
