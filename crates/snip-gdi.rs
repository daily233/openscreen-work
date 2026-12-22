// The freeze command publishes READY before streaming editing bitmaps.
// The native window and the editor share a single physical desktop capture.
use std::io::{self, Write};
type Handle = isize;

mod freeze {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use std::thread;

    static SOURCE: AtomicIsize = AtomicIsize::new(0);
    static PAINTED: AtomicBool = AtomicBool::new(false);

    #[repr(C)]
    struct Class {
        style: u32,
        proc: unsafe extern "system" fn(Handle, u32, usize, isize) -> isize,
        extras: [i32; 2],
        instance: Handle,
        icon: Handle,
        cursor: Handle,
        brush: Handle,
        menu: Handle,
        name: *const u16,
    }

    #[repr(C)]
    struct Paint {
        dc: Handle,
        erase: i32,
        rect: [i32; 4],
        restore: i32,
        update: i32,
        reserved: [u8; 32],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(name: *const u16) -> Handle;
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetSystemMetrics(index: i32) -> i32;
        fn RegisterClassW(class: &Class) -> u16;
        fn CreateWindowExW(ex: u32, class: *const u16, title: *const u16, style: u32,
            x: i32, y: i32, w: i32, h: i32, parent: Handle, menu: Handle,
            instance: Handle, param: Handle) -> Handle;
        fn DefWindowProcW(hwnd: Handle, msg: u32, wp: usize, lp: isize) -> isize;
        fn BeginPaint(hwnd: Handle, paint: &mut Paint) -> Handle;
        fn EndPaint(hwnd: Handle, paint: &Paint) -> i32;
        fn ShowWindow(hwnd: Handle, mode: i32) -> i32;
        fn UpdateWindow(hwnd: Handle) -> i32;
        fn DestroyWindow(hwnd: Handle) -> i32;
        fn GetMessageW(msg: *mut usize, hwnd: Handle, min: u32, max: u32) -> i32;
        fn DispatchMessageW(msg: *const usize) -> isize;
        fn PostMessageW(hwnd: Handle, msg: u32, wp: usize, lp: isize) -> i32;
        fn PostQuitMessage(code: i32);
    }

    unsafe extern "system" fn proc(hwnd: Handle, msg: u32, wp: usize, lp: isize) -> isize {
        match msg {
            0x14 => return 1, // WM_ERASEBKGND
            0x0f => {
                let mut paint: Paint = std::mem::zeroed();
                let dc = BeginPaint(hwnd, &mut paint);
                let [x, y, right, bottom] = paint.rect;
                let src = SOURCE.load(Ordering::Relaxed);
                if BitBlt(dc, x, y, right - x, bottom - y, src, x, y, 0x00cc0020) != 0 {
                    PAINTED.store(true, Ordering::Relaxed);
                }
                EndPaint(hwnd, &paint);
            }
            2 => PostQuitMessage(0),
            _ => return DefWindowProcW(hwnd, msg, wp, lp),
        }
        0
    }

    fn stream(address: usize, desktop: [i32; 4], args: Vec<i32>) -> io::Result<()> {
        let [vx, vy, vw, vh] = desktop;
        // The message thread joins this reader before deleting the immutable DIB.
        let len = vw as usize * vh as usize * 4;
        let data = unsafe { std::slice::from_raw_parts(address as *const u8, len) };
        let mut out = io::BufWriter::with_capacity(262144, io::stdout().lock());
        for rect in args.chunks_exact(4) {
            let (x, y, w, h) = (rect[0] - vx, rect[1] - vy, rect[2], rect[3]);
            let mut row = vec![0; w as usize * 4];
            out.write_all(&w.to_le_bytes())?;
            out.write_all(&h.to_le_bytes())?;
            for j in y..y + h {
                let left = x.max(0);
                let right = (x + w).min(vw);
                row.fill(0);
                if (0..vh).contains(&j) && left < right {
                    let start = (j as usize * vw as usize + left as usize) * 4;
                    let n = (right - left) as usize * 4;
                    let dst = (left - x) as usize * 4;
                    row[dst..dst + n].copy_from_slice(&data[start..start + n]);
                }
                for pixel in row.chunks_exact_mut(4) { pixel[3] = 255; }
                out.write_all(&row)?;
            }
        }
        out.flush()
    }

    pub unsafe fn run() -> io::Result<()> {
        let args: Vec<i32> = std::env::args().skip(2).map(|s| s.parse().unwrap()).collect();
        let desktop = [76, 77, 78, 79].map(|i| GetSystemMetrics(i));
        let [x, y, w, h] = desktop;
        assert!(w > 0 && h > 0);
        let name: Vec<u16> = "OpenScreenFreeze\0".encode_utf16().collect();
        let instance = GetModuleHandleW(std::ptr::null());
        let class = Class {
            style: 0, proc, extras: [0; 2], instance, icon: 0, cursor: 0,
            brush: 0, menu: 0, name: name.as_ptr(),
        };
        assert_ne!(RegisterClassW(&class), 0);
        let screen = GetDC(0);
        let dc = CreateCompatibleDC(screen);
        assert!(screen != 0 && dc != 0);
        let info = [40u32, w as u32, (-h) as u32, 0x00200001, 0, 0, 0, 0, 0, 0, 0];
        let mut bits = std::ptr::null_mut();
        let bitmap = CreateDIBSection(screen, info.as_ptr(), 0, &mut bits, 0, 0);
        assert!(bitmap != 0 && !bits.is_null());
        let old = SelectObject(dc, bitmap);
        assert!(old != 0 && old != -1);
        assert_ne!(BitBlt(dc, 0, 0, w, h, screen, x, y, 0x00cc0020), 0);
        assert_ne!(GdiFlush(), 0);
        ReleaseDC(0, screen);
        SOURCE.store(dc, Ordering::Relaxed);
        // TOPMOST | TOOLWINDOW | NOACTIVATE | TRANSPARENT, WS_POPUP
        let hwnd = CreateWindowExW(0x080000a8, name.as_ptr(), name.as_ptr(), 0x80000000,
            x, y, w, h, 0, 0, instance, 0);
        assert_ne!(hwnd, 0);
        DwmSetWindowAttribute(hwnd, 3, &1, 4);
        ShowWindow(hwnd, 8);
        UpdateWindow(hwnd);
        assert!(PAINTED.load(Ordering::Relaxed));
        println!("READY");
        io::stdout().flush()?;
        thread::spawn(move || {
            let mut line = String::new();
            while let Ok(n) = io::stdin().read_line(&mut line) {
                if n == 0 || line.trim() == "CLOSE" { break; }
                line.clear();
            }
            unsafe { PostMessageW(hwnd, 0x10, 0, 0); }
        });
        let address = bits as usize;
        let writer = thread::spawn(move || {
            let result = stream(address, desktop, args);
            if result.is_err() { unsafe { PostMessageW(hwnd, 0x10, 0, 0); } }
            result
        });
        let mut msg = [0usize; 12];
        while GetMessageW(msg.as_mut_ptr(), 0, 0, 0) > 0 {
            DispatchMessageW(msg.as_ptr());
        }
        if IsWindow(hwnd) != 0 { DestroyWindow(hwnd); }
        let result = writer.join().unwrap();
        SelectObject(dc, old);
        DeleteObject(bitmap);
        DeleteDC(dc);
        result
    }
}

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: Handle, attr: u32, value: &u32, size: u32) -> i32;
}

#[repr(C)]
struct MonitorInfo {
    size: u32,
    bounds: [i32; 4],
    work: [i32; 4],
    flags: u32,
}

#[link(name = "user32")]
extern "system" {
    fn SetProcessDpiAwarenessContext(context: Handle) -> i32;
    fn GetForegroundWindow() -> Handle;
    fn IsWindow(hwnd: Handle) -> i32;
    fn IsWindowVisible(hwnd: Handle) -> i32;
    fn SetForegroundWindow(hwnd: Handle) -> i32;
    fn RedrawWindow(hwnd: Handle, rect: Handle, region: Handle, flags: u32) -> i32;
    fn GetWindowLongW(hwnd: Handle, index: i32) -> i32;
    fn SetWindowLongW(hwnd: Handle, index: i32, value: i32) -> i32;
    fn MonitorFromWindow(hwnd: Handle, flags: u32) -> Handle;
    fn GetMonitorInfoW(monitor: Handle, info: &mut MonitorInfo) -> i32;
    fn SetWindowPos(hwnd: Handle, after: Handle, x: i32, y: i32, w: i32, h: i32, flags: u32) -> i32;
    fn GetDC(hwnd: Handle) -> Handle;
    fn ReleaseDC(hwnd: Handle, dc: Handle) -> i32;
}
#[link(name = "gdi32")]
extern "system" {
    fn CreateCompatibleDC(dc: Handle) -> Handle;
    fn CreateDIBSection(dc: Handle, info: *const u32, usage: u32, bits: *mut *mut u8,
                        section: Handle, offset: u32) -> Handle;
    fn SelectObject(dc: Handle, object: Handle) -> Handle;
    fn BitBlt(dst: Handle, dx: i32, dy: i32, w: i32, h: i32,
              src: Handle, x: i32, y: i32, op: u32) -> i32;
    fn GdiFlush() -> i32;
    fn DeleteObject(object: Handle) -> i32;
    fn DeleteDC(dc: Handle) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    fn SHChangeNotify(event_id: i32, flags: u32, item1: usize, item2: usize);
}

unsafe fn window_command(command: &str, hwnd: Handle) -> io::Result<()> {
    if command == "refresh-icons" {
        SHChangeNotify(0x08000000, 0x0000, 0, 0);
        return Ok(());
    }
    if command == "foreground" {
        println!("{}", GetForegroundWindow());
        return Ok(());
    }
    if hwnd == 0 || IsWindow(hwnd) == 0 {
        return Err(io::Error::other("Invalid window"));
    }
    match command {
        "notransition" | "overlay" => {
            const DWMWA_TRANSITIONS_FORCEDISABLED: u32 = 3;
            const GWL_EXSTYLE: i32 = -20;
            const WS_EX_TOOLWINDOW: i32 = 0x80;
            const WS_EX_APPWINDOW: i32 = 0x40000;
            let hr = DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, &1, 4);
            if hr < 0 {
                eprintln!("DwmSetWindowAttribute failed: {hr:#x}");
            }
            if command == "notransition" {
                return Ok(());
            }
            let style = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let tool = (style | WS_EX_TOOLWINDOW) & !WS_EX_APPWINDOW;
            if tool != style {
                SetWindowLongW(hwnd, GWL_EXSTYLE, tool);
            }
            // Avoid round-tripping fractional DPI bounds through integer DIPs.
            let mut info: MonitorInfo = std::mem::zeroed();
            info.size = std::mem::size_of::<MonitorInfo>() as u32;
            if GetMonitorInfoW(MonitorFromWindow(hwnd, 2), &mut info) == 0 {
                return Err(io::Error::last_os_error());
            }
            let [x, y, right, bottom] = info.bounds;
            let (w, h) = (right - x, bottom - y);
            // Refresh the non-client frame only when changing the extended style.
            let flags = 0x14 | if tool != style { 0x20 } else { 0 };
            if SetWindowPos(hwnd, 0, x, y, w, h, flags) == 0 {
                return Err(io::Error::last_os_error());
            }
            println!("[{x},{y},{w},{h}]");
        }
        "restore" if IsWindowVisible(hwnd) != 0 => {
            if SetForegroundWindow(hwnd) == 0 {
                return Err(io::Error::other("Foreground activation denied"));
            }
        }
        "redraw" if IsWindowVisible(hwnd) != 0 => {
            // RDW_INVALIDATE | RDW_ERASE | RDW_UPDATENOW | RDW_ALLCHILDREN
            RedrawWindow(hwnd, 0, 0, 0x185);
        }
        _ => return Err(io::Error::other("Unknown command or hidden window")),
    }
    Ok(())
}

fn main() -> io::Result<()> {
    unsafe { assert_ne!(SetProcessDpiAwarenessContext(-4), 0); }
    if let Some(command) = std::env::args().nth(1) {
        if command == "freeze" {
            return unsafe { freeze::run() };
        }
        if command.starts_with(char::is_alphabetic) {
            let hwnd = std::env::args().nth(2).and_then(|s| s.parse().ok()).unwrap_or(0);
            return unsafe { window_command(&command, hwnd) };
        }
    }
    let args: Vec<i32> = std::env::args().skip(1).map(|s| s.parse().unwrap()).collect();
    let mut out = io::stdout().lock();
    unsafe {
        let screen = GetDC(0);
        let dc = CreateCompatibleDC(screen);
        assert!(screen != 0 && dc != 0);
        let mut frames = Vec::new();
        for rect in args.chunks_exact(4) {
            let [x,y,w,h] = <[i32;4]>::try_from(rect).unwrap();
            assert!((1..=32768).contains(&w) && (1..=32768).contains(&h));
            // Top-down BITMAPINFOHEADER, one plane, 32 bpp BI_RGB.
            let info = [40u32,w as u32,(-h) as u32,0x00200001,0,0,0,0,0,0,0];
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(screen, info.as_ptr(), 0, &mut bits, 0, 0);
            assert!(bitmap != 0 && !bits.is_null());
            let old = SelectObject(dc, bitmap);
            assert!(old != 0 && old != -1);
            assert_ne!(BitBlt(dc,0,0,w,h,screen,x,y,0x00cc0020),0);
            SelectObject(dc,old);
            frames.push((w,h,bitmap,bits));
        }
        assert_ne!(GdiFlush(),0);
        DeleteDC(dc);
        ReleaseDC(0,screen);
        for &(w,h,_,bits) in &frames {
            let data = std::slice::from_raw_parts_mut(bits,w as usize*h as usize*4);
            for p in data.chunks_exact_mut(4) {
                p.swap(0,2);
                p[3]=255;
            }
            out.write_all(&w.to_le_bytes())?;
            out.write_all(&h.to_le_bytes())?;
            out.write_all(data)?;
        }
        out.flush()?;
        for (w,h,bitmap,bits) in frames {
            let data = std::slice::from_raw_parts_mut(bits,w as usize*h as usize*4);
            for p in data.chunks_exact_mut(4) { p.swap(0,2); }
            out.write_all(data)?;
            DeleteObject(bitmap);
        }
    }
    Ok(())
}
