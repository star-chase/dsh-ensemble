# Orchestra stage: design teardown and polish plan

Written **before** the polish pass, so the changes below can be judged against it. The stage is the default view of the
Graph tab (`lib/client.js`, `Stage`, `Staff`, `FlyingNote`); the board around it keeps its own look.

## 1. Teardown of the current stage

What it does well: a podium in the middle, members on a half circle grouped by thread, status as a ring, messages as
notes along curved staves, a score-like timeline underneath. The metaphor is right and the hooks (`data-seat`,
`data-status`, `data-podium`, `data-note`, `data-tick`, `data-playhead`) are stable.

What looks unfinished (each point has a fix in section 3):

| # | Problem | Why it reads as "default" |
|---|---|---|
| 1 | One flat `#151a24` card; the only depth cue is a dotted ellipse and a faint radial gradient under the podium. | Nothing says *stage*: no light, no floor, no back and front. |
| 2 | Every seat is the same size and brightness, rows are only offset, not recessed. | 16 members read as a grid of equal chips. |
| 3 | Colour is blue on navy everywhere (`#6f8cff` rings, `#34406a` lines, `#1a2240` podium) plus a green and a red. | The blue glow on dark is the stock "AI dashboard" look; sections are indistinguishable from each other. |
| 4 | Seats carry `drop-shadow` filters and a blurred glow ring; 16 filtered nodes repaint every frame while a ring pulses. | Costly, and the glow smears the avatars. |
| 5 | Section labels are one weight, centred on the arc, `k/n` in the same face. | No hierarchy between thread name, count and member name. |
| 6 | The flying note is a single glyph on a smoothstep path, then it vanishes. | No trail, no arrival, every message has the same rhythm. |
| 7 | Status is colour only (blue pulse / amber dash / green / red). A finished member just turns green. | Colour-blind unfriendly; no moment of completion. |
| 8 | Timeline is five lanes of ticks and a flat playhead. | Looks like a scatter plot, not a score. |
| 9 | Hover does nothing; click opens the member's session. | No way to see who someone is talking to without replaying. |
| 10 | Nothing moves when idle. | Static, then abruptly busy. |

## 2. Direction

**Idea: the stage is a rehearsal hall at working light.** A dim hall, one warm key light on the podium, a narrow beam
over whoever is playing right now, brass and wood tones instead of cold blue. Everything on screen is something that
exists in a concert hall: spotlight, floor, music stand, sheet, bar line, dust in the beam.

Rejected on purpose (the usual AI tells): blue-purple gradients, neon glow outlines, glass cards, a blinking "live"
dot, one saturated colour on black. Glow is replaced by *light* (cones and pools with real falloff), and colour is
used to separate sections, not to decorate.

### Palette (built around the board base `#12141c`)

| Role | Value | Use |
|---|---|---|
| Base | `#12141c` | Stage background and the hall (ambient) |
| Floor | `#1a1c25` → `#12141c` | Stage floor ellipse, radial |
| Ink | `#ece8de` | Names, thread titles (warm white, not `#fff`) |
| Muted | `#9097a6` | Counts, secondary text |
| Key light | `#f1d9a0` | Podium spot, brass |
| Section accents (one each, cycling) | copper `#d98a5b`, sage `#8fbf9f`, teal `#69aeb2`, clay-rose `#c7798a`, olive `#b3b768` | Arc, label rule, light cone and running ring of that section |
| Verification | `#a8c8d8` | Pale steel, so reviewers never share a hue with a work section |
| Bench | `#6b7183` | Neutral |
| Status | done `#86c79f`, waiting `#d6cdb5` (dashed), error `#ee5d4a` | Ring colour; shape and motion also differ (below) |

Running uses the **section accent** (so the beam and ring agree); done, waiting and error use fixed status colours so
they are comparable across sections. The rest of the board (tabs, buttons, cards) switches its accent from blue to the
same brass (`#d9a95a`), so the stage does not look pasted onto a different product.

### Light

Four layers, all SVG gradients (no blur filters):

1. **Ambient**: the base plus a floor ellipse with a radial fall-off; the room is deliberately dark.
2. **Podium key light**: a tall cone from above the top edge to the podium and an oval pool on the floor; slowly
   "breathes" (opacity ±6 %, 7 s) while idle, brightens when the dispatcher is running.
3. **Member beams**: a narrow cone above any seat that is running or was addressed by the last note, in its section
   accent at ~16 % opacity; fades in 350 ms, out 600 ms. Waiting seats get a faint cone, done seats none.
4. **Dust**: 22 specks drifting up inside the podium cone and the active beams (CSS `transform`/`opacity` only).

### Depth

* Seats sit on two or three **rows**; rear rows are placed on a smaller ellipse, drawn first, scaled 0.86 and dimmed
  to 0.84, so overlap resolves like a real orchestra.
* A **pointer parallax** moves three layers by different amounts (floor ±3 px, beams ±6 px, seats ±1.5 px). Driven by
  one `pointermove` handler writing two CSS variables, throttled to `requestAnimationFrame`; off while dragging and
  under reduced motion.

### Type and labels

One family (system UI), two weights, tabular numerals. Section label: title in ink 600, a short rule in the section
accent, `k/n` in muted tabular figures. Member names get a thin base-colour halo (`paint-order: stroke`) so they stay
legible inside beams. Latin labels get +0.02em tracking, Chinese none. Labels sit outside the arc on the side they
belong to and are truncated by character count (12) per language.

### Motion

* **Notes**: ease-in-out-sine along the curve (not linear); a 7-point comet trail that fades with distance; on
  arrival 6 small particles burst from the receiving seat for ~420 ms, and the receiving ring flashes once. Several
  recipients are **staggered** (90 ms apart, ±8 % duration) so a broadcast reads as a chord, not a flash.
* **Status rings** (the ring is one circle, state is shape + motion + colour):
  * running: ring in the section accent, breathing (scale 1 → 1.06, opacity .75 → 1, 2.4 s);
  * waiting: dashed, slow pulse (opacity .45 → 1, 3.6 s);
  * error: vermilion, a gentle shake (±1.6 px for 0.5 s, every 3 s) and the beam turns red;
  * done: the ring **closes** (stroke-dashoffset transition, 700 ms) with a four-point **sparkle** at the top, once.
* **Timeline**: bar lines every five posts with measure numbers, a double bar at the end, lit ticks up to the
  playhead, the playhead as a soft vertical light (gradient column) with a small marker on top.
* **Idle**: dust, the podium light's breathing, and a slow specular sweep across each music stand's sheet (staggered
  per seat, 9 s). Nothing flashes.

### Interaction

* Hover or keyboard focus on a seat: its staves stay lit, all other staves dim to 18 %, and a **card** appears
  (avatar, `@name`, role, status, `k/n`, model, last post). Click still opens that member's session.
* Hover on a section label highlights that section's seats and beams.
* Everything is reachable by keyboard (`tabindex=0`, focus ring in brass), the card is `role="tooltip"`.

### Performance and fallbacks

* Budget: 60 fps with 16 members while a replay runs. No SVG filters on seats or arcs; the single glow filter that
  remains is on the note head and the playhead. Rings and beams animate with CSS `transform`/`opacity` only; the note
  trail is one `requestAnimationFrame` loop updating 8 transforms. The dust loop pauses when the tab is hidden or the
  stage is off screen (`IntersectionObserver`). Non-hot staves are drawn with 3 lines instead of 5.
* `shoot-stage.py` records a frame-time probe (8x replay, 12 seated members) before and after; headless software
  rendering understates real fps, so the numbers are for comparison only.
* `prefers-reduced-motion: reduce`: no dust, no breathing, no shake, no sparkle, no trail or particles, no parallax;
  beams and rings are drawn in their final state; the note is a still glyph mid-curve; the PNG avatar is used instead
  of the animated WebP.
* Works with zh and en copy: label widths are measured per language in the layout test (no overlaps at 2, 12 and 16
  members).

## 3. Change list (maps to the problems above)

1 → light layers, floor, vignette. 2 → rows, scale and dim for rear rows. 3 → curated palette, brass accent, one accent
per section. 4 → filters removed from seats, gradients instead. 5 → label hierarchy and halo. 6 → trail, particles,
stagger, easing. 7 → ring shape/motion per status, closing ring and sparkle. 8 → score timeline. 9 → hover card and
line highlighting. 10 → idle motion.

## 4. Verification

`scripts/test-sidebar.py` (layout: no overlaps at 2/12/16 members; reduced motion: no animation classes and static
notes; hover card; status ring states), `scripts/shoot-stage.py` (before/after screenshots, recording, frame probe).
Screenshots live in `docs/stage-before-after/`.
