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

## Ranges

The 80 % range, the chance of being the quickest team and the rank range come from 4,000 joint draws of both inputs (keyed by
the weekend and the index), each draw rebased to its own quickest team.

## Teams with one input

A team measured in only one input is shown beside the ranking, against the same reference, with its range against the
combined leader, and never enters the ranking. When no team has both inputs, each input stands alone.

Combined car-only pace is published for a team when both of its car-only inputs are; a single-input team follows its input's
rule.

To my knowledge, this is the best way I've found to estimate it. Suggestions are welcome.
