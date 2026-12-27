using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

internal static class GodotViewport
{
    private const uint Owner = 4;
    private const uint KeepOrder = 0x0004 | 0x0010 | 0x0200;
    private const uint Show = 0x0040;
    private const uint Hide = 0x0080 | 0x0001 | 0x0002;

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int Left, Top; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo { public int Size; public Rect Bounds, Work; public uint Flags; }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int left, int top, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint process);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")] private static extern bool SetActiveWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint attach, uint target, bool enable);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr process);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);

    private static bool BelongsTo(IntPtr window, uint process)
    {
        uint actual;
        return process != 0 && GetWindowThreadProcessId(window, out actual) != 0 && actual == process;
    }

    private static bool Layout(IntPtr editor, IntPtr game, string[] values)
    {
        int left, top, width, height;
        if (values.Length != 5 || !int.TryParse(values[0], out left) || !int.TryParse(values[1], out top)
            || !int.TryParse(values[2], out width) || !int.TryParse(values[3], out height)
            || left < 0 || top < 0 || width < 0 || height < 0 || (values[4] != "0" && values[4] != "1")) return false;
        Rect bounds;
        if (!GetClientRect(editor, out bounds)) return false;
        width = Math.Min(width, bounds.Right - left);
        height = Math.Min(height, bounds.Bottom - top);
        if (values[4] == "0" || width < 20 || height < 20 || IsIconic(editor) || !IsWindowVisible(editor))
            return SetWindowPos(game, IntPtr.Zero, 0, 0, 0, 0, KeepOrder | Hide);
        Point origin = new Point { Left = left, Top = top };
        return ClientToScreen(editor, ref origin)
            && SetWindowPos(game, IntPtr.Zero, origin.Left, origin.Top, width, height, KeepOrder | Show);
    }

    private static bool OnScreen(IntPtr game, Rect work)
    {
        Rect bounds;
        var origin = new Point();
        return IsWindowVisible(game) && !IsIconic(game) && GetClientRect(game, out bounds) && ClientToScreen(game, ref origin)
            && bounds.Right > 0 && bounds.Bottom > 0 && origin.Left >= work.Left && origin.Top >= work.Top
            && origin.Left + bounds.Right <= work.Right && origin.Top + bounds.Bottom <= work.Bottom;
    }

    private static IntPtr CenterWindow(IntPtr game)
    {
        Rect client;
        if (IsIconic(game) || !IsWindowVisible(game) || !GetClientRect(game, out client)
            || client.Right <= 0 || client.Bottom <= 0) return IntPtr.Zero;
        var center = new Point { Left = client.Right / 2, Top = client.Bottom / 2 };
        return ClientToScreen(game, ref center) ? GetAncestor(WindowFromPoint(center), 2) : IntPtr.Zero;
    }

    private static bool CanInteract(IntPtr game)
    {
        return GetForegroundWindow() == game && CenterWindow(game) == game;
    }

    private static int WaitForFocus(IntPtr game, uint gamePid)
    {
        const int stableMilliseconds = 350;
        int started = Environment.TickCount;
        int stableSince = started;
        var lastTarget = IntPtr.Zero;
        while (unchecked(Environment.TickCount - started) < 800)
        {
            if (!BelongsTo(game, gamePid)) return 4;
            var target = GetForegroundWindow() == game ? CenterWindow(game) : IntPtr.Zero;
            if (target != lastTarget)
            {
                lastTarget = target;
                stableSince = Environment.TickCount;
            }
            else if (target != IntPtr.Zero && unchecked(Environment.TickCount - stableSince) >= stableMilliseconds)
                return target == game ? 0 : 7;
            Thread.Sleep(15);
        }
        return 6;
    }

    private static int ShowStandalone(IntPtr editor, IntPtr game, uint gamePid, string action)
    {
        if (GetAncestor(game, 2) != game || GetWindow(game, Owner) != IntPtr.Zero) return 4;
        var monitor = MonitorFromWindow(editor, 2);
        var info = new MonitorInfo { Size = Marshal.SizeOf(typeof(MonitorInfo)) };
        if (monitor == IntPtr.Zero || !GetMonitorInfoW(monitor, ref info)) return 5;
        var work = info.Work;
        if (IsIconic(game)) ShowWindow(game, 9);
        if (!IsWindowVisible(game)) ShowWindow(game, 4);
        if (!OnScreen(game, work))
        {
            if (IsZoomed(game)) ShowWindow(game, 9);
            Rect bounds, client;
            if (!GetWindowRect(game, out bounds) || !GetClientRect(game, out client) || client.Right <= 0 || client.Bottom <= 0) return 5;
            int availableWidth = work.Right - work.Left, availableHeight = work.Bottom - work.Top;
            int frameWidth = bounds.Right - bounds.Left - client.Right, frameHeight = bounds.Bottom - bounds.Top - client.Bottom;
            double scale = Math.Min(1.0, Math.Min((availableWidth - frameWidth) / (double)client.Right, (availableHeight - frameHeight) / (double)client.Bottom));
            if (scale <= 0) return 5;
            int width = frameWidth + (int)(client.Right * scale), height = frameHeight + (int)(client.Bottom * scale);
            if (!SetWindowPos(game, IntPtr.Zero, work.Left + (availableWidth - width) / 2, work.Top + (availableHeight - height) / 2,
                width, height, KeepOrder | Show)) return 5;
        }
        if (!BelongsTo(game, gamePid) || !OnScreen(game, work)) return 5;
        var foreground = GetForegroundWindow();
        if (!CanInteract(game) && (action != "startup" || foreground == editor || foreground == game))
        {
            var foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
            var gameThread = GetWindowThreadProcessId(game, IntPtr.Zero);
            var currentThread = GetCurrentThreadId();
            bool attachedForeground = foregroundThread != 0 && foregroundThread != currentThread
                && AttachThreadInput(currentThread, foregroundThread, true);
            bool attachedGame = gameThread != 0 && gameThread != currentThread && gameThread != foregroundThread
                && AttachThreadInput(currentThread, gameThread, true);
            AllowSetForegroundWindow(gamePid);
            SetWindowPos(game, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | Show);
            BringWindowToTop(game);
            SetActiveWindow(game);
            SetForegroundWindow(game);
            if (attachedGame) AttachThreadInput(currentThread, gameThread, false);
            if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
        }
        var result = WaitForFocus(game, gamePid);
        if (result == 6 && action == "restore" && GetForegroundWindow() != game && BelongsTo(game, gamePid) && !IsZoomed(game))
        {
            ShowWindow(game, 6);
            if (!BelongsTo(game, gamePid)) return 4;
            ShowWindow(game, 9);
            result = WaitForFocus(game, gamePid);
        }
        if (!BelongsTo(game, gamePid)) return 4;
        return result == 0 && !OnScreen(game, work) ? 5 : result;
    }

    private static int Main(string[] args)
    {
        long parent, player;
        uint editorPid, gamePid;
        if ((args.Length != 4 && args.Length != 5) || !long.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out parent)
            || !uint.TryParse(args[1], out editorPid) || !long.TryParse(args[2], NumberStyles.None, CultureInfo.InvariantCulture, out player)
            || !uint.TryParse(args[3], out gamePid) || editorPid == gamePid || parent == 0 || player == 0) return 2;
        if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) return 3;
        var editor = new IntPtr(parent);
        var game = new IntPtr(player);
        if (args.Length == 5)
        {
            if (args[4] != "startup" && args[4] != "focus" && args[4] != "restore") return 2;
            if (!BelongsTo(editor, editorPid) || !BelongsTo(game, gamePid)) return 4;
            return ShowStandalone(editor, game, gamePid, args[4]);
        }
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            if (!BelongsTo(editor, editorPid) || !BelongsTo(game, gamePid) || GetWindow(game, Owner) != editor) return 4;
            if (!Layout(editor, game, line.Split(' '))) return 5;
            Console.WriteLine("ok");
        }
        return 0;
    }
}
