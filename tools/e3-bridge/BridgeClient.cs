using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Veza.E3Bridge
{
    public sealed class BridgeClient
    {
        private static readonly int[] BackoffSec = { 1, 2, 5, 10, 30 };
        private readonly ComStaRunner _sta;
        private readonly IE3Adapter _e3;
        private readonly FileLogger _log;
        private readonly ConcurrentDictionary<string, CancellationTokenSource> _cancels = new ConcurrentDictionary<string, CancellationTokenSource>();
        public event Action<string> StateChanged;

        public BridgeClient(ComStaRunner sta, IE3Adapter e3, FileLogger log)
        { _sta = sta; _e3 = e3; _log = log; }

        public static async Task<string> PairAsync(string serverUrl, string code)
        {
            using (var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) })
            {
                var body = JsonUtil.Dump(new { code = code.Trim(), machine = Environment.MachineName });
                var resp = await http.PostAsync(serverUrl.TrimEnd('/') + "/api/e3/pair", new StringContent(body, Encoding.UTF8, "application/json"));
                resp.EnsureSuccessStatusCode();
                var d = JsonUtil.ParseDict(await resp.Content.ReadAsStringAsync());
                return Convert.ToString(d["token"]);
            }
        }

        public async Task RunLoopAsync(string serverUrl, string token, CancellationToken ct)
        {
            int attempt = 0;
            var wsUri = new Uri(serverUrl.TrimEnd('/').Replace("https://", "wss://").Replace("http://", "ws://") + "/api/e3/bridge");
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    using (var ws = new ClientWebSocket())
                    {
                        ws.Options.SetRequestHeader("Authorization", "Bridge " + token);
                        await ws.ConnectAsync(wsUri, ct);
                        attempt = 0;
                        var st = await _sta.RunAsync(() => _e3.Status(), ct);
                        Notify(HasE3(st) ? "на связи" : "нет E3");
                        await SendAsync(ws, new { t = "hello", bridgeVersion = "0.1.0", machine = Environment.MachineName, user = Environment.UserName, e3 = st }, ct);
                        await ReceiveLoopAsync(ws, ct);
                    }
                }
                catch (Exception ex) { _log.Write("WARN", "WS: " + ex.Message); }
                Notify("нет связи");
                var delay = BackoffSec[Math.Min(attempt++, BackoffSec.Length - 1)];
                try { await Task.Delay(TimeSpan.FromSeconds(delay), ct); } catch { break; }
            }
        }

        private async Task ReceiveLoopAsync(ClientWebSocket ws, CancellationToken ct)
        {
            var buf = new byte[65536];
            var ms = new MemoryStream();
            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                var res = await ws.ReceiveAsync(new ArraySegment<byte>(buf), ct);
                if (res.MessageType == WebSocketMessageType.Close) break;
                ms.Write(buf, 0, res.Count);
                if (!res.EndOfMessage) continue;
                var raw = Encoding.UTF8.GetString(ms.ToArray());
                ms.SetLength(0);
                await HandleMessageAsync(raw, obj => SendAsync(ws, obj, ct), ct);
            }
        }

        public async Task HandleMessageAsync(string raw, Func<object, Task> send, CancellationToken ct)
        {
            var msg = JsonUtil.ParseDict(raw);
            var t = Convert.ToString(msg["t"]);
            var id = msg.ContainsKey("id") ? Convert.ToString(msg["id"]) : "";
            if (t == "cancel")
            {
                CancellationTokenSource cts;
                if (_cancels.TryGetValue(id, out cts)) cts.Cancel();
                return;
            }
            if (t != "cmd") return;

            var name = Convert.ToString(msg["name"]);
            var args = msg.ContainsKey("args") ? msg["args"] as Dictionary<string, object> : null;
            int timeoutMs = msg.ContainsKey("timeoutMs") ? Convert.ToInt32(msg["timeoutMs"]) : 60000;
            var cmdCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cmdCts.CancelAfter(timeoutMs);
            _cancels[id] = cmdCts;

            try
            {
                object data = await ExecuteCommandAsync(id, name, args, send, cmdCts.Token);
                await send(new { t = "result", id = id, ok = true, data = data });
            }
            catch (OperationCanceledException)
            {
                await send(new { t = "result", id = id, ok = false, code = "CANCELLED", message = "Команда отменена или истёк таймаут" });
            }
            catch (Exception ex)
            {
                await send(new { t = "result", id = id, ok = false, code = "E3_ERROR", message = ex.Message });
            }
            finally
            {
                CancellationTokenSource removed;
                _cancels.TryRemove(id, out removed);
                cmdCts.Dispose();
            }
        }

        private async Task<object> ExecuteCommandAsync(string id, string name, Dictionary<string, object> args, Func<object, Task> send, CancellationToken ct)
        {
            switch (name)
            {
                case "status": return await _sta.RunAsync(() => _e3.Status(), ct);
                case "projectKey": return await _sta.RunAsync(() => _e3.ProjectKey(GetStr(args, "set")), ct);
                case "listParts": return await _sta.RunAsync(() => _e3.ListParts(GetStrArr(args, "names")), ct);
                case "attrDefs": return await _sta.RunAsync(() => _e3.AttrDefs(), ct);
                case "preview": return await _sta.RunAsync(() => _e3.Preview(GetStrArr(args, "solutionIds")), ct);
                case "sheetOccupancy": return await _sta.RunAsync(() => _e3.SheetOccupancy(GetStr(args, "sheet")), ct);
                case "readBound": return await _sta.RunAsync(() => _e3.ReadBound(), ct);
                case "apply": return await RunApplyAsync(id, args, send, ct);
                default: throw new InvalidOperationException("UNKNOWN_CMD:" + name);
            }
        }

        private async Task<object> RunApplyAsync(string id, Dictionary<string, object> args, Func<object, Task> send, CancellationToken ct)
        {
            var rawSteps = args != null && args.ContainsKey("steps") ? args["steps"] as ArrayList : null;
            var steps = rawSteps == null ? new List<Dictionary<string, object>>() : rawSteps.Cast<Dictionary<string, object>>().ToList();
            var prjPath = await _sta.RunAsync(() => _e3.GetProjectFilePath(), ct);
            if (!string.IsNullOrEmpty(prjPath) && File.Exists(prjPath))
                File.Copy(prjPath, prjPath + ".bak-" + DateTime.Now.ToString("yyyyMMddHHmmss"), true);

            var done = new List<object>();
            for (int i = 0; i < steps.Count; i++)
            {
                ct.ThrowIfCancellationRequested();
                var step = steps[i];
                var r = await _sta.RunAsync(() => _e3.ApplyStep(step), ct);
                done.Add(r);
                await send(new { t = "progress", id = id, step = i + 1, total = steps.Count, note = GetStr(step, "detail") });
            }
            return new { completed = done.Count, results = done };
        }

        private static string GetStr(Dictionary<string, object> d, string k) { return d != null && d.ContainsKey(k) && d[k] != null ? Convert.ToString(d[k]) : null; }
        private static string[] GetStrArr(Dictionary<string, object> d, string k)
        {
            var a = d != null && d.ContainsKey(k) ? d[k] as ArrayList : null;
            return a == null ? null : a.Cast<object>().Select(Convert.ToString).ToArray();
        }
        private static bool HasE3(object st) { return JsonUtil.Dump(st).Contains("\"version\":"); }
        private void Notify(string s) { var h = StateChanged; if (h != null) h(s); }
        private static Task SendAsync(ClientWebSocket ws, object o, CancellationToken ct)
        {
            var b = Encoding.UTF8.GetBytes(JsonUtil.Dump(o));
            return ws.SendAsync(new ArraySegment<byte>(b), WebSocketMessageType.Text, true, ct);
        }
    }
}
