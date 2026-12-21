//! What lets several outputs be computed at the same time: the limit on working threads,
//! and values made once and read by all of them.

use std::collections::HashMap;
use std::hash::Hash;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};

use anyhow::Result;

/// The most threads that ever work at once, so the computer stays usable during a run.
pub const MOST: usize = 10;

/// Threads this computer gives to a run: half of what it has, at most [`MOST`].
pub fn count() -> usize {
    static COUNT: OnceLock<usize> = OnceLock::new();
    *COUNT.get_or_init(|| std::thread::available_parallelism().map_or(1, |n| n.get() / 2).clamp(1, MOST))
}

/// A lock that stays usable after a thread that held it panicked: the panic itself fails the run.
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

struct Turns {
    free: usize,
    next: u64,
    serving: u64,
}

/// Permission to work, given to at most `free` threads at once in the order they asked.
struct Permits {
    turns: Mutex<Turns>,
    changed: Condvar,
}

/// Held while working; the next thread's turn comes when it is dropped.
pub struct Permit(&'static Permits);

impl Permits {
    fn new(free: usize) -> Self {
        Permits { turns: Mutex::new(Turns { free, next: 0, serving: 0 }), changed: Condvar::new() }
    }

    fn wait(&'static self) -> Permit {
        let mut t = lock(&self.turns);
        let mine = t.next;
        t.next += 1;
        while t.serving != mine || t.free == 0 {
            t = self.changed.wait(t).unwrap_or_else(|e| e.into_inner());
        }
        t.serving += 1;
        t.free -= 1;
        drop(t);
        self.changed.notify_all();
        Permit(self)
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        lock(&self.0.turns).free += 1;
        self.0.changed.notify_all();
    }
}

/// Waits for this thread's turn to work.
pub fn permit() -> Permit {
    static PERMITS: OnceLock<Permits> = OnceLock::new();
    PERMITS.get_or_init(|| Permits::new(count())).wait()
}

/// Runs `f` over the items on this thread and on as many others as may work; results in the items' order.
pub fn in_parallel<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> Result<R> + Sync) -> Result<Vec<R>> {
    let next = std::sync::atomic::AtomicUsize::new(0);
    let done: Mutex<Vec<(usize, Result<R>)>> = Mutex::new(Vec::with_capacity(items.len()));
    let one = || {
        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let Some(x) = items.get(i) else { return false };
        let r = f(x);
        lock(&done).push((i, r));
        true
    };
    std::thread::scope(|s| {
        for _ in 1..count().min(items.len()) {
            s.spawn(|| loop {
                let _permit = permit();
                if !one() {
                    break;
                }
            });
        }
        // this thread already has its turn
        while one() {}
    });
    let mut v = done.into_inner().unwrap_or_else(|e| e.into_inner());
    v.sort_by_key(|x| x.0);
    v.into_iter().map(|x| x.1).collect()
}

/// A value made once, by the first thread that needs it; the others wait for it.
pub struct Once<T> {
    value: OnceLock<T>,
    making: Mutex<()>,
}

impl<T> Default for Once<T> {
    fn default() -> Self {
        Self::new()
    }
}

impl<T> Once<T> {
    pub const fn new() -> Self {
        Once { value: OnceLock::new(), making: Mutex::new(()) }
    }

    pub fn get(&self) -> Option<&T> {
        self.value.get()
    }

    /// The value, made now when nobody has; a failure is returned and the next caller tries again.
    pub fn get_or_make(&self, make: impl FnOnce() -> Result<T>) -> Result<&T> {
        if let Some(v) = self.value.get() {
            return Ok(v);
        }
        let _making = lock(&self.making);
        if let Some(v) = self.value.get() {
            return Ok(v);
        }
        let v = make()?;
        Ok(self.value.get_or_init(|| v))
    }
}

/// Values made once per key, kept for the run.
pub struct Kept<K, V>(Mutex<HashMap<K, Arc<Once<Arc<V>>>>>);

impl<K, V> Default for Kept<K, V> {
    fn default() -> Self {
        Kept(Mutex::new(HashMap::new()))
    }
}

impl<K: Eq + Hash + Clone, V> Kept<K, V> {
    pub fn get_or_make(&self, key: &K, make: impl FnOnce() -> Result<V>) -> Result<Arc<V>> {
        let slot = lock(&self.0).entry(key.clone()).or_default().clone();
        Ok(slot.get_or_make(|| Ok(Arc::new(make()?)))?.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn never_more_than_the_limit() {
        assert!(count() <= MOST);
        let (now, most) = (AtomicUsize::new(0), AtomicUsize::new(0));
        std::thread::scope(|s| {
            for _ in 0..3 * MOST {
                s.spawn(|| {
                    for _ in 0..20 {
                        let _permit = permit();
                        most.fetch_max(now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                        std::thread::yield_now();
                        now.fetch_sub(1, Ordering::SeqCst);
                    }
                });
            }
        });
        assert!(most.load(Ordering::SeqCst) <= count());
    }

    #[test]
    fn results_keep_their_order() {
        let items: Vec<u64> = (0..500).collect();
        let _mine = permit();
        assert_eq!(in_parallel(&items, |x| Ok(x * 2)).unwrap(), items.iter().map(|x| x * 2).collect::<Vec<_>>());
        assert!(in_parallel(&items, |x| if *x == 77 { anyhow::bail!("no") } else { Ok(()) }).is_err());
    }

    #[test]
    fn made_once_by_whoever_is_first() {
        let (once, kept, made) = (Once::new(), Kept::default(), AtomicUsize::new(0));
        assert!(once.get_or_make(|| anyhow::bail!("not yet")).is_err());
        std::thread::scope(|s| {
            for i in 0..16 {
                let (once, kept, made) = (&once, &kept, &made);
                s.spawn(move || {
                    let make = |v: usize| {
                        made.fetch_add(1, Ordering::SeqCst);
                        Ok(v)
                    };
                    assert_eq!(*once.get_or_make(|| make(7)).unwrap(), 7);
                    assert_eq!(*kept.get_or_make(&(i % 2), || make(i % 2)).unwrap(), i % 2);
                });
            }
        });
        assert_eq!(made.load(Ordering::SeqCst), 3);
    }
}
