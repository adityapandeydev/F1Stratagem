# Car-only race pace

The [team race pace](team-race-pace.md) measures a car together with its quicker driver. Car-only race pace estimates the
car's pace after adjusting for its drivers' estimated contributions, so two cars can be compared as if driven equally well.
From 2018.

## The car estimate from one driver

For each driver measured in the race:

    car estimate = driver's race gap - (race skill + wet share x wet adjustment)

- The driver's race gap is their own pace in the team race pace of that race.
- The race skill and wet adjustment come from the weekend's race-skill fit (see [driver skills](driver-skills.md)), estimated
  only from teammate comparisons made before the weekend.
- The wet share is the fraction of the driver's laps in the race pace fit that were on intermediate or wet tyres, so the wet
  adjustment applies exactly as much as the driver's measured laps ran in the wet.

## The team's car

A team's car combines its drivers' estimates by generalised least squares. Each driver's uncertainty has two parts: the
uncertainty of their skill (with the joint uncertainty between teammates, whose skills are estimated together), and their
race-day variation (0.33 x the stated range variance + 0.36^2 / 2). A driver with no teammate comparison before the weekend is
left out and the team is flagged "rookie in the car". The quickest car of the race is 0.

## Ranges and the chance of being quickest

The 80 % range and the chance of being the quickest car come from 4,000 joint draws per race: every driver's skill from the
fit's joint uncertainty, plus each driver's race-day variation. Every draw is rebased to its own quickest car. The draws use a
fixed generator keyed by the race, so the same inputs always give the same ranges.

## Which teams are published

A team-race is published when every driver used is strongly linked:

- the driver belongs to the main group of the teammate network (connected to the rest of the grid through teammates);
- the driver's skill uncertainty is at most 0.25 %;
- a driver joined to the main group only through a single teammate pairing passes when their skill relative to the weekend's
  other main-group drivers, without the pull towards the average, is known to within 0.25 %.

Other team-races stay visible with the reason. A race counts in the season tables when its team race pace counts.

## What the figure does not show

It does not separate a driver's race-day form from the car beyond the race-day variation the uncertainty allows. A driver
whose level changed sharply within a season is estimated from their season so far.

To my knowledge, this is the best way I've found to estimate it. Suggestions are welcome.
