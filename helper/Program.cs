// Glass Widgets background helper (replaces helper.ps1, which PowerShell alone made ~95 MB).
// Same protocol as helper.ps1, which stays as the fallback when this exe cannot run.
//
// Prints "<kind> <json>" whenever something changes: bt, inzone, pods, media, mart; and "hb" every 8 s
// (heartbeat with our own memory use in MB; main.js restarts us if it stops).
// Reads from stdin: "pin <hwnd>", "pods on|off", "media on|off", "media toggle|play|pause|next|prev",
// "arp <ipv4>" (only here, not in helper.ps1): answers with arp {"ip":…,"mac":… or null}.
// It only reads system state, except for pin and the media buttons.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;

static class Program {
  const int PollSeconds = 8, GattEverySeconds = 120, DualSenseEverySeconds = 60, GcSeconds = 60;

  static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
  static StreamWriter stdout, stderr;
  static readonly Dictionary<string, string> last = new Dictionary<string, string>();

  static readonly ConcurrentQueue<string> answers = new ConcurrentQueue<string>(); // from other threads; only the loop writes to stdout
  static readonly ConcurrentQueue<string> lines = new ConcurrentQueue<string>();
  static readonly AutoResetEvent wake = new AutoResetEvent(false);
  static volatile bool closed;

  static Pods pods;
  static Media media;

  public static void Warn(string s) { try { stderr.WriteLine(s); } catch { } }

  static void Emit(string kind, string json) {
    if (kind != "mart") { // art is sent once per track; don't keep its base64 copy
      string old;
      if (last.TryGetValue(kind, out old) && old == json) return;
      last[kind] = json;
    }
    stdout.WriteLine(kind + " " + json);
  }

  static int Main(string[] args) {
    stdout = new StreamWriter(Console.OpenStandardOutput(), Utf8) { AutoFlush = true, NewLine = "\n" };
    stderr = new StreamWriter(Console.OpenStandardError(), Utf8) { AutoFlush = true, NewLine = "\n" };
    if (args.Length == 2 && args[0] == "--dump") return Dump(args[1]);

    // Background helper: never compete with the widgets' animations for the CPU
    try { using (var me = Process.GetCurrentProcess()) me.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }

    // stdin on its own thread; the main loop picks up finished lines without waiting
    new Thread(() => {
      try {
        var r = new StreamReader(Console.OpenStandardInput(), Utf8);
        string l;
        while ((l = r.ReadLine()) != null) { lines.Enqueue(l); wake.Set(); }
      } catch { }
      closed = true;
      wake.Set();
    }) { IsBackground = true }.Start();

    try { Loop(); } catch (IOException) { } // main.js went away while we were writing
    return 0;
  }

  static void Loop() {
    DateTime btDue = DateTime.MinValue, mediaDue = DateTime.MinValue, gcDue = DateTime.UtcNow.AddSeconds(GcSeconds);
    bool mediaOn = false, hasBuds = false;
    while (true) {
      string line;
      while (lines.TryDequeue(out line)) {
        string[] w = line.Trim().Split(' ');
        if (w.Length != 2) continue;
        long hwnd;
        IPAddress ip;
        if (w[0] == "pin" && long.TryParse(w[1], out hwnd)) { try { DesktopPin.Pin(hwnd); } catch { } }
        else if (w[0] == "arp" && IPAddress.TryParse(w[1], out ip) && ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork) {
          string asked = w[1];
          IPAddress target = ip;
          ThreadPool.QueueUserWorkItem(_ => { // waits up to 3 s when nobody is there
            string mac = null;
            try { mac = Arp.Mac(target); } catch { }
            answers.Enqueue("arp " + Json.Obj("ip", asked, "mac", mac));
            wake.Set();
          });
        } else if (w[0] == "pods") Try("pods", () => SetPods(w[1] == "on"));
        else if (w[0] == "media" && (w[1] == "on" || w[1] == "off")) {
          if (mediaOn == (w[1] == "on")) continue;
          mediaOn = !mediaOn;
          last.Remove("media");
          mediaDue = DateTime.MinValue;
          if (media != null) Try("media", ResetMedia);
        } else if (w[0] == "media") {
          last.Remove("media"); // confirm the optimistic UI even if the command fails
          Try("media", () => MediaCommand(w[1]));
          mediaDue = DateTime.MinValue; // report the new state right away
        }
      }
      while (answers.TryDequeue(out line)) stdout.WriteLine(line);
      if (closed && lines.IsEmpty) return;

      if (DateTime.UtcNow >= btDue) {
        // Report failures; otherwise the widget silently keeps showing an old list
        Try("bt", () => {
          var list = ReadDevices();
          Emit("bt", Devices.ToJson(list));
          hasBuds = list.Any(d => d.Id == "USB-INZONEBUDS");
        });
        using (var me = Process.GetCurrentProcess())
          stdout.WriteLine("hb " + Json.Obj("mb", me.WorkingSet64 >> 20, "priv", me.PrivateMemorySize64 >> 20));
        btDue = DateTime.UtcNow.AddSeconds(PollSeconds);
      }
      // .NET waits for garbage about the size of the CPU's L3 cache before collecting: on a 96 MB cache this
      // tiny heap (3 MB in use) grew to 50+ MB and kept thousands of handles. Collecting it takes a few ms.
      if (DateTime.UtcNow >= gcDue) {
        GC.Collect();
        gcDue = DateTime.UtcNow.AddSeconds(GcSeconds);
      }
      Try("inzone", () => {
        string snapshot = Inzone.Tick(hasBuds);
        if (snapshot != null) Emit("inzone", snapshot);
      });
      if (pods != null) Try("pods", UpdatePods);
      if (mediaOn && DateTime.UtcNow >= mediaDue) {
        Try("media", UpdateMedia);
        mediaDue = DateTime.UtcNow.AddSeconds(1);
      }
      // Wake on stdin/EOF or the next poll; advertisements are queued and looked at twice a second
      DateTime next = mediaOn && mediaDue < btDue ? mediaDue : btDue;
      double ms = (next - DateTime.UtcNow).TotalMilliseconds;
      if (hasBuds) ms = Math.Min(ms, Inzone.WaitMs);
      wake.WaitOne((int)Math.Ceiling(Math.Max(1, Math.Min(PodsOn() ? 500 : PollSeconds * 1000, ms))));
    }
  }

  static readonly HashSet<string> warned = new HashSet<string>();
  static void Try(string what, Action a) {
    try { a(); }
    catch (IOException) { throw; }
    catch (Exception e) {
      string s = what + " failed: " + e.GetBaseException().Message;
      if (warned.Count < 50 && warned.Add(s)) Warn(s); // once each: some of these repeat every second
    }
  }

  // Separate methods: if a WinRT type is missing on this Windows, only that feature fails
  [MethodImpl(MethodImplOptions.NoInlining)]
  static void SetPods(bool on) { if (pods == null) { if (!on) return; pods = new Pods(); } pods.Set(on); }
  static bool PodsOn() { return pods != null && IsPodsOn(); }
  [MethodImpl(MethodImplOptions.NoInlining)] static bool IsPodsOn() { return pods.On; }
  [MethodImpl(MethodImplOptions.NoInlining)] static void UpdatePods() { string j = pods.Update(); if (j != null) Emit("pods", j); }
  [MethodImpl(MethodImplOptions.NoInlining)] static void ResetMedia() { media.Reset(); }
  [MethodImpl(MethodImplOptions.NoInlining)] static void UpdateMedia() { if (media == null) media = new Media(); media.Update(Emit); }
  [MethodImpl(MethodImplOptions.NoInlining)] static void MediaCommand(string cmd) { if (media == null) media = new Media(); media.Command(cmd); }
  [MethodImpl(MethodImplOptions.NoInlining)] static int? ReadGatt(string mac) { return Gatt.Battery(mac); }

  static readonly Dictionary<string, KeyValuePair<DateTime, int?>> gattCache = new Dictionary<string, KeyValuePair<DateTime, int?>>();
  static DateTime dsAt = DateTime.MinValue;
  static string dsId;
  static int dsLevel = -1;

  static List<Device> ReadDevices() {
    Func<string, bool> hasMac = id => Devices.Mac(id) != null;
    var nodes = Pnp.List("Bluetooth", false, hasMac, Pnp.Connected, Pnp.Battery, Pnp.Cod);
    nodes.AddRange(Pnp.List("BTHLEDevice", false, hasMac, Pnp.Connected, Pnp.Battery, Pnp.Cod));
    // Forget cached readings of devices that were removed (keep them across short drops)
    var macs = new HashSet<string>(nodes.Select(n => Devices.Mac(n.Id)));
    foreach (string k in gattCache.Keys.Where(k => !macs.Contains(k)).ToList()) gattCache.Remove(k);

    return Devices.Build(nodes, Pnp.List("AudioEndpoint", true, null, Pnp.Connected, Pnp.Battery, Pnp.Cod),
      mac => {
        KeyValuePair<DateTime, int?> c;
        if (!gattCache.TryGetValue(mac, out c) || (DateTime.UtcNow - c.Key).TotalSeconds >= GattEverySeconds) {
          int? level = null;
          try { level = ReadGatt(mac); } catch { }
          gattCache[mac] = c = new KeyValuePair<DateTime, int?>(DateTime.UtcNow, level);
        }
        return c.Value;
      },
      id => {
        if (id != dsId || (DateTime.UtcNow - dsAt).TotalSeconds >= DualSenseEverySeconds) {
          dsId = id;
          dsLevel = -1;
          try { dsLevel = DualSense.Battery(); } catch { }
          dsAt = DateTime.UtcNow;
        }
        return dsLevel;
      });
  }

  // For the CI test: list a device class with properties every device has, in the same slots as
  // connected / battery / cod, so it can be compared with Get-PnpDevice without any Bluetooth
  static int Dump(string cls) {
    var present = new Pnp.DEVPROPKEY("540b947e-8b40-45bc-a8a2-6a0b894cbda2", 5);
    var problem = new Pnp.DEVPROPKEY("4340a6c5-93fa-4706-972c-7b648008a5a7", 3);
    var status = new Pnp.DEVPROPKEY("4340a6c5-93fa-4706-972c-7b648008a5a7", 2);
    foreach (bool working in new[] { false, true })
      foreach (Node n in Pnp.List(cls, working, null, present, problem, status))
        stdout.WriteLine(Json.Obj("working", working, "id", n.Id, "name", n.Name, "present", n.Connected, "problem", n.Battery, "status", n.Cod));
    return 0;
  }
}
