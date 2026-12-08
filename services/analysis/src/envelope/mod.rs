//! Car performance envelope from qualifying telemetry (job `telemetry.envelope`, see `job`).
//!
//! Per driver per dry qualifying and sprint qualifying session: acceleration at full
//! throttle in five speed bands, braking in three entry-speed bands, cornering
//! (lateral acceleration at the apex) in three apex-speed bands, the 2026 deployment
//! fade, and each session's circuit demand. Values are means over the driver's
//! fastest free-air laps (at most 3, within 1% of the best; a lap whose speed feed froze is passed
//! over, see `corners::frozen_speed`), measured on the session's
//! reference lap (median of the 5 fastest drivers' traces).
//!
//! Absolute values are this program's measure: car telemetry is sampled at about 4 Hz,
//! braking is taken over the whole zone and curvature from the smoothed path, so g
//! levels read low. Comparisons are made as deviations from the session's field.

pub mod extract;
pub mod job;
pub mod numeric;
pub mod track;
