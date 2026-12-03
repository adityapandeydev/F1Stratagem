//! Numerical building blocks with exactly the semantics the envelope's registered
//! definitions were written in: linear interpolation held at the ends, the centred
//! moving mean, central-difference gradients, phase unwrapping, and the summation
//! orders (pairwise for array sums, compensated for grouped means). Matching the
//! summation order keeps reproduced numbers identical to the last bit, not just close.

/// Linear interpolation of `x` on the increasing grid `xp`, holding the end values
/// outside it.
pub fn interp(x: f64, xp: &[f64], fp: &[f64]) -> f64 {
    let n = xp.len();
    if x.is_nan() {
        return f64::NAN;
    }
    if n == 1 {
        return fp[0];
    }
    if x < xp[0] {
        return fp[0];
    }
    if x >= xp[n - 1] {
        return fp[n - 1];
    }
    let j = xp.partition_point(|&v| v <= x) - 1;
    let slope = (fp[j + 1] - fp[j]) / (xp[j + 1] - xp[j]);
    let mut out = slope * (x - xp[j]) + fp[j];
    if out.is_nan() {
        out = slope * (x - xp[j + 1]) + fp[j + 1];
        if out.is_nan() && fp[j] == fp[j + 1] {
            out = fp[j];
        }
    }
    out
}

pub fn interp_all(x: &[f64], xp: &[f64], fp: &[f64]) -> Vec<f64> {
    x.iter().map(|&v| interp(v, xp, fp)).collect()
}

/// Centred moving mean over `window` points, using as many as exist at the ends
/// (a rolling mean with centring and a minimum of one point). The running sum is
/// compensated, and a window of identical values returns that value exactly.
pub fn smooth(values: &[f64], window: usize) -> Vec<f64> {
    let n = values.len();
    let offset = (window - 1) / 2;
    let bounds = |i: usize| -> (usize, usize) {
        let end = (i + 1 + offset).min(n);
        let start = (i + 1 + offset).saturating_sub(window).min(n);
        (start, end)
    };
    let mut out = Vec::with_capacity(n);
    let (mut nobs, mut neg) = (0i64, 0i64);
    let (mut sum, mut comp_add, mut comp_remove) = (0.0f64, 0.0f64, 0.0f64);
    let (mut same, mut prev) = (0i64, f64::NAN);
    let add = |v: f64, nobs: &mut i64, sum: &mut f64, neg: &mut i64, comp: &mut f64, same: &mut i64, prev: &mut f64| {
        if v.is_nan() {
            return;
        }
        *nobs += 1;
        let y = v - *comp;
        let t = *sum + y;
        *comp = t - *sum - y;
        *sum = t;
        if v.is_sign_negative() {
            *neg += 1;
        }
        if v == *prev {
            *same += 1;
        } else {
            *same = 1;
        }
        *prev = v;
    };
    for i in 0..n {
        let (s, e) = bounds(i);
        let fresh = i == 0 || s >= bounds(i - 1).1;
        if fresh {
            nobs = 0;
            neg = 0;
            sum = 0.0;
            comp_add = 0.0;
            comp_remove = 0.0;
            prev = values[s.min(n.saturating_sub(1))];
            same = 0;
            for &v in &values[s..e] {
                add(v, &mut nobs, &mut sum, &mut neg, &mut comp_add, &mut same, &mut prev);
            }
        } else {
            let (ps, pe) = bounds(i - 1);
            for &v in &values[ps..s] {
                if v.is_nan() {
                    continue;
                }
                nobs -= 1;
                let y = -v - comp_remove;
                let t = sum + y;
                comp_remove = t - sum - y;
                sum = t;
                if v.is_sign_negative() {
                    neg -= 1;
                }
            }
            for &v in &values[pe..e] {
                add(v, &mut nobs, &mut sum, &mut neg, &mut comp_add, &mut same, &mut prev);
            }
        }
        out.push(if nobs > 0 {
            let mut r = sum / nobs as f64;
            if same >= nobs {
                r = prev;
            } else if neg == 0 && r < 0.0 {
                r = 0.0;
            } else if neg == nobs && r > 0.0 {
                r = 0.0;
            }
            r
        } else {
            f64::NAN
        });
    }
    out
}

/// Gradient with unit spacing: central differences inside, one-sided at the ends.
pub fn gradient(f: &[f64]) -> Vec<f64> {
    let n = f.len();
    if n < 2 {
        return vec![f64::NAN; n];
    }
    let mut out = vec![0.0; n];
    out[0] = f[1] - f[0];
    out[n - 1] = f[n - 1] - f[n - 2];
    for i in 1..n - 1 {
        out[i] = (f[i + 1] - f[i - 1]) / 2.0;
    }
    out
}

/// Floor-division remainder with the divisor's sign.
fn modulo(a: f64, b: f64) -> f64 {
    let m = a % b;
    if m != 0.0 {
        if (b < 0.0) != (m < 0.0) {
            m + b
        } else {
            m
        }
    } else {
        0.0f64.copysign(b)
    }
}

/// Removes jumps of more than pi between neighbouring angles.
pub fn unwrap(p: &[f64]) -> Vec<f64> {
    use std::f64::consts::PI;
    let period = 2.0 * PI;
    let (high, low) = (period / 2.0, -(period / 2.0));
    let mut out = p.to_vec();
    let mut correction = 0.0;
    for i in 1..p.len() {
        let dd = p[i] - p[i - 1];
        let mut ddmod = modulo(dd - low, period) + low;
        if ddmod == low && dd > 0.0 {
            ddmod = high;
        }
        let mut fix = ddmod - dd;
        if dd.abs() < high {
            fix = 0.0;
        }
        correction += fix;
        out[i] = p[i] + correction;
    }
    out
}

/// Sum in the pairwise order used for array sums (blocks of 8 accumulators).
pub fn pairwise_sum(a: &[f64]) -> f64 {
    fn rec(a: &[f64]) -> f64 {
        let n = a.len();
        if n < 8 {
            let mut res = 0.0;
            for &v in a {
                res += v;
            }
            res
        } else if n <= 128 {
            let mut r = [a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]];
            let mut i = 8;
            while i < n - (n % 8) {
                for (k, rk) in r.iter_mut().enumerate() {
                    *rk += a[i + k];
                }
                i += 8;
            }
            let mut res = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
            while i < n {
                res += a[i];
                i += 1;
            }
            res
        } else {
            let mut n2 = n / 2;
            n2 -= n2 % 8;
            rec(&a[..n2]) + rec(&a[n2..])
        }
    }
    0.0 + rec(a)
}

/// Mean of an array, pairwise summed; NaN when empty.
pub fn mean(a: &[f64]) -> f64 {
    if a.is_empty() {
        f64::NAN
    } else {
        pairwise_sum(a) / a.len() as f64
    }
}

/// Mean ignoring NaN (NaN counted as zero in the sum, excluded from the count).
pub fn nanmean(a: &[f64]) -> f64 {
    let filled: Vec<f64> = a.iter().map(|v| if v.is_nan() { 0.0 } else { *v }).collect();
    let count = a.iter().filter(|v| !v.is_nan()).count();
    if count == 0 {
        f64::NAN
    } else {
        pairwise_sum(&filled) / count as f64
    }
}

/// Mean with a compensated running sum in row order (the grouped-mean rule).
pub fn kahan_mean(values: impl IntoIterator<Item = f64>) -> f64 {
    let (mut sum, mut comp, mut n) = (0.0f64, 0.0f64, 0usize);
    for v in values {
        if v.is_nan() {
            continue;
        }
        n += 1;
        let y = v - comp;
        let t = sum + y;
        comp = t - sum - y;
        if comp.is_nan() {
            comp = 0.0;
        }
        sum = t;
    }
    if n == 0 {
        f64::NAN
    } else {
        sum / n as f64
    }
}

/// Median of the non-NaN values; NaN when there are none.
pub fn median(values: &[f64]) -> f64 {
    let mut v: Vec<f64> = values.iter().copied().filter(|x| !x.is_nan()).collect();
    if v.is_empty() {
        return f64::NAN;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    if n % 2 == 1 {
        v[n / 2]
    } else {
        (0.0 + v[n / 2 - 1] + v[n / 2]) / 2.0
    }
}

/// Scaled median absolute deviation (MAD × 1.4826) of the non-NaN values.
pub fn mad_spread(values: &[f64]) -> f64 {
    let m = median(values);
    let dev: Vec<f64> = values.iter().filter(|x| !x.is_nan()).map(|x| (x - m).abs()).collect();
    1.4826 * median(&dev)
}

/// Linear-interpolation quantile of the values (sorted copy).
pub fn quantile(values: &[f64], q: f64) -> f64 {
    let mut v = values.to_vec();
    v.sort_by(f64::total_cmp);
    let n = v.len();
    let virtual_index = (n as f64 - 1.0) * q;
    let previous = (virtual_index.floor() as usize).min(n - 1);
    let next = (previous + 1).min(n - 1);
    let gamma = virtual_index - previous as f64;
    let (a, b) = (v[previous], v[next]);
    let diff = b - a;
    if gamma >= 0.5 {
        b - diff * (1.0 - gamma)
    } else {
        a + diff * gamma
    }
}

/// Number of grid points of `0, step, 2 step, ...` below `stop`.
pub fn arange_len(stop: f64, step: f64) -> usize {
    let n = (stop / step).ceil();
    if n > 0.0 {
        n as usize
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interpolation_holds_the_ends() {
        let (xp, fp) = ([0.0, 1.0, 2.0], [10.0, 20.0, 40.0]);
        assert_eq!(interp(-1.0, &xp, &fp), 10.0);
        assert_eq!(interp(0.5, &xp, &fp), 15.0);
        assert_eq!(interp(1.0, &xp, &fp), 20.0);
        assert_eq!(interp(1.5, &xp, &fp), 30.0);
        assert_eq!(interp(2.0, &xp, &fp), 40.0);
        assert_eq!(interp(9.0, &xp, &fp), 40.0);
    }

    #[test]
    fn centred_mean_uses_what_exists_at_the_ends() {
        let s = smooth(&[1.0, 2.0, 3.0, 4.0, 5.0], 3);
        assert_eq!(s, vec![1.5, 2.0, 3.0, 4.0, 4.5]);
        let s = smooth(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], 7);
        assert_eq!(s[0], 2.5);
        assert_eq!(s[3], 4.0);
        assert_eq!(s[7], 6.5);
        // a constant window returns the value exactly
        assert_eq!(smooth(&[0.1; 9], 5), vec![0.1; 9]);
    }

    #[test]
    fn gradient_is_central_inside() {
        assert_eq!(gradient(&[0.0, 1.0, 4.0, 9.0]), vec![1.0, 2.0, 4.0, 5.0]);
    }

    #[test]
    fn unwrap_removes_full_turn_jumps() {
        let u = unwrap(&[3.0, -3.0, -2.9]);
        assert!((u[1] - (-3.0 + 2.0 * std::f64::consts::PI)).abs() < 1e-12);
        assert!((u[2] - u[1] - 0.1).abs() < 1e-12);
    }

    #[test]
    fn medians_and_quantiles() {
        assert_eq!(median(&[3.0, 1.0, 2.0]), 2.0);
        assert_eq!(median(&[4.0, 1.0, 2.0, 3.0]), 2.5);
        assert!(median(&[f64::NAN]).is_nan());
        assert_eq!(quantile(&[1.0, 2.0, 3.0, 4.0, 5.0], 0.5), 3.0);
        assert!((quantile(&[0.0, 10.0], 0.05) - 0.5).abs() < 1e-12);
    }

    #[test]
    fn grid_length() {
        assert_eq!(arange_len(10.0, 5.0), 2);
        assert_eq!(arange_len(10.1, 5.0), 3);
    }
}
