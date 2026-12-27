namespace GodotChecks
{
    using System;
    using System.Diagnostics;
    using System.Runtime.InteropServices;
    using System.Threading;

    internal static class PlainKey
    {
        [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
        [DllImport("user32.dll")] private static extern uint MapVirtualKeyW(uint key, uint type);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("user32.dll")] private static extern bool PostMessageW(IntPtr window, uint message, IntPtr key, IntPtr data);

        private static bool Modified()
        {
            return GetAsyncKeyState(0x10) < 0 || GetAsyncKeyState(0x11) < 0 || GetAsyncKeyState(0x12) < 0
                || GetAsyncKeyState(0x5b) < 0 || GetAsyncKeyState(0x5c) < 0;
        }

        public static void Send(IntPtr game, uint pid, uint key)
        {
            var wait = Stopwatch.StartNew();
            var quiet = Stopwatch.StartNew();
            while (true)
            {
                if (Modified() || GetAsyncKeyState((int)key) < 0) quiet.Restart();
                if (quiet.ElapsedMilliseconds >= 80) break;
                if (wait.ElapsedMilliseconds >= 4000)
                    throw new InvalidOperationException("目标按键或修饰键仍被按住，已取消本次验收按键。");
                Thread.Sleep(15);
            }
            uint owner;
            if (GetWindowThreadProcessId(game, out owner) == 0 || owner != pid)
                throw new InvalidOperationException("发送按键前游戏窗口已变化。");
            var code = new IntPtr(key);
            long data = 1 | (MapVirtualKeyW(key, 0) << 16);
            if (!PostMessageW(game, 0x100, code, new IntPtr(data)))
                throw new InvalidOperationException("Godot 窗口未接收按下消息。");
            Thread.Sleep(65);
            if (GetWindowThreadProcessId(game, out owner) == 0 || owner != pid)
            {
                if (key == 0x74) return;
                throw new InvalidOperationException("松开按键前游戏窗口已变化。");
            }
            if (!PostMessageW(game, 0x101, code, new IntPtr(data | 0xc0000000L)))
                throw new InvalidOperationException("Godot 窗口未接收松开消息。");
        }
    }
}
