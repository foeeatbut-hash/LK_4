using System;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Veza.E3Bridge
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            if (args.Length > 0 && args[0] == "--test") { BridgeTests.RunAll().GetAwaiter().GetResult(); return; }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new TrayContext());
        }
    }

    sealed class TrayContext : ApplicationContext
    {
        private readonly NotifyIcon _icon;
        private readonly ComStaRunner _sta = new ComStaRunner();
        private readonly FileLogger _log = new FileLogger();
        private readonly BridgeConfig _cfg = BridgeConfig.Load();
        private CancellationTokenSource _cts = new CancellationTokenSource();

        public TrayContext()
        {
            AutoStart.Ensure(true);
            var menu = new ContextMenuStrip();
            menu.Items.Add("Привязать код…", null, (s, e) => ShowPair());
            menu.Items.Add("Выход", null, (s, e) => { _cts.Cancel(); _sta.Dispose(); _icon.Visible = false; ExitThread(); });
            _icon = new NotifyIcon { Icon = SystemIcons.Application, Text = "Мост E3: нет связи", ContextMenuStrip = menu, Visible = true };

            var token = TokenStore.Load();
            if (string.IsNullOrEmpty(token)) ShowPair();
            else StartClient(token);
        }

        private void StartClient(string token)
        {
            _cts.Cancel();
            _cts = new CancellationTokenSource();
            var client = new BridgeClient(_sta, new E3ComAdapter(), _log);
            client.StateChanged += st => _icon.Text = "Мост E3: " + st;
            Task.Run(() => client.RunLoopAsync(_cfg.ServerUrl, token, _cts.Token));
        }

        private void ShowPair()
        {
            using (var f = new PairingForm(_cfg.ServerUrl))
            {
                if (f.ShowDialog() == DialogResult.OK)
                {
                    TokenStore.Save(f.Token);
                    StartClient(f.Token);
                }
            }
        }
    }

    sealed class PairingForm : Form
    {
        public string Token { get; private set; }
        public PairingForm(string defaultUrl)
        {
            Text = "Привязка моста E3"; Width = 360; Height = 175; FormBorderStyle = FormBorderStyle.FixedDialog;
            var urlBox = new TextBox { Left = 16, Top = 24, Width = 310, Text = defaultUrl };
            var codeBox = new TextBox { Left = 16, Top = 68, Width = 180, MaxLength = 8 };
            var btn = new Button { Left = 210, Top = 66, Width = 116, Text = "Подключить" };
            Controls.AddRange(new Control[] { new Label { Left = 16, Top = 6, Text = "Сервер LKIN" }, urlBox, new Label { Left = 16, Top = 50, Text = "8-значный код" }, codeBox, btn });
            btn.Click += async (s, e) =>
            {
                try { btn.Enabled = false; Token = await BridgeClient.PairAsync(urlBox.Text, codeBox.Text); DialogResult = DialogResult.OK; }
                catch (Exception ex) { MessageBox.Show(ex.Message, "Ошибка привязки"); btn.Enabled = true; }
            };
        }
    }
}
