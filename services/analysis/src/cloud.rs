//! Cloud copy of the output database (Neon). After every published run of the MAIN database the whole database (every schema)
//! is dumped and restored into the cloud database in one transaction, so the cloud copy is either the new state or, if the
//! restore fails, the previous one. NEON_DATABASE_URL (repository .env) names the cloud database; Neon's pooled endpoint is
//! swapped for the direct one (dump and restore need it). Never copies a scratch database: the source must be the main
//! database (NEON_SYNC_SOURCE_DB, default f1stratagem).

use anyhow::{bail, Context, Result};
use postgres::Client;
use url::Url;
use percent_encoding::percent_decode_str;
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

/// libpq accepts the password via the environment. Keep user information and
/// password overrides off the command line, even when supplied in the URI query.
fn connection(command: &mut Command, mut url: Url) -> Result<()> {
    let user = percent_decode_str(url.username()).decode_utf8()?.into_owned();
    if !user.is_empty() { command.env("PGUSER", user); }
    if let Some(pass) = url.password() {
        command.env("PGPASSWORD", percent_decode_str(pass).decode_utf8()?.as_ref());
    }
    url.set_password(None).map_err(|_| anyhow::anyhow!("invalid database URL"))?;
    url.set_username("").map_err(|_| anyhow::anyhow!("invalid database URL"))?;
    // libpq uses URI escaping, not form encoding: a literal '+' stays a '+'.
    let raw_query = url.query().unwrap_or_default();
    let mut keep = Vec::new();
    for pair in raw_query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').context("database query option has no value")?;
        let env = match percent_decode_str(key).decode_utf8()?.as_ref() {
            "user" => "PGUSER",
            "password" => "PGPASSWORD",
            _ => { keep.push(pair); continue; }
        };
        command.env(env, percent_decode_str(value).decode_utf8()?.as_ref());
    }
    let other = keep.join("&");
    url.set_query((!other.is_empty()).then_some(&other));
    command.arg("-d").arg(url.as_str());
    Ok(())
}

fn direct_url(raw: &str) -> Result<Url> {
    let mut url = Url::parse(raw.trim().trim_matches('\'').trim_matches('"'))?;
    let host = url.host_str().context("cloud URL without a host")?;
    let (first, domain) = host.split_once('.').unwrap_or((host, ""));
    if let Some(direct) = first.strip_suffix("-pooler") {
        if domain == "neon.tech" || domain.ends_with(".neon.tech") {
            url.set_host(Some(&format!("{direct}.{domain}")))?;
        }
    }
    Ok(url)
}

/// Resolve only the host, keeping its name for TLS and endpoint routing.
fn with_hostaddr(mut url: Url) -> Result<Url> {
    use std::net::ToSocketAddrs;
    if url.query_pairs().any(|(key, _)| key == "hostaddr") { return Ok(url); }
    let host = url.host_str().context("cloud URL without a host")?.to_owned();
    for _ in 0..20 {
        if let Ok(addrs) = (host.as_str(), url.port().unwrap_or(5432)).to_socket_addrs() {
            if let Some(a) = addrs.into_iter().find(|a| a.is_ipv4()) {
                url.query_pairs_mut().append_pair("hostaddr", &a.ip().to_string());
                return Ok(url);
            }
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    bail!("the cloud host's name did not resolve in 20 tries")
}

/// Copies the connected (main) database to the cloud. Returns Ok(None) when no cloud database is configured.
pub fn sync(client: &mut Client) -> Result<Option<f64>> {
    let Some(raw) = std::env::var("NEON_DATABASE_URL").ok().filter(|v| !v.trim().is_empty()) else { return Ok(None) };
    let dest = direct_url(&raw)?;
    let db: String = client.query_one("select current_database()", &[])?.get(0);
    let main = std::env::var("NEON_SYNC_SOURCE_DB").unwrap_or_else(|_| "f1stratagem".into());
    if db != main {
        bail!("refusing to copy database {db} to the cloud: only the main database ({main}) is copied");
    }
    // one copy at a time, from its dump to its restore: a later copy waits, then dumps the newer data, so an older dump can
    // never be restored over a newer one (generate, db-sync-cloud, record-sweep and launch-baseline all copy)
    // Always acquire generate first: a generate caller already owns this key at
    // session scope. Transaction-scoped acquisitions are released on all exits.
    let mut tx = client.transaction()?;
    tx.query_one("select pg_advisory_xact_lock($1)", &[&crate::pipeline::run::GENERATE_LOCK])?;
    tx.query_one("select pg_advisory_xact_lock($1)", &[&CLOUD_LOCK])?;
    let dirty: bool = tx.query_one(
        "select exists (select 1 from analysis.jobs j where j.command = 'generate' and
             (j.status = 'running' or (j.status <> 'succeeded' and exists
                 (select 1 from analysis.outputs o where o.job_id = j.id and not o.current))))", &[],
    )?.get(0);
    if dirty { bail!("cloud copy skipped: unfinished generate state in the source; reconcile the generate job first"); }
    let elapsed = copy(&dest)?;
    tx.commit()?;
    Ok(Some(elapsed))
}

/// Advisory lock key held by a cloud copy from its dump to its restore.
pub const CLOUD_LOCK: i64 = 0x0f1a_0003;

fn copy(dest: &Url) -> Result<f64> {
    let source = std::env::var("DATABASE_URL").context("DATABASE_URL is not set")?;
    let started = Instant::now();
    let files = tempfile::tempdir()?;
    let dump = files.path().join("source.dump");
    let mut cmd = Command::new(pg_bin("pg_dump"));
    connection(&mut cmd, Url::parse(&source)?)?;
    let out = cmd.args(["-Fc", "-Z", "6", "-f"]).arg(&dump).output().context("running pg_dump")?;
    if !out.status.success() {
        bail!("pg_dump failed: {}", hide(&String::from_utf8_lossy(&out.stderr)));
    }
    // the restore script starts by dropping the whole analysis schema, so objects removed locally disappear from the copy too;
    // it runs as one transaction (the copy is never half-updated), so a retry is safe; the cloud host's name sometimes fails
    // to resolve on the first try
    let script = files.path().join("restore.sql");
    let out = Command::new(pg_bin("pg_restore"))
        .args(["--no-owner", "--no-privileges", "--clean", "--if-exists", "-f"])
        .arg(&script)
        .arg(&dump)
        .output()
        .context("running pg_restore")?;
    if !out.status.success() {
        bail!("pg_restore could not read the dump: {}", hide(&String::from_utf8_lossy(&out.stderr)));
    }
    let mut last_error = String::new();
    let mut ok = false;
    for attempt in 1..=3 {
        let mut cmd = Command::new(pg_bin("psql"));
        connection(&mut cmd, with_hostaddr(dest.clone())?)?;
        let out = cmd.args(["-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-c",
                            "DROP SCHEMA IF EXISTS analysis CASCADE", "-f"])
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
    if !ok {
        bail!("the cloud restore failed 3 times (the previous cloud copy is unchanged): {last_error}");
    }
    Ok(started.elapsed().as_secs_f64())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direct_endpoint_changes_only_neons_host_and_keeps_credentials_off_argv() {
        let raw = "postgresql://driver:p@ss-pooler@ep-fast-pooler.c-1.aws.neon.tech:5433/stats-pooler?sslmode=require";
        let url = direct_url(raw).unwrap();
        assert_eq!(url.host_str(), Some("ep-fast.c-1.aws.neon.tech"));
        assert_eq!(url.path(), "/stats-pooler");
        let mut cmd = Command::new("pg_dump");
        connection(&mut cmd, url).unwrap();
        assert_eq!(cmd.get_args().last().unwrap(), "postgresql://ep-fast.c-1.aws.neon.tech:5433/stats-pooler?sslmode=require");
        assert!(cmd.get_envs().any(|(k, v)| k == "PGPASSWORD" && v == Some(std::ffi::OsStr::new("p@ss-pooler"))));
        assert_eq!(direct_url("postgresql://other-pooler.local/db").unwrap().host_str(), Some("other-pooler.local"));
    }

    #[test]
    fn credentials_never_appear_in_messages() {
        assert_eq!(super::hide("could not connect to postgresql://u:secret@host/db now"), "could not connect to <hidden> now");
        assert_eq!(super::hide("translate host name \"ep-x.c-5.aws.neon.tech\" to address"), "translate host name <hidden> to address");
    }
}
