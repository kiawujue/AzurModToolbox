# Starts Azur Promilia and loads the Mod loader DLL into it (run elevated by src/main/mods/launch.ts).
# Same steps as the standalone package that was verified in game (AP_Mod_Standalone\start.ps1):
#   inject: CreateProcess (suspended unless delayMs > 0) -> VirtualAllocEx/WriteProcessMemory -> CreateRemoteThread(LoadLibraryW) -> resume
#   launcher (request.launcher set): the official launcher starts the game instead of us, because on some PCs the game
#           only renders when the launcher starts it (started directly, its shaders fail and the screen stays black; the
#           cause found 2026-12-04 is a non-ASCII temp path, now handled by request.temp below).
#           Opens the launcher, polls every ~10 ms (up to waitSec) for the game process the player starts there, and loads
#           the DLLs into it at once by remote-thread LoadLibraryW, before it creates its D3D11 device. Then watches ~20 s
#           more: if the game hands over to a fresh copy of itself, that copy gets the DLLs too and becomes the result.
# The loader DLL is only ever loaded inside the game: it crashes other processes, this PowerShell included (seen 2026-12-02).
# Request (JSON file): gameExe, dll, preDlls (optional, loaded before dll: ReShade, so that the loader wraps ReShade's
# device and swap chain and the game presents through the loader; with ReShade loaded after it the loader never saw a
# Present and the Mods never loaded, 2026-12-05), extraDlls (optional, loaded after dll by remote-thread LoadLibraryW,
# e.g. the AzurLua host), args, mode (ignored: always inject), delayMs, result (path for the result JSON),
# launcher / launcherArgs / waitSec (optional: start through the official launcher, see above), temp (optional: TEMP/TMP
# for a game started directly, an existing ASCII folder).
# Result: ok, code/detail on a stop; pid, injected, loaded, extras, exited, modules, redirectedTo, temp; denied when Windows
# refused a step with access denied (5), which is the game's anti-cheat guarding the process. Diagnostics for the
# toolbox log: returned / wait (LoadLibraryW result and wait), grantedAtOpen / granted / reopen (handle rights), moduleQuery
# / moduleCount, timeline (ms), aceBefore / aceAfter / aceDrivers / gameAce (anti-cheat), software (security, overlays).
# -ShareFor <pid>: (started by this script, elevated) waits for the loader's "Rocket" shared memory in that game and
# opens it to the signed-in user at medium integrity, so the unelevated toolbox can switch Mods live (see live.ts).
param([string]$Request, [int]$ShareFor = 0)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ($ShareFor -gt 0) {
    Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class AzurModShare {
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Ansi)] static extern IntPtr OpenFileMappingA(uint access, bool inherit, string name);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint rev, out IntPtr sd, IntPtr size);
  [DllImport("advapi32", SetLastError = true)] static extern bool SetKernelObjectSecurity(IntPtr h, uint info, IntPtr sd);
  [DllImport("kernel32")] static extern IntPtr LocalFree(IntPtr p);
  // 0 = not there yet, 1 = done, negative = Win32 error while changing it
  public static int Share(string userSid) {
    IntPtr h = OpenFileMappingA(0x00020000 | 0x00040000 | 0x00080000, false, "Rocket"); // READ_CONTROL | WRITE_DAC | WRITE_OWNER
    if (h == IntPtr.Zero) return 0;
    try {
      IntPtr sd;
      string sddl = "D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;" + userSid + ")S:(ML;;NW;;;ME)";
      if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero)) return -Marshal.GetLastWin32Error();
      try { if (!SetKernelObjectSecurity(h, 0x4 | 0x10, sd)) return -Marshal.GetLastWin32Error(); } // DACL | LABEL
      finally { LocalFree(sd); }
      return 1;
    } finally { CloseHandle(h); }
  }
}
'@
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $deadline = (Get-Date).AddMinutes(5)
    while ((Get-Date) -lt $deadline -and (Get-Process -Id $ShareFor -ErrorAction SilentlyContinue)) {
        if ([AzurModShare]::Share($sid) -ne 0) { break }
        Start-Sleep -Milliseconds 100
    }
    exit 0
}

$req = Get-Content -LiteralPath $Request -Raw -Encoding UTF8 | ConvertFrom-Json
$out = [ordered]@{ ok = $false }
function Save-Result {
    $json = $out | ConvertTo-Json -Compress
    [IO.File]::WriteAllText([string]$req.result, $json, (New-Object Text.UTF8Encoding($false)))
}
function Stop-Launch([string]$code, [string]$detail) {
    $out.ok = $false; $out.code = $code; $out.detail = $detail
    Save-Result
    exit 2
}

try {
    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    # Normally elevated: started without it, the game hands over to a fresh copy of itself within seconds and the
    # loader is lost (seen 2026-11-29). requireAdmin = false is kept for testing that path.
    if (-not $Request) { Stop-Launch 'missing' 'no request' }
    if ($req.requireAdmin -and -not $admin) { Stop-Launch 'admin' 'not running as administrator' }
    $out.elevated = [bool]$admin
    if (-not [Environment]::Is64BitProcess) { Stop-Launch 'arch' 'not a 64-bit PowerShell' }
    $GameExe = [string]$req.gameExe
    $Dll = [string]$req.dll
    if (-not (Test-Path -LiteralPath $GameExe -PathType Leaf)) { Stop-Launch 'missing' $GameExe }
    if (-not (Test-Path -LiteralPath $Dll -PathType Leaf)) { Stop-Launch 'missing' $Dll }
    $PreDlls = @(@($req.preDlls) | Where-Object { $_ } | ForEach-Object { [string]$_ })
    $ExtraDlls = @(@($req.extraDlls) | Where-Object { $_ } | ForEach-Object { [string]$_ })
    if (($PreDlls.Count + $ExtraDlls.Count) -gt 8) { Stop-Launch 'missing' 'too many extra DLLs' }
    foreach ($extra in @($PreDlls + $ExtraDlls)) {
        if (-not [IO.Path]::IsPathRooted($extra) -or [IO.Path]::GetExtension($extra) -ine '.dll' -or -not (Test-Path -LiteralPath $extra -PathType Leaf)) { Stop-Launch 'missing' $extra }
    }
    if ([IO.Path]::GetFileName($GameExe) -inotmatch '^AzurPromilia(JP)?\.exe$') { Stop-Launch 'missing' $GameExe }
    if (Get-Process -Name 'AzurPromilia','AzurPromiliaJP' -ErrorAction SilentlyContinue) { Stop-Launch 'running' 'Game is already running' }
    $DelayMs = [int]$req.delayMs
    $GameArgs = [string]$req.args
    $Launcher = [string]$req.launcher
    $LauncherArgs = [string]$req.launcherArgs
    $WaitSec = [int]$req.waitSec
    if ($WaitSec -le 0) { $WaitSec = 600 }
    # TEMP/TMP for a game started here (not through the launcher): an ASCII folder the toolbox made when the user's own
    # temp path has non-ASCII characters, where Unity's shader cache fails and the game crashes (see src/main/game/temp.ts).
    $GameTemp = [string]$req.temp
    if ($GameTemp -and -not $Launcher -and [IO.Path]::IsPathRooted($GameTemp) -and $GameTemp -notmatch '[^\x20-\x7e]' -and (Test-Path -LiteralPath $GameTemp -PathType Container)) {
        [Environment]::SetEnvironmentVariable('TEMP', $GameTemp, 'Process')
        [Environment]::SetEnvironmentVariable('TMP', $GameTemp, 'Process')
        $out.temp = $GameTemp
    }
    $HandOverMs = 20000
    if ($Launcher -and (-not [IO.Path]::IsPathRooted($Launcher) -or [IO.Path]::GetExtension($Launcher) -ine '.exe' -or -not (Test-Path -LiteralPath $Launcher -PathType Leaf))) { Stop-Launch 'missing' $Launcher }

    Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class AzurModLoader {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SI { public int cb; public string r, d, t; public int x, y, xs, ys, xc, yc, fa, fl; public short sw, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr hProcess, hThread; public int pid, tid; }
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref SI si, out PI pi);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string n);
  [DllImport("kernel32", CharSet = CharSet.Ansi)] static extern IntPtr GetProcAddress(IntPtr h, string n);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr VirtualAllocEx(IntPtr h, IntPtr a, UIntPtr s, uint t, uint p);
  [DllImport("kernel32", SetLastError = true)] static extern bool WriteProcessMemory(IntPtr h, IntPtr a, byte[] b, UIntPtr s, out UIntPtr w);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr CreateRemoteThread(IntPtr h, IntPtr a, UIntPtr s, IntPtr fn, IntPtr p, uint f, out uint id);
  [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32")] static extern bool GetExitCodeThread(IntPtr h, out uint c);
  [DllImport("kernel32")] public static extern uint ResumeThread(IntPtr h);
  [DllImport("kernel32")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Ansi)] static extern IntPtr OpenFileMappingA(uint access, bool inherit, string name);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint rev, out IntPtr sd, IntPtr size);
  [DllImport("advapi32", SetLastError = true)] static extern bool SetKernelObjectSecurity(IntPtr h, uint info, IntPtr sd);
  [DllImport("kernel32")] static extern IntPtr LocalFree(IntPtr p);

  public static int ShareRocket(string userSid) {
    IntPtr h = OpenFileMappingA(0x00020000 | 0x00040000 | 0x00080000, false, "Rocket");
    if (h == IntPtr.Zero) return 0;
    try {
      IntPtr sd;
      string sddl = "D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;" + userSid + ")S:(ML;;NW;;;ME)";
      if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero)) return -Marshal.GetLastWin32Error();
      try { if (!SetKernelObjectSecurity(h, 0x4 | 0x10, sd)) return -Marshal.GetLastWin32Error(); }
      finally { LocalFree(sd); }
      return 1;
    } finally { CloseHandle(h); }
  }

  public static PI Start(string exe, string args, bool suspended) {
    var si = new SI(); si.cb = Marshal.SizeOf(typeof(SI));
    PI pi; var cmd = new StringBuilder("\"" + exe + "\" " + args);
    if (!CreateProcessW(exe, cmd, IntPtr.Zero, IntPtr.Zero, false, suspended ? 4u : 0u, IntPtr.Zero,
                        System.IO.Path.GetDirectoryName(exe), ref si, out pi))
      throw new Exception("CreateProcess failed, Win32 error " + Marshal.GetLastWin32Error());
    return pi;
  }
  // A game the official launcher started: open it for the remote-thread steps (create thread, VM operation/read/write, query).
  public static IntPtr Open(int pid) {
    IntPtr h = OpenProcess(0x0002 | 0x0008 | 0x0010 | 0x0020 | 0x0400 | 0x00100000, false, pid);
    if (h == IntPtr.Zero) throw new Exception("OpenProcess failed: " + Marshal.GetLastWin32Error());
    return h;
  }
  // Pid of the first game process not in skip, or 0 after timeoutMs. Polled here because a PowerShell loop is too slow.
  public static int WaitForNewGame(int[] skip, int timeoutMs) {
    var clock = System.Diagnostics.Stopwatch.StartNew();
    do {
      int found = 0;
      foreach (string name in new[] { "AzurPromilia", "AzurPromiliaJP" })
        foreach (var p in System.Diagnostics.Process.GetProcessesByName(name)) {
          if (found == 0 && Array.IndexOf(skip, p.Id) < 0) found = p.Id;
          p.Dispose();
        }
      if (found != 0) return found;
      System.Threading.Thread.Sleep(10);
    } while (clock.ElapsedMilliseconds < timeoutMs);
    return 0;
  }
  [DllImport("kernel32", SetLastError = true)] static extern bool K32EnumProcessModulesEx(IntPtr h, IntPtr[] mods, int cb, out int needed, uint filter);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern int K32GetModuleFileNameExW(IntPtr h, IntPtr m, StringBuilder name, int size);
  [DllImport("ntdll")] static extern int NtQueryObject(IntPtr h, int cls, byte[] info, int len, out int ret);
  // The last Inject: WaitForSingleObject result (0 = the thread finished, 258 = still running after 30 s) and exit code.
  public static uint LastWait, LastCode;
  // Module paths of the game read through a handle we already hold (Get-Process opens a new one, which the game's
  // anti-cheat may strip). Throws "EnumProcessModulesEx failed: <Win32 error>".
  public static string[] Modules(IntPtr h) {
    var mods = new IntPtr[2048]; int needed;
    if (!K32EnumProcessModulesEx(h, mods, mods.Length * IntPtr.Size, out needed, 3)) throw new Exception("EnumProcessModulesEx failed: " + Marshal.GetLastWin32Error());
    int n = Math.Min(needed / IntPtr.Size, mods.Length);
    var list = new System.Collections.Generic.List<string>();
    for (int i = 0; i < n; i++) { var sb = new StringBuilder(1024); if (K32GetModuleFileNameExW(h, mods[i], sb, sb.Capacity) > 0) list.Add(sb.ToString()); }
    return list.ToArray();
  }
  // The access a handle really has (an anti-cheat driver removes rights such as create thread 0x2 when it is opened).
  public static long Granted(IntPtr h) {
    var b = new byte[56]; int r;
    if (NtQueryObject(h, 0, b, b.Length, out r) != 0) return -1;
    return (long)BitConverter.ToUInt32(b, 4);
  }
  // Opens the game afresh with the remote-thread rights: "0x<granted>" or "error <Win32 error>".
  public static string ProbeOpen(int pid) {
    IntPtr h = OpenProcess(0x0002 | 0x0008 | 0x0010 | 0x0020 | 0x0400 | 0x00100000, false, pid);
    if (h == IntPtr.Zero) return "error " + Marshal.GetLastWin32Error();
    try { return "0x" + Granted(h).ToString("X"); } finally { CloseHandle(h); }
  }
  public static uint Inject(IntPtr hProc, string dll) {
    LastWait = 0xFFFFFFFF; LastCode = 0;
    byte[] b = Encoding.Unicode.GetBytes(dll + "\0");
    IntPtr mem = VirtualAllocEx(hProc, IntPtr.Zero, (UIntPtr)b.Length, 0x3000, 0x04);
    if (mem == IntPtr.Zero) throw new Exception("VirtualAllocEx failed: " + Marshal.GetLastWin32Error());
    UIntPtr w; if (!WriteProcessMemory(hProc, mem, b, (UIntPtr)b.Length, out w)) throw new Exception("WriteProcessMemory failed: " + Marshal.GetLastWin32Error());
    IntPtr ll = GetProcAddress(GetModuleHandleW("kernel32.dll"), "LoadLibraryW");
    uint tid; IntPtr th = CreateRemoteThread(hProc, IntPtr.Zero, UIntPtr.Zero, ll, mem, 0, out tid);
    if (th == IntPtr.Zero) throw new Exception("CreateRemoteThread failed: " + Marshal.GetLastWin32Error());
    LastWait = WaitForSingleObject(th, 30000); uint code; GetExitCodeThread(th, out code); CloseHandle(th); LastCode = code;
    if (code == 0) throw new Exception("LoadLibraryW returned NULL inside the game");
    // 0xFFFFFFFF is no module: the thread was ended from outside (the game's anti-cheat did this once the game ran, 2026-12-03).
    if (code == 0xFFFFFFFF) throw new Exception("the LoadLibraryW thread was ended inside the game (exit code 0xFFFFFFFF)");
    if (LastWait != 0) throw new Exception("LoadLibraryW did not finish within 30 s (wait " + LastWait + ", exit code 0x" + code.ToString("X") + ")");
    return code;
  }
}
'@

    # The innermost message of a failed step ("CreateRemoteThread failed: 5"), without PowerShell's "Exception calling" wrapper.
    function Get-Inner($err) {
        $e = $err.Exception; while ($e.InnerException) { $e = $e.InnerException }
        return $e.Message
    }
    # Access denied (5) on opening the game or creating the thread is the game's anti-cheat (ACE) guarding the process:
    # flagged as denied so the toolbox can say so instead of showing the raw error.
    function Get-Why($err) {
        $message = Get-Inner $err
        if ($message -match '^(OpenProcess|VirtualAllocEx|WriteProcessMemory|CreateRemoteThread) failed: 5$' -or $message -match 'thread was ended inside the game') { $script:out.denied = $true }
        return $message
    }
    # ---- Diagnostics for the toolbox log (results 2026-12-03: injection reported success, yet no Mod ran in game).
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $out.timeline = [ordered]@{}
    function Mark([string]$name) { $out.timeline[$name] = $clock.ElapsedMilliseconds }
    # The game's anti-cheat processes (with start time: still running from a game closed minutes ago?) and software
    # that can block or hook injection (security suites, overlays).
    $WatchNames = '^(HipsDaemon|HipsTray|usysdiag|wsctrlsvc|360tray|360sd|ZhuDongFangYu|360rp|QQPCTray|QQPCRTP|QMPCSvc|kxetray|kxescore|kwsprotect64|2345SafeCenterSvc|avp|ekrn|AvastSvc|AVGSvc|bdagent|vsserv|mcshield|NortonSecurity|ccSvcHst|MsMpEng|RTSS|MSIAfterburner|obs64|Discord|NVIDIA Overlay|GameViewer|mygxy)$'
    function Get-Watch {
        $found = [ordered]@{ ace = @(); other = @() }
        foreach ($p in @(Get-Process -ErrorAction SilentlyContinue)) {
            if ($p.Name -match '^(ACE-|SGuard|AntiCheatExpert)') {
                $since = ''; try { $since = '@' + $p.StartTime.ToString('HH:mm:ss') } catch { }
                $found.ace += ($p.Name + $since)
            } elseif ($p.Name -match $WatchNames) { $found.other += $p.Name }
        }
        $found.other = @($found.other | Sort-Object -Unique)
        return $found
    }
    # Module paths of the game: through the handle we hold first (Get-Process opens a new one, which the anti-cheat
    # may strip), then Get-Process. moduleQuery records which worked and why the others failed. $null when none did.
    function Get-GameModules([int]$procId, [IntPtr]$handle) {
        $why = @()
        if ($handle -ne [IntPtr]::Zero) {
            try { $list = [AzurModLoader]::Modules($handle); $out.moduleQuery = 'handle'; return ,$list } catch { $why += ('handle: ' + (Get-Inner $_)) }
        }
        try {
            $list = @((Get-Process -Id $procId -ErrorAction Stop).Modules | ForEach-Object { $_.FileName })
            $why += 'process ok'
            $out.moduleQuery = ($why -join '; ')
            return ,$list
        } catch { $why += ('process: ' + (Get-Inner $_)) }
        $out.moduleQuery = ($why -join '; ')
        return $null
    }
    $pre = Get-Watch
    $out.aceBefore = @($pre.ace)
    $out.software = @($pre.other)
    $out.gameAce = Test-Path -LiteralPath (Join-Path ([IO.Path]::GetDirectoryName($GameExe)) 'AntiCheatExpert')

    # Extra DLLs go in after the loader (pre DLLs before it), with the same remote-thread LoadLibraryW; a failure leaves
    # the game running. Both are reported under extras.
    $extraResults = @()
    function Add-Extras($hProcess, [string[]]$dlls = $ExtraDlls, [string]$mark = 'extras') {
        foreach ($extra in $dlls) {
            $item = [ordered]@{ path = $extra; injected = $false; loaded = $false }
            try {
                $code = [AzurModLoader]::Inject($hProcess, $extra)
                $item.injected = $true
                $item.returned = '0x{0:X}' -f $code
                $item.wait = [AzurModLoader]::LastWait
            } catch { $item.detail = Get-Why $_ }
            $script:extraResults += $item
        }
        Mark $mark
    }

    $log = Join-Path ([IO.Path]::GetDirectoryName($Dll)) 'd3d11_log.txt'
    if (Test-Path -LiteralPath $log) { Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue }

    # Launcher path: opens a game process the launcher started and loads the loader and the extras into it right away.
    # A failure leaves the game running without Mods. Returns the process (hProcess is zero when it could not be opened).
    function Add-Loader([int]$gamePid) {
        $script:returned = $null
        $script:extraResults = @()
        $out.injected = $false
        $out.Remove('detail')
        $out.Remove('denied')
        $out.Remove('returned')
        $out.Remove('wait')
        Mark 'gameFound'
        $game = New-Object AzurModLoader+PI
        $game.pid = $gamePid
        try { $game.hProcess = [AzurModLoader]::Open($gamePid) }
        catch {
            $out.detail = Get-Why $_
            foreach ($extra in @($PreDlls + $ExtraDlls)) { $script:extraResults += [ordered]@{ path = $extra; injected = $false; loaded = $false; detail = $out.detail } }
            return $game
        }
        $out.grantedAtOpen = '0x{0:X}' -f [AzurModLoader]::Granted($game.hProcess)
        if ($DelayMs -gt 0) { Start-Sleep -Milliseconds $DelayMs }
        if ($PreDlls.Count) { Add-Extras $game.hProcess $PreDlls 'pre' }
        try {
            $script:returned = [AzurModLoader]::Inject($game.hProcess, $Dll)
            $out.injected = $true
            $out.returned = '0x{0:X}' -f $script:returned
            $out.wait = [AzurModLoader]::LastWait
        } catch { $out.detail = Get-Why $_ }
        Mark 'loader'
        if ($ExtraDlls.Count) { Add-Extras $game.hProcess }
        return $game
    }

    if ($Launcher) {
        try { $lp = [AzurModLoader]::Start($Launcher, $LauncherArgs, $false) } catch { Stop-Launch 'launcher' $_.Exception.Message }
        [AzurModLoader]::CloseHandle($lp.hThread) | Out-Null
        [AzurModLoader]::CloseHandle($lp.hProcess) | Out-Null
        $gamePid = [AzurModLoader]::WaitForNewGame([int[]]@(), $WaitSec * 1000)
        if (-not $gamePid) { Stop-Launch 'no-game' ('the game was not started from the launcher within ' + $WaitSec + ' s') }
        $seen = @($gamePid)
        $pi = Add-Loader $gamePid
        # Hand-over: the game may replace itself with a fresh copy within seconds, which needs the loader too.
        $handOver = [Diagnostics.Stopwatch]::StartNew()
        while (($left = $HandOverMs - [int]$handOver.ElapsedMilliseconds) -gt 0) {
            $gamePid = [AzurModLoader]::WaitForNewGame([int[]]$seen, $left)
            if (-not $gamePid) { break }
            $seen += $gamePid
            [AzurModLoader]::CloseHandle($pi.hProcess) | Out-Null
            $pi = Add-Loader $gamePid
        }
    } else {
        $suspended = ($DelayMs -le 0)
        try { $pi = [AzurModLoader]::Start($GameExe, $GameArgs, $suspended) } catch { $m = $_.Exception.Message; if ($m -match 'error 740') { Stop-Launch 'elevation' $m } else { Stop-Launch 'create' $m } }
        Mark 'created'
        $out.grantedAtOpen = '0x{0:X}' -f [AzurModLoader]::Granted($pi.hProcess)
        try {
            if (-not $suspended) { Start-Sleep -Milliseconds $DelayMs }
            if ($PreDlls.Count) { Add-Extras $pi.hProcess $PreDlls 'pre' }
            # Low 32 bits of the HMODULE LoadLibraryW returned; compared with our module below, because a d3d11
            # interceptor already in the game (OptiScaler hooks LoadLibrary by file name) can hand back another d3d11.dll.
            $script:returned = [AzurModLoader]::Inject($pi.hProcess, $Dll)
            $out.injected = $true
            $out.returned = '0x{0:X}' -f $script:returned
            $out.wait = [AzurModLoader]::LastWait
            Mark 'loader'
        } catch {
            # The game keeps running without Mods, as with Rocket.
            $out.injected = $false
            $out.detail = Get-Why $_
        }
        try {
            # Independent of the loader. For AzurLua this is AzurLuaBootstrap.dll, which waits inside the game until IL2CPP is up
            # and only then loads the host (loading the host itself here crashed il2cpp_init).
            if ($ExtraDlls.Count) { Add-Extras $pi.hProcess }
        } finally {
            if ($suspended) { [AzurModLoader]::ResumeThread($pi.hThread) | Out-Null; Mark 'resumed' }
        }
    }
    # The game handle stays open until the checks below, which read the modules through it.
    $out.pid = $pi.pid

    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $shared = $false
    # Wait up to 5s to confirm the game stays alive with the loader; share "Rocket" inline as soon as it appears.
    $waitUntil = (Get-Date).AddSeconds(5)
    while ((Get-Date) -lt $waitUntil) {
        if ($admin -and -not $shared -and ([AzurModLoader]::ShareRocket($sid) -ne 0)) { $shared = $true }
        if (-not (Get-Process -Id $pi.pid -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 150
    }
    Mark 'checked'
    # What the anti-cheat left of our handle and of a fresh one (create thread is 0x2), then the modules through them.
    if ($pi.hProcess -ne [IntPtr]::Zero) { $out.granted = '0x{0:X}' -f [AzurModLoader]::Granted($pi.hProcess) }
    $out.reopen = [AzurModLoader]::ProbeOpen($pi.pid)
    $list = Get-GameModules $pi.pid $pi.hProcess
    if ($null -ne $list) {
        $list = @($list)
        $out.moduleCount = $list.Count
        $out.loaded = [bool]($list | Where-Object { $_ -ieq $Dll })
        foreach ($item in $extraResults) { $path = $item.path; $item.loaded = [bool]($list | Where-Object { $_ -ieq $path }) }
        # Graphics modules in the game, for diagnosing other add-ons (OptiScaler, ReShade) next to the Mod loader.
        $out.modules = @($list | Where-Object { [IO.Path]::GetFileName($_) -match '^(d3d11|dxgi|winmm|d3d12|d3d11on12|OptiScaler|ReShade.*|dlss5.*)\.(dll|addon64)$' -or $_ -ieq $Dll -or $ExtraDlls -contains $_ -or $PreDlls -contains $_ })
    } else {
        $out.loaded = $false
    }
    # Our own handle lost the create-thread right (0x2) and the DLL is not there: the anti-cheat took the game over.
    if (-not $out.loaded -and $out.granted -and (([Convert]::ToInt64($out.granted.Substring(2), 16) -band 0x2) -eq 0)) { $out.denied = $true }
    if ($extraResults.Count) { $out.extras = @($extraResults) }
    # A game that exits within seconds usually handed over to another copy (e.g. one the official launcher started).
    $out.exited = -not [bool](Get-Process -Id $pi.pid -ErrorAction SilentlyContinue)
    if ($script:returned) {
        try {
            $mods = @((Get-Process -Id $pi.pid -ErrorAction Stop).Modules)
            $mine = $mods | Where-Object { $_.FileName -ieq $Dll } | Select-Object -First 1
            $other = $mods | Where-Object { ([uint64]$_.BaseAddress.ToInt64() -band 0xFFFFFFFF) -eq [uint64]$script:returned } | Select-Object -First 1
            if ($other -and -not ($mine -and $other.FileName -ieq $mine.FileName)) { $out.redirectedTo = $other.FileName }
        } catch { }
    }
    $after = Get-Watch
    $out.aceAfter = @($after.ace)
    try { $out.aceDrivers = @(Get-CimInstance Win32_SystemDriver -Filter "Name LIKE 'ACE-%'" -ErrorAction Stop | ForEach-Object { $_.Name + ':' + $_.State }) } catch { }
    [AzurModLoader]::CloseHandle($pi.hThread) | Out-Null
    [AzurModLoader]::CloseHandle($pi.hProcess) | Out-Null
    $out.log = (Test-Path -LiteralPath $log)
    $out.ok = $true
    Save-Result
    # Elevated game: if "Rocket" shared memory did not exist yet during startup, keep a background watcher for it.
    if ($admin -and -not $shared -and $out.loaded -and -not $out.exited) {
        try { Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -WindowStyle Hidden -ArgumentList ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -ShareFor ' + $pi.pid) } catch { }
    }
    exit 0
} catch {
    $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
    Stop-Launch 'error' $e.Message
}
