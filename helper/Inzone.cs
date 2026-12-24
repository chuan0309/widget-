// INZONE Buds WF-G700N USB receiver. Query battery only; no pairing or audio settings.
// Packet layout: https://github.com/kinako19/inzone-buds-battery-tray/blob/main/docs/protocol-notes.md
// Shared by glass-helper.exe and the Windows PowerShell fallback (.NET Framework, C# 5).
using System;
using System.IO;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class Inzone {
  const int Size = 64;
  static ushort sequence;
  static Task<int?[]> pending;
  static bool live, missed;
  static string channel;
  static DateTime due;

  [DllImport("hid.dll")] static extern void HidD_GetHidGuid(out Guid guid);
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)]
  static extern int CM_Get_Device_Interface_List_Size(out int length, ref Guid guid, string device, int flags);
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)]
  static extern int CM_Get_Device_Interface_List(ref Guid guid, string device, [Out] char[] paths, int length, int flags);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
  static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, int mode, uint flags, IntPtr template);
  [DllImport("kernel32.dll")] static extern bool CancelIoEx(SafeFileHandle file, IntPtr overlapped);
  [DllImport("hid.dll")] static extern bool HidD_GetPreparsedData(SafeFileHandle file, out IntPtr data);
  [DllImport("hid.dll")] static extern bool HidD_FreePreparsedData(IntPtr data);
  [DllImport("hid.dll")] static extern int HidP_GetCaps(IntPtr data, [Out] ushort[] caps);

  // Only open the vendor collection for I/O. Media controls use the same VID/PID.
  static bool IsBatteryChannel(string path) {
    using (var info = CreateFile(path, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
      IntPtr data;
      if (info.IsInvalid || !HidD_GetPreparsedData(info, out data)) return false;
      try {
        var caps = new ushort[32];
        return HidP_GetCaps(data, caps) == 0x110000 && caps[1] == 0xff04 && caps[2] == Size && caps[3] == Size;
      } finally { HidD_FreePreparsedData(data); }
    }
  }

  static byte Sum(byte[] bytes, int end) {
    int sum = 0;
    for (int i = 6; i < end; ++i) sum += bytes[i];
    return unchecked((byte)sum);
  }

  public static int?[] Parse(byte[] b, int count, ushort tx) {
    if (b == null || count < 20 || count > b.Length || b[0] != 2 || b[1] != 18 ||
        b[2] != 4 || b[3] != 255 || b[4] != 15 || b[6] != 0x96 || b[7] != 0xc3 ||
        b[8] != 0x14 || b[9] != 4 || b[10] != 0x10 || (b[11] | b[12] << 8) != tx ||
        b[19] != Sum(b, 19)) return null;
    // Left, right, case. 0xff means unavailable. Do not infer charging from a missing earbud.
    var levels = new int?[3];
    for (int i = 0; i < 3; ++i) {
      byte value = b[14 + i * 2];
      if (value <= 100) levels[i] = value;
    }
    return levels;
  }

  static int?[] Query(string path) {
    using (var file = CreateFile(path, 0xc0000000, 3, IntPtr.Zero, 3, 0x40000000, IntPtr.Zero)) {
      if (file.IsInvalid) { channel = null; return null; }
      using (var stream = new FileStream(file, FileAccess.ReadWrite, Size, true)) {
        if (++sequence == 0) sequence = 1;
        var request = new byte[Size];
        byte[] header = { 2, 12, 1, 0, 0xfc, 8, 0x96, 0xc3, 0x41, 4, 1, (byte)sequence, (byte)(sequence >> 8) };
        header.CopyTo(request, 0);
        request[13] = Sum(request, 13);
        var write = stream.BeginWrite(request, 0, Size, null, null);
        if (!write.AsyncWaitHandle.WaitOne(400)) { CancelIoEx(file, IntPtr.Zero); return null; }
        stream.EndWrite(write);
        stream.Flush();
        var response = new byte[Size];
        var timer = System.Diagnostics.Stopwatch.StartNew();
        while (timer.ElapsedMilliseconds < 1000) {
          var read = stream.BeginRead(response, 0, Size, null, null);
          if (!read.AsyncWaitHandle.WaitOne(Math.Max(1, 1000 - (int)timer.ElapsedMilliseconds))) {
            CancelIoEx(file, IntPtr.Zero);
            return null;
          }
          int n = stream.EndRead(read);
          if (n == 0) return null;
          var result = Parse(response, n, sequence);
          if (result != null) return result;
        }
        return null;
      }
    }
  }

  static int?[] Poll() {
    if (channel != null) return Query(channel);
    Guid hid;
    HidD_GetHidGuid(out hid);
    int n;
    if (CM_Get_Device_Interface_List_Size(out n, ref hid, null, 0) != 0 || n < 2) return null;
    var paths = new char[n];
    if (CM_Get_Device_Interface_List(ref hid, null, paths, n, 0) != 0) return null;
    foreach (string path in new string(paths).Split('\0')) {
      if (path.StartsWith(@"\\?\hid#vid_054c&pid_0ec2&", StringComparison.OrdinalIgnoreCase) && IsBatteryChannel(path))
        return Query(channel = path);
    }
    return null;
  }

  // The receiver stays plugged in when both buds sleep. Never block media or the main helper loop.
  public static int WaitMs {
    get { return pending != null ? 250 : Math.Max(1, (int)Math.Min(8000, (due - DateTime.UtcNow).TotalMilliseconds)); }
  }

  public static string Tick(bool present) {
    if (!present) {
      if (pending != null && !pending.IsCompleted) return null;
      pending = null;
      channel = null;
      live = missed = false;
      due = DateTime.MinValue;
      return "null";
    }
    if (pending == null) {
      if (DateTime.UtcNow >= due) pending = Task.Run(() => {
        try { return Poll(); }
        catch (IOException) { channel = null; return null; }
        catch (UnauthorizedAccessException) { channel = null; return null; }
      });
      return null;
    }
    if (!pending.IsCompleted) return null;
    var values = pending.Status == TaskStatus.RanToCompletion ? pending.Result : null;
    pending = null;
    due = DateTime.UtcNow.AddSeconds(4);
    if (values == null && live && !missed) { missed = true; return null; }
    missed = false;
    live = values != null;
    if (!live) return "null";
    return "[" + string.Join(",", Array.ConvertAll(values, v => v.HasValue ? v.Value.ToString() : "null")) + "]";
  }
}
