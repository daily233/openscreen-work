// First send all (width, height, RGBA) records. Editing needs BGRA,
// so send those planes only after the last display is ready to paint.
use std::io::{self, Write};
type Handle = isize;

#[link(name = "user32")]
extern "system" {
    fn SetProcessDpiAwarenessContext(context: Handle) -> i32;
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

fn main() -> io::Result<()> {
    let args: Vec<i32> = std::env::args().skip(1).map(|s| s.parse().unwrap()).collect();
    let mut out = io::stdout().lock();
    unsafe {
        assert_ne!(SetProcessDpiAwarenessContext(-4), 0);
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
