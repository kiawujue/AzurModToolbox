# Live Mod control: talks to the loader DLL in the running game over its "Rocket" shared memory (4 KB).
# Started by src/main/mods/live.ts and kept alive; runs the stdin/stdout loop inside compiled C# to avoid
# per-request PowerShell/JSON overhead. Each command opens, uses and closes the mapping handle (~20 us) so no
# stale kernel section handle lingers after the game exits.
# Line protocol (UTF-8, tab-separated):
#   request:  <id>\tprobe | reload | ini\t<path> | key\t<target> | cycle\t<target>\t<varLower>\t<value>\t<maxSteps> | exit
#   reply:    0\tready | <id>\tok\t<result> | <id>\terr\t<message>
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$cp = New-Object System.CodeDom.Compiler.CompilerParameters
$cp.CompilerOptions = '/unsafe'
[void]$cp.ReferencedAssemblies.Add('System.dll')

Add-Type -CompilerParameters $cp -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class AzurModLive {
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Ansi)] static extern IntPtr OpenFileMappingA(uint access, bool inherit, string name);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr MapViewOfFile(IntPtr h, uint access, uint hi, uint lo, UIntPtr size);
  [DllImport("kernel32", SetLastError = true)] static extern bool UnmapViewOfFile(IntPtr p);
  [DllImport("kernel32", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
  [DllImport("winmm")] static extern uint timeBeginPeriod(uint period);
  [DllImport("winmm")] static extern uint timeEndPeriod(uint period);

  const uint FILE_MAP_WRITE = 2, FILE_MAP_READ = 4;

  static string OpenMapping(out IntPtr map, out IntPtr view, out int size) {
    map = IntPtr.Zero; view = IntPtr.Zero; size = 0;
    map = OpenFileMappingA(FILE_MAP_WRITE | FILE_MAP_READ, false, "Rocket");
    if (map == IntPtr.Zero) return "nomap:" + Marshal.GetLastWin32Error();
    int[] sizes = new int[] { 4096, 256 };
    for (int i = 0; i < sizes.Length; i++) {
      view = MapViewOfFile(map, FILE_MAP_WRITE | FILE_MAP_READ, 0, 0, (UIntPtr)sizes[i]);
      if (view != IntPtr.Zero) { size = sizes[i]; return "ok:" + size; }
    }
    int err = Marshal.GetLastWin32Error();
    CloseHandle(map); map = IntPtr.Zero;
    return "noview:" + err;
  }

  static void CloseMapping(IntPtr map, IntPtr view) {
    if (view != IntPtr.Zero) UnmapViewOfFile(view);
    if (map != IntPtr.Zero) CloseHandle(map);
  }

  static byte State(IntPtr view) { return Marshal.ReadByte(view, 0); }
  static bool Idle(IntPtr view) { byte s = State(view); return s == 0 || s == (byte)'0'; }

  // Payload first, then bytes 0..3 in one interlocked exchange (full barrier on x64 pagefile-backed RAM).
  static void Publish(IntPtr view, byte[] msg) {
    for (int i = 4; i < msg.Length; i++) Marshal.WriteByte(view, i, msg[i]);
    Marshal.WriteByte(view, Math.Max(4, msg.Length), 0);
    int head = 0;
    for (int i = 0; i < 4; i++) head |= (i < msg.Length ? msg[i] : 0) << (8 * i);
    unsafe { Interlocked.Exchange(ref *(int*)view.ToPointer(), head); }
  }

  static string ReadText(IntPtr view, int size) {
    Thread.MemoryBarrier();
    var bytes = new List<byte>(128);
    for (int i = 0; i < size; i++) {
      byte b = Marshal.ReadByte(view, i);
      if (b == 0) break;
      bytes.Add(b);
    }
    return Encoding.UTF8.GetString(bytes.ToArray());
  }

  // This helper is the only client and runs one command at a time, so a reply ('o'k / 'n'f) still sitting in the
  // slot when a new command starts was left by a command that timed out: nobody else will clear it.
  static bool IsReply(byte s) { return s == (byte)'o' || s == (byte)'n'; }

  static bool WaitIdle(IntPtr view, int ms) {
    if (IsReply(State(view))) Publish(view, new byte[] { (byte)'0', 0 });
    if (Idle(view)) return true;
    var sw = Stopwatch.StartNew();
    while (!Idle(view)) {
      if (IsReply(State(view))) { Publish(view, new byte[] { (byte)'0', 0 }); continue; }
      if (sw.ElapsedMilliseconds >= ms) return false;
      Thread.Sleep(1);
    }
    return true;
  }

  public static string Probe() {
    IntPtr map, view; int size;
    string status = OpenMapping(out map, out view, out size);
    CloseMapping(map, view);
    return status;
  }

  public static string Reload(int ms) {
    IntPtr map, view; int size;
    string status = OpenMapping(out map, out view, out size);
    if (!status.StartsWith("ok:")) return status;
    timeBeginPeriod(1);
    try {
      if (!WaitIdle(view, 300)) return "busy";
      Publish(view, new byte[] { (byte)'1', 0 });
      var sw = Stopwatch.StartNew();
      while (State(view) == (byte)'1') {
        if (sw.ElapsedMilliseconds >= ms) return "timeout";
        Thread.Sleep(1);
      }
      return "ok";
    } finally {
      timeEndPeriod(1);
      CloseMapping(map, view);
    }
  }

  static string AskOnView(IntPtr view, int size, string command, int ms) {
    if (size < 4096) return "v1";
    if (!WaitIdle(view, 300)) return "busy";
    byte[] body = Encoding.UTF8.GetBytes(command);
    if (body.Length >= size - 8) return "toolong";
    byte[] msg = new byte[body.Length + 1];
    Array.Copy(body, msg, body.Length);
    Publish(view, msg);
    byte first = msg[0];
    var sw = Stopwatch.StartNew();
    while (true) {
      byte s = State(view);
      if (s != first && s != (byte)'2') break;
      if (sw.ElapsedMilliseconds >= ms) {
        byte now = State(view);
        if (now == first) { Publish(view, new byte[] { (byte)'0', 0 }); return "timeout"; }
        // '2': the game took the command and is still working on it (e.g. a loading screen). Give it a grace period
        // to answer so the slot is freed now; a later reply is reclaimed by WaitIdle before the next command.
        var grace = Stopwatch.StartNew();
        while (State(view) == (byte)'2' && grace.ElapsedMilliseconds < 1000) Thread.Sleep(1);
        if (IsReply(State(view))) Publish(view, new byte[] { (byte)'0', 0 });
        return "timeout";
      }
      Thread.Sleep(1);
    }
    string reply = ReadText(view, size);
    Publish(view, new byte[] { (byte)'0', 0 });
    return reply;
  }

  public static string Ask(string command, int ms) {
    IntPtr map, view; int size;
    string status = OpenMapping(out map, out view, out size);
    if (!status.StartsWith("ok:")) return status;
    timeBeginPeriod(1);
    try {
      return AskOnView(view, size, command, ms);
    } finally {
      timeEndPeriod(1);
      CloseMapping(map, view);
    }
  }

  static bool SameValue(string actual, string desired) {
    if (actual == desired) return true;
    double a, b;
    if (double.TryParse(actual, NumberStyles.Float, CultureInfo.InvariantCulture, out a) &&
        double.TryParse(desired, NumberStyles.Float, CultureInfo.InvariantCulture, out b)) {
      return Math.Abs(a - b) < 1e-6;
    }
    return false;
  }

  static bool ReplyHasChanged(string reply) {
    string[] parts = reply.Split('|');
    for (int i = 1; i < parts.Length; i++) {
      if (parts[i].StartsWith("changed:")) return parts[i].Substring(8).Trim() == "1";
    }
    return false;
  }

  static bool ReplyMatchesVar(string reply, string varLower, string desired) {
    string[] parts = reply.Split('|');
    for (int i = 1; i < parts.Length; i++) {
      if (!parts[i].StartsWith("vars:")) continue;
      string[] pairs = parts[i].Substring(5).Split(';');
      for (int j = 0; j < pairs.Length; j++) {
        int at = pairs[j].IndexOf('=');
        if (at <= 0) continue;
        string name = Uri.UnescapeDataString(pairs[j].Substring(0, at));
        if (name.StartsWith("$")) name = name.Substring(1);
        int slash = name.LastIndexOf('\\');
        if (slash >= 0) name = name.Substring(slash + 1);
        if (name.ToLowerInvariant() == varLower) {
          string val = Uri.UnescapeDataString(pairs[j].Substring(at + 1));
          return SameValue(val, desired);
        }
      }
    }
    return false;
  }

  // Cycles one [Key...] section directly on the open view until varLower reaches desired (or stops on nf / changed:0).
  public static string Cycle(string target, string varLower, string desired, int maxSteps) {
    IntPtr map, view; int size;
    string status = OpenMapping(out map, out view, out size);
    if (!status.StartsWith("ok:")) return status;
    if (size < 4096) { CloseMapping(map, view); return "v1"; }
    timeBeginPeriod(1);
    try {
      string cmd = "key:" + target;
      string last = "nf";
      for (int step = 0; step < maxSteps; step++) {
        last = AskOnView(view, size, cmd, 1500);
        if (!last.StartsWith("ok")) return last;
        if (!ReplyHasChanged(last)) return last;
        if (ReplyMatchesVar(last, varLower, desired)) return last;
      }
      return last;
    } finally {
      timeEndPeriod(1);
      CloseMapping(map, view);
    }
  }

  static string Clean(string s) {
    if (s == null) return "";
    return s.Replace('\r', ' ').Replace('\n', ' ').Replace('\t', ' ');
  }

  public static void RunLoop() {
    Console.Out.WriteLine("0\tready");
    Console.Out.Flush();
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      if (line.Length > 0 && line[0] == '\uFEFF') line = line.Substring(1);
      if (line.Length == 0) continue;
      string[] parts = line.Split('\t');
      if (parts.Length < 2) continue;
      string id = parts[0];
      string op = parts[1];
      try {
        string result;
        if (op == "probe" || op == "open") {
          result = Probe();
        } else if (op == "reload") {
          result = Reload(5000);
        } else if (op == "key") {
          result = Ask("key:" + (parts.Length > 2 ? parts[2] : ""), 1500);
        } else if (op == "ini") {
          result = Ask("ini:" + (parts.Length > 2 ? parts[2] : ""), 800);
        } else if (op == "cycle") {
          string target = parts.Length > 2 ? parts[2] : "";
          string varLower = parts.Length > 3 ? parts[3] : "";
          string desired = parts.Length > 4 ? parts[4] : "";
          int maxSteps = 1;
          if (parts.Length > 5) int.TryParse(parts[5], out maxSteps);
          if (maxSteps < 1) maxSteps = 1;
          if (maxSteps > 32) maxSteps = 32;
          result = Cycle(target, varLower, desired, maxSteps);
        } else if (op == "exit") {
          Console.Out.WriteLine(id + "\tok\tok");
          Console.Out.Flush();
          return;
        } else {
          Console.Out.WriteLine(id + "\terr\tunknown op");
          Console.Out.Flush();
          continue;
        }
        Console.Out.WriteLine(id + "\tok\t" + Clean(result));
        Console.Out.Flush();
      } catch (Exception ex) {
        Console.Out.WriteLine(id + "\terr\t" + Clean(ex.Message));
        Console.Out.Flush();
      }
    }
  }
}
'@

[AzurModLive]::RunLoop()
