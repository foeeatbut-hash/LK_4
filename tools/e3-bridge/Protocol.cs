using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace Veza.E3Bridge
{
    public static class JsonUtil
    {
        public static readonly JavaScriptSerializer Ser = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
        public static string Dump(object o) { return Ser.Serialize(o); }
        public static Dictionary<string, object> ParseDict(string raw)
        {
            return Ser.Deserialize<Dictionary<string, object>>(raw);
        }
    }

    public class BridgeConfig
    {
        public string ServerUrl = "https://lkin.veza.local";
        public static BridgeConfig Load()
        {
            var p = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "bridge.config.json");
            return File.Exists(p) ? JsonUtil.Ser.Deserialize<BridgeConfig>(File.ReadAllText(p, Encoding.UTF8)) : new BridgeConfig();
        }
    }

    public static class TokenStore
    {
        private static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VEZA", "E3Bridge");
        private static readonly string FilePath = Path.Combine(Dir, "token.dat");

        public static string Load()
        {
            if (!File.Exists(FilePath)) return null;
            var raw = ProtectedData.Unprotect(File.ReadAllBytes(FilePath), null, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(raw);
        }

        public static void Save(string token)
        {
            Directory.CreateDirectory(Dir);
            var enc = ProtectedData.Protect(Encoding.UTF8.GetBytes(token), null, DataProtectionScope.CurrentUser);
            File.WriteAllBytes(FilePath, enc);
        }
    }

    public static class AutoStart
    {
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        public static void Ensure(bool enable)
        {
            using (var k = Registry.CurrentUser.OpenSubKey(RunKey, true))
            {
                if (k == null) return;
                if (enable) k.SetValue("VezaE3Bridge", "\"" + System.Reflection.Assembly.GetExecutingAssembly().Location + "\"");
                else k.DeleteValue("VezaE3Bridge", false);
            }
        }
    }

    public sealed class FileLogger
    {
        private readonly string _dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VEZA", "E3Bridge", "log");
        private readonly object _sync = new object();
        private const long MaxBytes = 1024 * 1024;
        private const int MaxFiles = 10;

        public void Write(string level, string msg)
        {
            lock (_sync)
            {
                Directory.CreateDirectory(_dir);
                var cur = Path.Combine(_dir, "bridge.log");
                if (File.Exists(cur) && new FileInfo(cur).Length >= MaxBytes) Rotate(cur);
                File.AppendAllText(cur, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " [" + level + "] " + msg + Environment.NewLine, Encoding.UTF8);
            }
        }

        private void Rotate(string cur)
        {
            for (int i = MaxFiles - 1; i >= 1; i--)
            {
                var src = i == 1 ? cur : Path.Combine(_dir, "bridge." + (i - 1) + ".log");
                var dst = Path.Combine(_dir, "bridge." + i + ".log");
                if (File.Exists(dst)) File.Delete(dst);
                if (File.Exists(src)) File.Move(src, dst);
            }
        }
    }
}
