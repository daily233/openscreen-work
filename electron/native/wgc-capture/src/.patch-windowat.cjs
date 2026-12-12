const fs = require("node:fs");
const p = process.argv[2] + "\\cursor-sampler.cpp";
let s = fs.readFileSync(p, "utf8");
const anchor = "    const HighResolutionTiming highResolutionTiming;\n\n    if (argc < 2) {";
const inject = `    const HighResolutionTiming highResolutionTiming;

    // Window-at mode: the region picker's snap preview. Reads "x y" lines in physical screen
    // pixels on stdin and answers with the top-level window under each point, walking the Z order
    // and skipping every window owned by the overlay's own process -- otherwise the full-screen
    // picker, which is on top of everything, is the only window ever found.
    //
    //     cursor-sampler --window-at <overlayHwnd>
    if (argc >= 3 && std::string(argv[1]) == "--window-at") {
        DWORD overlayPid = 0;
        try {
            const uint64_t v = std::stoull(argv[2], nullptr, 10);
            if (v) GetWindowThreadProcessId(reinterpret_cast<HWND>(static_cast<uintptr_t>(v)), &overlayPid);
        } catch (...) {
        }
        const DWORD selfPid = GetCurrentProcessId();
        std::string line;
        while (std::getline(std::cin, line)) {
            long x = 0;
            long y = 0;
            if (std::sscanf(line.c_str(), "%ld %ld", &x, &y) != 2) {
                continue;
            }
            const POINT pt{static_cast<LONG>(x), static_cast<LONG>(y)};
            RECT found{};
            bool hit = false;
            for (HWND h = GetTopWindow(nullptr); h != nullptr && !hit; h = GetWindow(h, GW_HWNDNEXT)) {
                if (!IsWindowVisible(h) || IsIconic(h)) {
                    continue;
                }
                DWORD pid = 0;
                GetWindowThreadProcessId(h, &pid);
                if (pid == overlayPid || pid == selfPid) {
                    continue;
                }
                RECT r{};
                if (!GetWindowRect(h, &r) || r.right - r.left < 2 || r.bottom - r.top < 2) {
                    continue;
                }
                if (pt.x >= r.left && pt.x < r.right && pt.y >= r.top && pt.y < r.bottom) {
                    found = r;
                    hit = true;
                }
            }
            std::cout << "{\\"type\\":\\"window-at\\",\\"bounds\\":";
            if (hit) {
                std::cout << "{\\"x\\":" << found.left << ",\\"y\\":" << found.top
                          << ",\\"width\\":" << (found.right - found.left)
                          << ",\\"height\\":" << (found.bottom - found.top) << "}";
            } else {
                std::cout << "null";
            }
            std::cout << "}" << std::endl;
        }
        return 0;
    }

    if (argc < 2) {`;
if (!s.includes(anchor)) {
	console.log("MISS anchor");
} else {
	s = s.replace(anchor, inject);
	fs.writeFileSync(p, s, "utf8");
	console.log("window-at mode added");
}
