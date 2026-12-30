# Performance

All numbers were measured on 24 December 2026 on one laptop: Intel Core i7-10810U,
14 GB of usable memory, Linux, Chrome 152. **No phone has been measured yet.** Phones
are often slower; the Live Camera screen shows the real speed of your device.

**These numbers are older than sky protection and the detail step,** which were added
on 26 December 2026. Both make each frame slower. A first comparison on the same, busy
laptop in Node.js, Balanced mode, median:

| Size | Before the detail step | Live camera | Photo or video file |
|---|---|---|---|
| 640 × 360 | 28 ms | 41 ms | 71 ms |
| 1280 × 720 | 63 ms | 107 ms | 234 ms |
| 3264 × 2448 | 434 ms | not used | 957 ms |

On 30 December 2026 the detail step got a third filter for photos and video files, so
that they stay sharp. A rough comparison on the same laptop, again busy, showed 18 to
38 % more time for them. Live pictures do not use the third filter.

Measure again with `npm run bench -- --chrome` on an idle computer.

## Time for one frame

Median of 60 runs in Chrome with the default settings, including CLAHE
(`npm run bench -- --chrome`):

| Size | Fast | Balanced | Quality |
|---|---|---|---|
| 640 × 360 | 7.8 ms | 11.9 ms | 19.7 ms |
| 960 × 540 | 17.0 ms | 20.1 ms | 46.6 ms |
| 1280 × 720 | 30.0 ms | 33.3 ms | 96.6 ms |

Single frames can take two to three times as long when the computer is busy.

## What the optimization achieved

The first version always worked at full size and without SIMD. Same laptop and test
picture, measured in one run:

| Size | First version | Balanced now |
|---|---|---|
| 640 × 360 | 62.5 ms | 11.0 ms |
| 960 × 540 | 138.8 ms | 20.0 ms |
| 1280 × 720 | 260.0 ms | 33.7 ms |

Two changes made the difference:

- **Smaller copy:** the fog is estimated on a small copy, see [algorithm.md](algorithm.md).
- **SIMD:** one instruction calculates several numbers. This alone made the engine
  about 1.8 times as fast.

## Live camera

Frames per second on the Live Camera screen, with the limit set to 30. The picture came
from Chrome's built-in test camera, so a real camera can give other values. The table
shows the median of 12 readings.

| Size | Fast | Balanced | Quality |
|---|---|---|---|
| 320 × 180 | 30 | 30 | 30 |
| 480 × 270 | 30 | 30 | 30 |
| 640 × 360 (default size) | 30 | 30 | 29 |
| 960 × 540 | 28 | 25 | 14 |

## Video file

A 10-second H.264 video with AAC sound, 1280 × 720 at 30 frames per second, saved at
640 × 360 in Balanced mode: 300 of 300 frames, **24 frames per second** including
decoding and encoding. Processing took about 12 seconds.

## Photos and memory

- A photo scaled to 8 million pixels took 0.5 to 0.7 seconds in Balanced mode.
- For such a photo the engine needs 398 MiB of memory in Quality mode and 165 MiB in
  Balanced mode.
- Memory does not grow from frame to frame. An automated test checks this.

## If it is too slow

1. Choose Fast mode.
2. Choose a lower resolution. Half the width means a quarter of the pixels.
3. Lower the frame limit. This also saves battery.
4. Turn off the effects Contrast and Sharpen.
