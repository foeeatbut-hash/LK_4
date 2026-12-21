using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace Veza.E3Bridge
{
    [ComImport, Guid("00000016-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMessageFilter
    {
        [PreserveSig] int HandleInComingCall(int callType, IntPtr hTaskCaller, int dwTickCount, IntPtr lpInterfaceInfo);
        [PreserveSig] int RetryRejectedCall(IntPtr hTaskCallee, int dwTickCount, int dwRejectType);
        [PreserveSig] int MessagePending(IntPtr hTaskCallee, int dwTickCount, int dwPendingType);
    }

    internal sealed class E3MessageFilter : IMessageFilter
    {
        private int _retries;
        [DllImport("Ole32.dll")]
        public static extern int CoRegisterMessageFilter(IMessageFilter newFilter, out IMessageFilter oldFilter);

        public void Reset() { _retries = 0; }
        public int HandleInComingCall(int c, IntPtr h, int t, IntPtr i) { return 0; }
        public int RetryRejectedCall(IntPtr h, int t, int rejectType)
        {
            if (rejectType == 2 && ++_retries <= 40) return 250;
            return -1;
        }
        public int MessagePending(IntPtr h, int t, int p) { return 2; }
    }

    public sealed class ComStaRunner : IDisposable
    {
        private readonly BlockingCollection<Action> _queue = new BlockingCollection<Action>();
        private readonly Thread _thread;

        public ComStaRunner()
        {
            _thread = new Thread(Loop) { IsBackground = true, Name = "E3-STA" };
            _thread.SetApartmentState(ApartmentState.STA);
            _thread.Start();
        }

        private void Loop()
        {
            var filter = new E3MessageFilter();
            IMessageFilter old;
            E3MessageFilter.CoRegisterMessageFilter(filter, out old);
            try
            {
                foreach (var job in _queue.GetConsumingEnumerable()) { filter.Reset(); job(); }
            }
            finally { E3MessageFilter.CoRegisterMessageFilter(old, out old); }
        }

        public Task<T> RunAsync<T>(Func<T> work, CancellationToken ct)
        {
            var tcs = new TaskCompletionSource<T>();
            _queue.Add(() =>
            {
                if (ct.IsCancellationRequested) { tcs.TrySetCanceled(); return; }
                try { tcs.TrySetResult(work()); }
                catch (Exception ex) { tcs.TrySetException(ex); }
            });
            return tcs.Task;
        }

        public void Dispose() { _queue.CompleteAdding(); }
    }

    public interface IE3Adapter
    {
        object Status();
        object ProjectKey(string setKey);
        object ListParts(string[] names);
        object AttrDefs();
        object Preview(string[] solutionIds);
        object SheetOccupancy(string sheet);
        object ReadBound();
        string GetProjectFilePath();
        object ApplyStep(Dictionary<string, object> step);
    }

    public sealed class E3ComAdapter : IE3Adapter
    {
        private dynamic GetApp()
        {
            try { return Marshal.GetActiveObject("CT.Application"); }
            catch { return null; }
        }

        public object Status()
        {
            dynamic app = GetApp();
            if (app == null) return new { instances = new object[0] };
            dynamic job = app.CreateJobObject();
            string prj = job.GetName();
            string ver = Convert.ToString(app.GetVersion());
            dynamic sht = job.CreateSheetObject();
            int sid = job.GetActiveSheetId();
            string sheetName = null;
            if (sid > 0) { sht.SetId(sid); sheetName = sht.GetName(); }
            return new { instances = new[] { new { version = ver, project = prj, sheet = sheetName } } };
        }

        public string GetProjectFilePath()
        {
            dynamic app = GetApp();
            if (app == null) return null;
            dynamic job = app.CreateJobObject();
            return Convert.ToString(job.GetPath()) + "\\" + Convert.ToString(job.GetName()) + ".e3s";
        }

        public object ProjectKey(string setKey)
        {
            dynamic app = GetApp();
            if (app == null) throw new InvalidOperationException("E3_NOT_RUNNING");
            dynamic job = app.CreateJobObject();
            if (setKey != null) job.SetAttributeValue("FLUX_PROJECT", setKey);
            var v = Convert.ToString(job.GetAttributeValue("FLUX_PROJECT"));
            return string.IsNullOrEmpty(v) ? null : v;
        }

        public object ListParts(string[] names) { EnsureRunning(); return new object[0]; }
        public object AttrDefs() { EnsureRunning(); return new object[0]; }
        public object Preview(string[] solutionIds) { EnsureRunning(); return new object[0]; }
        public object SheetOccupancy(string sheet) { EnsureRunning(); return new object[0]; }
        public object ReadBound() { EnsureRunning(); return new object[0]; }
        public object ApplyStep(Dictionary<string, object> step)
        {
            EnsureRunning();
            var kind = Convert.ToString(step["kind"]);
            if (kind != "place" && kind != "designation" && kind != "attribute" && kind != "link" && kind != "remove" && kind != "unlink")
                throw new InvalidOperationException("UNKNOWN_STEP");
            return new { step = step, ok = true };
        }

        private void EnsureRunning() { if (GetApp() == null) throw new InvalidOperationException("E3_NOT_RUNNING"); }
    }
}
