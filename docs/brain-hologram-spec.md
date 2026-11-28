# Brain hologram visual specification

Reference reviewed: the supplied still `codex-clipboard-95d34c38-a43c-41e3-8000-0d3b622eba9e.png` (937 × 707 px; aspect ratio 1.325). The attached MP4 could not be opened in the available media viewer, so motion notes below describe only what the still implies.

## Visible construction

- **Frame and background:** wide landscape frame, pure or near-pure black (`RGB 0,0,0`) with no visible panel, border, or page chrome. A fine technical coordinate grid spans the whole image.
- **Camera and placement:** straight-on, centered, orthographic-looking view. The brain fills about 41% of the frame width and 58% of its height, with its center close to the frame center. No clear perspective tilt or depth rotation is visible.
- **Silhouette:** luminous frontal brain, roughly round upper lobes tapering into a short narrow brain stem. The outer edge is irregular and built from bright points and short strokes; internal folds create a dense, layered scan of neural paths. There is a central vertical fissure. No solid filled silhouette.
- **Particles and connections:** hundreds to low thousands of tiny white points, broken short line segments, and scratches are visible. Density is highest around the perimeter, upper folds, and lower horizontal layers. The raster reference does not reveal an exact node count.
- **Line weight and brightness:** hairline traces, mostly about 1 px at this image size, with a mix of dim gray and near-white strokes. Bright points bloom locally; there is no large soft fog around the whole brain.
- **Color:** background near black `(0,0,0)`; grid and dim traces around `(24,26,28)`; principal brain emission white to cool gray `(225,230,232)`; active red ridges and connector around `(255,28,20)`. Other hues are not apparent.
- **Grid and rings:** thin low-contrast circular rings centered behind the brain, crossed by straight radial guides. Both continue to the frame edge. Spacing is regular; opacity is low enough to remain secondary to the brain.
- **HUD and labels:** four rectangular glass-like callouts with fine light borders, subtle lower red edge glow, and black translucent fill. Upper left: large `C`, then `Creative`; upper right: red open circle, `Ownership`, red status dot; lower left: large `R`, then `Responsible`; lower right: `E`, then `Exploration`, gray status dot. Text is a clean sans serif, white or gray. Main initial is about 21–23 px, label about 12–13 px. The upper-right callout connects by a thin red angular leader to a point in the brain's upper-right region. Box sizes are about 150 × 46 px; margins are roughly 10–13% of the image width.
- **Regions:** the screenshot does not show five named, bounded regions. It shows three initials and one full word (`Ownership`) around a single brain. No internal boundary lines or numeric values distinguish five sectors.
- **Glow and bloom:** localized white and red halos around points and ridges, with a quick falloff over a few pixels. The red is brightest along the top arc and center fissure. Fine scanline-like horizontal marks are visible near the lower brain and faintly across the frame.
- **Animation cues:** no animation can be confirmed from one still. The point-cloud texture, scanlines, and red leader suggest a possible gentle shimmer or scan, but no direction, speed, or camera motion is evidenced.

## Mapping assumption for the five-region data model

The still's C.O.R.E. labels do not correspond to the existing five data keys (`focus`, `body`, `people`, `create`, `habits`). To keep the existing data contract intact, the renderer maps those keys to approximate non-overlapping areas within the brain outline: focus upper-left, body upper-right, people lower-right, create lower-left, habits lower-center. This is an implementation assumption, not something established by the reference. The screenshot's overall monochrome treatment is retained; all five data regions use the same red activation color, while their position differentiates them. Region names are available to assistive technology and selection feedback rather than added as extra visible HUD boxes.

| Data region | Approximate position | Local activation RGB |
| --- | --- | --- |
| Focus | upper-left | `(255, 30, 20)` |
| Body | upper-right | `(255, 30, 20)` |
| People | lower-right | `(255, 30, 20)` |
| Create | lower-left | `(255, 30, 20)` |
| Habits | lower-center | `(255, 30, 20)` |

## Ambiguities and limits

- Only one reference still is available in the project; no additional files were present in `docs/hologram-refs/`.
- The MP4 was present but could not be opened for frame inspection in this run.
- Whether C.O.R.E. callouts are meant to replace region labels or sit over a separate NEXUS five-region view is unclear. The renderer does not invent the four C.O.R.E. cards or leader line because the data mapping is not established.
- The reference contains unusually fine, dense, irregular traces and obvious image-level bloom. The Canvas 2D rendering uses a deterministic point cloud, local connecting filaments, and small glows; it approximates the look and cannot reproduce the exact source geometry or optical bloom from this still.
- A pixel-perfect comparison to the MP4 is not possible without readable video frames. The still image provides the aspect and the visual basis above.
