# Car-only race pace

The [team race pace](team-race-pace.md) measures a car together with its quicker driver. Car-only race pace estimates the
car's pace after adjusting for its drivers' estimated contributions, so two cars can be compared as if driven equally well.
From 2018.

## The car estimate from one driver

For each driver measured in the race:

```math
c = g - (s + \omega\,w)
```

- $c$ is the car estimate and $g$ the driver's race gap: their own pace in the team race pace of that race.
- $s$ is the driver's race skill, lasting level and form together, and $w$ what the rain adds to it, both as known before the weekend
  ([driver skills](driver-skills.md)).
- $\omega$, the wet share, is the fraction of the driver's laps in the race pace fit that were on intermediate or wet tyres, so the
  wet adjustment applies exactly as much as the driver's measured laps ran in the wet.

It is a plain subtraction because gap and skill are the same quantity, percent of lap time: a driver 0.2 % quicker than the average
makes every car 0.2 % quicker. The skill comes from before the weekend because a skill that knew this race would take part of the
car's own pace with it.

The skill is the driver's own. How well this car suited the driver is not part of it, so it is counted with the car.

## The team's car

A team's car combines its drivers' estimates by generalised least squares, with the weights

```math
\mathbf{w} = \frac{\Sigma^{-1}\mathbf{1}}{\mathbf{1}^{\top}\Sigma^{-1}\mathbf{1}}
```

$\Sigma$ holds how uncertain each driver's estimate is and how much of that error the two share. These weights give the least
uncertain figure two estimates allow: the surer driver counts more, and what both get wrong together is not counted as two
opinions.

Each driver's uncertainty has two parts: the uncertainty of their skill (with the joint uncertainty between teammates, whose
skills are worked out together), and their race-day variation:

```math
2.5\,\sigma^2 + \frac{0.18^2}{2}
```

- $\sigma^2$ is the variance the stated range of the driver's pace stands for. Teammates' gaps scatter around their level of the
  season more than the ranges say; 2.5 is that ratio, measured on 2018 to 2025.
- 0.18 % is what is left of the scatter between two teammates from one race to the next, their form on the day. Half its variance
  belongs to each of the two.

A driver with no teammate comparison before the weekend is left out and the team is flagged "rookie in the car". The quickest car
of the race is 0.

## Ranges and the chance of being quickest

The 80 % range and the chance of being the quickest car come from 4,000 joint draws per race: every driver's skill from their
joint uncertainty, plus each driver's race-day variation. Every draw is rebased to its own quickest car. The draws use a
fixed generator keyed by the race, so the same inputs always give the same ranges. With 4,000 draws a chance is known to less than
one percentage point.

## Which teams are published

A team-race is published when every driver used is strongly linked:

- the driver belongs to the main group of the teammate network (connected to the rest of the grid through teammates);
- the driver's skill uncertainty is at most 0.25 %;
- a driver joined to the main group only through a single teammate pairing passes when their skill relative to the weekend's
  other main-group drivers, without any assumption about new drivers, is known to within 0.25 %.

The limit of 0.25 % is a judgement. It is wider than today's drivers are apart (0.15 % in the race, one standard deviation), so a skill
known less well says hardly more than "an average driver".

Other team-races stay visible with the reason. A race counts in the season tables when its team race pace counts.

## What the figure does not show

It does not separate a driver's race-day form from the car beyond the race-day variation the uncertainty allows. A driver
whose level changed sharply within a season is judged by what was known before the weekend.
