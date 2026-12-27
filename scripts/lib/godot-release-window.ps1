param(
    [Parameter(Mandatory = $true)][int]$GamePid,
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][string]$Title,
    [Parameter(Mandatory = $true)][string]$Frame,
    [switch]$RenderOnly
)

$ErrorActionPreference = 'Stop'
$outputStream = [System.IO.StreamWriter]::new([Console]::OpenStandardOutput(), [System.Text.UTF8Encoding]::new($false))
$outputStream.AutoFlush = $true
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
$references = @('System.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll',
    [System.Windows.Automation.AutomationElement].Assembly.Location,
    [System.Windows.Automation.AutomationProperty].Assembly.Location,
    [System.Windows.Point].Assembly.Location)
$windowSource = @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

public static class ReleaseWindow
{
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint type);
    [DllImport("user32.dll")] static extern uint GetWindowLongW(IntPtr window, int index);
    delegate bool WindowVisitor(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visit, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int length);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr SetActiveWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint attach, uint target, bool enable);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(uint process);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr surface, uint flags);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rectangle bounds);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point origin);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr key, IntPtr data);

    static IntPtr game;
    static IntPtr focusRequested;
    static IntPtr restored;

    static uint WindowPid(IntPtr window)
    {
        uint owner;
        GetWindowThreadProcessId(window, out owner);
        return owner;
    }

    static bool CenterHit(IntPtr window)
    {
        Rectangle bounds;
        var origin = Point.Empty;
        if (!GetClientRect(window, out bounds) || !ClientToScreen(window, ref origin) || bounds.Width <= 0 || bounds.Height <= 0)
            return false;
        var center = new Point(origin.X + bounds.Width / 2, origin.Y + bounds.Height / 2);
        return GetAncestor(WindowFromPoint(center), 2) == window;
    }

    public static uint ForegroundPid() { return WindowPid(GetForegroundWindow()); }

    static void Activate(IntPtr window, int pid)
    {
        uint ignored;
        var foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), out ignored);
        var gameThread = GetWindowThreadProcessId(window, out ignored);
        var currentThread = GetCurrentThreadId();
        bool attachedForeground = foregroundThread != 0 && foregroundThread != currentThread
            && AttachThreadInput(currentThread, foregroundThread, true);
        bool attachedGame = gameThread != 0 && gameThread != currentThread && gameThread != foregroundThread
            && AttachThreadInput(currentThread, gameThread, true);
        try
        {
            AllowSetForegroundWindow((uint)pid);
            ShowWindow(window, 9);
            BringWindowToTop(window);
            SetActiveWindow(window);
            SetForegroundWindow(window);
        }
        finally
        {
            if (attachedGame) AttachThreadInput(currentThread, gameThread, false);
            if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
        }
    }

    static IntPtr FindGameWindow(int pid, string title)
    {
        // MainWindowHandle may select a different top-level window in the same process.
        var foundWindow = IntPtr.Zero;
        var name = new StringBuilder(128);
        var caption = new StringBuilder(title.Length + 2);
        EnumWindows((window, data) => {
            if (WindowPid(window) != pid || !IsWindowVisible(window) || GetWindow(window, 4) != IntPtr.Zero) return true;
            if (GetClassName(window, name, name.Capacity) == 0 || name.ToString() != "Engine") return true;
            if (GetWindowText(window, caption, caption.Capacity) != title.Length || caption.ToString() != title) return true;
            foundWindow = window;
            return false;
        }, IntPtr.Zero);
        return foundWindow;
    }

    static Rectangle Inspect(int pid, string executable, string title, bool activate, bool renderOnly, out int hits)
    {
        using (var process = Process.GetProcessById(pid))
        {
            var window = FindGameWindow(pid, title);
            uint owner;
            if (window == IntPtr.Zero || (game != IntPtr.Zero && window != game) || process.HasExited ||
                !String.Equals(process.MainModule.FileName, executable, StringComparison.OrdinalIgnoreCase) ||
                GetWindowThreadProcessId(window, out owner) == 0 || owner != pid ||
                GetWindow(window, 4) != IntPtr.Zero || (GetWindowLongW(window, -16) & 0x40000000) != 0 || GetAncestor(window, 2) != window)
                throw new InvalidOperationException("Expected a standalone Engine window of the relocated game with the exact project title.");
            if (!renderOnly && activate && IsIconic(window) && restored != window)
            {
                restored = window;
                ShowWindow(window, 9);
                Thread.Sleep(150);
            }
            if (!IsWindowVisible(window) || !IsWindowEnabled(window) || IsIconic(window))
                throw new InvalidOperationException("Game window is not visible and enabled.");
            if (!renderOnly && activate && GetForegroundWindow() != window)
            {
                Activate(window, pid);
                if (GetForegroundWindow() != window && focusRequested != window)
                {
                    focusRequested = window;
                    var target = AutomationElement.FromHandle(window);
                    if (target.Current.ProcessId == pid) target.SetFocus();
                }
                Thread.Sleep(100);
                if (GetForegroundWindow() != window && restored != window && !IsZoomed(window))
                {
                    restored = window;
                    if (process.HasExited || GetWindowThreadProcessId(window, out owner) == 0 || owner != pid)
                        throw new InvalidOperationException("Game closed before activation.");
                    ShowWindow(window, 6);
                    if (GetWindowThreadProcessId(window, out owner) == 0 || owner != pid)
                        throw new InvalidOperationException("Game closed during activation.");
                    ShowWindow(window, 9);
                    Thread.Sleep(150);
                }
            }
            if (!renderOnly && GetForegroundWindow() != window) throw new InvalidOperationException("Game is not in the foreground.");
            Rectangle bounds;
            var origin = Point.Empty;
            if (!GetClientRect(window, out bounds) || !ClientToScreen(window, ref origin))
                throw new InvalidOperationException("Cannot locate game client.");
            var client = new Rectangle(origin, bounds.Size);
            if (client.Width < 480 || client.Height < 270 || client.Width > 4096 || client.Height > 4096 ||
                !Screen.FromHandle(window).WorkingArea.Contains(client))
                throw new InvalidOperationException("Game client is outside the monitor work area or has an invalid size.");
            hits = 0;
            for (int top = 0; !renderOnly && top < client.Height + 15; top += 16)
            for (int left = 0; left < client.Width + 15; left += 16)
            {
                var point = new Point(Math.Min(client.Left + left, client.Right - 1), Math.Min(client.Top + top, client.Bottom - 1));
                if (GetAncestor(WindowFromPoint(point), 2) != window)
                    throw new InvalidOperationException("Game client is obscured at " + point);
                hits++;
            }
            game = window;
            return client;
        }
    }

    public static object Apply(int pid, string executable, string title, string frame, string action, bool renderOnly)
    {
        if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero) throw new InvalidOperationException("DPI awareness unavailable.");
        int hits;
        renderOnly = renderOnly || action == "sample";
        var client = Inspect(pid, executable, title, action != "close", renderOnly, out hits);
        var work = Screen.FromHandle(game).WorkingArea;
        if (action == "capture" || action == "sample")
        {
            using (var bitmap = new Bitmap(client.Width, client.Height, PixelFormat.Format24bppRgb))
            using (var graphics = Graphics.FromImage(bitmap))
            {
                if (renderOnly)
                {
                    var surface = graphics.GetHdc();
                    try { if (!PrintWindow(game, surface, 3)) throw new InvalidOperationException("Cannot capture game client."); }
                    finally { graphics.ReleaseHdc(surface); }
                }
                else graphics.CopyFromScreen(client.Location, Point.Empty, client.Size, CopyPixelOperation.SourceCopy);
                if (Inspect(pid, executable, title, false, renderOnly, out hits) != client) throw new InvalidOperationException("Game moved during capture.");
                bitmap.Save(frame, ImageFormat.Png);
            }
        }
        else if (action == "close")
        {
            if (!PostMessageW(game, 0x10, IntPtr.Zero, IntPtr.Zero)) throw new InvalidOperationException("WM_CLOSE failed.");
        }
        else
        {
            uint key;
            switch (action)
            {
                case "Enter": key = 0x0d; break;
                case "Space": key = 0x20; break;
                case "F2": key = 0x71; break;
                case "F3": key = 0x72; break;
                case "Escape": key = 0x1b; break;
                case "V": key = 0x56; break;
                case "C": key = 0x43; break;
                case "J": key = 0x4a; break;
                default: throw new ArgumentException("Unexpected key.");
            }
            GodotChecks.PlainKey.Send(game, (uint)pid, key);
            if (!renderOnly)
            {
                Activate(game, pid);
                Thread.Sleep(100);
                if (GetForegroundWindow() != game || !CenterHit(game)) hits = 0;
            }
            focusRequested = IntPtr.Zero;
            restored = IntPtr.Zero;
        }
        IntPtr active = GetForegroundWindow();
        bool foreground = active == game;
        if (!renderOnly && action == "capture" && !foreground)
            throw new InvalidOperationException("Game lost foreground during capture.");
        return new { action, pid, executable, title, hwnd = game.ToInt64().ToString(), windowClass = "Engine",
            visible = true, foreground, foregroundPid = WindowPid(active), foregroundHwnd = active.ToInt64().ToString(),
            restored = restored == game, renderOnly, hits, client = new[] {client.Left, client.Top, client.Width, client.Height},
            workArea = new[] {work.Left, work.Top, work.Width, work.Height} };
    }
}
'@
$keySource = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'GodotTestKeys.cs') -Encoding UTF8 -Raw
Add-Type -ReferencedAssemblies $references -TypeDefinition ($windowSource + [Environment]::NewLine + $keySource)

while ($null -ne ($command = [Console]::ReadLine())) {
    try {
        $result = [ReleaseWindow]::Apply($GamePid, $Executable, $Title, $Frame, $command, $RenderOnly.IsPresent)
    } catch {
        $result = @{action = $command; error = $_.Exception.GetBaseException().Message; foregroundPid = [ReleaseWindow]::ForegroundPid()}
    }
    $outputStream.WriteLine(($result | ConvertTo-Json -Compress -Depth 4))
    if ($command -eq 'close') { break }
}
