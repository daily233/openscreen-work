// First send all (width, height, RGBA) records. Editing needs BGRA,
// so send those planes only after the last display is ready to paint.
use std::io::{self, Write};
type Handle = isize;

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

unsafe fn window_command(command: &str, hwnd: Handle) -> io::Result<()> {
    if command == "foreground" {
        println!("{}", GetForegroundWindow());
        return Ok(());
    }
    if hwnd == 0 || IsWindow(hwnd) == 0 {
        return Err(io::Error::other("Invalid window"));
    }
    match command {
        "overlay" => {
            const DWMWA_TRANSITIONS_FORCEDISABLED: u32 = 3;
            const GWL_EXSTYLE: i32 = -20;
            const WS_EX_TOOLWINDOW: i32 = 0x80;
            const WS_EX_APPWINDOW: i32 = 0x40000;
            let hr = DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, &1, 4);
            if hr < 0 {
                eprintln!("DwmSetWindowAttribute failed: {hr:#x}");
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
