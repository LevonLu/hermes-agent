// Only the prompting OpenSSH process reads this response. Passwords never
// cross the Electron bridge or pass through a command interpreter.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

internal static class SshSetupAskpass
{
    private const int StdOutput = -11;
    private const int FileTypePipe = 3;
    private static readonly bool Chinese = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh";

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int handle);
    [DllImport("kernel32.dll")]
    private static extern int GetFileType(IntPtr handle);
    [DllImport("kernel32.dll")]
    private static extern bool GetNamedPipeServerProcessId(IntPtr pipe, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, [Out] char[] text, int count);

    private static Process PipeOwner(IntPtr pipe)
    {
        // MSYS may insert a launcher between ssh and this process.
        int pid;
        if (!GetNamedPipeServerProcessId(pipe, out pid) || pid <= 0) return null;
        try { return Process.GetProcessById(pid); }
        catch (ArgumentException) { return null; }
    }

    private static bool IsFingerprint(string prompt)
    {
        return prompt.StartsWith("The authenticity of host '", StringComparison.Ordinal)
            && prompt.Contains(" key fingerprint is")
            && (prompt.EndsWith("Are you sure you want to continue connecting (yes/no/[fingerprint])?", StringComparison.Ordinal)
                || prompt.EndsWith("Are you sure you want to continue connecting (yes/no)?", StringComparison.Ordinal));
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            IntPtr pipe = GetStdHandle(StdOutput);
            if (GetFileType(pipe) != FileTypePipe || args.Length != 1 || args[0].Length > 8192) return 1;
            string prompt = args[0].TrimEnd();
            string kind = Environment.GetEnvironmentVariable("SSH_ASKPASS_PROMPT") ?? "";
            bool trust = IsFingerprint(prompt);
            if (trust ? (kind != "" && kind != "confirm") :
                (kind != "" || !Regex.IsMatch(prompt, @"\A[^\s@\p{C}]+@[^\s@\p{C}]+'s password:\z"))) return 1;

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var owner = PipeOwner(pipe))
            using (var timer = new Timer { Interval = 500 })
            using (var dialog = new Form {
                Text = "Hermes Light · SSH", FormBorderStyle = FormBorderStyle.FixedDialog,
                StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false, MinimizeBox = false,
                ClientSize = new Size(500, trust ? 314 : 219), Font = SystemFonts.MessageBoxFont
            })
            {
                var title = new Label {
                    Text = trust ? (Chinese ? "请先核对服务器的 SSH 指纹。仅在指纹一致时继续。" :
                        "Verify this SSH fingerprint with the server owner before trusting it.") :
                        (Chinese ? "请输入 SSH 登录密码。密码仅用于本次登录，不会保存。" :
                        "Enter your SSH password. It is only used for this sign-in and is never saved."),
                    UseMnemonic = false, Location = new Point(20, 19), Size = new Size(460, 39)
                };
                var server = new TextBox {
                    Text = prompt.Replace("\r\n", "\n").Replace("\n", "\r\n"),
                    ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Vertical,
                    Location = new Point(20, 60), Size = new Size(460, trust ? 174 : 42), TabStop = false
                };
                var password = new TextBox {
                    UseSystemPasswordChar = true, ShortcutsEnabled = false,
                    Location = new Point(20, 114), Width = 460, Visible = !trust, TabIndex = 0
                };
                int y = dialog.ClientSize.Height - 54;
                var accept = new Button {
                    Text = trust ? (Chinese ? "信任并继续" : "Trust and continue") : (Chinese ? "登录" : "Sign in"),
                    DialogResult = DialogResult.OK, Location = new Point(213, y), Size = new Size(153, 34), TabIndex = 1
                };
                var cancel = new Button {
                    Text = Chinese ? "取消" : "Cancel", DialogResult = DialogResult.Cancel,
                    Location = new Point(376, y), Size = new Size(104, 34), TabIndex = 2
                };
                dialog.Controls.AddRange(new Control[] { title, server, password, accept, cancel });
                dialog.CancelButton = cancel;
                dialog.AcceptButton = trust ? cancel : accept;
                dialog.ActiveControl = trust ? (Control)cancel : password;
                var elapsed = Stopwatch.StartNew();
                timer.Tick += delegate {
                    if (elapsed.Elapsed.TotalSeconds >= 120 || (owner != null && owner.HasExited))
                        dialog.DialogResult = DialogResult.Cancel;
                };
                timer.Start();
                if (dialog.ShowDialog() != DialogResult.OK) return 1;
                timer.Stop();
                return SendResponse(trust ? null : password);
            }
        }
        catch (Exception) { return 1; } // No diagnostics on an authentication channel.
    }

    private static int SendResponse(TextBox password)
    {
        // Read the native edit directly to avoid creating a managed password string.
        char[] text = new char[1025];
        byte[] bytes = new byte[1024];
        try
        {
            int length;
            if (password == null) {
                "yes".CopyTo(0, text, 0, 3);
                length = 3;
            } else {
                length = GetWindowText(password.Handle, text, text.Length);
                password.Clear();
                if (length < 1 || length >= 1024) return 1;
            }
            text[length] = '\n';
            int count = new UTF8Encoding(false, true).GetBytes(text, 0, length + 1, bytes, 0);
            using (var output = Console.OpenStandardOutput()) output.Write(bytes, 0, count);
            return 0;
        }
        finally
        {
            Array.Clear(text, 0, text.Length);
            Array.Clear(bytes, 0, bytes.Length);
        }
    }
}
