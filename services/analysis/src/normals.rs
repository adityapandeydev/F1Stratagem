//! Standard normals identical to the research reference by construction: SplitMix64 seeded with FNV-1a 64 of a key; uniform
//! u = ((x >> 11) + 0.5) / 2^53; normal = sqrt(-2 ln u1) cos(2 pi u2) (one normal per two uniforms); matrices filled draw by
//! draw. The integer steps are exact; ln, cos and sqrt come from the platform's C runtime, the same one Python uses here
//! (bit equality checked).

pub struct Normals {
    state: u64,
}

pub fn fnv1a64(s: &str) -> u64 {
    let mut h: u64 = 0xCBF2_9CE4_8422_2325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01B3);
    }
    h
}

impl Normals {
    pub fn new(key: &str) -> Self {
        Normals { state: fnv1a64(key) }
    }

    fn next(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Between 0 and 1, never either.
    pub fn uniform(&mut self) -> f64 {
        ((self.next() >> 11) as f64 + 0.5) / 9_007_199_254_740_992.0
    }

    /// A uniform index below n.
    pub fn below(&mut self, n: usize) -> usize {
        ((self.uniform() * n as f64) as usize).min(n - 1)
    }

    pub fn normal(&mut self) -> f64 {
        let (u1, u2) = (self.uniform(), self.uniform());
        (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos()
    }

    /// rows x cols, filled row by row.
    pub fn matrix(&mut self, rows: usize, cols: usize) -> nalgebra::DMatrix<f64> {
        let mut m = nalgebra::DMatrix::<f64>::zeros(rows, cols);
        for r in 0..rows {
            for c in 0..cols {
                m[(r, c)] = self.normal();
            }
        }
        m
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The first draws of a key, as the Python reference produced them (float.hex): any change here breaks parity.
    #[test]
    fn draws_match_the_python_reference_bit_for_bit() {
        let mut g = Normals::new("e16:2024-22");
        // bits of -0x1.19884f84e395ap+0, -0x1.7d2409899d77cp+0, -0x1.b455a5adbf981p-1, -0x1.47c9612550e08p+0, 0x1.204f8c39f128cp-5
        let want: [u64; 5] = [0xbff19884f84e395a, 0xbff7d2409899d77c, 0xbfeb455a5adbf981, 0xbff47c9612550e08, 0x3fa204f8c39f128c];
        for w in want {
            assert_eq!(g.normal().to_bits(), w);
        }
    }
}
