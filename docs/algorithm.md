# How the fog removal works

FogFi uses the Dark Channel Prior (DCP), a classical method. There is no neural
network and no training data.

## The fog model

Fog does two things: it dims the light coming from objects, and it adds its own grey
light. For every pixel *x*:

```
I(x) = J(x) · t(x) + A · (1 − t(x))
```

| Symbol | Meaning |
|---|---|
| `I` | The foggy picture from the camera |
| `J` | The clear picture that we want |
| `A` | Atmospheric light: the colour of the fog |
| `t` | Transmission: how much object light gets through. 1 = no fog, 0 = only fog |

Only `I` is known. The steps below estimate `A` and `t` and then solve for `J`.
Values are between 0 and 1.

```mermaid
flowchart LR
    I[Foggy picture] --> D[1 Dark channel] --> A[2 Atmospheric light]
    A --> T[3 Transmission] --> G[4 Guided filter] --> P[Sky protection]
    P --> R[5 Reconstruction] --> C[6 CLAHE] --> E[7 Detail] --> O[Clear picture]
```

## 1. Dark channel

In a clear outdoor photo, almost every small area contains something dark in at least
one colour: a shadow, a leaf, a coloured object. Fog adds grey light, so those dark
values rise.

```
dark(x) = lowest value of R, G and B in the window around x
```

A low value means little fog, a high value means dense fog.

Comparing all 225 pixels of a 15 × 15 window for every pixel would be slow. Van Herk's
method finds the same minimum with a few comparisons, whatever the window size.

## 2. Atmospheric light

The 0.1 % of pixels with the highest dark channel are the foggiest. Their average
colour is `A`. An average is steadier than the single brightest pixel, which could be
a lamp or a white car.

In a video, `A` would jump a little from frame to frame, which is visible as flicker.
It therefore moves only 15 % towards the new value with each frame.

## 3. Transmission

```
t(x) = 1 − omega · dark(I / A)(x)
```

`omega` below 1 leaves a little fog on purpose. Without any, distant objects look
unnatural.

### Automatic strength

With a fixed `omega`, a clear picture is changed as much as a foggy one. If the
strength is automatic, the engine chooses `omega` from the amount of fog:

```
fog = average of dark(I / A)
omega = 0.9 · (fog − 0.1) / (0.3 − 0.1), limited to 0 to 0.9
```

- **Up to 0.1** nothing is removed. Clear pictures are not perfectly dark either.
- **From 0.3 on** the most is removed. That is early on purpose: a dark car bonnet
  lowers the average, although the road is foggy.
- **0.9 is the most.** On our real photos 0.95 turned dense fog blue and noisy.

Two areas look like fog and do not count: the protected sky (see step 4), and areas much
bluer than the fog, such as a blue sky.

In a video, `omega` moves only 15 % towards the new value with each frame, like `A`.

## 4. Guided filter

The windows make `t` blocky, which would leave bright halos around objects. The guided
filter smooths `t` but follows the edges of the original picture.

### Sky protection

Sky, snow and white walls contain nothing dark, so steps 1 to 3 mistake them for dense
fog. They would become too dark, and camera noise would turn into blotches. FogFi
therefore looks for areas that are

- **smooth:** hardly any difference between neighbours,
- **bright:** nearly as bright as the fog, and
- **grey or blue:** compared with the fog, neither red nor green is stronger than blue.

Dense fog around a car's headlights has the same three properties. Protecting it would
hide the car, so nothing is protected

- **close to a detail,** even a faint one, or
- **if nothing in the picture is dark:** then there is fog everywhere.

In the areas that remain, `t` is raised towards 1 and step 6 adds no contrast. A smooth area hides no
detail, so little is lost. The search uses a copy of at most 160 pixels, and a guided
filter aligns the result with the objects in front of the sky.

## 5. Reconstruction

```
J(x) = (I(x) − A) / max(t(x), t_min) + A
```

Where fog hides nearly everything, `t` is close to 0. Dividing by it would turn tiny
differences into strong noise. `t_min` prevents that.

## 6. CLAHE

Contrast Limited Adaptive Histogram Equalization raises the contrast separately in
8 × 8 areas and blends between them. The clip limit keeps it from amplifying noise. It
changes only the brightness, so colours do not shift.

This step and the next one are effects: FogFi only removes the fog until the user adds
them with the buttons "Contrast" and "Sharpen".

Where less than half of the light passes the fog, the contrast is raised less, because
little but noise is left there.

## 7. Detail

Fog removal amplifies faint shapes, but also camera noise and the squares of JPEG
files. Three guided filters tell them apart:

```
calm = the picture without its weakest differences (noise)
flat = the picture without its shapes
soft = the picture without its fine lines
result = calm + 1.5 · (calm − flat) + 1.5 · (calm − soft)
```

The filter for `calm` has a steeper limit between noise and texture than a normal
guided filter. With the normal one, removing the noise also removed the weak texture of
trees and roads, and photos looked smeared.

The more fog was removed, the more of this change is used, so clear areas keep their
fine texture.

Only this step removes noise, so contrast without sharpening shows a little more grain.

Live pictures have to keep up with the camera. For them, `flat` is calculated on a copy
of 240 pixels, the noise stays, and `soft` is left out. Photos and video files get the full version.

## Fast, Balanced and Quality

Fog changes slowly across a picture. Steps 1 to 4 can therefore work on a smaller
copy, and only the later steps need the full size.

| Mode | Longest side of the copy | Difference to Quality |
|---|---|---|
| Fast | 192 pixels | Thin objects, such as twigs, can be a little lighter |
| Balanced | 320 pixels | Not visible on our test photos |
| Quality | Full size | None |

The copy exists twice: with the average colour of each block and with its darkest
values. Averaging alone would hide small dark spots, and the engine would see too
much fog. The idea comes from the Fast Guided Filter.

## Looking at the steps

`explainFog` runs the same code as `removeFog`, but keeps the picture after each step:
the dark channel, the transmission before and after step 4, the clear picture after step
5 and the final result. The two kinds of maps are grey. In the dark channel bright means
much fog, in the transmission it means little. The transmission is shown before `t_min`
limits it. Maps from a smaller copy are enlarged to the size of the picture.

## Settings

| Name in the app | Name here | Default | A higher value |
|---|---|---|---|
| Strength | `omega` | 0.85 | removes more fog, can look unnatural |
| Automatic strength | `auto_strength` | off | on: the engine chooses `omega` |
| Noise protection | `t_min` | 0.25 | gives less noise, leaves more fog |
| Fog window | dark channel window | 15 pixels | is steadier, but gives more halos |
| Smoothing | guided filter radius | 60 pixels | gives a smoother map |
| Contrast limit | CLAHE clip limit | 2.0 | gives more contrast and more noise |

The fog window and the smoothing are given for pictures of up to 640 pixels. In larger
ones they grow with the picture, so a photo looks the same at every size.

The literature often uses 0.95 for `omega` and 0.1 for `t_min`. On our real photos
these values turned dense fog blue and noisy, so FogFi uses gentler ones.

## Known limits

- **Sky, snow and white walls** are protected if they are smooth and grey or blue.
  Clouds with much structure, sunsets and deep blue skies can still become too dark.
- **Pale, smooth objects in dense fog** can look like sky. More fog stays on them. This
  can happen when something dark, such as a car's bonnet, is also in the picture.
- **A hazy landscape without anything dark** gets no sky protection.
- **Very dense fog** destroys detail. No method of this kind can bring back what the
  camera never recorded. Such areas can look blue and grainy.
- **The automatic strength** knows only averages. Fog in a small part of an otherwise
  clear picture gets a low strength. A clear picture with a large, pale, structured
  surface, such as a wall or a road, can get a high one.
- **The fog colour** is less accurate if no distant haze is visible.
- **Night scenes** have several coloured lights, not one fog colour.

FogFi makes pictures easier to look at. It is not a safety device for driving or
navigation.

## References

- K. He, J. Sun, X. Tang: "Single Image Haze Removal Using Dark Channel Prior", CVPR 2009
- K. He, J. Sun, X. Tang: "Guided Image Filtering", ECCV 2010
- K. He, J. Sun: "Fast Guided Filter", 2015
- K. Zuiderveld: "Contrast Limited Adaptive Histogram Equalization", Graphics Gems IV, 1994
- M. van Herk: "A fast algorithm for local minimum and maximum filters", 1992
