#include "capture_bitrate.h"

#include <cstdio>

namespace {

int failures = 0;

void expectBetween(const char* label, int actual, int low, int high) {
    if (actual >= low && actual <= high) {
        return;
    }
    std::printf("FAIL %s: expected %d..%d, got %d\n", label, low, high, actual);
    ++failures;
}

void expectEqual(const char* label, int actual, int expected) {
    if (actual == expected) {
        return;
    }
    std::printf("FAIL %s: expected %d, got %d\n", label, expected, actual);
    ++failures;
}

}  // namespace

int main() {
    using capture_bitrate::forCapture;
    using capture_bitrate::kMaxBitrate;
    using capture_bitrate::kMinBitrate;

    // The regression: a portrait window smaller than 1080p used to be given the flat 18 Mbit/s
    // tier, which is what turned an 8:44 take into 1 GB. It must now sit at the floor instead.
    expectEqual("454x822@30 hardware hits the floor", forCapture(454, 822, 30, false), kMinBitrate);
    expectEqual("454x822@30 software hits the floor", forCapture(454, 822, 30, true), kMinBitrate);

    // The sizes the old tiers were written for must stay in the same ballpark, or the fix would
    // trade tiny files for soft text at 1080p.
    expectBetween("1080p30 hardware ~4.3 Mbit/s", forCapture(1920, 1080, 30, false), 4'000'000,
                  4'700'000);
    expectBetween("1080p60 hardware ~8.7 Mbit/s", forCapture(1920, 1080, 60, false), 8'000'000,
                  9'400'000);
    expectBetween("1440p30 hardware ~7.7 Mbit/s", forCapture(2560, 1440, 30, false), 7'200'000,
                  8'300'000);
    expectBetween("4K60 hardware ~34.8 Mbit/s", forCapture(3840, 2160, 60, false), 33'000'000,
                  36'500'000);

    // A 4K120 capture is capped rather than allowed to ask for ~70 Mbit/s.
    expectEqual("4K120 hardware is capped", forCapture(3840, 2160, 120, false), kMaxBitrate);

    // Software encoding gets more bits than hardware at the same size.
    const int hardware = forCapture(1920, 1080, 30, false);
    const int software = forCapture(1920, 1080, 30, true);
    expectBetween("software is ~1.57x hardware", software, hardware * 3 / 2, hardware * 8 / 5);

    // Degenerate input is clamped, never divided by or returned as a negative.
    expectEqual("zero size falls to the floor", forCapture(0, 0, 0, false), kMinBitrate);
    expectEqual("negative fps falls to the floor", forCapture(320, 240, -30, false), kMinBitrate);
    expectBetween("2000 fps is clamped to 120", forCapture(1920, 1080, 2000, false), 16'000'000,
                  18'500'000);

    if (failures == 0) {
        std::printf("capture_bitrate: all checks passed\n");
    }
    return failures == 0 ? 0 : 1;
}
