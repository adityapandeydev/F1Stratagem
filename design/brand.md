# Brand: the Signature mark

The logo is a real lap: **Max Verstappen's pole lap at Suzuka, 2024 Japanese Grand Prix (round 4), 1:28.197**,
taken from the archive's telemetry.

## How it is made

- The lap's speed, one value every 10 m (578 points), is wrapped clockwise around a circle starting at the top
  (the start/finish line). The faster the car, the further out the line: straights push out, braking zones pull in.
- The same trace is drawn ten times at growing sizes, nested like an engraved watch dial. The outermost line is the lap.
- The ember dot is the slowest point of the lap (the hairpin). The thin ring with three ticks marks the three sectors.
- Below about 64 px (tab icons) the mark becomes one solid shape: the outer line filled, with a hole at the hub.
- The geometry lives in `frontend/src/brand/signature.ts`. The favicons in `frontend/public/` are generated from it.

## Colours

| | Dark | Light |
|---|---|---|
| Mark and name | titanium `#E9E6DF` | ink `#121315` |
| Accent (F1, slowest corner) | ember `#FF5A2C` | ember `#D9431B` |

Name: **F1** in ember, a thin rule, **STRATAGEM** widely spaced.

## Boot animation (2.5 s)

The sector arcs fly in; a light drives the lap at its real speed profile, drawing the outer line and lighting the
hairpin; the inner lines fly in and nest; the name appears; the mark and name glide into the top bar as the page
rises in. It plays on the first page load of a browser session only: never on a reload, never while another tab of
the site is open. A click or key skips it; reduced motion gets a short fade.
