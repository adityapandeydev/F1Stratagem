//! Small numeric tools of the ratings. Pure functions; every sum runs in the order given, so the same data give the same bits.

use nalgebra::{DMatrix, DVector};

pub fn median(v: &[f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    let mut v = v.to_vec();
    v.sort_by(f64::total_cmp);
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { 0.5 * (v[n / 2 - 1] + v[n / 2]) })
}

/// The spread of the middle of the values: 1.4826 x the median distance from the median (an SD that outliers do not move).
pub fn spread(v: &[f64]) -> Option<f64> {
    let m = median(v)?;
    Some(1.4826 * median(&v.iter().map(|x| (x - m).abs()).collect::<Vec<_>>())?)
}

pub fn mean(v: &[f64]) -> f64 {
    v.iter().sum::<f64>() / v.len() as f64
}

pub fn sd(v: &[f64]) -> f64 {
    let m = mean(v);
    (v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / v.len() as f64).sqrt()
}

/// Least squares of y on the rows of x, with `ridge` added to the diagonal.
pub fn least_squares(x: &[Vec<f64>], y: &[f64], ridge: f64) -> Option<Vec<f64>> {
    let p = x.first()?.len();
    let (mut a, mut b) = (DMatrix::<f64>::identity(p, p) * ridge, DVector::<f64>::zeros(p));
    for (r, t) in x.iter().zip(y) {
        for i in 0..p {
            b[i] += r[i] * t;
            for j in 0..p {
                a[(i, j)] += r[i] * r[j];
            }
        }
    }
    Some(a.lu().solve(&b)?.iter().copied().collect())
}

/// A logistic model: weights of the features and the constant.
#[derive(Debug, Clone)]
pub struct Logistic {
    pub w: Vec<f64>,
    pub c: f64,
}

impl Logistic {
    /// Maximum likelihood with a unit penalty on every weight (none on the constant), by Newton's method.
    pub fn fit(x: &[Vec<f64>], y: &[bool]) -> Option<Logistic> {
        let p = x.first()?.len();
        let mut b = DVector::<f64>::zeros(p + 1);
        let loss = |b: &DVector<f64>| -> f64 {
            let mut l = 0.5 * (0..p).map(|i| b[i] * b[i]).sum::<f64>();
            for (r, &t) in x.iter().zip(y) {
                let z = b[p] + r.iter().enumerate().map(|(i, v)| b[i] * v).sum::<f64>();
                // ln(1 + e^z) - t z
                l += if z > 0.0 { z + (-z).exp().ln_1p() } else { z.exp().ln_1p() } - if t { z } else { 0.0 };
            }
            l
        };
        let mut now = loss(&b);
        for _ in 0..100 {
            let (mut h, mut g) = (DMatrix::<f64>::zeros(p + 1, p + 1), DVector::<f64>::zeros(p + 1));
            for i in 0..p {
                h[(i, i)] = 1.0;
                g[i] = b[i];
            }
            let mut nz: Vec<(usize, f64)> = Vec::with_capacity(p + 1);
            for (r, &t) in x.iter().zip(y) {
                nz.clear();
                nz.extend(r.iter().copied().enumerate().filter(|(_, v)| *v != 0.0));
                nz.push((p, 1.0));
                let z: f64 = nz.iter().map(|&(i, v)| b[i] * v).sum();
                let q = 1.0 / (1.0 + (-z).exp());
                let (e, w) = (q - f64::from(u8::from(t)), q * (1.0 - q));
                for &(i, v) in &nz {
                    g[i] += e * v;
                    for &(j, u) in &nz {
                        h[(i, j)] += w * v * u;
                    }
                }
            }
            let step = h.lu().solve(&g)?;
            let mut k = 1.0;
            let mut next = &b - &step * k;
            let mut l = loss(&next);
            while l > now && k > 1e-6 {
                k *= 0.5;
                next = &b - &step * k;
                l = loss(&next);
            }
            let moved = (&next - &b).amax();
            b = next;
            now = l;
            if moved < 1e-11 {
                break;
            }
        }
        Some(Logistic { w: b.iter().take(p).copied().collect(), c: b[p] })
    }

    pub fn p(&self, x: &[f64]) -> f64 {
        1.0 / (1.0 + (-(self.c + self.w.iter().zip(x).map(|(w, v)| w * v).sum::<f64>())).exp())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn medians_and_squares() {
        assert_eq!((median(&[3.0, 1.0, 2.0]), median(&[4.0, 1.0]), median(&[])), (Some(2.0), Some(2.5), None));
        assert!((spread(&[1.0, 2.0, 3.0, 4.0, 100.0]).unwrap() - 1.4826).abs() < 1e-12);
        let x: Vec<Vec<f64>> = (0..10).map(|i| vec![1.0, i as f64]).collect();
        let y: Vec<f64> = (0..10).map(|i| 3.0 + 0.5 * i as f64).collect();
        let b = least_squares(&x, &y, 0.0).unwrap();
        assert!((b[0] - 3.0).abs() < 1e-9 && (b[1] - 0.5).abs() < 1e-9);
    }

    #[test]
    fn a_logistic_fit_expects_as_many_as_there_were() {
        let x: Vec<Vec<f64>> = (0..400).map(|i| vec![(i % 20) as f64 / 10.0]).collect();
        let y: Vec<bool> = (0..400).map(|i| (i * 7 + i / 20) % 20 < i % 20).collect();
        let m = Logistic::fit(&x, &y).unwrap();
        let said: f64 = x.iter().map(|r| m.p(r)).sum();
        assert!((said - y.iter().filter(|t| **t).count() as f64).abs() < 1e-6, "{said}");
        assert!(m.w[0] > 1.0 && m.p(&[1.9]) > m.p(&[0.1]));
    }
}
