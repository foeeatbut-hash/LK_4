/**
 * Помощник Windows: где на рабочем столе стоят значки. Только читает.
 *
 * Стол спрашивается у самого проводника Windows (IShellWindows → IFolderView), как
 * это делал Flux. Значки двигать не умеет и не должен: раскладку в Windows ведёт
 * сам человек. Обмен строками — тот же, что у помощника файлов (shellHost.ts).
 *
 * В Linux не выполняется; на настоящей Windows проверяет scripts/test-explorer-disk.ts.
 */
const NATIVE_DESKTOP_SOURCE = String.raw`
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

public static class LkinDesktop {
  static string Stage = "initialize";
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IServiceProvider { [PreserveSig] int QueryService(ref Guid service, ref Guid iid, out IntPtr result); }
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int OutPointer(IntPtr self, out IntPtr value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int OutNumber(IntPtr self, uint flags, out int value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int ItemPidl(IntPtr self, int index, out IntPtr value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int ItemObject(IntPtr self, int index, ref Guid iid, out IntPtr value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int ItemPoint(IntPtr self, IntPtr pidl, out Point value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int OutPoint(IntPtr self, out Point value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int ItemName(IntPtr self, uint display, out IntPtr name);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref Point point);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);

  // Номера методов — по таблицам Windows SDK (IOleWindow + IShellBrowser, IFolderView2, IShellItem)
  static T Method<T>(IntPtr instance, int slot) where T : class {
    IntPtr table = Marshal.ReadIntPtr(instance);
    return Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table, slot * IntPtr.Size), typeof(T)) as T;
  }
  static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }
  static string Name(IntPtr item, uint display) {
    IntPtr text = IntPtr.Zero;
    try { return Method<ItemName>(item, 5)(item, display, out text) < 0 ? null : Marshal.PtrToStringUni(text); }
    finally { if (text != IntPtr.Zero) Marshal.FreeCoTaskMem(text); }
  }
  static Dictionary<string,object> Read() {
    object windows = null, dispatch = null;
    IntPtr browser = IntPtr.Zero, view = IntPtr.Zero, folder = IntPtr.Zero, previous = IntPtr.Zero;
    try {
      Stage = "find-desktop";
      windows = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")));
      object[] args = new object[] { 0, null, 8, 0, 1 };
      ParameterModifier by = new ParameterModifier(5); by[0] = true; by[1] = true; by[3] = true;
      dispatch = windows.GetType().InvokeMember("FindWindowSW", BindingFlags.InvokeMethod, null, windows, args, new ParameterModifier[] { by }, null, null);
      if (dispatch == null) return null;
      Guid service = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), browserId = new Guid("000214E2-0000-0000-C000-000000000046");
      Stage = "view";
      Check(((IServiceProvider)dispatch).QueryService(ref service, ref browserId, out browser));
      Check(Method<OutPointer>(browser, 15)(browser, out view));
      Guid folderId = new Guid("1AF3A467-214F-4298-908E-06B03E0B39F9");
      Check(Marshal.QueryInterface(view, ref folderId, out folder));
      IntPtr window; Check(Method<OutPointer>(view, 3)(view, out window));
      // Всё считаем в мере самого стола: масштаб экрана на раскладку не влияет
      previous = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(window));
      Point step; Check(Method<OutPoint>(folder, 12)(folder, out step));
      // Стол Windows общий на все мониторы; начало отсчёта — угол главного
      Point origin = new Point(); ScreenToClient(window, ref origin);
      Stage = "items";
      int count; Check(Method<OutNumber>(folder, 7)(folder, 2, out count));
      List<object> items = new List<object>();
      Guid itemId = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
      for (int index = 0; index < Math.Min(count, 5000); index++) {
        IntPtr child = IntPtr.Zero, item = IntPtr.Zero;
        try {
          if (Method<ItemPidl>(folder, 6)(folder, index, out child) < 0) continue;
          Point at; if (Method<ItemPoint>(folder, 11)(folder, child, out at) < 0) continue;
          if (Method<ItemObject>(folder, 29)(folder, index, ref itemId, out item) < 0) continue;
          string path = Name(item, 0x80058000u);
          items.Add(new Dictionary<string,object> {
            {"name", path == null ? Name(item, 0x80028000u) : Path.GetFileName(path)}, {"path", path}, {"x", at.x - origin.x}, {"y", at.y - origin.y}
          });
        } finally {
          if (item != IntPtr.Zero) Marshal.Release(item);
          if (child != IntPtr.Zero) Marshal.FreeCoTaskMem(child);
        }
      }
      return new Dictionary<string,object> {
        {"items", items}, {"step", new Dictionary<string,object> { {"x", step.x}, {"y", step.y} }},
        {"area", new Dictionary<string,object> { {"w", GetSystemMetrics(0)}, {"h", GetSystemMetrics(1)} }}
      };
    } finally {
      if (previous != IntPtr.Zero) SetThreadDpiAwarenessContext(previous);
      if (folder != IntPtr.Zero) Marshal.Release(folder);
      if (view != IntPtr.Zero) Marshal.Release(view);
      if (browser != IntPtr.Zero) Marshal.Release(browser);
      if (dispatch != null && Marshal.IsComObject(dispatch)) Marshal.ReleaseComObject(dispatch);
      if (windows != null && Marshal.IsComObject(windows)) Marshal.ReleaseComObject(windows);
    }
  }
  public static string Handle(string line) {
    JavaScriptSerializer json = new JavaScriptSerializer(); json.MaxJsonLength = 16 * 1024 * 1024;
    object id = null;
    try {
      ((Dictionary<string,object>)json.DeserializeObject(line)).TryGetValue("id", out id);
      return json.Serialize(new Dictionary<string,object> { {"id", id}, {"ok", true}, {"data", Read()} });
    } catch (Exception failure) {
      while (failure.InnerException != null) failure = failure.InnerException;
      return json.Serialize(new Dictionary<string,object> { {"id", id}, {"ok", false}, {"code", "HELPER_FAILED"}, {"stage", Stage}, {"type", failure.GetType().Name}, {"hresult", failure.HResult.ToString("X8")} });
    }
  }
}
`;

export const NATIVE_DESKTOP_SCRIPT = `$ErrorActionPreference = 'Stop'
try {
Add-Type -ReferencedAssemblies System.Web.Extensions -TypeDefinition @'
${NATIVE_DESKTOP_SOURCE}
'@
$utf8 = New-Object System.Text.UTF8Encoding($false)
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$writer = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true
$writer.WriteLine('{"ready":true}')
while ($true) {
  $line = $reader.ReadLine()
  if ($null -eq $line) { break }
  $writer.WriteLine([LkinDesktop]::Handle($line))
}
} catch {
[Console]::Error.WriteLine('LKIN_DESKTOP_FAILED:' + ($_.Exception.Message -replace '\\r?\\n', ' | '))
exit 1
}
`;
