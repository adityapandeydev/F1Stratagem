//! Cloud copy of the output database (Neon). After every published run of the MAIN database the whole database (every schema)
//! is dumped and restored into the cloud database in one transaction, so the cloud copy is either the new state or, if the
//! restore fails, the previous one. NEON_DATABASE_URL (repository .env) names the cloud database; Neon's pooled endpoint is
//! swapped for the direct one (dump and restore need it). Never copies a scratch database: the source must be the main
//! database (NEON_SYNC_SOURCE_DB, default f1stratagem).

use anyhow::{bail, Context, Result};
use postgres::Client;
use std::path::PathBuf;
use std::process::Command;
use std::time::Instant;

fn pg_bin(tool: &str) -> PathBuf {
    let dir = std::env::var("PG_BIN").unwrap_or_else(|_| "C:/Program Files/PostgreSQL/18/bin".to_string());
    let exe = PathBuf::from(&dir).join(format!("{tool}{}", std::env::consts::EXE_SUFFIX));
    if exe.exists() { exe } else { PathBuf::from(tool) }
}

/// Never shown in errors: the URLs hold credentials.
fn hide(s: &str) -> String {
    s.split_whitespace()
        .map(|w| if w.contains("://") || w.contains('@') || w.contains("neon.tech") { "<hidden>" } else { w })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The cloud database URL with Neon's pooled host replaced by the direct one; None when not configured.
pub fn target() -> Option<String> {
    let url = std::env::var("NEON_DATABASE_URL").ok().filter(|u| !u.trim().is_empty())?;
    Some(url.trim().trim_matches('\'').trim_matches('"').replace("-pooler", ""))
}

/// The URL with the host's IPv4 address added as `hostaddr` (the host name stays for TLS and endpoint routing). The local resolver
/// sometimes fails for the cloud host (about 1 lookup in 7, in bursts), so the lookup is retried here, up to 20 times a second apart.
fn with_hostaddr(url: &str) -> Result<String> {
    use std::net::ToSocketAddrs;
    let after = url.split_once('@').map(|(_, r)| r).context("cloud URL without a host")?;
    let host = after.split(['/', ':', '?']).next().unwrap_or_default().to_string();
    for _ in 0..20 {
        if let Ok(addrs) = (host.as_str(), 5432).to_socket_addrs() {
            if let Some(a) = addrs.into_iter().find(|a| a.is_ipv4()) {
                let sep = if url.contains('?') { '&' } else { '?' };
                return Ok(format!("{url}{sep}hostaddr={}", a.ip()));
            }
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    bail!("the cloud host's name did not resolve in 20 tries")
}

/// Copies the connected (main) database to the cloud. Returns Ok(None) when no cloud database is configured.
pub fn sync(client: &mut Client) -> Result<Option<f64>> {
    let Some(dest) = target() else { return Ok(None) };
    let db: String = client.query_one("select current_database()", &[])?.get(0);
    let main = std::env::var("NEON_SYNC_SOURCE_DB").unwrap_or_else(|_| "f1stratagem".into());
    if db != main {
        bail!("refusing to copy database {db} to the cloud: only the main database ({main}) is copied");
    }
    // one copy at a time, from its dump to its restore: a later copy waits, then dumps the newer data, so an older dump can
    // never be restored over a newer one (generate, db-sync-cloud, record-sweep and launch-baseline all copy)
    client.execute("select pg_advisory_lock($1)", &[&CLOUD_LOCK])?;
    let result = copy(&dest);
    let _ = client.execute("select pg_advisory_unlock($1)", &[&CLOUD_LOCK]);
    result.map(Some)
}

/// Advisory lock key held by a cloud copy from its dump to its restore.
pub const CLOUD_LOCK: i64 = 0x0f1a_0002;

fn copy(dest: &str) -> Result<f64> {
    let source = std::env::var("DATABASE_URL").context("DATABASE_URL is not set")?;
    let started = Instant::now();
    let dump = std::env::temp_dir().join(format!("f1stratagem-cloud-{}.dump", std::process::id()));
    let out = Command::new(pg_bin("pg_dump")).args(["-Fc", "-Z", "6", "-d", &source, "-f"]).arg(&dump).output()
        .context("running pg_dump")?;
    if !out.status.success() {
        bail!("pg_dump failed: {}", hide(&String::from_utf8_lossy(&out.stderr)));
    }
    // the restore script starts by dropping the whole analysis schema, so objects removed locally disappear from the copy too;
    // it runs as one transaction (the copy is never half-updated), so a retry is safe; the cloud host's name sometimes fails
    // to resolve on the first try
    let script = std::env::temp_dir().join(format!("f1stratagem-cloud-{}.sql", std::process::id()));
    let out = Command::new(pg_bin("pg_restore"))
        .args(["--no-owner", "--no-privileges", "--clean", "--if-exists", "-f"])
        .arg(&script)
        .arg(&dump)
        .output()
        .context("running pg_restore")?;
    if !out.status.success() {
        let _ = std::fs::remove_file(&dump);
        bail!("pg_restore could not read the dump: {}", hide(&String::from_utf8_lossy(&out.stderr)));
    }
    let body = std::fs::read_to_string(&script)?;
    std::fs::write(&script, format!("DROP SCHEMA IF EXISTS analysis CASCADE;
{body}"))?;
    let mut last_error = String::new();
    let mut ok = false;
    for attempt in 1..=3 {
        let dest_ip = with_hostaddr(dest)?;
        let out = Command::new(pg_bin("psql"))
            .args(["-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-d", &dest_ip, "-f"])
            .arg(&script)
            .output()
            .context("running psql")?;
        if out.status.success() {
            ok = true;
            break;
        }
        last_error = hide(&String::from_utf8_lossy(&out.stderr));
        if attempt < 3 {
            std::thread::sleep(std::time::Duration::from_secs(10));
        }
    }
    let _ = std::fs::remove_file(&dump);
    let _ = std::fs::remove_file(&script);
    if !ok {
        bail!("the cloud restore failed 3 times (the previous cloud copy is unchanged): {last_error}");
    }
    Ok(started.elapsed().as_secs_f64())
}

#[cfg(test)]
mod tests {
    #[test]
    fn credentials_never_appear_in_messages() {
        assert_eq!(super::hide("could not connect to postgresql://u:secret@host/db now"), "could not connect to <hidden> now");
        assert_eq!(super::hide("translate host name \"ep-x.c-5.aws.neon.tech\" to address"), "translate host name <hidden> to address");
    }
}
