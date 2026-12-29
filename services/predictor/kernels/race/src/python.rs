//! The simulation (`sim`) as the Python module `predictor_race_native`.

use numpy::{IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1, PyReadonlyArray2};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rand::SeedableRng;
use rand_pcg::Pcg64;

use crate::sim::{self, probability, Neutral, Race, Rand, Strategy, Trace};

fn coefficients(coef: &[f64]) -> PyResult<[f64; 6]> {
    coef.try_into().map_err(|_| PyValueError::new_err("the battle model has 6 coefficients"))
}

/// Finishing positions (draws x entrants, 1 = first) of `laps` laps. `seconds`:
/// each draw's race pace in s per lap against the field's reference; `grid`: grid
/// slots per draw; `scale`: s of lap noise per unit normal; `seed`: the forecast's;
/// `attack`, `defence`: one per entrant, or empty. With `trace` a dict of the positions
/// and the lap-by-lap record (`Trace`).
#[pyfunction]
#[allow(clippy::too_many_arguments)]
fn simulate<'py>(
    py: Python<'py>,
    seconds: PyReadonlyArray2<f64>,
    grid: PyReadonlyArray2<f64>,
    coef: PyReadonlyArray1<f64>,
    term: f64,
    laps: usize,
    start_noise: f64,
    start_spacing: f64,
    scale: f64,
    battle_gap: f64,
    min_follow: f64,
    seed: u64,
    hazard: PyReadonlyArray1<f64>,
    kinds: PyReadonlyArray1<f64>,
    sc_lengths: PyReadonlyArray1<i64>,
    vsc_lengths: PyReadonlyArray1<i64>,
    red_lengths: PyReadonlyArray1<i64>,
    sc_gap: f64,
    red_end: f64,
    wear: f64,
    pit_loss: f64,
    sc_ratio: f64,
    stops_mean: f64,
    stint_noise: f64,
    window: usize,
    residuals: PyReadonlyArray1<f64>,
    deviate: PyReadonlyArray1<f64>,
    team: PyReadonlyArray1<i64>,
    team_mean: PyReadonlyArray1<f64>,
    team_sd: PyReadonlyArray1<f64>,
    follow: PyReadonlyArray1<f64>,
    follow_release: f64,
    windows: PyReadonlyArray1<f64>,
    attack: PyReadonlyArray1<f64>,
    defence: PyReadonlyArray1<f64>,
    keyed: bool,
    trace: bool,
) -> PyResult<PyObject> {
    let shape = seconds.as_array().shape().to_vec();
    if grid.as_array().shape() != shape.as_slice() {
        return Err(PyValueError::new_err("seconds and grid must have one shape"));
    }
    let hazard = hazard.as_slice()?.to_vec();
    let kinds: [f64; 3] =
        kinds.as_slice()?.try_into().map_err(|_| PyValueError::new_err("three kind shares: SC, VSC, red"))?;
    let lengths = |a: &PyReadonlyArray1<i64>| -> PyResult<Vec<usize>> {
        Ok(a.as_slice()?.iter().map(|&x| x.max(1) as usize).collect())
    };
    let neutral = Neutral {
        hazard,
        kinds,
        lengths: [lengths(&sc_lengths)?, lengths(&vsc_lengths)?, lengths(&red_lengths)?],
        sc_gap,
        red_end,
    };
    let (draws, n) = (shape[0], shape[1]);
    let deviate = deviate.as_slice()?.to_vec();
    let team: Vec<usize> = team.as_slice()?.iter().map(|&t| t.max(0) as usize).collect();
    let (team_mean, team_sd) = (team_mean.as_slice()?.to_vec(), team_sd.as_slice()?.to_vec());
    // the battle model's 6 coefficients, optionally followed by the shift just after a stop
    let battle = coef.as_slice()?;
    if battle.len() > 7 {
        return Err(PyValueError::new_err("the battle model has 6 coefficients and at most one shift after a stop"));
    }
    let (attack, defence) = (attack.as_slice()?.to_vec(), defence.as_slice()?.to_vec());
    let race = Race {
        coef: coefficients(&battle[..battle.len().min(6)])?,
        term,
        laps,
        start_noise,
        start_spacing,
        scale,
        battle_gap,
        min_follow,
        follow: follow.as_slice()?.to_vec(),
        follow_release,
        windows: windows.as_slice()?.to_vec(),
        attack,
        defence,
        exit_shift: battle.get(6).copied().unwrap_or(0.0),
        neutral,
        strategy: Strategy {
            wear,
            pit_loss,
            sc_ratio,
            stops_mean,
            stint_noise,
            window,
            residuals: residuals.as_slice()?.to_vec(),
            deviate,
            team,
            team_mean,
            team_sd,
        },
    };
    let (seconds, grid) = (seconds.as_slice()?, grid.as_slice()?);
    let mut records: Vec<Trace> = (0..if trace { draws } else { 0 }).map(|_| Trace::new(laps, n)).collect();
    let positions = py
        .allow_threads(|| sim::simulate(&race, seconds, grid, n, seed, keyed, if trace { Some(&mut records) } else { None }))
        .map_err(PyValueError::new_err)?;
    let wrong = |e: numpy::ndarray::ShapeError| PyValueError::new_err(e.to_string());
    let positions = numpy::ndarray::Array2::from_shape_vec((draws, n), positions).map_err(wrong)?.into_pyarray_bound(py);
    if !trace {
        return Ok(positions.into_py(py));
    }
    let shape = (draws, laps, n);
    let time: Vec<f64> = records.iter().flat_map(|r| r.time.iter().copied()).collect();
    let event: Vec<i64> = records.iter().flat_map(|r| r.event.iter().copied()).collect();
    let wear_age: Vec<f64> = records.iter().flat_map(|r| r.wear_age.iter().copied()).collect();
    let out = pyo3::types::PyDict::new_bound(py);
    out.set_item("positions", positions)?;
    out.set_item("time", numpy::ndarray::Array3::from_shape_vec(shape, time).map_err(wrong)?.into_pyarray_bound(py))?;
    out.set_item("event", numpy::ndarray::Array3::from_shape_vec(shape, event).map_err(wrong)?.into_pyarray_bound(py))?;
    out.set_item("wear_age", numpy::ndarray::Array3::from_shape_vec(shape, wear_age).map_err(wrong)?.into_pyarray_bound(py))?;
    let pass: Vec<f64> = records.iter().flat_map(|r| r.pass.iter().copied()).collect();
    out.set_item("pass", numpy::ndarray::Array4::from_shape_vec((draws, laps, n, 4), pass).map_err(wrong)?.into_pyarray_bound(py))?;
    out.set_item("run", records.iter().map(|r| r.run as i64).collect::<Vec<i64>>())?;
    Ok(out.into_py(py))
}

/// The battle model's pass probability for each (gap, delta) pair.
#[pyfunction]
fn pass_probability<'py>(
    py: Python<'py>,
    gap: PyReadonlyArray1<f64>,
    delta: PyReadonlyArray1<f64>,
    coef: PyReadonlyArray1<f64>,
    term: f64,
) -> PyResult<Bound<'py, PyArray1<f64>>> {
    let coef = coefficients(coef.as_slice()?)?;
    let (gap, delta) = (gap.as_slice()?, delta.as_slice()?);
    if gap.len() != delta.len() {
        return Err(PyValueError::new_err("gap and delta must have one length"));
    }
    let out: Vec<f64> = gap.iter().zip(delta).map(|(&g, &d)| probability(g, d, &coef, term, 0.0)).collect();
    Ok(out.into_pyarray_bound(py))
}

/// Stop counts (draws x entrants) the simulator gives: the shared plan rounded from
/// `stops_mean`, then each car's own count from `deviate` (three chances per car),
/// by the rules `simulate` uses (for checking the distribution).
#[pyfunction]
fn stop_counts<'py>(
    py: Python<'py>,
    stops_mean: f64,
    deviate: PyReadonlyArray1<f64>,
    entrants: usize,
    draws: usize,
    seed: u64,
) -> PyResult<Bound<'py, PyArray2<i64>>> {
    let deviate = deviate.as_slice()?.to_vec();
    if !deviate.is_empty() && deviate.len() != 3 * entrants {
        return Err(PyValueError::new_err("three deviation chances per entrant"));
    }
    let strategy = Strategy {
        wear: 0.0,
        pit_loss: 1.0,
        sc_ratio: 1.0,
        stops_mean,
        stint_noise: 0.0,
        window: 0,
        residuals: vec![],
        deviate,
        team: vec![],
        team_mean: vec![],
        team_sd: vec![],
    };
    let mut counts = vec![0i64; draws * entrants];
    for (d, row) in counts.chunks_mut(entrants.max(1)).enumerate() {
        let mut generator = Pcg64::seed_from_u64(sim::draw_seed(seed, d));
        let mut rng = Rand::Seq(&mut generator);
        let count = strategy.count(&mut rng);
        for (car, out) in row.iter_mut().enumerate() {
            *out = strategy.own(car, count, &mut rng) as i64;
        }
    }
    numpy::ndarray::Array2::from_shape_vec((draws, entrants), counts)
        .map(|a| a.into_pyarray_bound(py))
        .map_err(|e| PyValueError::new_err(e.to_string()))
}

#[pymodule]
fn predictor_race_native(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(simulate, m)?)?;
    m.add_function(wrap_pyfunction!(stop_counts, m)?)?;
    m.add_function(wrap_pyfunction!(pass_probability, m)?)?;
    Ok(())
}
