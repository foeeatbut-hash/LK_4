using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace Veza.E3Bridge
{
    internal sealed class FakeE3Adapter : IE3Adapter
    {
        public readonly List<string> Applied = new List<string>();
        private string _key;
        public object Status() { return new { instances = new[] { new { version = "2023", project = "Demo", sheet = "12" } } }; }
        public object ProjectKey(string s) { if (s != null) _key = s; return _key; }
        public object ListParts(string[] n) { return new[] { new { name = "BLK1", kind = "block" } }; }
        public object AttrDefs() { return new[] { "FLUX_ID", "FLUX_PROJECT" }; }
        public object Preview(string[] ids) { return new[] { new { solutionId = ids[0], size = new { w = 40, h = 20 }, image = "" } }; }
        public object SheetOccupancy(string s) { return new[] { new { x = 0, y = 0, w = 40, h = 20 } }; }
        public object ReadBound() { return new object[0]; }
        public string GetProjectFilePath() { return null; }
        public object ApplyStep(Dictionary<string, object> step)
        {
            Applied.Add(Convert.ToString(step["detail"]));
            return new { step = step, ok = true };
        }
    }

    public static class BridgeTests
    {
        public static async Task RunAll()
        {
            using (var sta = new ComStaRunner())
            {
                var fake = new FakeE3Adapter();
                var client = new BridgeClient(sta, fake, new FileLogger());
                var sent = new List<string>();
                Func<object, Task> sink = o => { sent.Add(JsonUtil.Dump(o)); return Task.CompletedTask; };

                foreach (var cmd in new[] { "status", "projectKey", "listParts", "attrDefs", "sheetOccupancy", "readBound" })
                    await client.HandleMessageAsync(JsonUtil.Dump(new { t = "cmd", id = cmd, name = cmd, args = new { set = "PRJ-1" }, timeoutMs = 5000 }), sink, CancellationToken.None);
                await client.HandleMessageAsync(JsonUtil.Dump(new { t = "cmd", id = "p", name = "preview", args = new { solutionIds = new[] { "S1" } }, timeoutMs = 5000 }), sink, CancellationToken.None);

                var applySent = new List<string>();
                await client.HandleMessageAsync(JsonUtil.Dump(new
                {
                    t = "cmd", id = "a1", name = "apply", timeoutMs = 60000,
                    args = new { steps = new[] { new { kind = "place", detail = "s1" }, new { kind = "designation", detail = "s2" }, new { kind = "link", detail = "s3" } } }
                }), async o =>
                {
                    var j = JsonUtil.Dump(o);
                    applySent.Add(j);
                    if (j.Contains("\"t\":\"progress\"") && j.Contains("\"step\":1"))
                        await client.HandleMessageAsync(JsonUtil.Dump(new { t = "cancel", id = "a1" }), sink, CancellationToken.None);
                }, CancellationToken.None);

                if (fake.Applied.Count != 1 || fake.Applied[0] != "s1") throw new Exception("Cancel failed: " + string.Join(",", fake.Applied));
                if (!applySent.Any(x => x.Contains("CANCELLED"))) throw new Exception("Missing CANCELLED result");
                Console.WriteLine("OK: protocol + STA + cancel tests passed");
            }
        }
    }
}
