//! Column access over a Parquet file read with arrow-rs.
//!
//! Archive tables are written by pyarrow; columns are cast on read so callers get
//! plain Rust values whatever physical type (Utf8 or LargeUtf8, Int32 or Int64) a
//! file happens to use.
//!
//! A column is decoded when it is first asked for, and only that column. The files of a
//! session stay open, with the columns decoded so far, until the thread reads another
//! session: the outputs of one session read each of its files once.

use std::cell::RefCell;
use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{anyhow, Context, Result};
use arrow_array::{Array, ArrayRef, BooleanArray, Float64Array, Int64Array, StringArray};
use arrow_cast::cast;
use arrow_schema::DataType;
use parquet::arrow::arrow_reader::{ArrowReaderMetadata, ArrowReaderOptions, ParquetRecordBatchReaderBuilder};
use parquet::arrow::ProjectionMask;

use crate::threads::lock;

#[derive(Clone)]
pub struct Table(Arc<Open>);

struct Open {
    path: PathBuf,
    file: File,
    about: ArrowReaderMetadata,
    rows: usize,
    columns: Mutex<HashMap<String, Vec<ArrayRef>>>,
}

/// The session whose files this thread keeps, and those files.
type Session = (PathBuf, HashMap<PathBuf, Table>);

thread_local! {
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

/// The session folder a file is in (`.../sessions/2024/2024-15-5`).
fn session_of(path: &Path) -> Option<PathBuf> {
    path.ancestors().skip(1).find(|d| d.parent().and_then(Path::parent).and_then(Path::file_name).is_some_and(|n| n == "sessions")).map(Path::to_path_buf)
}

/// Lets go of the session files this thread keeps.
pub fn forget_session() {
    SESSION.with(|s| *s.borrow_mut() = None);
}

impl Table {
    pub fn read(path: &Path) -> Result<Self> {
        let Some(session) = session_of(path) else { return Self::open(path) };
        SESSION.with(|kept| {
            let mut kept = kept.borrow_mut();
            if kept.as_ref().map_or(true, |(s, _)| *s != session) {
                *kept = Some((session, HashMap::new()));
            }
            let files = &mut kept.as_mut().unwrap().1;
            if let Some(t) = files.get(path) {
                return Ok(t.clone());
            }
            let t = Self::open(path)?;
            files.insert(path.to_path_buf(), t.clone());
            Ok(t)
        })
    }

    fn open(path: &Path) -> Result<Self> {
        let file = File::open(path).with_context(|| format!("opening {}", path.display()))?;
        let about = ArrowReaderMetadata::load(&file, ArrowReaderOptions::new()).with_context(|| format!("reading {}", path.display()))?;
        let rows = about.metadata().file_metadata().num_rows().max(0) as usize;
        Ok(Self(Arc::new(Open { path: path.to_path_buf(), file, about, rows, columns: Mutex::new(HashMap::new()) })))
    }

    pub fn len(&self) -> usize {
        self.0.rows
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Whether the table has rows with this column.
    pub fn has(&self, name: &str) -> bool {
        !self.is_empty() && self.0.about.schema().index_of(name).is_ok()
    }

    fn column(&self, name: &str) -> Result<Vec<ArrayRef>> {
        let t = &self.0;
        if t.rows == 0 {
            return Ok(vec![]);
        }
        let mut columns = lock(&t.columns);
        if let Some(c) = columns.get(name) {
            return Ok(c.clone());
        }
        let index = t.about.schema().index_of(name).map_err(|_| anyhow!("no column {name} in {}", t.path.display()))?;
        let only = ProjectionMask::roots(t.about.parquet_schema(), [index]);
        let reader = ParquetRecordBatchReaderBuilder::new_with_metadata(t.file.try_clone()?, t.about.clone())
            .with_projection(only)
            .with_batch_size(t.rows)
            .build()?;
        let c: Vec<ArrayRef> = reader
            .map(|b| Ok(b?.column(0).clone()))
            .collect::<Result<_>>()
            .with_context(|| format!("reading {name} of {}", t.path.display()))?;
        columns.insert(name.to_string(), c.clone());
        Ok(c)
    }

    fn arrays(&self, name: &str, to: &DataType) -> Result<Vec<ArrayRef>> {
        self.column(name)?.iter().map(|c| Ok(cast(c, to)?)).collect()
    }

    pub fn i64s(&self, name: &str) -> Result<Vec<Option<i64>>> {
        let mut out = Vec::with_capacity(self.len());
        for a in self.arrays(name, &DataType::Int64)? {
            let a = a.as_any().downcast_ref::<Int64Array>().expect("cast to Int64");
            out.extend((0..a.len()).map(|i| a.is_valid(i).then(|| a.value(i))));
        }
        Ok(out)
    }

    pub fn f64s(&self, name: &str) -> Result<Vec<Option<f64>>> {
        let mut out = Vec::with_capacity(self.len());
        for a in self.arrays(name, &DataType::Float64)? {
            let a = a.as_any().downcast_ref::<Float64Array>().expect("cast to Float64");
            out.extend((0..a.len()).map(|i| (a.is_valid(i) && !a.value(i).is_nan()).then(|| a.value(i))));
        }
        Ok(out)
    }

    pub fn strings(&self, name: &str) -> Result<Vec<Option<String>>> {
        let mut out = Vec::with_capacity(self.len());
        for a in self.arrays(name, &DataType::Utf8)? {
            let a = a.as_any().downcast_ref::<StringArray>().expect("cast to Utf8");
            out.extend((0..a.len()).map(|i| a.is_valid(i).then(|| a.value(i).to_string())));
        }
        Ok(out)
    }

    pub fn bools(&self, name: &str) -> Result<Vec<Option<bool>>> {
        let mut out = Vec::with_capacity(self.len());
        for a in self.arrays(name, &DataType::Boolean)? {
            let a = a.as_any().downcast_ref::<BooleanArray>().expect("cast to Boolean");
            out.extend((0..a.len()).map(|i| a.is_valid(i).then(|| a.value(i))));
        }
        Ok(out)
    }
}
