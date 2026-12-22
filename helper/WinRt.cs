// The parts that need WinRT: LE battery service, AirPods advertisements, now playing (Spotify)
using System;
using System.Collections.Concurrent;
using System.IO;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;

static class Rt {
  // Never hang the loop on a sleepy device: default(T) after 5 s
  public static T Wait<T>(IAsyncOperation<T> op) {
    var t = op.AsTask();
    return t.Wait(5000) ? t.Result : default(T);
  }
}

static class Gatt {
  static readonly Guid Service = new Guid("0000180f-0000-1000-8000-00805f9b34fb");
  static readonly Guid Level = new Guid("00002a19-0000-1000-8000-00805f9b34fb");

  public static int? Battery(string mac) {
    try {
      using (var dev = Rt.Wait(BluetoothLEDevice.FromBluetoothAddressAsync(Convert.ToUInt64(mac, 16)))) {
        if (dev == null) return null;
        // Cached: don't make the device re-discover its services (that can drop/redo the connection)
        var svcs = Rt.Wait(dev.GetGattServicesForUuidAsync(Service, BluetoothCacheMode.Cached));
        if (svcs == null || svcs.Services.Count == 0) return null;
        try {
          var chars = Rt.Wait(svcs.Services[0].GetCharacteristicsForUuidAsync(Level, BluetoothCacheMode.Cached));
          if (chars == null || chars.Characteristics.Count == 0) return null;
          var read = Rt.Wait(chars.Characteristics[0].ReadValueAsync(BluetoothCacheMode.Uncached));
          if (read == null || read.Value == null || read.Value.Length < 1) return null;
          int level = read.Value.GetByte(0);
          return level <= 100 ? level : (int?)null;
        } finally {
          foreach (var s in svcs.Services) try { s.Dispose(); } catch { }
        }
      }
    } catch { return null; }
  }
}

// Listens for the packets described at PodsPacket. Several nearby AirPods: keep the strongest signal.
class Pods {
  struct Adv { public byte[] Data; public int Rssi; }
  readonly BluetoothLEAdvertisementWatcher watcher = new BluetoothLEAdvertisementWatcher { ScanningMode = BluetoothLEScanningMode.Passive };
  readonly ConcurrentQueue<Adv> queue = new ConcurrentQueue<Adv>();
  PodsPacket best;
  DateTime bestAt, retry;
  public bool On { get; private set; }

  public Pods() {
    watcher.Received += (w, a) => {
      try {
        foreach (var m in a.Advertisement.ManufacturerData)
          if (m.CompanyId == 0x004C && m.Data.Length >= 9 && m.Data.GetByte(0) == 0x07 && queue.Count < 200)
            queue.Enqueue(new Adv { Data = m.Data.ToArray(), Rssi = a.RawSignalStrengthInDBm });
      } catch { }
    };
  }

  public void Set(bool on) {
    if (on == On) return;
    On = on;
    try {
      if (on) watcher.Start();
      else {
        watcher.Stop();
        Adv x;
        while (queue.TryDequeue(out x)) { }
      }
    } catch { }
  }

  // JSON of the best AirPods when there was news, else null
  public string Update() {
    if (!On) return null;
    DateTime now = DateTime.Now;
    // Bluetooth turned off and on again: the watcher stops ("Aborted"); start it again
    if (watcher.Status == BluetoothLEAdvertisementWatcherStatus.Aborted && now >= retry) {
      retry = now.AddSeconds(30);
      try { watcher.Start(); } catch { }
    }
    bool updated = false;
    Adv x;
    while (queue.TryDequeue(out x)) {
      var p = PodsPacket.Parse(x.Data, x.Rssi);
      if (p == null || (p.Left == null && p.Right == null)) continue;
      // keep the strongest AirPods; switch to a weaker one only after 30 s without the strong one
      if (best != null && p.Rssi < best.Rssi - 3 && (now - bestAt).TotalSeconds <= 30) continue;
      best = p;
      bestAt = now;
      updated = true;
    }
    // seen changes once a minute so main.js knows they are still around
    return updated ? best.ToJson(bestAt.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture)) : null;
  }
}

// Reads the same "Global System Media Transport Controls" the volume flyout uses. No login needed.
class Media {
  GlobalSystemMediaTransportControlsSessionManager mgr;
  DateTime retry;
  string key = "";
  int artTries; // -1: this song's art was sent

  public void Reset() { key = ""; }

  static bool IsSpotify(GlobalSystemMediaTransportControlsSession s) {
    return s != null && (s.SourceAppUserModelId ?? "").IndexOf("spotify", StringComparison.OrdinalIgnoreCase) >= 0;
  }

  // Avoid fetching metadata and artwork from unrelated players
  GlobalSystemMediaTransportControlsSession Session() {
    foreach (var s in mgr.GetSessions()) if (IsSpotify(s)) return s;
    var c = mgr.GetCurrentSession();
    return IsSpotify(c) ? c : null;
  }

  // Loaded only once the music widget is shown
  bool Ready() {
    if (mgr != null) return true;
    if (DateTime.Now < retry) return false;
    retry = DateTime.Now.AddSeconds(30);
    try { mgr = Rt.Wait(GlobalSystemMediaTransportControlsSessionManager.RequestAsync()); }
    catch (Exception e) { Program.Warn("media manager failed: " + e.GetBaseException().Message); }
    return mgr != null;
  }

  public void Update(Action<string, string> emit) {
    if (!Ready()) return;
    var s = Session();
    if (s == null) { emit("media", "{\"none\":true}"); key = ""; return; }
    var p = Rt.Wait(s.TryGetMediaPropertiesAsync());
    if (p == null) return;
    var pb = s.GetPlaybackInfo();
    var tl = s.GetTimelineProperties();
    string k = s.SourceAppUserModelId + "|" + p.Title + "|" + p.Artist;
    if (k != key) { key = k; artTries = 0; }
    // album art only until we have it for this song (it is big); retry for ~8 s because Spotify
    // often hands the picture over a moment after the song changes
    if (artTries >= 0 && artTries < 8) {
      artTries++;
      string art = Thumb(p.Thumbnail);
      if (art != null) { artTries = -1; emit("mart", Json.Obj("key", k, "art", art)); }
    }
    emit("media", Json.Obj(
      "key", k, "app", s.SourceAppUserModelId ?? "", "title", p.Title ?? "", "artist", p.Artist ?? "", "album", p.AlbumTitle ?? "",
      "playing", pb.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing,
      "pos", Math.Round(tl.Position.TotalSeconds, 1), "dur", Math.Round((tl.EndTime - tl.StartTime).TotalSeconds, 1),
      "upd", tl.LastUpdatedTime.ToUnixTimeMilliseconds(),
      "canPrev", pb.Controls.IsPreviousEnabled, "canNext", pb.Controls.IsNextEnabled));
  }

  public void Command(string cmd) {
    try {
      var s = Ready() ? Session() : null;
      if (s == null) return;
      if (cmd == "toggle") Rt.Wait(s.TryTogglePlayPauseAsync());
      else if (cmd == "play") Rt.Wait(s.TryPlayAsync());
      else if (cmd == "pause") Rt.Wait(s.TryPauseAsync());
      else if (cmd == "next") Rt.Wait(s.TrySkipNextAsync());
      else if (cmd == "prev") Rt.Wait(s.TrySkipPreviousAsync());
    } catch { }
  }

  // Album art -> data: URL
  static string Thumb(IRandomAccessStreamReference r) {
    if (r == null) return null;
    try {
      using (var st = Rt.Wait(r.OpenReadAsync())) {
        if (st == null) { Program.Warn("media art: open timed out"); return null; }
        string ct = (st.ContentType ?? "").StartsWith("image/", StringComparison.OrdinalIgnoreCase) ? st.ContentType : "image/jpeg";
        using (var ms = new MemoryStream()) {
          // the .NET wrapper does not need the stream to know its size up front
          st.AsStreamForRead().CopyTo(ms);
          if (ms.Length == 0) { Program.Warn("media art: empty"); return null; }
          return ms.Length > 3 << 20 ? null : "data:" + ct + ";base64," + Convert.ToBase64String(ms.GetBuffer(), 0, (int)ms.Length);
        }
      }
    } catch (Exception e) { Program.Warn("media art failed: " + e.GetBaseException().Message); return null; }
  }
}
