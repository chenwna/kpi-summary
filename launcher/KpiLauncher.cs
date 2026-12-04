using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class KpiLauncher
{
    private const int BasePort = 18731;
    private static TcpListener _listener;
    private static string _url;
    private static NotifyIcon _tray;
    private static Icon _icon;
    private static byte[] _html;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            _html = LoadHtml();
            int port = StartServer();
            _url = "http://127.0.0.1:" + port + "/";
            try
            {
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "kpi-app-url.txt"), _url);
            }
            catch { }
            CreateTray();
            OpenUrl(_url);
            Application.Run();
        }
        catch (Exception ex)
        {
            MessageBox.Show("启动失败：" + ex.Message, "KPI测算汇总",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static byte[] LoadHtml()
    {
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("AppHtml"))
        {
            if (stream == null) throw new Exception("缺少内置页面资源");
            using (var ms = new MemoryStream())
            {
                stream.CopyTo(ms);
                return ms.ToArray();
            }
        }
    }

    private static int StartServer()
    {
        for (int port = BasePort; port < BasePort + 20; port++)
        {
            var listener = new TcpListener(IPAddress.Loopback, port);
            try
            {
                listener.Start();
                _listener = listener;
                new Thread(ServeLoop) { IsBackground = true }.Start();
                return port;
            }
            catch (SocketException)
            {
                try { listener.Stop(); } catch { }
                if (IsOurApp(port))
                {
                    // 已有实例在运行：直接打开它的页面
                    OpenUrl("http://127.0.0.1:" + port + "/");
                    Environment.Exit(0);
                }
            }
        }
        throw new Exception("没有可用端口");
    }

    private static bool IsOurApp(int port)
    {
        try
        {
            var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/");
            request.Timeout = 800;
            request.ReadWriteTimeout = 800;
            using (var response = (HttpWebResponse)request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
            {
                string text = reader.ReadToEnd();
                return text.IndexOf("绩效KPI", StringComparison.Ordinal) >= 0 ||
                       text.IndexOf("绩效", StringComparison.Ordinal) >= 0;
            }
        }
        catch { return false; }
    }

    private static void ServeLoop()
    {
        while (true)
        {
            TcpClient client;
            try { client = _listener.AcceptTcpClient(); }
            catch { break; }
            ThreadPool.QueueUserWorkItem(state => Handle((TcpClient)state), client);
        }
    }

    private static void Handle(TcpClient client)
    {
        using (client)
        using (NetworkStream ns = client.GetStream())
        {
            try
            {
                client.ReceiveTimeout = 5000;
                var buffer = new byte[4096];
                int n = ns.Read(buffer, 0, buffer.Length);
                if (n <= 0) return;
                string requestLine = Encoding.ASCII.GetString(buffer, 0, n).Split('\n')[0];
                string path = "/";
                string[] parts = requestLine.Split(' ');
                if (parts.Length >= 2) path = parts[1];

                if (path.StartsWith("/favicon.ico", StringComparison.OrdinalIgnoreCase))
                {
                    WriteResponse(ns, "404 Not Found", "text/plain", new byte[0]);
                    return;
                }
                WriteResponse(ns, "200 OK", "text/html; charset=utf-8", _html);
            }
            catch { }
        }
    }

    private static void WriteResponse(NetworkStream ns, string status, string type, byte[] body)
    {
        string head = "HTTP/1.1 " + status + "\r\n" +
                      "Content-Type: " + type + "\r\n" +
                      "Content-Length: " + body.Length + "\r\n" +
                      "Cache-Control: no-store\r\n" +
                      "Connection: close\r\n\r\n";
        byte[] headBytes = Encoding.ASCII.GetBytes(head);
        ns.Write(headBytes, 0, headBytes.Length);
        if (body.Length > 0) ns.Write(body, 0, body.Length);
        ns.Flush();
    }

    private static void CreateTray()
    {
        _icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;
        _tray = new NotifyIcon
        {
            Icon = _icon,
            Text = "KPI测算汇总",
            Visible = true
        };
        var menu = new ContextMenuStrip();
        menu.Items.Add("打开页面", null, (s, e) => OpenUrl(_url));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出", null, (s, e) => Shutdown());
        _tray.ContextMenuStrip = menu;
        _tray.DoubleClick += (s, e) => OpenUrl(_url);
        _tray.ShowBalloonTip(2500, "KPI测算汇总",
            "已打开独立应用窗口。退出请右键任务栏托盘图标选择“退出”。", ToolTipIcon.Info);
    }

    private static void OpenUrl(string url)
    {
        if (TryOpenAppWindow(url)) return;
        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            MessageBox.Show("无法打开浏览器：" + ex.Message, "KPI测算汇总",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    /* 用 Edge/Chrome 的应用模式打开独立窗口（无地址栏、无标签页），更像本地 EXE 程序。
       必须使用默认用户配置目录，否则 localStorage 里的数据会丢失。 */
    private static bool TryOpenAppWindow(string url)
    {
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        string[] candidates =
        {
            Path.Combine(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(pf, "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(pf86, "Google", "Chrome", "Application", "chrome.exe")
        };
        foreach (string exe in candidates)
        {
            try
            {
                if (!File.Exists(exe)) continue;
                Process.Start(new ProcessStartInfo(exe,
                    "--app=" + url + " --window-size=1440,900 --window-position=80,40")
                { UseShellExecute = false });
                return true;
            }
            catch { }
        }
        return false;
    }

    private static void Shutdown()
    {
        try
        {
            if (_tray != null)
            {
                _tray.Visible = false;
                _tray.Dispose();
            }
        }
        catch { }
        try { if (_listener != null) _listener.Stop(); } catch { }
        Application.Exit();
    }
}
