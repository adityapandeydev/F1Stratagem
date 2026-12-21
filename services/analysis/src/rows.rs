//! Saving many rows of one table at once: they are collected here and sent to Postgres in one copy,
//! instead of one statement each. The values are the ones an insert of the same columns takes.

use std::collections::HashMap;
use std::io::Write;
use std::sync::{Arc, Mutex};

use anyhow::{ensure, Context, Result};
use bytes::{BufMut, BytesMut};
use postgres::types::{IsNull, ToSql, Type};
use postgres::Transaction;

use crate::threads::lock;

/// The start of a binary copy: its signature, no flags, no extension.
const HEADER: &[u8] = b"PGCOPY\n\xff\r\n\0\0\0\0\0\0\0\0\0";

/// Rows waiting to be saved. Nothing is written until [`Rows::save`].
#[must_use = "rows are written by save()"]
pub struct Rows {
    /// `analysis.laps (output_id, ...)`
    into: String,
    types: Arc<Vec<Type>>,
    data: BytesMut,
    count: usize,
}

impl Rows {
    /// Rows for `columns` (comma-separated) of `table`.
    pub fn of(tx: &mut Transaction, table: &str, columns: &str) -> Result<Rows> {
        static TYPES: Mutex<Option<HashMap<String, Arc<Vec<Type>>>>> = Mutex::new(None);
        let into = format!("{table} ({columns})");
        let known = lock(&TYPES).get_or_insert_with(HashMap::new).get(&into).cloned();
        let types = match known {
            Some(t) => t,
            None => {
                let s = tx.prepare(&format!("select {columns} from {table}")).with_context(|| into.clone())?;
                let t = Arc::new(s.columns().iter().map(|c| c.type_().clone()).collect::<Vec<_>>());
                lock(&TYPES).get_or_insert_with(HashMap::new).insert(into.clone(), t.clone());
                t
            }
        };
        let mut data = BytesMut::with_capacity(1 << 14);
        data.put_slice(HEADER);
        Ok(Rows { into, types, data, count: 0 })
    }

    pub fn add(&mut self, values: &[&(dyn ToSql + Sync)]) -> Result<()> {
        ensure!(values.len() == self.types.len(), "{} values for {}", values.len(), self.into);
        self.data.put_i16(values.len() as i16);
        for (i, (v, t)) in values.iter().zip(self.types.iter()).enumerate() {
            let at = self.data.len();
            self.data.put_i32(-1);
            let null = v.to_sql_checked(t, &mut self.data).map_err(|e| anyhow::anyhow!("value {} of {}: {e}", i + 1, self.into))?;
            if let IsNull::No = null {
                let size = i32::try_from(self.data.len() - at - 4).context("value too large")?;
                self.data[at..at + 4].copy_from_slice(&size.to_be_bytes());
            }
        }
        self.count += 1;
        Ok(())
    }

    /// Writes the rows in the order they were added.
    pub fn save(mut self, tx: &mut Transaction) -> Result<()> {
        if self.count == 0 {
            return Ok(());
        }
        self.data.put_i16(-1);
        let mut copy = tx.copy_in(&format!("copy {} from stdin with (format binary)", self.into)).with_context(|| self.into.clone())?;
        copy.write_all(&self.data)?;
        let saved = copy.finish().with_context(|| self.into.clone())?;
        ensure!(saved == self.count as u64, "{saved} of {} rows saved in {}", self.count, self.into);
        Ok(())
    }
}
