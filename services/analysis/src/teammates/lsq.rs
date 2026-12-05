//! Least squares that solve the normal equations exactly. nalgebra's `SVD::solve` returned an inexact solution on a full-
//! rank race design (normal-equation residual 2e-2 against 1e-11 by QR), so fits here pick a maximal set of independent
//! columns (Gram-Schmidt, relative tolerance 1e-10), solve that full-rank design by Householder QR and give the dependent
//! columns 0. That is an exact least-squares solution, so residuals and every identified contrast are unique. A contrast c is
//! identified when it is orthogonal to every null direction (one per dependent column).

use nalgebra::{DMatrix, DVector};

const TOL: f64 = 1e-10;

pub struct Solved {
    pub beta: DVector<f64>,
    null: Vec<DVector<f64>>,
}

impl Solved {
    /// True when the contrast `c` is determined by the data.
    pub fn identifies(&self, c: &DVector<f64>) -> bool {
        let cn = c.norm().max(f64::MIN_POSITIVE);
        self.null.iter().all(|n| (n.dot(c)).abs() <= 1e-6 * cn * n.norm())
    }
}

fn qr_solve(x: &DMatrix<f64>, y: &DVector<f64>) -> DVector<f64> {
    let n = x.ncols();
    let qr = x.clone().qr();
    let qty = qr.q().transpose() * y;
    qr.r().solve_upper_triangular(&qty.rows(0, n).into_owned()).expect("independent columns give an invertible R")
}

pub fn solve(x: &DMatrix<f64>, y: &DVector<f64>) -> Solved {
    let (m, n) = (x.nrows(), x.ncols());
    let mut basis: Vec<DVector<f64>> = Vec::new();
    let (mut kept, mut dropped) = (Vec::new(), Vec::new());
    for j in 0..n {
        let col = x.column(j).into_owned();
        let scale = col.norm();
        let mut v = col.clone();
        for _ in 0..2 {
            for q in &basis {
                let p = q.dot(&v);
                v -= q * p;
            }
        }
        if scale > 0.0 && v.norm() > TOL * scale {
            basis.push(v.normalize());
            kept.push(j);
        } else {
            dropped.push(j);
        }
    }
    let xk = x.select_columns(&kept);
    let mut beta = DVector::<f64>::zeros(n);
    if !kept.is_empty() && m >= kept.len() {
        let bk = qr_solve(&xk, y);
        for (i, &j) in kept.iter().enumerate() {
            beta[j] = bk[i];
        }
    }
    let null = dropped
        .iter()
        .map(|&j| {
            let mut v = DVector::<f64>::zeros(n);
            v[j] = 1.0;
            if !kept.is_empty() {
                let a = qr_solve(&xk, &x.column(j).into_owned());
                for (i, &k) in kept.iter().enumerate() {
                    v[k] -= a[i];
                }
            }
            v
        })
        .collect();
    Solved { beta, null }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_on_rank_deficient_and_full_rank_designs() {
        // y = 1 + 2 a, three columns where the third duplicates the first (rank 2)
        let x = DMatrix::from_row_slice(4, 3, &[1.0, 0.0, 1.0, 1.0, 1.0, 1.0, 1.0, 2.0, 1.0, 1.0, 3.0, 1.0]);
        let y = DVector::from_row_slice(&[1.0, 3.0, 5.0, 7.0]);
        let s = solve(&x, &y);
        assert!((&x * &s.beta - &y).norm() < 1e-9);
        assert!(s.identifies(&DVector::from_row_slice(&[0.0, 1.0, 0.0])));
        assert!(!s.identifies(&DVector::from_row_slice(&[1.0, 0.0, -1.0])));
        let full = DMatrix::from_row_slice(3, 2, &[1.0, 0.0, 1.0, 1.0, 1.0, 2.0]);
        let s = solve(&full, &DVector::from_row_slice(&[1.0, 3.0, 5.0]));
        assert!((s.beta[0] - 1.0).abs() < 1e-12 && (s.beta[1] - 2.0).abs() < 1e-12);
    }
}
