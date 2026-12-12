// How many bits a screen capture gets, derived from the capture's own pixels and frame rate.
//
// The ladder this replaces lived in main.cpp and handed a flat 18 Mbit/s to every capture below
// 1440p. A 454x822 portrait window — 0.37 MP — therefore spent 18 Mbit/s on a frame smaller than
// a postcard, and an 8:44 take came out at 1 GB (measured: 16.2 Mbit/s of H.264). Screen content
// compresses far better than camera video: 0.07 bits per pixel per frame keeps text crisp and
// lands at 4.3 Mbit/s for 1080p30 and 34.8 Mbit/s for 4K60 — the same order as the old tiers for
// the sizes the tiers were written for, and a fifth of the old rate for a small window.
//
// Header-only and pure so the numbers can be pinned by a test without a capture device, the same
// way frame_visibility.h and frame_slot_clock.h are.
#pragma once

#include <algorithm>

namespace capture_bitrate {

/** Bits per pixel per frame for screen content through a hardware encoder. */
inline constexpr double kBitsPerPixelFrameHardware = 0.07;
/** The software path needs more bits for the same quality. */
inline constexpr double kBitsPerPixelFrameSoftware = 0.11;
/** A small window still needs enough bits for text at 100% zoom. */
inline constexpr int kMinBitrate = 2'000'000;
/** 4K120 would otherwise ask for ~70 Mbit/s; nothing here is worth more than this. */
inline constexpr int kMaxBitrate = 60'000'000;

/**
 * Target average bitrate in bits per second.
 *
 * `width`/`height` are the capture's own dimensions after the even-pixel clamp, i.e. what WGC
 * actually produced. Degenerate inputs are clamped rather than rejected: a zero-sized capture
 * cannot happen once a frame has arrived, and the floor is a better answer than a division.
 */
inline int forCapture(int width, int height, int fps, bool softwareEncoder) {
    const int safeWidth = std::max(1, width);
    const int safeHeight = std::max(1, height);
    const int safeFps = std::clamp(fps, 1, 120);
    const double bitsPerPixelFrame =
        softwareEncoder ? kBitsPerPixelFrameSoftware : kBitsPerPixelFrameHardware;
    const double computed = static_cast<double>(safeWidth) * static_cast<double>(safeHeight) *
                            static_cast<double>(safeFps) * bitsPerPixelFrame;
    return std::clamp(static_cast<int>(computed), kMinBitrate, kMaxBitrate);
}

}  // namespace capture_bitrate
