//! Which target a worker computes next.
//!
//! A kind can start when every kind its targets read is finished; those are named in the
//! targets' inputs (`pace.race/2024-15-5`, `experience/results.race`). Of the targets that
//! can start, first come those other kinds wait for (the kind with the most waiting for
//! it first), then whole seasons and histories, which take longest, and then the sessions,
//! where a worker stays with its session: the session's files are then read once.

use std::collections::{BTreeSet, HashMap};
use std::sync::{Condvar, Mutex};

use anyhow::Result;

use super::PlanItem;
use crate::threads::lock;

struct Kind {
    /// Targets nobody has taken yet.
    waiting: BTreeSet<usize>,
    /// Targets not finished yet.
    unfinished: usize,
    /// Kinds of this run whose outputs it reads.
    reads: Vec<usize>,
    /// How many kinds wait for it, directly or through others.
    wanted_by: usize,
}

struct State {
    kinds: Vec<Kind>,
    waiting: usize,
    done: usize,
    error: Option<anyhow::Error>,
}

pub struct Queue<'a> {
    state: Mutex<State>,
    changed: Condvar,
    /// Each target's kind, and its session when it is about one.
    of: Vec<(usize, Option<&'a str>)>,
    sessions: HashMap<&'a str, Vec<usize>>,
}

/// A session id (`2024-15-5`).
fn is_session(scope: &str) -> bool {
    let mut parts = scope.split('-');
    scope.split('-').count() == 3 && parts.all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

impl<'a> Queue<'a> {
    pub fn new(todo: &[&'a PlanItem]) -> Self {
        let mut names: HashMap<&str, usize> = HashMap::new();
        for i in todo {
            let n = names.len();
            names.entry(i.kind).or_insert(n);
        }
        let mut kinds: Vec<Kind> =
            (0..names.len()).map(|_| Kind { waiting: BTreeSet::new(), unfinished: 0, reads: vec![], wanted_by: 0 }).collect();
        let mut of = Vec::with_capacity(todo.len());
        let mut sessions: HashMap<&str, Vec<usize>> = HashMap::new();
        for (n, item) in todo.iter().enumerate() {
            let k = names[item.kind];
            kinds[k].waiting.insert(n);
            kinds[k].unfinished += 1;
            for part in item.target.inputs.keys().flat_map(|key| key.split('/')) {
                if let Some(&r) = names.get(part) {
                    if r != k && !kinds[k].reads.contains(&r) {
                        kinds[k].reads.push(r);
                    }
                }
            }
            let session = is_session(&item.target.scope_key).then_some(item.target.scope_key.as_str());
            if let Some(s) = session {
                sessions.entry(s).or_default().push(n);
            }
            of.push((k, session));
        }
        for k in 0..kinds.len() {
            // everything k reads, directly or through others
            let (mut all, mut next) = (BTreeSet::new(), kinds[k].reads.clone());
            while let Some(r) = next.pop() {
                if all.insert(r) {
                    next.extend(&kinds[r].reads);
                }
            }
            all.remove(&k);
            for r in all {
                kinds[r].wanted_by += 1;
            }
        }
        Queue { state: Mutex::new(State { kinds, waiting: todo.len(), done: 0, error: None }), changed: Condvar::new(), of, sessions }
    }

    fn choose(&self, s: &State, last: Option<usize>) -> Option<usize> {
        let can_start = |k: usize| s.kinds[k].reads.iter().all(|&r| s.kinds[r].unfinished == 0);
        let ready: Vec<&Kind> = (0..s.kinds.len()).filter(|&k| !s.kinds[k].waiting.is_empty() && can_start(k)).map(|k| &s.kinds[k]).collect();
        let first = |k: &&Kind| *k.waiting.first().expect("not empty");
        if let Some(k) = ready.iter().filter(|k| k.wanted_by > 0).max_by_key(|k| (k.wanted_by, std::cmp::Reverse(first(k)))) {
            return Some(first(k));
        }
        if let Some(n) = ready.iter().map(first).filter(|&n| self.of[n].1.is_none()).min() {
            return Some(n);
        }
        let same = last.and_then(|n| self.of[n].1).and_then(|session| {
            self.sessions[session].iter().copied().find(|&n| s.kinds[self.of[n].0].waiting.contains(&n) && can_start(self.of[n].0))
        });
        same.or_else(|| ready.iter().map(first).min())
    }

    /// The next target to compute, once one can start; none when all are taken or one has failed.
    pub fn next(&self, last: Option<usize>) -> Option<usize> {
        let mut s = lock(&self.state);
        loop {
            if s.error.is_some() || s.waiting == 0 {
                return None;
            }
            if let Some(n) = self.choose(&s, last) {
                s.kinds[self.of[n].0].waiting.remove(&n);
                s.waiting -= 1;
                return Some(n);
            }
            // two kinds that read each other could never start
            if s.kinds.iter().all(|k| k.unfinished == k.waiting.len()) {
                s.error = Some(anyhow::anyhow!("the outputs left all wait for each other"));
                self.changed.notify_all();
                return None;
            }
            s = self.changed.wait(s).unwrap_or_else(|e| e.into_inner());
        }
    }

    pub fn finished(&self, n: usize) {
        let mut s = lock(&self.state);
        s.kinds[self.of[n].0].unfinished -= 1;
        s.done += 1;
        self.changed.notify_all();
    }

    /// Records the first failure: no further target is started.
    pub fn failed(&self, error: anyhow::Error) {
        let mut s = lock(&self.state);
        s.error.get_or_insert(error);
        self.changed.notify_all();
    }

    /// Reports each step until every target is finished, or returns the failure.
    pub fn watch(&self, mut progress: impl FnMut(usize)) -> Result<()> {
        let mut seen = 0;
        loop {
            let done = {
                let mut s = lock(&self.state);
                while s.error.is_none() && s.done == seen && s.done < self.of.len() {
                    s = self.changed.wait(s).unwrap_or_else(|e| e.into_inner());
                }
                if s.error.is_some() {
                    let e = s.error.take().expect("just seen");
                    // left in place for the workers still to look
                    s.error = Some(anyhow::anyhow!("another output failed"));
                    return Err(e);
                }
                s.done
            };
            if done > seen {
                progress(done);
                seen = done;
            }
            if done == self.of.len() {
                return Ok(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Status, Target};
    use super::*;

    fn item(kind: &'static str, scope: &str, inputs: &[&str]) -> PlanItem {
        PlanItem {
            kind,
            stage: "measurement",
            target: Target {
                scope_key: scope.into(),
                as_of_event: String::new(),
                inputs: inputs.iter().map(|k| (k.to_string(), "v".to_string())).collect(),
            },
            fingerprint: String::new(),
            status: Status::New,
        }
    }

    #[test]
    fn a_kind_waits_for_what_it_reads() {
        let items = [
            item("a", "2024-01-5", &["session/2024-01-5"]),
            item("b", "2024", &["experience/a"]),
            item("a", "2024-02-5", &[]),
            item("c", "all", &["b/2024"]),
        ];
        let todo: Vec<&PlanItem> = items.iter().collect();
        let q = Queue::new(&todo);
        assert_eq!((q.next(None), q.next(None)), (Some(0), Some(2)));
        q.finished(0);
        std::thread::scope(|s| {
            let b = s.spawn(|| q.next(None));
            q.finished(2);
            assert_eq!(b.join().unwrap(), Some(1));
        });
        q.finished(1);
        assert_eq!(q.next(None), Some(3));
        assert_eq!(q.next(None), None);
        q.finished(3);
        assert!(q.watch(|_| ()).is_ok());
    }

    #[test]
    fn a_worker_stays_with_its_session() {
        let items = [
            item("x", "2024-01-5", &[]),
            item("x", "2024-02-5", &[]),
            item("y", "2024-01-5", &[]),
            item("y", "2024-02-5", &[]),
            item("whole", "all", &[]),
        ];
        let todo: Vec<&PlanItem> = items.iter().collect();
        let q = Queue::new(&todo);
        assert_eq!(q.next(None), Some(4)); // the long one first
        assert_eq!((q.next(None), q.next(None)), (Some(0), Some(1)));
        assert_eq!((q.next(Some(1)), q.next(Some(0))), (Some(3), Some(2)));
    }

    #[test]
    fn a_failure_or_a_circle_ends_the_run() {
        let items = [item("a", "1", &[]), item("a", "2", &[])];
        let todo: Vec<&PlanItem> = items.iter().collect();
        let q = Queue::new(&todo);
        q.next(None);
        q.failed(anyhow::anyhow!("broken"));
        assert_eq!(q.watch(|_| ()).unwrap_err().to_string(), "broken");
        assert_eq!(q.next(None), None);
        let items = [item("a", "1", &["b/1"]), item("b", "1", &["a/1"])];
        let todo: Vec<&PlanItem> = items.iter().collect();
        let q = Queue::new(&todo);
        assert_eq!(q.next(None), None);
        assert!(q.watch(|_| ()).is_err());
    }

    #[test]
    fn sessions_are_told_from_events_and_seasons() {
        assert!(is_session("2024-15-5"));
        assert!(!is_session("2024-15") && !is_session("all") && !is_session("albert_park/2022") && !is_session("a-b-c"));
    }
}
