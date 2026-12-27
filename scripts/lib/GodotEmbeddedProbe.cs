using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal static class GodotEmbeddedProbe
{
    private const uint Owner = 4, Root = 2, Popup = 0x80000000, Child = 0x40000000;
    private const uint QueryInformation = 0x0400, Synchronize = 0x100000;
    private static string blocked;

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo { public IntPtr Status, Peb, Affinity, Priority, ProcessId, ParentId; }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] private static extern uint GetWindowLongW(IntPtr window, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int length);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out Rectangle bounds);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr window, ref Point origin);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr window, IntPtr destination, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")] private static extern bool SetActiveWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint attach, uint target, bool enable);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int left, int top, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint type);
    [DllImport("user32.dll")] private static extern bool PostMessageW(IntPtr window, uint message, IntPtr key, IntPtr data);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageName(IntPtr handle, uint flags, StringBuilder path, ref int length);
    [DllImport("ntdll.dll")] private static extern int NtQueryInformationProcess(IntPtr handle, int kind, out ProcessInfo info, int size, out int returned);

    private static uint ProcessId(IntPtr window)
    {
        uint pid;
        return GetWindowThreadProcessId(window, out pid) == 0 ? 0 : pid;
    }

    private static void CheckProcess(uint gamePid, uint editorPid)
    {
        var process = OpenProcess(QueryInformation, false, gamePid);
        if (process == IntPtr.Zero) throw new InvalidOperationException("无法核对本次 Godot 进程。");
        try
        {
            ProcessInfo info;
            int returned;
            var name = new StringBuilder(32768);
            int length = name.Capacity;
            if (NtQueryInformationProcess(process, 0, out info, Marshal.SizeOf(typeof(ProcessInfo)), out returned) != 0
                || info.ParentId.ToInt64() != editorPid || !QueryFullProcessImageName(process, 0, name, ref length)
                || !Path.GetFileName(name.ToString()).StartsWith("Godot", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("游戏窗口不属于本次编辑器启动的 Godot 进程。");
        }
        finally { CloseHandle(process); }
    }

    private static bool Exited(uint pid)
    {
        var process = OpenProcess(Synchronize, false, pid);
        if (process == IntPtr.Zero) return Marshal.GetLastWin32Error() == 87;
        try { return WaitForSingleObject(process, 0) == 0; }
        finally { CloseHandle(process); }
    }

    private static Rectangle Client(IntPtr window)
    {
        Rectangle bounds;
        var origin = Point.Empty;
        if (!GetClientRect(window, out bounds) || !ClientToScreen(window, ref origin))
            throw new InvalidOperationException("无法取得窗口客户区。");
        return new Rectangle(origin, bounds.Size);
    }

    private static bool Uncovered(IntPtr editor, IntPtr game, Rectangle content, Rectangle viewport)
    {
        var foreground = GetForegroundWindow();
        if (foreground != editor && foreground != game) { blocked = "隔离编辑器和播放器均未处于前台"; return false; }
        if (!IsWindowVisible(editor) || !IsWindowVisible(game)
            || IsIconic(editor) || IsIconic(game) || Client(editor) != content || Client(game) != viewport
            || !content.Contains(viewport) || viewport.Width < 200 || viewport.Height < 100
            || content.Width > 4096 || content.Height > 4096) { blocked = "窗口不可用或位置已改变"; return false; }
        for (int top = content.Top; top < content.Bottom + 7; top += 8)
        {
            for (int left = content.Left; left < content.Right + 7; left += 8)
            {
                var point = new Point(Math.Min(left, content.Right - 1), Math.Min(top, content.Bottom - 1));
                var target = WindowFromPoint(point);
                var root = GetAncestor(target, Root);
                if (target == IntPtr.Zero || root != (viewport.Contains(point) ? game : editor))
                {
                    blocked = String.Format("({0},{1}) 命中 {2}，预期 {3}", point.X - content.Left, point.Y - content.Top,
                        root == editor ? "编辑器" : root == game ? "游戏" : "非本次窗口", viewport.Contains(point) ? "游戏" : "编辑器");
                    return false;
                }
            }
        }
        return true;
    }

    private static string Capture(IntPtr editor, IntPtr game, Rectangle content, Rectangle viewport)
    {
        if (!Uncovered(editor, game, content, viewport)) return null;
        using (var bitmap = new Bitmap(content.Width, content.Height, PixelFormat.Format24bppRgb))
        using (var graphics = Graphics.FromImage(bitmap))
        using (var stream = new MemoryStream())
        {
            graphics.CopyFromScreen(content.Location, Point.Empty, content.Size, CopyPixelOperation.SourceCopy);
            if (!Uncovered(editor, game, content, viewport)) return null;
            bitmap.Save(stream, ImageFormat.Png);
            return Convert.ToBase64String(stream.ToArray());
        }
    }

    private static string CaptureGame(IntPtr game, Rectangle viewport)
    {
        if (viewport.Width < 200 || viewport.Height < 100 || viewport.Width > 4096 || viewport.Height > 4096) return null;
        using (var bitmap = new Bitmap(viewport.Width, viewport.Height, PixelFormat.Format24bppRgb))
        using (var graphics = Graphics.FromImage(bitmap))
        using (var stream = new MemoryStream())
        {
            var surface = graphics.GetHdc();
            try { if (!PrintWindow(game, surface, 3)) return null; }
            finally { graphics.ReleaseHdc(surface); }
            if (Client(game) != viewport) return null;
            bitmap.Save(stream, ImageFormat.Png);
            return Convert.ToBase64String(stream.ToArray());
        }
    }

    private static void Click(IntPtr game, Rectangle viewport, double column, double row)
    {
        var left = (int)Math.Round(viewport.Width * column);
        var top = (int)Math.Round(viewport.Height * row);
        var point = new IntPtr((top << 16) | left);
        if (!PostMessageW(game, 0x200, IntPtr.Zero, point) || !PostMessageW(game, 0x201, new IntPtr(1), point)
            || !PostMessageW(game, 0x202, IntPtr.Zero, point)) throw new InvalidOperationException("Godot 窗口未收到点击。");
    }

    private static object Inspect(string[] args)
    {
        var editor = new IntPtr(long.Parse(args[0]));
        var editorPid = uint.Parse(args[1]);
        var game = new IntPtr(long.Parse(args[2]));
        var expected = uint.Parse(args[3]);
        var action = args[4];
        if (editor == IntPtr.Zero || game == IntPtr.Zero || editorPid == 0 || ProcessId(editor) != editorPid)
            throw new InvalidOperationException("未找到本次编辑器窗口。");
        var gamePid = ProcessId(game);
        if (action == "closed" && expected != 0) return new { closed = gamePid != expected && Exited(expected) };
        var owner = GetWindow(game, Owner);
        var style = GetWindowLongW(game, -16);
        var name = new StringBuilder(128);
        bool standalone = action.StartsWith("window-");
        bool validStyle = standalone ? (style & Child) == 0 && owner == IntPtr.Zero && GetAncestor(game, Root) == game
            : (style & (Popup | Child)) == Popup && owner == editor;
        if (gamePid == 0 || gamePid == editorPid || (expected != 0 && gamePid != expected) || !validStyle
            || GetClassName(game, name, name.Capacity) == 0 || name.ToString() != "Engine")
            throw new InvalidOperationException("不是本次编辑器拥有的 Godot Engine 弹出窗口。");
        CheckProcess(gamePid, editorPid);
        if (standalone)
        {
            if (action != "window-inspect" && (expected != gamePid || ProcessId(game) != expected))
                throw new InvalidOperationException("独立窗口进程已变化。");
            switch (action)
            {
                case "window-activate":
                    ActivateEditor(editor);
                    break;
                case "window-pin-cover":
                    var overlay = new IntPtr(long.Parse(args[5]));
                    if (overlay == editor || ProcessId(overlay) != editorPid || GetWindow(overlay, Owner) != editor || !IsWindowVisible(overlay))
                        throw new InvalidOperationException("遮挡测试只允许使用隔离编辑器的子窗口。");
                    if (!SetWindowPos(overlay, new IntPtr(-1), 0, 0, 0, 0, 0x0213)) throw new InvalidOperationException("无法置顶测试遮挡层。");
                    break;
                case "window-cover":
                    if (!SetWindowPos(game, editor, 0, 0, 0, 0, 0x0013)) throw new InvalidOperationException("无法将游戏窗口放到编辑器后方。");
                    break;
                case "window-minimize": ShowWindow(game, 6); break;
                case "window-hide": ShowWindow(game, 0); break;
                case "window-offscreen":
                    if (!SetWindowPos(game, IntPtr.Zero, -30000, -30000, 0, 0, 0x0015)) throw new InvalidOperationException("无法模拟移出屏幕。");
                    break;
                case "window-observe": case "window-capture":
                    return ObserveRestore(editor, game, gamePid, action == "window-capture");
                case "window-inspect": break;
                default: throw new InvalidOperationException("未知的独立窗口操作。");
            }
            return WindowState(editor, game, gamePid, null, 0);
        }
        var content = Client(editor);
        var viewport = Client(game);
        bool visible = IsWindowVisible(game) && !IsIconic(game);
        string image = null;
        if (action != "inspect")
        {
            if (expected != gamePid || ProcessId(game) != expected || GetWindow(game, Owner) != editor
                || !visible || !IsWindowEnabled(game) || !content.Contains(viewport))
                throw new InvalidOperationException("目标游戏窗口已变化、不可见或超出编辑器客户区。");
            switch (action)
            {
                case "geometry": break;
                case "capture": image = Capture(editor, game, content, viewport); break;
                case "game": image = CaptureGame(game, viewport); break;
                case "note": Click(game, viewport, .73, .53); break;
                case "close-page": Click(game, viewport, .5, .75); break;
                case "Enter": GodotChecks.PlainKey.Send(game, gamePid, 0x0d); break;
                case "F6": GodotChecks.PlainKey.Send(game, gamePid, 0x75); break;
                case "F5": GodotChecks.PlainKey.Send(game, gamePid, 0x74); break;
                case "Escape": GodotChecks.PlainKey.Send(game, gamePid, 0x1b); break;
                case "1": GodotChecks.PlainKey.Send(game, gamePid, 0x31); break;
                case "2": GodotChecks.PlainKey.Send(game, gamePid, 0x32); break;
                default: throw new InvalidOperationException("不支持的窗口操作。");
            }
        }
        return new {
            gamePid, owner = owner.ToInt64().ToString(), className = name.ToString(), style, visible,
            editor = new[] { content.Left, content.Top, content.Width, content.Height },
            game = new[] { viewport.Left, viewport.Top, viewport.Width, viewport.Height }, image, blocked
        };
    }

    private static void ActivateEditor(IntPtr editor)
    {
        var foreground = GetForegroundWindow();
        uint ignoredProcess;
        var foregroundThread = GetWindowThreadProcessId(foreground, out ignoredProcess);
        var editorThread = GetWindowThreadProcessId(editor, out ignoredProcess);
        var currentThread = GetCurrentThreadId();
        bool attachedForeground = foregroundThread != 0 && foregroundThread != currentThread
            && AttachThreadInput(currentThread, foregroundThread, true);
        bool attachedEditor = editorThread != 0 && editorThread != currentThread && editorThread != foregroundThread
            && AttachThreadInput(currentThread, editorThread, true);
        try
        {
            ShowWindow(editor, 9);
            BringWindowToTop(editor);
            SetActiveWindow(editor);
            SetForegroundWindow(editor);
        }
        finally
        {
            if (attachedEditor) AttachThreadInput(currentThread, editorThread, false);
            if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
        }
    }

    private static object WindowState(IntPtr editor, IntPtr game, uint gamePid, string image, int stableMs)
    {
        var bounds = Client(game);
        var center = new Point(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2);
        var foreground = GetForegroundWindow();
        var target = GetAncestor(WindowFromPoint(center), Root);
        return new {
            gamePid, visible = IsWindowVisible(game) && !IsIconic(game), minimized = IsIconic(game),
            onScreen = MonitorFromWindow(game, 0) == MonitorFromWindow(editor, 2),
                foregroundPid = ProcessId(foreground), foreground = foreground == game, hit = target == game,
            editorForeground = foreground == editor, editorHit = target == editor,
            centerTopmost = target != IntPtr.Zero && (GetWindowLongW(target, -20) & 8) != 0,
            editorWindowAtCenter = target != IntPtr.Zero && ProcessId(target) == ProcessId(editor) ? target.ToInt64().ToString() : null,
            hasForeground = foreground != IntPtr.Zero, hasHit = target != IntPtr.Zero,
            game = new[] { bounds.Left, bounds.Top, bounds.Width, bounds.Height }, image, stableMs, blocked
        };
    }

    private static object ObserveRestore(IntPtr editor, IntPtr game, uint gamePid, bool screenshot)
    {
        int started = Environment.TickCount;
        int? since = null;
        while (unchecked(Environment.TickCount - started) < 6000)
        {
            if (ProcessId(game) != gamePid) throw new InvalidOperationException("观察期间游戏窗口已关闭。");
            var bounds = Client(game);
            var center = new Point(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2);
            if (GetForegroundWindow() != game || !IsWindowVisible(game) || IsIconic(game)
                || MonitorFromWindow(game, 0) != MonitorFromWindow(editor, 2) || GetAncestor(WindowFromPoint(center), Root) != game)
                since = null;
            else
            {
                if (!since.HasValue) since = Environment.TickCount;
                int stableMs = unchecked(Environment.TickCount - since.Value);
                if (stableMs >= 200)
                {
                    var image = screenshot ? Capture(game, game, bounds, bounds) : null;
                    if (!screenshot || image != null) return WindowState(editor, game, gamePid, image, stableMs);
                }
            }
            Thread.Sleep(15);
        }
        return WindowState(editor, game, gamePid, null, 0);
    }

    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length < 5 || args.Length != (args[4] == "window-pin-cover" ? 6 : 5) || !SetProcessDpiAwarenessContext(new IntPtr(-4))) return 2;
        try
        {
            var json = new JavaScriptSerializer { MaxJsonLength = 16000000 };
            Console.WriteLine(json.Serialize(Inspect(args)));
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
