//! Random numbers named by what they are for: each is a hash of (seed, purpose, race, who, draw). So a run does not depend on
//! the number of threads, and the season with the swap and the one without it get the same luck.

#[derive(Debug, Clone, Copy)]
#[repr(u64)]
pub enum For {
    Skill = 1,
    /// How the driver of the seat does on that day: qualifying and race pace.
    QualifyingDay,
    RaceDay,
    QualifyingCar,
    RaceCar,
    StandIn,
    Season,
    Lap,
    SprintLap,
    Accident,
    SprintAccident,
    FastestLap,
    Simulator,
    SprintSimulator,
}

fn mix(mut z: u64) -> u64 {
    z = z.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// A name as a number (FNV-1a).
pub fn name(text: &str) -> u64 {
    text.bytes().fold(0xCBF2_9CE4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01B3))
}

/// The random numbers of one purpose, race and seat (or car): one per draw.
#[derive(Debug, Clone, Copy)]
pub struct Stream(u64);

impl Stream {
    pub fn new(seed: u64, purpose: For, race: usize, who: u64) -> Self {
        Stream(mix(mix(mix(mix(seed) ^ purpose as u64) ^ race as u64) ^ who))
    }

    pub fn seed(self) -> u64 {
        mix(self.0)
    }

    /// Between 0 and 1, never either.
    pub fn uniform(self, at: usize) -> f64 {
        ((mix(self.0 ^ mix(at as u64)) >> 11) as f64 + 0.5) / (1u64 << 53) as f64
    }

    pub fn normal(self, at: usize) -> f64 {
        let (u, v) = (self.uniform(2 * at), self.uniform(2 * at + 1));
        (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
    }
}
