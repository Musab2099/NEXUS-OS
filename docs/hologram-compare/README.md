# Hologram reference comparisons

Comparisons use the supplied 937 × 707 still as the left panel and the Canvas renderer at the same CSS size as the right panel. The lower panel amplifies the per-pixel RGB difference. The reported metric is mean absolute RGB channel error on the 0–255 scale; it is a simple pixel metric, not a perceptual similarity score. The four callouts in the renderer are static C.O.R.E. labels from the reference. The five NEXUS data levels control the red activation mesh.

| Capture | State | RGB mean absolute difference |
| --- | --- | ---: |
| [Iteration 1](iteration-1.png) | All regions at 0 | 18.40 |
| [Iteration 2](iteration-2.png) | Focus 0.95, Body 0.65, others dim; Focus selected | 18.55 |
| [Iteration 3](iteration-3.png) | Focus 0.78, Body 0.90, others dim; nothing selected | 18.60 |
| [All regions at 1](all-one.png) | Every region at 1 | 19.35 |

The image review found three concrete differences: the reference has denser, less geometric white filaments; the reference's brain outline is more irregular than the smooth canvas silhouette; and its internal texture has more short scratches and horizontal scan marks. The renderer uses a deterministic point network and faint scanlines, so the exact source texture and bloom remain unmatched. The comparison includes the C.O.R.E. callout placement, red ownership marker, leader line, and low-contrast orbital grid.

The browser capture reported no page errors. Canvas export returned a 1080 × 1350 PNG. Responsive widths rendered at 320, 768, and 1440 CSS pixels. DPR 1 and 2 matched their backing-store sizes; DPR 3 capped at 2 as requested. The capture uses reduced motion. The CSS fallback was exercised; PNG export needs Canvas 2D. The 55+ FPS target was not profiled on a physical mid-range phone.
