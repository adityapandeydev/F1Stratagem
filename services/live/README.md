# Live timing bridge

Connects to the F1 live-timing stream with FastF1's client (signed in with the F1 TV account FastF1 has stored), keeps the
stream's state in memory and posts a compact snapshot to the API about once a second (`POST /internal/live/snapshot`, runner
token). The API keeps only the latest snapshot in memory and serves it at `GET /api/live` and as server-sent events at
`GET /api/live/stream`; what the weekend's sessions ended with is at `GET /api/live/weekend`. No snapshot is stored; only what each session ended
with is kept in the database, until the next weekend. A new session clears the bridge's state of the previous one.

    python live_bridge.py            # post to the API named in .env (API_HOST, API_PORT, RUNNER_TOKEN)
    python live_bridge.py --print    # no API: log the message count of every topic every 10 s
    python live_bridge.py --dump 8   # print one snapshot after 8 s and exit

The snapshot carries the session, session and track status, the session clock, lap count, the current weather at the track
(air and track temperature, humidity, pressure, wind, rain, from the timing feed), every driver's position, gaps, lap and
sector times, tyre and pit state and latest car position, the part of qualifying with the fastest of each part, and the last race-control messages.

`replay_bridge.py EVENT` plays a past weekend's recorded sessions from the data archive through the same state, at the clock of a
[replay](../../design/backend.md#replaying-a-weekend). Between two lines on track the order and the gaps are those of the last
crossing; the real feed measures them more often.

`received_at` is the time of the feed's last message, so the site can tell a silent feed from a quiet one.

The live read routes are public like every page of the site; posting a snapshot needs the runner token. F1 live-timing
data is for private viewing only, so the site stays private until F1 permits public use.
