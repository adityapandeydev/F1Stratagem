# Combined weekend pace

One number per team per weekend from its qualifying and its race, from 2018:

- **combined team pace**: team qualifying pace (achieved pace) and team race pace (quicker driver);
- **combined car-only pace**: car-only qualifying pace and car-only race pace.

## Weighting

Only teams measured in both inputs enter the ranking. Both inputs are centred on those teams, and each team's two inputs are
weighted by their estimated uncertainty: the exact covariance of the team's two centred inputs, which includes the
measurement uncertainty of each input and how a driver's form on qualifying day relates to their form on race day (a pinned
calibration: correlation 0.48667 between the same driver's qualifying and race day form). The weights come from this exact
covariance, so the gaps contain no randomness. The combined quickest team is 0.

```math
w_q = \frac{\sigma_r^2 - \sigma_{qr}}{\sigma_q^2 + \sigma_r^2 - 2\,\sigma_{qr}},
\qquad
\text{pace} = w_q\,q + (1 - w_q)\,r
```

- $q$ and $r$ are the team's two inputs, $\sigma_q^2$ and $\sigma_r^2$ how uncertain they are, $\sigma_{qr}$ the error they share.
- **Why these weights.** Of all ways to mix two measurements they leave the smallest error. The more uncertain one counts less, and
  over many weekends each comes to about half.
- **Why centred.** Qualifying and race have different quickest cars. Measured from the mean of the same teams, both gaps have the
  same zero.
- **Why a shared form.** A driver who is quick on Saturday is often quick on Sunday too, so the two inputs agree partly because of
  the same driver. Counted as independent, the mix would look surer than it is. The correlation was measured on the dry weekends of
  2019 to 2021; with 80 to 90 % certainty it lies between 0.3 and 0.7.

## Ranges

The 80 % range, the chance of being the quickest team and the rank range come from 4,000 joint draws of both inputs (keyed by
the weekend and the index), each draw rebased to its own quickest team. Both inputs are drawn together, so the shared form of a
driver is in the range as well.

## Teams with one input

A team measured in only one input is shown beside the ranking, against the same reference, with its range against the
combined leader, and never enters the ranking: a figure from Saturday alone would be compared with figures from two days. When no
team has both inputs, each input stands alone.

Combined car-only pace is published for a team when both of its car-only inputs are; a single-input team follows its input's
rule.
