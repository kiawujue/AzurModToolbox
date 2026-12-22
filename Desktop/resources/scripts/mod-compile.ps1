# Compiles the HLSL shaders of a Mod ahead of time, so the loader DLL in the running game finds its cache file and does
# not compile on the render thread (some Mods take over a minute there, and the game hangs for that long).
# Started by src/main/mods/shaders.ts. Same call as 3DMigoto: entry "main", D3DCOMPILE_OPTIMIZATION_LEVEL3 (0x8000), no
# macros. The cache is <name>.<model>.8000.bin next to the source, with the source's modification time.
#   stdin:  one "<hlsl path>\t<shader model>" per line (UTF-8), then end of input
#   stdout: one "ok\t<ms>\t<path>" or "err\t<message>\t<path>" per line
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# The game may be running: give it the CPU first.
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

public static class AzurModCompile {
  [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
  [DllImport("d3dcompiler_47.dll", CharSet = CharSet.Ansi)]
  static extern int D3DCompile(byte[] src, UIntPtr size, string name, IntPtr macros, IntPtr include, string entry, string model, uint flags1, uint flags2, out IntPtr code, out IntPtr errors);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate IntPtr GetPointer(IntPtr self);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate UIntPtr GetSize(IntPtr self);

  static byte[] Take(IntPtr blob) {
    if (blob == IntPtr.Zero) return new byte[0];
    IntPtr table = Marshal.ReadIntPtr(blob);
    var pointer = (GetPointer)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table, 3 * IntPtr.Size), typeof(GetPointer));
    var size = (GetSize)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table, 4 * IntPtr.Size), typeof(GetSize));
    byte[] data = new byte[(int)size(blob).ToUInt32()];
    Marshal.Copy(pointer(blob), data, 0, data.Length);
    Marshal.Release(blob);
    return data;
  }

  static string One(string path, string model) {
    var clock = Stopwatch.StartNew();
    string temp = null;
    try {
      DateTime stamp = File.GetLastWriteTimeUtc(path);
      byte[] source = File.ReadAllBytes(path);
      IntPtr code, errors;
      int hr = D3DCompile(source, (UIntPtr)source.Length, null, IntPtr.Zero, IntPtr.Zero, "main", model, 0x8000, 0, out code, out errors);
      string message = Encoding.UTF8.GetString(Take(errors));
      byte[] data = Take(code);
      if (hr < 0 || data.Length == 0) return "err\t" + (hr.ToString("x8") + " " + message).Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' ').Replace('\0', ' ').Trim() + "\t" + path;
      string target = Path.Combine(Path.GetDirectoryName(path), Path.GetFileNameWithoutExtension(path) + "." + model + ".8000.bin");
      temp = target + ".tmp";
      File.WriteAllBytes(temp, data);
      File.SetLastWriteTimeUtc(temp, stamp);
      if (File.Exists(target)) File.Delete(target);
      File.Move(temp, target);
      return "ok\t" + clock.ElapsedMilliseconds + "\t" + path;
    } catch (Exception e) {
      try { if (temp != null && File.Exists(temp)) File.Delete(temp); } catch { }
      return "err\t" + e.Message.Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' ') + "\t" + path;
    }
  }

  public static void Run() {
    var jobs = new List<string[]>();
    for (string line; (line = Console.In.ReadLine()) != null;) {
      string[] parts = line.TrimStart((char)0xFEFF).Split('\t');
      if (parts.Length == 2) jobs.Add(parts);
    }
    var options = new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, Environment.ProcessorCount / 4) };
    Parallel.ForEach(jobs, options, job => {
      string reply = One(job[0], job[1]);
      lock (jobs) { Console.Out.WriteLine(reply); Console.Out.Flush(); }
    });
  }
}
'@
[AzurModCompile]::Run()
