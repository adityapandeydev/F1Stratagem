# Driver ratings

Job `ratings.drivers` rates every Grand Prix from 2018. The site shows every season since 2018: each race, the season, and the best drives of each season
(Analysis, Drivers, Best drives). Sprints are not rated.

Every category asks the same question: what was to be expected of that car from that place, and what did the driver do. That question is what makes drivers in different cars
comparable: a tenth place can be a better drive than a win. The same data always give the same ratings (every list is put in a fixed order before it is summed).

### From a weekend to a rating

```mermaid
flowchart TB
    subgraph known["What is known of a weekend"]
        direction LR
        gaps["Pace of every car<br/>qualifying and race"]
        skill["Skill of each driver<br/>before the weekend"]
        race["Laps, places, stops,<br/>penalties, decisions"]
    end
    gaps --> car["<b>The car</b>, without the rated drive<br/>earlier races, the latest counting most,<br/>and the teammate that day"]
    skill --> car
    car --> expected["<b>What was to be expected</b><br/>of that car from that place"]
    race --> did["<b>What the driver did</b>"]
    expected --> diff{{"The difference,<br/>in units of 12 points<br/>around 87"}}
    did --> diff
    subgraph six["Six categories and their weights"]
        direction LR
        p["Race pace<br/><b>25 %</b>"] ~~~ r["Result<br/><b>20 %</b>"] ~~~ q["Qualifying<br/><b>20 %</b>"] ~~~ c["Racecraft<br/><b>15 %</b>"] ~~~ s["Consistency<br/><b>10 %</b>"] ~~~ m["Mistakes<br/><b>10 %</b>"]
    end
    diff --> six
    six -- "one race" --> one["<b>Race rating</b><br/>weighted mean,<br/>nears 10 from 9 on"]
    six -- "all races so far" --> year["<b>Season rating</b><br/>the driver's mean, closer to the<br/>average while races are few"]
```

### The scale

All six categories are on one scale: **87 = an average drive in that car**, 12 points = one unit, the spread of all drives of 2018 to 2025. More is better and has no ceiling; all of it counts.

- **Why 87.** On a scale where 100 is a win and 90 is exactly what the car was good for, the average drive of 2018 to 2025 comes to 86.8: on average a drive
  ends a little short of what the car allowed. The scale keeps that measured average instead of moving it to a round number.
- **Why 12.** The same drives spread by 7.1 points in the race rating. Six categories partly even each other out, so each of them needs a spread of 12 for the whole to have 7.1. One unit
  for all also means that a category does not count for more than its weight only because its figures vary more.

**Learned and fixed.** A few figures are learned from data: how a car is judged, the usual finish, the chance of a pass, the size of one unit, the season
rule. They come from the seasons 2018 to 2025 only (`LEARNED_THROUGH`); later races are rated with them and never change them, so a rating does not move because of what others did afterwards.
Where a fixed number rests on a measurement, the measurement is given. The others, the weights among them, are a judgement and are named as one.

## Inputs (all from the analysis tables)

| Input | Source |
|---|---|
| Starters, grid, pit-lane start, position after lap 1, classification, cause of retirement | `race_event_drivers` |
| Qualifying classification and times set (a session the results source has no times for at all takes them from F1DB) | `qualifying_results` |
| Lap end times, positions, in- and out-laps, tyre and tyre age, track status | `laps` (race) |
| Neutralisations, the real start lap, stewards' decisions | `race_neutral`, `race_event_sessions`, `race_penalties` |
| Time lost at each stop | `pit_stops` |
| Lap scatter ([consistency](laps-and-races.md#consistency)) | `traffic_drivers` |
| Race pace: each driver's gap (fuel, tyres, traffic taken out; wet laps against wet laps), its 80 % range and laps | `race_pace_drivers` |
| Qualifying pace of the main session | `car_quali_drivers` |
| Each [driver's skill](driver-skills.md) going into the weekend, qualifying and race | `driver_skills` |
| Circuit | `event_circuits` |
| Who was at fault for a collision | race control's messages (archived sessions), the stewards' documents (`reference/collision_decisions`) |
| Crashes and spins without another car, each with its cause and source | `packages/f1data/src/f1data/config/retirements/lone-crashes.csv` |
| Who was out on track when a red flag ended a part of qualifying | archived qualifying sessions (`track_status`, pit times) |
| Grid penalties with their time of publication, and the start of qualifying | `reference/grid_penalties`, `reference/sessions` |

## The car, without the drive that is rated

For qualifying and for the race each measured driver's gap less his own skill shows his car that weekend. The gaps are put on one scale: the middle car of the
weekend = 0, divided by the weekend's spread, because in the wet every gap stretches. That spread is taken half way between the weekend's own and the usual one: ten or eleven cars are too few to
trust the weekend alone. It is at least 0.6 of the usual one, so that a very close field does not turn small gaps into large ones. A team's figure is the mean of its drivers'.

- **Trend**: the team's figures of the earlier races of the season, each with the weight

  $\displaystyle w_k = e^{-k/5}$

  - $k$ is how many races back it was: 0 for the latest race, 1 for the one before.
  - $e \approx 2.718$ is the base of the natural logarithm. A weight of this form shrinks by the same share with every race, here by 18 %, so no race drops out from one weekend to the next.
  - 5 sets how fast that goes: a race counts half after about 3.5 more races. A memory of one or two races predicts a car's next race worse, because one odd weekend counts for too much.
    From 4 to 12 the prediction is almost equally good; 5 is at the quick end of that range, so that an improved car is noticed soon.

  The last five races of the season before count 0.25 each, only under the same rules (eras 2017-2021, 2022-2025, 2026-2029). A small share helps in the first races of a season; a full
  one misleads, because cars change over the winter. New rules make the old cars say nothing at all.
  ```mermaid
  %%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0"}}}}%%
  xychart-beta
      title "Weight of a race, in % of the latest one"
      x-axis "races back, k" [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
      y-axis "%" 0 --> 100
      bar [100, 82, 67, 55, 45, 37, 30, 25, 20, 17, 14, 11, 9]
  ```

- **Teammate**: what the teammate's own laps show of the car that day.
- **Teammate's qualifying** that weekend (for the race).

What each is worth is learned by least squares, separately by how much is known of the car (summed trend weights below 0.01, 1.5, 3.5 and above) and by which of the sources exist: what best gave
the car shown by the rated driver's own laps. How far the trend can be trusted depends on how many races are behind it.

- A ridge of 2 keeps the shares steady where two sources say nearly the same, and values are held within 3 units so that one broken weekend does not set them.
- How far the estimate is usually off goes with it: $1.4826 \times$ the median error. The factor turns a median error into a standard deviation, and unlike the usual formula a
  few extreme races do not move it.
- Without enough cases (12): $0.7 \times$ the trend. A car of which little is known is judged closer to the middle of the field.

The rated drive is never used: otherwise a brilliant drive would make the car look good and take away its own credit. Nothing from after the weekend is used either.

## Who is rated

A starter (not "did not start", not withdrawn before the start; a car withdrawn during the race started) who

- is classified at the finish, or
- ended his own race: he was at fault for the collision that stopped him, or he crashed or spun alone and `lone-crashes.csv` says, with a source, that it was his
  own mistake.

Leaving out every retirement would reward a driver for crashing instead of finishing last; counting every one would punish a driver for a broken car.

"Accident" or "Spun off" in the results never proves fault. A car failure, a hit by another driver or a crash whose cause nobody has named is not rated, does not count in
the season, and is shown with its reason.

**Fault for a collision** comes from two places: a penalty for a collision in race control's messages, and a stewards' decision about a collision that
imposed something (a penalty, a reprimand, a warning) or did not clear the driver. "No further action", or nothing imposed with neither driver to blame, clears him. The other
cars named in the incident a driver was penalised for were hit by him, unless they were at fault themselves.

## Categories

| Category | Weight | One unit more or less is |
|---|---:|---|
| Race pace | 0.25 | the spread of the pace beyond the car's |
| Result | 0.20 | the spread of the finish against the usual one, in the dry or in the wet |
| Qualifying | 0.20 | the spread of the place against what the car was good for |
| Racecraft | 0.15 | the spread of places won and lost on track against what was likely |
| Consistency | 0.10 | the spread of the lap scatter, the car allowed for |
| Mistakes | 0.10 | one time penalty of five seconds |

**The weights** follow how much a category says about the driver. Between teammates, race pace and qualifying repeat most reliably from one half of a season to the other, the
result after them; racecraft,
consistency and mistakes least. Other sensible weightings tell teammates apart almost equally well, so these are a balance and not a calculated optimum: no category decides more than a
quarter, and four fifths of the rating come from the race itself.

**Race pace.** How much quicker than the car the driver was, less the field's median of that, then drawn towards an average drive by how uncertain it is:

```math
\text{pace} = d \cdot \frac{v}{v + e}
```

$d$ is the car's figure less the driver's gap, $v$ the usual variance of $d$, $e$ the variance of its error. A sure figure ($e$ near 0) counts in full, an unsure one only in
part, so luck with few laps
is not taken for speed. $e$ adds up the range of the driver's pace (at least the usual range of that many laps), the share of the race without a usable lap ($0.35 \times$ it,
squared; a judgement) and
half the variance of the car.

Needs 10 laps of a measured race pace. With fewer, all green laps count, traffic included, from 15 on: each against the median of at least six cars on that lap, and of these
the value that 30 % of
the driver's laps beat. The quicker laps are the ones least held up by traffic; the very quickest would often be a tow. What that says of the measured gap is learned from the
drivers who have both; it is trusted less.

**Result.** A place counts by the logarithm of the classified finishers $n$ over the place $p$:

```math
V = \ln\frac{n}{p}
```

Halving the place then always counts the same: from P2 to P1 as much as from P20 to P10. Counting places one by one would make the step from P20 to P19 worth as much as the step to a win.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0"}}}}%%
xychart-beta
    title "What a finishing place of 20 is worth"
    x-axis "place, p" [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]
    y-axis "V" 0 --> 3
    bar [3, 2.3, 1.9, 1.61, 1.39, 1.2, 1.05, 0.92, 0.8, 0.69, 0.6, 0.51, 0.43, 0.36, 0.29, 0.22, 0.16, 0.11, 0.05, 0]
```

What is usual comes from a least-squares fit on the starting place among the finishers and the car ($g = \ln(n / \text{start})$, $c$ how quick the car was):

```math
V_{\text{usual}} = b_0 + b_1\,g + b_2\,g^2 + b_3\,c + b_4\,c\,g
```

$g^2$ is there because a front starter has little left to win and much to lose; $c g$ because what a quick car is worth depends on where it starts. The difference between $V$ and
$V_{\text{usual}}$ is divided by its usual spread, in the dry or in the wet, since wet races scatter more.

- Put out of place by another driver's penalised collision, he is judged from where that left him, one lap later.
- Places lost to slow stops are given back: the green-flag stops more than 2 s over the race's median loss add up to an excess, at most 15 s each; the finishers on
  his lap count who beat him by less, at most one for every 2 s. Not for a driver at fault for a collision. A penalty served at a stop is not a slow stop. Four stops in five lie within 2 s of
  the median, so that much is normal; fewer than one in fifty is more than 15 s over it, and then something else than a slow crew was the cause.
- A stop more than 15 s too long, or a drive-through or stop and go that was not his doing, takes the result out: the data do not say it was his doing.
- Out of the race by his own mistake: 5 units below an average drive. That is lower than practically every classified finish, so ending the race is never better than finishing it badly.

**Qualifying.** The place $p$ by the time set is scored against the place $g$ the car was good for, among the $n$ drivers with a time:

```math
S = \begin{cases}
90 + 10\,\dfrac{g - p}{g - 1} & \text{at } g \text{ or better} \\[2ex]
90 - 60\,\dfrac{p - g}{\max(n - g,\,1)} & \text{behind } g \text{, at least 30}
\end{cases}
```

P1 is always 100, and exactly what the car was good for is always 90, in any car. The way down is longer than the way up because a car's best is nearly its limit, while a lap
can go wrong by any amount.
The average drive comes to 80, since few laps are perfect; the difference from 80 is brought to units, at most 3 either way, so that one ruined session cannot decide a season.
The place is that among the starters with a time (two at one place in the source: the one who got further, then the quicker). The car was good for 1 + the
drivers of other teams in quicker cars. A penalty that put him at the back whatever he did (pit lane, back of the grid, or 15 places and more in all) and that was published
before qualifying started: never below average. The same when a red flag ended the part of qualifying that decided his place
while he was out on track (nobody left the pits again in that part, and he was back within three minutes: the car that caused it is not). No time set: average, until a review
says it was his own doing.

**Racecraft.** Places better than usual at the start, at every restart and, at half weight, in fights:

```math
R = \frac{\text{start} + \text{restarts} + \tfrac{1}{2}\,\text{fights}}{\sqrt{4 + \tfrac{1}{4}\,(1 + 0.8\,L)}}
```

$L$ is the number of passes that were likely, made and lost together. $R$ is held within 3.5 units either way.

- The part below the fraction line is how much the places on top vary by chance. Starts vary by about two places (a variance of 3.9 measured, 4 used), and the more passes were
  likely in a race, the more
  they vary as well (0.85 measured for each, 0.8 used). Dividing by it means that a busy race is not worth more than a quiet one only because more happened in it.
- Fights count half: with that share the difference between two teammates repeats best from one half of a season to the other.

The three parts:

- *Start*: from the grid to the end of the first racing lap (or of the lap before an earlier stop), against what is usual from so far back (a cubic: the front can only lose
  places and the back only win them, with the crowd in between). Only cars on the same kind of tyre are
  compared, five at least. A start from the pit lane, or one he was hit in or caused a collision in, is not counted.
- *Restart*: for each neutralisation that ended on lap E, the place at the end of E + 2 against E, when he did not pit in between, against what is usual (a quadratic). Not when he was hit.
- *Fights*: every lap on which a car was within 3 s of one of the three cars ahead (98 % of all passes since 2018 begin there) at the end of the lap before, both racing
  (green, no in- or out-lap, not the two laps
  after a neutralisation, after the real start), is a moment; a lap before the feed's first track status counts as clear. The chance of a pass on it is logistic, a form that
  always stays between 0 and 1, with a unit penalty on the weights, on
  ln gap, within 1 s, second or third car ahead, the two cars' trends, tyre ages and hardness (unknown on either car: no difference), both on wet tyres, one on them, yellow flag, seasons from
  2022, and the circuit. Moments of the same two cars lap after lap (one lap missing does not end it) are one fight, over once there is a pass; its chance is a second
  logistic on $\text{logit}(1 - \prod_i (1 - p_i))$, the chance of a pass on at least one of its laps, and on ln laps, so a fight can end in at most one pass however long it
  lasts. Counted: passes made less those likely, plus places likely to be
  lost less those lost.

**Consistency.** The logarithm of his lap scatter against the race's middle one, less what is usual for a car that quick, less what his team's cars showed in earlier races and his teammate that
day (both learned shares), shrunk by the number of laps. A slower car is harder to drive at one pace, so without the allowance the category would reward the best cars. The
logarithm makes half the scatter
as good as double the scatter is bad. The same allowance for the car makes the figure the site ranks by ([consistency](laps-and-races.md#consistency)).

**Mistakes.** None: an average drive, 87. Nothing is above that, because driving cleanly is what is expected. The steps follow how hard the stewards punished it and are a
judgement. A time penalty takes 1 unit, one of ten seconds or more 1.5, a drive-through, a stop and go or a disqualification 2.5, and one more each for a
collision; at fault for a collision at least 2.5; his race ended by it 5, which is also the most. Only what was his doing: collisions, track limits, leaving the track, forcing
another driver off, false starts, speeding in the pit lane, pit entry, a closed pit lane, blue and yellow flags, safety-car infringements, weaving, moving under braking, dangerous driving, unsafe
rejoins, not leaving a car's width. Unsafe releases are the team's.

**What is left of the car.** Race pace and result still rise a little for the same driver in a slower car. How much is learned from the drivers' own changes from season to season (eight races or
more in each) and taken off. Only the same driver in two cars can show it: comparing different drivers would mistake better drivers for better cars.

A race is wet when more than a fifth of its laps were driven on intermediate or wet tyres.

## The race rating

The weighted mean of the category scores $s_i$ with the weights $w_i$, over the categories that have a score (a category without one gives its weight to the others), divided by 10:

```math
x = \frac{1}{10} \cdot \frac{\sum_i w_i\,s_i}{\sum_i w_i}
```

Over the finishers of 2018 to 2025 the mean is 86.8 and the spread 7.1 before the division. The rating is

```math
\text{rating} = \begin{cases}
x & x \le 9 \\
10 - e^{\,9 - x} & x > 9
\end{cases}
```

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0"}}}}%%
xychart-beta
    title "The race rating nears 10 and never reaches it"
    x-axis "weighted mean of the categories, x" 7.5 --> 12
    y-axis "rating" 7.5 --> 10.5
    line [7.5, 7.75, 8, 8.25, 8.5, 8.75, 9, 9.22, 9.39, 9.53, 9.63, 9.71, 9.78, 9.83, 9.86, 9.89, 9.92, 9.94, 9.95]
```

Scores have no ceiling, but a rating out of 10 needs one. Cutting it off at 10 would make all great drives equal. This curve nears 10, never reaches it and keeps the order.
$e$ is used because the curve then
leaves the straight line at 9 with the same value and the same slope, so there is no jump and no kink. 9 is where it starts because two drives in three lie below it and stay a plain average.

## The season

Worked out again after every race from the category scores of every published race, everything beyond 100 included, before any rating out of 10.
For each category, over the $n$ races it was measured in:

```math
\text{season score} = \frac{n\,m + k\,a}{n + k}
```

$m$ is the driver's mean, $a$ the average of all drivers and $k$ the number of races after which the driver's own results count for half. Then come the weights, and once the
step to a rating out of 10. Everyone
starts as the average driver, and every race moves the score towards what the driver does. One great weekend therefore does not make a great season, and a driver with few
races is not ranked by luck.

```math
k = \frac{\text{variance of a drive from race to race}}{\text{variance between drivers}}
```

The variance between drivers comes from those with 5 races or more, less the noise in their means. A category that swings much from race to race needs more races to say
something about the driver:

| Category | $k$ (races) | $a$ |
|---|---:|---:|
| Race pace | 1.6 | 87.1 |
| Qualifying | 2.3 | 86.8 |
| Racecraft | 7.1 | 87.1 |
| Result | 8.5 | 85.8 |
| Mistakes | 8.5 | 84.0 |
| Consistency | 20.7 | 86.8 |

Both are learned per category from 2018 to 2025 (`driver_rating_constants`: `season_races/`, `average/`). Mistakes are facts, not an estimate, and take the $k$ of the result.

Drivers with the same rating as shown, to two decimals, are ranked by consistency, then racecraft, race pace, result, mistakes and qualifying: at the same rating the steadier season goes first.

## Best drives

The race ratings of a season ranked by the weighted mean; only drives with three quarters of the weight measured. Clear when the first drive stays first in 80 % of 2,000 trials with every
weight moved at random by up to a quarter (always the same draws), otherwise close. The weights are a judgement, so a best drive is only called clear when it does not depend on them.

## Review

A score that says nothing about the driver can carry a review with its reason. The effect of a reason is fixed, so the same reason always
gives the same rating:

| Reason | Effect |
|---|---|
| The car failed, stopped by someone else, nothing to gain | The category counts as an average drive |
| Own mistake (qualifying only; in the race it already counts) | 3 units below an average drive |
| Custom, with the reason in words | A score from 0 to 150, or the race rating itself from 0 to 9.9, which then counts in every category. The only way to rate a driver whose race the rules leave out |

Every review is shown under the ! of its race. The ratings of a race are published with the race through 2026; from 2027 once they are
reviewed, or five days after the race.

## Storage

`driver_ratings`, `driver_rating_evidence` (score, basis measured, neutral or none, and an account in words), `driver_rating_facts` (what the pages show beside the scores; no
finish for a race his own
mistake ended), `driver_rating_constants`, `car_scatter` (what each car adds to the lap scatter, by race). `app.rating_reviews` holds the reviews; `app.rating_store` one value
per season and one for the best
drives, worked out again and replaced when the ratings, the reviews or the published races change. API: `GET /api/v1/ratings/{season}`, `/{season}/{round}`, `/drives`.
