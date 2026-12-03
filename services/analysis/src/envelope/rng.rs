//! The registered bootstrap's random stream: a PCG64 generator (128-bit state,
//! XSL-RR output) seeded through the SeedSequence hash, drawing bounded integers by
//! Lemire's multiply-and-reject method. With the registered seed it draws the same
//! resamples as the registered run, so intervals can be compared exactly.

const MULT: u128 = 0x2360_ED05_1FC6_5DA4_4385_DF64_9FCC_F645;

pub struct Pcg64 {
    state: u128,
    inc: u128,
    half: Option<u32>,
}

fn seed_words(seed: u64) -> [u64; 4] {
    const INIT_A: u32 = 0x43b0_d7e5;
    const MULT_A: u32 = 0x931e_8875;
    const INIT_B: u32 = 0x8b51_f9dd;
    const MULT_B: u32 = 0x58f3_8ded;
    const MIX_L: u32 = 0xca01_f9dd;
    const MIX_R: u32 = 0x4973_f715;
    let mut entropy = vec![(seed & 0xffff_ffff) as u32];
    if seed >> 32 != 0 {
        entropy.push((seed >> 32) as u32);
    }
    let mut hash = INIT_A;
    let hashmix = |value: u32, hash: &mut u32| -> u32 {
        let mut v = value ^ *hash;
        *hash = hash.wrapping_mul(MULT_A);
        v = v.wrapping_mul(*hash);
        v ^ (v >> 16)
    };
    let mix = |x: u32, y: u32| -> u32 {
        let r = MIX_L.wrapping_mul(x).wrapping_sub(MIX_R.wrapping_mul(y));
        r ^ (r >> 16)
    };
    let mut pool = [0u32; 4];
    for (i, slot) in pool.iter_mut().enumerate() {
        *slot = hashmix(entropy.get(i).copied().unwrap_or(0), &mut hash);
    }
    for src in 0..4 {
        for dst in 0..4 {
            if src != dst {
                let h = hashmix(pool[src], &mut hash);
                pool[dst] = mix(pool[dst], h);
            }
        }
    }
    for &e in entropy.iter().skip(4) {
        for dst in 0..4 {
            let h = hashmix(e, &mut hash);
            pool[dst] = mix(pool[dst], h);
        }
    }
    let mut hash_b = INIT_B;
    let mut words32 = [0u32; 8];
    for (i, w) in words32.iter_mut().enumerate() {
        let mut v = pool[i % 4] ^ hash_b;
        hash_b = hash_b.wrapping_mul(MULT_B);
        v = v.wrapping_mul(hash_b);
        *w = v ^ (v >> 16);
    }
    let mut out = [0u64; 4];
    for (i, o) in out.iter_mut().enumerate() {
        *o = words32[2 * i] as u64 | (words32[2 * i + 1] as u64) << 32;
    }
    out
}

impl Pcg64 {
    pub fn new(seed: u64) -> Self {
        let w = seed_words(seed);
        let initstate = (w[0] as u128) << 64 | w[1] as u128;
        let initseq = (w[2] as u128) << 64 | w[3] as u128;
        let mut rng = Self { state: 0, inc: (initseq << 1) | 1, half: None };
        rng.step();
        rng.state = rng.state.wrapping_add(initstate);
        rng.step();
        rng
    }

    fn step(&mut self) {
        self.state = self.state.wrapping_mul(MULT).wrapping_add(self.inc);
    }

    pub fn next_u64(&mut self) -> u64 {
        self.step();
        let s = self.state;
        (((s >> 64) as u64) ^ (s as u64)).rotate_right((s >> 122) as u32)
    }

    fn next_u32(&mut self) -> u32 {
        if let Some(h) = self.half.take() {
            return h;
        }
        let next = self.next_u64();
        self.half = Some((next >> 32) as u32);
        (next & 0xffff_ffff) as u32
    }

    /// `count` integers uniform on 0..high (high below 2^32).
    pub fn integers(&mut self, high: usize, count: usize) -> Vec<usize> {
        assert!(high >= 1 && (high as u64) <= 0xffff_ffff);
        let rng = (high - 1) as u32;
        if rng == 0 {
            return vec![0; count];
        }
        let excl = rng as u64 + 1;
        (0..count)
            .map(|_| {
                let mut m = self.next_u32() as u64 * excl;
                let mut leftover = m & 0xffff_ffff;
                if leftover < excl {
                    let threshold = (u32::MAX - rng) as u64 % excl;
                    while leftover < threshold {
                        m = self.next_u32() as u64 * excl;
                        leftover = m & 0xffff_ffff;
                    }
                }
                (m >> 32) as usize
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registered_seed_reproduces_the_reference_stream() {
        let mut raw = Pcg64::new(20261201);
        assert_eq!(
            [raw.next_u64(), raw.next_u64(), raw.next_u64()],
            [12297409831859569472, 1036326831572155415, 7167572572713158184]
        );
        // draws carry the unused half of a 64-bit output over to the next call
        let mut rng = Pcg64::new(20261201);
        assert_eq!(rng.integers(155, 7), vec![66, 103, 35, 8, 83, 60, 51]);
        assert_eq!(rng.integers(155, 3), vec![54, 129, 96]);
        assert_eq!(rng.integers(2, 5), vec![0, 0, 0, 0, 1]);
    }
}
