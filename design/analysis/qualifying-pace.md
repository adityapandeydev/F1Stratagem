# Qualifying pace

Two measurements per qualifying session from 1996: team qualifying pace (the car with its drivers) and car-only qualifying
pace (after adjusting for the drivers' estimated contributions).

## Times and conditions

Every driver's valid time in every part (segment) of qualifying, and each segment's conditions: from 2018 a segment is wet or
mixed when any of its laps ran on intermediate or wet tyres, and uniform when every lap ran on the same kind of tyre (all dry
or all wet, all known); before 2018 the reviewed labels in f1data's history config. A time more than 5 % slower than its
segment's median is not a competitive lap.

A session's class: dry, wet (2018 on, every segment wet and uniform), mixed, uncertain or unknown.

## Team qualifying pace

Each team's quickest valid lap across the eligible segments, from either driver, as the gap to the quickest team in percent
and seconds. In a dry session the quickest lap may come from any segment, so a team knocked out early had fewer chances to set
a time on a faster track. A single lap has no range.

When conditions changed during the session, only one segment is compared: the latest uniform segment every measured team ran
(2018 on). A mixed session before 2018, or one with no such segment, is unmeasured with that reason. Dry sessions count in
the season tables.

A diagnostic second figure fits 100 x ln(lap time) = team + segment over the teams' best lap per segment, when every pair of
consecutive segments shares at least four teams.

## Car-only qualifying pace

**Knockout sessions** (dry or uncertain, two or more segments): each driver's best lap of the latest segment they ran is moved
to the final segment by how much the track improved. The improvement from one segment to the next is the median gain of the
"bubble" drivers who went through: the slowest five advancing from Q1 to Q2 and the slowest three from Q2 to Q3, plus anyone
tied with the last of them; from 2018 only those on the same tyre in both segments.

The uncertainty of that improvement comes from earlier dry knockout sessions of the same qualifying format era (2006-2009,
2010-2017, 2018 on), counted separately per transition. Until five such sessions exist, deliberately wide defaults are used
(0.6 % per driver, 0.4 % between sessions) and the card says the segment calibration is still building. When a session has
fewer than two bubble drivers, the era's typical improvement from those earlier sessions is used; with neither, the
transition is unknown and the laps that would need it are left out, with the reason.

**Other sessions** compare one segment for the whole field: the mixed session's comparison segment, otherwise Q1 or the
single session.

For each driver:

    car estimate = projected gap - (qualifying skill + wet adjustment in a wet segment)

with skills from the weekend's qualifying-skill fit (see [driver skills](driver-skills.md)). A team's car combines its drivers by
generalised least squares; the uncertainty includes the skills' joint uncertainty, single-lap variation (0.45^2 / 2 dry,
1.40^2 / 2 wet), and the shared uncertainty of the segment improvements both drivers were moved through. The quickest car is
0. The 80 % range, the chance of being the quickest car and the rank range come from 4,000 joint draws keyed by the session.

Publication follows the same strong-link rule as [car-only race pace](car-only-race-pace.md). Dry sessions count in the
season tables.

To my knowledge, this is the best way I've found to estimate it. Suggestions are welcome.
