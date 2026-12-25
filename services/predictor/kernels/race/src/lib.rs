//! The lap-by-lap race simulation (`sim`). A Rust program uses it as a plain dependency; with
//! the feature `python` the crate is the Python module `predictor_race_native`.

pub mod sim;

#[cfg(feature = "python")]
mod python;
