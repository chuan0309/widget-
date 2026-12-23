// Everything that goes through plain Win32: desktop layer, PnP device list, DualSense battery
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

// Keep a window on the desktop layer
static class DesktopPin {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr FindWindow(string cls, string name);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
  static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int index, IntPtr value);
  [DllImport("user32.dll")]
  static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

  const int GWLP_HWNDPARENT = -8;
  const uint SWP_NOSIZE = 1, SWP_NOMOVE = 2, SWP_NOACTIVATE = 0x10;

  public static void Pin(long handle) {
    IntPtr hwnd = new IntPtr(handle), desktop = FindWindow("Progman", null);
    if (desktop != IntPtr.Zero) SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, desktop);
    SetWindowPos(hwnd, new IntPtr(1) /* HWND_BOTTOM */, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
  }
}

// Is someone using this LAN address right now? Asks on the network (ARP), not the cache.
static class Arp {
  [DllImport("iphlpapi.dll")] static extern int SendARP(uint dest, uint src, byte[] mac, ref int len);

  // MAC address, or null when nobody answers (takes about 3 s then)
  public static string Mac(System.Net.IPAddress ip) {
    var mac = new byte[8];
    int len = mac.Length;
    if (SendARP(BitConverter.ToUInt32(ip.GetAddressBytes(), 0), 0, mac, ref len) != 0 || len < 6) return null;
    return BitConverter.ToString(mac, 0, 6);
  }
}

// The same device list as Get-PnpDevice / Get-PnpDeviceProperty, straight from SetupAPI
// (those cmdlets go through WMI, which is slow and needs PowerShell)
static class Pnp {
  [StructLayout(LayoutKind.Sequential)]
  struct SP_DEVINFO_DATA { public int cbSize; public Guid ClassGuid; public uint DevInst; public IntPtr Reserved; }
  [StructLayout(LayoutKind.Sequential)]
  public struct DEVPROPKEY {
    public Guid fmtid; public uint pid;
    public DEVPROPKEY(string g, uint p) { fmtid = new Guid(g); pid = p; }
  }

  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetupDiClassGuidsFromName(string name, [Out] Guid[] guids, int size, out int required);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr SetupDiGetClassDevs(ref Guid g, IntPtr enumerator, IntPtr hwnd, int flags);
  [DllImport("setupapi.dll", SetLastError = true)]
  static extern bool SetupDiEnumDeviceInfo(IntPtr set, int index, ref SP_DEVINFO_DATA data);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetupDiGetDeviceInstanceId(IntPtr set, ref SP_DEVINFO_DATA data, StringBuilder id, int size, out int required);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetupDiGetDevicePropertyW(IntPtr set, ref SP_DEVINFO_DATA data, ref DEVPROPKEY key, out uint type, byte[] buf, int size, out int required, uint flags);
  [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
  [DllImport("cfgmgr32.dll")] static extern int CM_Get_DevNode_Status(out uint status, out uint problem, uint devInst, uint flags);

  static readonly DEVPROPKEY NAME = new DEVPROPKEY("b725f130-47ef-101a-a5f1-02608c9eebac", 10);
  public static readonly DEVPROPKEY Connected = new DEVPROPKEY("83da6326-97a6-4088-9453-a1923f573b29", 15);
  public static readonly DEVPROPKEY Battery = new DEVPROPKEY("104ea319-6ee2-4701-bd47-8ddbf425bbe5", 2);
  public static readonly DEVPROPKEY Cod = new DEVPROPKEY("2bd67d8b-8beb-48d5-87e0-6cda3428040a", 10); // Bluetooth Class of Device

  const uint DN_HAS_PROBLEM = 0x400;

  // workingOnly: present and without a problem (Get-PnpDevice -PresentOnly with Status OK)
  public static List<Node> List(string className, bool workingOnly, Func<string, bool> wanted, DEVPROPKEY connected, DEVPROPKEY battery, DEVPROPKEY cod) {
    var list = new List<Node>();
    var guids = new Guid[8];
    int n;
    if (!SetupDiClassGuidsFromName(className, guids, guids.Length, out n)) return list;
    for (int g = 0; g < Math.Min(n, guids.Length); g++) {
      IntPtr set = SetupDiGetClassDevs(ref guids[g], IntPtr.Zero, IntPtr.Zero, workingOnly ? 2 /* PRESENT */ : 0);
      // An error must not look like "no devices": the widget would show everything as gone
      if (set == new IntPtr(-1)) throw new System.ComponentModel.Win32Exception();
      try {
        var d = new SP_DEVINFO_DATA();
        d.cbSize = Marshal.SizeOf(d);
        for (int i = 0; SetupDiEnumDeviceInfo(set, i, ref d); i++) {
          int req;
          var id = new StringBuilder(512);
          if (!SetupDiGetDeviceInstanceId(set, ref d, id, id.Capacity, out req)) continue;
          if (wanted != null && !wanted(id.ToString())) continue;
          uint status, problem;
          if (workingOnly && (CM_Get_DevNode_Status(out status, out problem, d.DevInst, 0) != 0 || (status & DN_HAS_PROBLEM) != 0)) continue;
          object bat = Get(set, ref d, battery), c = Get(set, ref d, cod);
          list.Add(new Node {
            Id = id.ToString(),
            Name = Get(set, ref d, NAME) as string,
            Connected = true.Equals(Get(set, ref d, connected)),
            Battery = bat is long ? (int?)(long)bat : null,
            Cod = c as long?,
          });
        }
      } finally { SetupDiDestroyDeviceInfoList(set); }
    }
    return list;
  }

  static object Get(IntPtr set, ref SP_DEVINFO_DATA d, DEVPROPKEY key) {
    uint type;
    int size;
    var b = new byte[1024];
    if (!SetupDiGetDevicePropertyW(set, ref d, ref key, out type, b, b.Length, out size, 0)) return null;
    switch (type) {
      case 0x02: return (long)(sbyte)b[0];
      case 0x03: return (long)b[0];
      case 0x04: return (long)BitConverter.ToInt16(b, 0);
      case 0x05: return (long)BitConverter.ToUInt16(b, 0);
      case 0x06: return (long)BitConverter.ToInt32(b, 0);
      case 0x07: return (long)BitConverter.ToUInt32(b, 0);
      case 0x11: return b[0] != 0;
      case 0x12: return Encoding.Unicode.GetString(b, 0, size).TrimEnd('\0');
      default: return null;
    }
  }
}

// Windows has no battery property for PlayStation controllers; Steam reads it from the
// controller's own input reports. Same here, read-only: open the HID device (shared),
// read a few input reports and take the status byte (layout as in Linux hid-playstation).
// Over Bluetooth the battery is only in the extended 0x31 report, which the controller
// sends after a program like Steam has switched it on; we never switch it ourselves
// (that would stop DirectInput games from seeing the controller).
static class DualSense {
  [DllImport("hid.dll")] static extern void HidD_GetHidGuid(out Guid g);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr SetupDiGetClassDevs(ref Guid g, IntPtr enumerator, IntPtr hwnd, int flags);
  [DllImport("setupapi.dll", SetLastError = true)]
  static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr info, ref Guid g, int index, ref SP_DEVICE_INTERFACE_DATA data);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref SP_DEVICE_INTERFACE_DATA data, IntPtr detail, int size, out int required, IntPtr info);
  [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr sec, uint disposition, uint flags, IntPtr template);

  [StructLayout(LayoutKind.Sequential)]
  struct SP_DEVICE_INTERFACE_DATA { public int cbSize; public Guid InterfaceClassGuid; public int Flags; public IntPtr Reserved; }

  // Battery 0-100 of the first DualSense / DualSense Edge that reports it, or -1
  public static int Battery() {
    Guid g; HidD_GetHidGuid(out g);
    IntPtr set = SetupDiGetClassDevs(ref g, IntPtr.Zero, IntPtr.Zero, 0x12); // PRESENT | DEVICEINTERFACE
    if (set == new IntPtr(-1)) return -1;
    try {
      for (int i = 0; i < 256; i++) {
        SP_DEVICE_INTERFACE_DATA d = new SP_DEVICE_INTERFACE_DATA();
        d.cbSize = Marshal.SizeOf(d);
        if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref g, i, ref d)) break;
        int req;
        SetupDiGetDeviceInterfaceDetail(set, ref d, IntPtr.Zero, 0, out req, IntPtr.Zero);
        if (req <= 0) continue;
        IntPtr buf = Marshal.AllocHGlobal(req);
        string path;
        try {
          Marshal.WriteInt32(buf, IntPtr.Size == 8 ? 8 : 6);
          if (!SetupDiGetDeviceInterfaceDetail(set, ref d, buf, req, out req, IntPtr.Zero)) continue;
          path = Marshal.PtrToStringUni(IntPtr.Add(buf, 4));
        } finally { Marshal.FreeHGlobal(buf); }
        string p = (path ?? "").ToLowerInvariant();
        if (p.IndexOf("054c") < 0 || (p.IndexOf("0ce6") < 0 && p.IndexOf("0df2") < 0)) continue;
        int level = ReadLevel(path);
        if (level >= 0) return level;
      }
    } finally { SetupDiDestroyDeviceInfoList(set); }
    return -1;
  }

  static int ReadLevel(string path) {
    // GENERIC_READ, share read+write, OPEN_EXISTING, FILE_FLAG_OVERLAPPED
    SafeFileHandle h = CreateFile(path, 0x80000000, 3, IntPtr.Zero, 3, 0x40000000, IntPtr.Zero);
    if (h.IsInvalid) return -1;
    try {
      using (FileStream fs = new FileStream(h, FileAccess.Read, 1024, true)) {
        byte[] b = new byte[1024];
        for (int k = 0; k < 6; k++) {
          IAsyncResult ar = fs.BeginRead(b, 0, b.Length, null, null);
          if (!ar.AsyncWaitHandle.WaitOne(400)) return -1; // controller asleep / not sending
          int n = fs.EndRead(ar);
          int status = -1;
          if (b[0] == 0x01 && n >= 54) status = b[53];        // USB: report 0x01, data starts at byte 1
          else if (b[0] == 0x31 && n >= 56) status = b[54];   // Bluetooth extended: data starts at byte 2
          if (status < 0) continue;
          int lvl = status & 0x0F, state = (status & 0xF0) >> 4;
          if (state == 2) return 100;                        // full
          if (state == 0 || state == 1) return Math.Min(lvl * 10 + 5, 100);
        }
      }
    } catch { }
    return -1;
  }
}
