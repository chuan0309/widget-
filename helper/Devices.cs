// Pure logic, no Windows calls: turns raw PnP nodes into the device list, and decodes the
// AirPods advertisement. Must give the same answers as helper.ps1; tests/helper-parity.ps1
// feeds both the same data and compares. Keep to C# 5 (that test compiles it with Add-Type).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

public class Node {
  public string Id, Name;
  public bool Connected;
  public int? Battery;
  public long? Cod;
}

public class Device {
  public string Id, Name;
  public bool Connected, Le;
  public int? Battery;
  public long? Cod;
}

public static class Devices {
  const RegexOptions I = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
  static readonly string[] UsbHeadsets = { "INZONE" }; // headsets that use their own USB receiver

  public static string Mac(string id) {
    Match m = Regex.Match(id ?? "", @"DEV_([0-9A-F]{12})(\\|$)", I);             // BTHENUM\DEV_x / BTHLE\DEV_x
    if (!m.Success) m = Regex.Match(id ?? "", @"&([0-9A-F]{12})_C", I);          // classic service nodes
    if (!m.Success) m = Regex.Match(id ?? "", @"^BTHLEDEVICE\\.*_([0-9A-F]{12})\\", I); // LE GATT service nodes
    return m.Success ? m.Groups[1].Value.ToUpperInvariant() : null;
  }

  // gatt: battery of a connected LE device (or null). dualSense: PlayStation controller battery (or -1)
  public static List<Device> Build(IEnumerable<Node> nodes, IEnumerable<Node> audio, Func<string, int?> gatt, Func<string, int> dualSense) {
    var byId = new Dictionary<string, Device>();
    foreach (Node n in nodes) {
      string mac = Mac(n.Id);
      if (mac == null) continue;
      Device d;
      if (!byId.TryGetValue(mac, out d)) byId[mac] = d = new Device { Id = mac };
      // The DEV_ node carries the name people recognise; other nodes are services of it
      if (string.IsNullOrEmpty(d.Name) || Regex.IsMatch(n.Id, @"^(BTHENUM|BTHLE)\\DEV_", I)) d.Name = n.Name;
      if (n.Id.StartsWith("BTHLE", StringComparison.OrdinalIgnoreCase)) d.Le = true;
      if (n.Connected) d.Connected = true;
      if (n.Cod != null && (d.Cod ?? 0) == 0) d.Cod = n.Cod;
      if (n.Battery >= 0 && n.Battery <= 100 && (d.Battery == null || n.Battery > d.Battery)) d.Battery = n.Battery;
    }
    // LE devices that are connected but have no battery yet: ask their Battery Service
    foreach (Device d in byId.Values)
      if (d.Connected && d.Le && d.Battery == null) d.Battery = gatt(d.Id);

    // Some wireless headsets connect through their own USB receiver instead of Bluetooth
    // (e.g. Sony INZONE). They show up as audio devices; no battery there.
    foreach (Node a in audio) {
      foreach (string k in UsbHeadsets) {
        string name = a.Name ?? "", key = Regex.Escape(k);
        if (!Regex.IsMatch(name, key, I)) continue;
        // "Headphones (2- INZONE Buds)" -> "INZONE Buds"
        Match m = Regex.Match(name, @"\(([^()]*" + key + @"[^()]*)\)", I);
        if (m.Success) name = m.Groups[1].Value;
        name = Regex.Replace(name, @"^\s*\d+\s*-\s*", "").Trim();
        name = Regex.Replace(name, @"\s*-\s*(Chat|Game|Voice)$", "", I).Trim();
        string id = "USB-" + Regex.Replace(name, "[^A-Za-z0-9]", "").ToUpperInvariant();
        if (!byId.ContainsKey(id)) byId[id] = new Device { Id = id, Name = name, Connected = true };
      }
    }

    // One headset can show up as several devices, one per channel ("INZONE Buds - Game" +
    // "INZONE Buds - Chat"): show it once. Only names with such a suffix are merged, so two
    // identical mice still show up as two.
    var byName = new Dictionary<string, Device>();
    var list = new List<Device>();
    foreach (Device d in byId.Values.Where(x => !string.IsNullOrEmpty(x.Name)).OrderBy(x => x.Id, StringComparer.Ordinal)) {
      string b = Regex.Replace(d.Name, @"\s*[-\u2013\u2014]\s*(Chat|Game|Voice)$", "", I).Trim();
      if (b == d.Name && !d.Id.StartsWith("USB-")) { list.Add(d); continue; }
      d.Name = b;
      Device k;
      if (!byName.TryGetValue(b.ToLowerInvariant(), out k)) { byName[b.ToLowerInvariant()] = d; list.Add(d); continue; }
      if (d.Connected) k.Connected = true;
      if (d.Battery != null && (k.Battery == null || d.Battery > k.Battery)) k.Battery = d.Battery;
      if ((k.Cod ?? 0) == 0) k.Cod = d.Cod;
    }

    // PlayStation controllers: read the battery the way Steam does (see DualSense)
    var ds = list.Where(d => d.Connected && Regex.IsMatch(d.Name, "DualSense|Wireless Controller", I)).ToList();
    // HID reports the first controller only. Never share it across multiple controllers.
    if (ds.Count == 1 && ds[0].Battery == null) {
      int level = dualSense(ds[0].Id);
      if (level >= 0) ds[0].Battery = level;
    }
    return list;
  }

  public static string ToJson(IEnumerable<Device> list) {
    return "[" + string.Join(",", list.Select(d => Json.Obj(
      "id", d.Id, "name", d.Name, "connected", d.Connected, "battery", d.Battery, "cod", d.Cod, "le", d.Le))) + "]";
  }
}

// AirPods that are NOT connected to this PC still broadcast an Apple "proximity pairing"
// advertisement while they are out of the case or the lid is open: left / right / case
// battery in 10% steps and charging flags.
public class PodsPacket {
  public int Model, Rssi;
  public string Name;
  public int? Left, Right, Case;
  public bool ChargeLeft, ChargeRight, ChargeCase;

  // Model id (bytes 3-4) -> name; unknown ids still work, just named "AirPods"
  static string ModelName(int model) {
    switch (model) {
      case 0x0F20: return "AirPods 2";
      case 0x1320: return "AirPods 3";
      case 0x0E20: return "AirPods Pro";
      case 0x1420: case 0x2420: return "AirPods Pro 2";
      case 0x0A20: case 0x1F20: return "AirPods Max";
      case 0x1920: case 0x1B20: return "AirPods 4";
      case 0x2720: return "AirPods Pro 3";
      default: return "AirPods";
    }
  }
  static int? Pct(int v) { return v <= 10 ? v * 10 : (int?)null; }

  public static PodsPacket Parse(byte[] b, int rssi) {
    if (b.Length < 9 || b[0] != 0x07) return null;
    bool flip = ((b[5] >> 4) & 2) == 0;
    int hi = b[6] >> 4, lo = b[6] & 15, chg = b[7] >> 4, model = (b[3] << 8) | b[4];
    return new PodsPacket {
      Model = model, Name = ModelName(model), Rssi = rssi,
      Left = Pct(flip ? hi : lo), Right = Pct(flip ? lo : hi), Case = Pct(b[7] & 15),
      ChargeLeft = (chg & (flip ? 2 : 1)) != 0, ChargeRight = (chg & (flip ? 1 : 2)) != 0, ChargeCase = (chg & 4) != 0,
    };
  }

  public string ToJson(string seen) {
    return Json.Obj("model", Model, "name", Name, "left", Left, "right", Right, "case", Case,
      "chargeLeft", ChargeLeft, "chargeRight", ChargeRight, "chargeCase", ChargeCase, "seen", seen);
  }
}

public static class Json {
  public static string Obj(params object[] kv) {
    var sb = new StringBuilder("{");
    for (int i = 0; i < kv.Length; i += 2) {
      if (i > 0) sb.Append(',');
      Str(sb, (string)kv[i]);
      sb.Append(':');
      object v = kv[i + 1];
      if (v == null) sb.Append("null");
      else if (v is bool) sb.Append((bool)v ? "true" : "false");
      else if (v is string) Str(sb, (string)v);
      else sb.Append(Convert.ToString(v, CultureInfo.InvariantCulture));
    }
    return sb.Append('}').ToString();
  }
  static void Str(StringBuilder sb, string s) {
    sb.Append('"');
    foreach (char c in s) {
      if (c == '"' || c == '\\') sb.Append('\\').Append(c);
      else if (c < ' ' || c == '\u2028' || c == '\u2029' || char.IsSurrogate(c)) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
    sb.Append('"');
  }
}
