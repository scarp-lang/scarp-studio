//! Explicit, single-file live stdin. Legacy preconfigured Run and Verify are unchanged.

use super::{
    command_args_with_input, probe_reserved, release_job, reserve_job_kind, source_file,
    source_stale_after_execution, with_verified_source_snapshot, ActiveJob, CompilerRuntime,
    EXEC_OUTPUT_LIMIT,
};
use serde::Serialize;
use std::{
    ffi::OsString,
    io::Write,
    path::Path,
    process::{Child, Command, ExitStatus, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::sync_channel,
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, Window};

#[path = "compiler_interactive_io.rs"]
mod io;
use io::{read_stream, Input, OutputBatch};

const INTERACTIVE_TIMEOUT: Duration = Duration::from_secs(120);
const INPUT_QUEUE_LINES: usize = 8;
const TERMINATION_GRACE: Duration = Duration::from_secs(2);
const APPROVED_VERSION: &str = "0.0.8-alpha.8";

pub(super) struct InteractiveJob {
    run_id: String,
    owner: String,
    gate: Mutex<Gate>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InteractiveResult {
    run_id: String,
    status: Outcome,
    exit_code: Option<i32>,
    truncated: bool,
    source_stale: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Completed,
    Failed,
    Cancelled,
    TimedOut,
}

#[derive(Default)]
struct Gate {
    input: Input,
    live: bool,
    terminal: Option<Outcome>,
}

impl Gate {
    // Terminal ownership and sender revocation are one transition.
    fn finish(&mut self, proposed: Outcome) -> Outcome {
        let winner = *self.terminal.get_or_insert(proposed);
        self.input.disconnect();
        winner
    }
}

fn exit_outcome(status: ExitStatus) -> Outcome {
    if status.success() {
        Outcome::Completed
    } else {
        Outcome::Failed
    }
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum InteractiveEvent {
    Ready {
        run_id: String,
    },
    Output {
        run_id: String,
        stream: &'static str,
        text: String,
    },
    Finished {
        run_id: String,
        result: InteractiveResult,
    },
}

fn valid_run_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

// The active slot, admission gate, and child are always acquired in that
// order. The monitor needs only the last two, so it cannot invert the order.
fn with_input<T>(
    runtime: &CompilerRuntime,
    run_id: &str,
    owner: &str,
    operation: impl FnOnce(&mut Input) -> Result<T, String>,
) -> Result<T, String> {
    let slot = runtime.active.lock().map_err(|e| e.to_string())?;
    let (job, session) = matching_job(slot.as_ref(), run_id, owner)
        .ok_or("The interactive run is no longer active.")?;
    let mut gate = session.gate.lock().map_err(|e| e.to_string())?;
    if gate.terminal.is_none() && gate.live {
        if let Some(child) = &job.child {
            if let Some(status) = child
                .lock()
                .map_err(|e| e.to_string())?
                .try_wait()
                .map_err(|e| e.to_string())?
            {
                gate.finish(exit_outcome(status));
            }
        }
    }
    if gate.terminal.is_some() {
        return Err("The interactive run is no longer accepting input.".into());
    }
    operation(&mut gate.input)
}

fn matching_job<'a>(
    slot: Option<&'a ActiveJob>,
    run_id: &str,
    owner: &str,
) -> Option<(&'a ActiveJob, &'a InteractiveJob)> {
    let job = slot?;
    let session = job
        .interactive
        .as_deref()
        .filter(|session| session.run_id == run_id && session.owner == owner)?;
    Some((job, session))
}

#[tauri::command]
pub(crate) fn scarp_write_interactive_line(
    run_id: String,
    line: String,
    window: Window,
    state: tauri::State<'_, CompilerRuntime>,
) -> Result<(), String> {
    with_input(state.inner(), &run_id, window.label(), |input| {
        input.accept(line)
    })
}

#[tauri::command]
pub(crate) fn scarp_close_interactive_input(
    run_id: String,
    window: Window,
    state: tauri::State<'_, CompilerRuntime>,
) -> Result<(), String> {
    with_input(state.inner(), &run_id, window.label(), Input::close)
}

#[tauri::command]
pub(crate) fn scarp_stop_interactive(
    run_id: String,
    window: Window,
    state: tauri::State<'_, CompilerRuntime>,
) -> Result<bool, String> {
    let slot = state.active.lock().map_err(|e| e.to_string())?;
    let Some((job, _)) = matching_job(slot.as_ref(), &run_id, window.label()) else {
        return Ok(false);
    };
    stop_job(job)
}

/// Caller holds the active slot, which forbids a pending launch racing Stop.
pub(super) fn stop_job(job: &ActiveJob) -> Result<bool, String> {
    let session = job
        .interactive
        .as_ref()
        .ok_or("Expected an interactive job.")?;
    let mut gate = session.gate.lock().map_err(|e| e.to_string())?;
    if gate.terminal.is_some() {
        return Ok(false);
    }
    if let Some(child) = &job.child {
        let mut child = child.lock().map_err(|e| e.to_string())?;
        if gate.live {
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                gate.finish(exit_outcome(status));
                return Ok(false);
            }
        }
        // An exited CLI probe is not a completed user program.
        gate.finish(Outcome::Cancelled);
        job.cancelled.store(true, Ordering::SeqCst);
        let _ = child.kill();
    } else {
        gate.finish(Outcome::Cancelled);
        job.cancelled.store(true, Ordering::SeqCst);
    }
    Ok(true)
}

// Window destruction is terminal; a prevented CloseRequested is not.
pub(crate) fn stop_owned_window(runtime: &CompilerRuntime, owner: Option<&str>) {
    let Ok(slot) = runtime.active.lock() else {
        return;
    };
    let Some(job) = slot.as_ref() else {
        return;
    };
    if job
        .interactive
        .as_ref()
        .is_some_and(|session| owner.map_or(true, |label| session.owner == label))
    {
        let _ = stop_job(job);
    }
}

struct LiveProcess {
    child: Arc<Mutex<Child>>,
    session: Arc<InteractiveJob>,
}

impl LiveProcess {
    fn stop_accepting(&self) {
        if let Ok(mut gate) = self.session.gate.lock() {
            gate.finish(Outcome::Failed);
        }
    }
}

impl Drop for LiveProcess {
    fn drop(&mut self) {
        self.stop_accepting();
        if let Ok(mut child) = self.child.lock() {
            // Do not spend an additional grace period after a failed reap.
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
            }
        }
    }
}

fn terminate_and_reap(child: &mut Child) -> Result<ExitStatus, String> {
    if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
        return Ok(status);
    }
    let kill_error = child.kill().err();
    let deadline = Instant::now() + TERMINATION_GRACE;
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            return Ok(status);
        }
        if Instant::now() >= deadline {
            return Err(kill_error.map_or_else(
                || "Scarp did not exit within the termination grace period.".into(),
                |e| format!("Could not terminate Scarp: {e}"),
            ));
        }
        thread::sleep(Duration::from_millis(10));
    }
}

fn startup_failed(live: &LiveProcess, message: String) -> String {
    live.stop_accepting();
    let reaped = live
        .child
        .lock()
        .map_err(|e| e.to_string())
        .and_then(|mut child| terminate_and_reap(&mut child));
    match reaped {
        Ok(_) => message,
        Err(error) => format!("{message} {error}"),
    }
}

struct Delivery<'a> {
    channel: &'a Channel<InteractiveEvent>,
    run_id: &'a str,
    batch: Mutex<OutputBatch>,
    active: AtomicBool,
    failed: AtomicBool,
}

impl Delivery<'_> {
    fn flush(&self, force: bool) {
        if self.failed.load(Ordering::SeqCst) || !self.active.load(Ordering::SeqCst) {
            return;
        }
        let Ok(mut batch) = self.batch.lock() else {
            self.failed.store(true, Ordering::SeqCst);
            return;
        };
        if !batch.drain(Instant::now(), force, |stream, text| {
            self.channel
                .send(InteractiveEvent::Output {
                    run_id: self.run_id.to_owned(),
                    stream: if stream == 0 { "stdout" } else { "stderr" },
                    text,
                })
                .is_ok()
        }) {
            self.failed.store(true, Ordering::SeqCst);
        }
    }

    fn push(&self, stream: usize, text: String) {
        let Ok(mut batch) = self.batch.lock() else {
            self.failed.store(true, Ordering::SeqCst);
            return;
        };
        batch.push(stream, text);
        drop(batch);
        self.flush(false);
    }
}

fn launch(
    binary: &Path,
    args: &[OsString],
    cwd: Option<&Path>,
    runtime: &CompilerRuntime,
    reserved: &ActiveJob,
    session: Arc<InteractiveJob>,
) -> Result<LiveProcess, String> {
    let mut command = Command::new(binary);
    command
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(directory) = cwd {
        command.current_dir(directory);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut slot = runtime.active.lock().map_err(|e| e.to_string())?;
    let job = slot
        .as_mut()
        .filter(|job| job.id == reserved.id)
        .ok_or("The pending interactive run is no longer active.")?;
    if job.cancelled.load(Ordering::SeqCst) {
        return Err("Interactive run was cancelled before launch.".into());
    }
    let mut gate = session.gate.lock().map_err(|e| e.to_string())?;
    let child = Arc::new(Mutex::new(
        command
            .spawn()
            .map_err(|e| format!("Could not start Scarp: {e}"))?,
    ));
    gate.live = true;
    job.child = Some(Arc::clone(&child));
    drop(gate);
    Ok(LiveProcess { child, session })
}

fn wait(
    live: &LiveProcess,
    delivery: &Delivery<'_>,
    pipe_failed: &AtomicBool,
    started: Instant,
) -> Result<(ExitStatus, Outcome), String> {
    loop {
        delivery.flush(false);
        {
            let mut gate = live.session.gate.lock().map_err(|e| e.to_string())?;
            let mut child = live.child.lock().map_err(|e| e.to_string())?;
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                return Ok((status, gate.finish(exit_outcome(status))));
            }
            let timed_out = started.elapsed() >= INTERACTIVE_TIMEOUT;
            if gate.terminal.is_some()
                || timed_out
                || delivery.failed.load(Ordering::SeqCst)
                || pipe_failed.load(Ordering::SeqCst)
            {
                let winner = gate.finish(if timed_out {
                    Outcome::TimedOut
                } else {
                    Outcome::Failed
                });
                drop(gate);
                return terminate_and_reap(&mut child).map(|status| (status, winner));
            }
        }
        thread::sleep(Duration::from_millis(20));
    }
}

fn run(
    runtime: &CompilerRuntime,
    reserved: &ActiveJob,
    session: Arc<InteractiveJob>,
    binary: &str,
    source: &str,
    expected_content: &str,
    channel: &Channel<InteractiveEvent>,
) -> Result<InteractiveResult, String> {
    let source = source_file(source)?;
    let (binary, version) = with_verified_source_snapshot(&source, expected_content, || {
        probe_reserved(binary, Some(runtime), Some(reserved))
    })?;
    if version != APPROVED_VERSION {
        return Err(format!(
            "Live stdin requires the tested official Scarp {APPROVED_VERSION} CLI."
        ));
    }
    let mut args = command_args_with_input("exec", &source, true)?;
    args.insert(1, OsString::from("--interactive"));
    let live = launch(
        &binary,
        &args,
        source.parent(),
        runtime,
        reserved,
        Arc::clone(&session),
    )?;
    let started = Instant::now();
    let (mut stdin, stdout, stderr) = {
        let mut child = live.child.lock().map_err(|e| e.to_string())?;
        (
            child
                .stdin
                .take()
                .ok_or("Scarp stdin pipe was unavailable.")?,
            child
                .stdout
                .take()
                .ok_or("Scarp stdout pipe was unavailable.")?,
            child
                .stderr
                .take()
                .ok_or("Scarp stderr pipe was unavailable.")?,
        )
    };
    let (tx, rx) = sync_channel::<String>(INPUT_QUEUE_LINES);
    let delivery = Delivery {
        channel,
        run_id: &session.run_id,
        batch: Mutex::new(OutputBatch::default()),
        active: AtomicBool::new(false),
        failed: AtomicBool::new(false),
    };
    let pipe_failed = AtomicBool::new(false);
    let (status, outcome, truncated) = thread::scope(|scope| {
        let start = |error: std::io::Error| {
            startup_failed(
                &live,
                format!("Could not start a Scarp pipe worker: {error}."),
            )
        };
        let out = thread::Builder::new()
            .name("scarp-live-stdout".into())
            .spawn_scoped(scope, || {
                let result = read_stream(stdout, EXEC_OUTPUT_LIMIT, |text| delivery.push(0, text));
                if result.is_err() {
                    pipe_failed.store(true, Ordering::SeqCst);
                }
                result
            })
            .map_err(start)?;
        let err = thread::Builder::new()
            .name("scarp-live-stderr".into())
            .spawn_scoped(scope, || {
                let result = read_stream(stderr, EXEC_OUTPUT_LIMIT, |text| delivery.push(1, text));
                if result.is_err() {
                    pipe_failed.store(true, Ordering::SeqCst);
                }
                result
            })
            .map_err(start)?;
        let cancelled = Arc::clone(&reserved.cancelled);
        let pipe_signal = &pipe_failed;
        let writer = thread::Builder::new()
            .name("scarp-live-stdin".into())
            .spawn_scoped(scope, move || {
                for line in rx {
                    if cancelled.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Err(error) = stdin.write_all(line.as_bytes()) {
                        if matches!(
                            error.kind(),
                            std::io::ErrorKind::BrokenPipe | std::io::ErrorKind::ConnectionReset
                        ) {
                            break;
                        }
                        pipe_signal.store(true, Ordering::SeqCst);
                        return Err(error);
                    }
                }
                Ok(())
            })
            .map_err(start)?;

        // All workers exist before Ready. Until then output is buffered, and
        // any partial startup failure kills the child before scoped joins.
        let arm = (|| {
            let mut gate = session.gate.lock().map_err(|e| e.to_string())?;
            if gate.terminal.is_none() {
                gate.input.open(tx);
                channel
                    .send(InteractiveEvent::Ready {
                        run_id: session.run_id.clone(),
                    })
                    .map_err(|e| format!("Could not open interactive output: {e}"))?;
            }
            Ok::<(), String>(())
        })();
        if let Err(error) = arm {
            return Err(startup_failed(&live, error));
        }
        delivery.active.store(true, Ordering::SeqCst);
        let status = wait(&live, &delivery, &pipe_failed, started);
        if status.is_err() {
            // Errors from lock/try_wait may occur before normal terminal claim.
            // Never use blocking Child::wait in the timeout/cleanup path.
            live.stop_accepting();
            if let Ok(mut child) = live.child.lock() {
                let _ = child.kill();
            }
        }
        let writer_result = writer
            .join()
            .map_err(|_| "Scarp stdin worker failed.".to_owned())?
            .map_err(|e| format!("Could not write Scarp stdin: {e}"));
        let a = out
            .join()
            .map_err(|_| "Scarp stdout worker failed.".to_owned())?
            .map_err(|e| format!("Could not read Scarp stdout: {e}"));
        let b = err
            .join()
            .map_err(|_| "Scarp stderr worker failed.".to_owned())?
            .map_err(|e| format!("Could not read Scarp stderr: {e}"));
        delivery.flush(true);
        writer_result?;
        let limited = delivery.batch.lock().map_err(|e| e.to_string())?.limited;
        Ok::<_, String>((status?, a? || b? || limited))
    })
    .map(|((status, outcome), truncated)| (status, outcome, truncated))?;
    if delivery.failed.load(Ordering::SeqCst) {
        return Err("Scarp stopped because the interactive output channel closed.".into());
    }
    Ok(InteractiveResult {
        run_id: session.run_id.clone(),
        status: outcome,
        exit_code: status.code(),
        truncated,
        source_stale: source_stale_after_execution(&source, expected_content),
    })
}

#[tauri::command]
pub(crate) async fn scarp_start_interactive(
    binary: String,
    source: String,
    expected_content: String,
    run_id: String,
    on_event: Channel<InteractiveEvent>,
    window: Window,
    state: tauri::State<'_, CompilerRuntime>,
) -> Result<InteractiveResult, String> {
    if !valid_run_id(&run_id) {
        return Err("Invalid interactive run ID.".into());
    }
    let runtime = state.inner().clone();
    let session = Arc::new(InteractiveJob {
        run_id: run_id.clone(),
        owner: window.label().to_owned(),
        gate: Mutex::new(Gate::default()),
    });
    let reserved = reserve_job_kind(&runtime, Some(Arc::clone(&session)))?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = run(
            &runtime,
            &reserved,
            session,
            &binary,
            &source,
            &expected_content,
            &on_event,
        );
        release_job(&runtime, reserved.id);
        let result = result?;
        on_event
            .send(InteractiveEvent::Finished {
                run_id,
                result: result.clone(),
            })
            .map_err(|e| format!("Could not finish the interactive output channel: {e}"))?;
        Ok(result)
    })
    .await
    .map_err(|e| format!("Scarp interactive worker failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_matching_window_can_stop_a_pending_live_run() {
        let runtime = CompilerRuntime::default();
        let session = Arc::new(InteractiveJob {
            run_id: "fixture-run".into(),
            owner: "owner-window".into(),
            gate: Mutex::new(Gate::default()),
        });
        let job = reserve_job_kind(&runtime, Some(Arc::clone(&session))).unwrap();
        stop_owned_window(&runtime, Some("other-window"));
        assert!(!job.cancelled.load(Ordering::SeqCst));
        stop_owned_window(&runtime, Some("owner-window"));
        assert!(job.cancelled.load(Ordering::SeqCst));
        assert_eq!(
            session.gate.lock().unwrap().terminal,
            Some(Outcome::Cancelled)
        );
        release_job(&runtime, job.id);
    }

    #[test]
    fn terminal_winner_is_sticky_and_revokes_sender_before_output_drain() {
        let mut gate = Gate::default();
        let (tx, rx) = sync_channel(2);
        gate.input.open(tx);
        gate.input.accept("queued".into()).unwrap();
        assert_eq!(gate.finish(Outcome::Completed), Outcome::Completed);
        assert_eq!(gate.finish(Outcome::Cancelled), Outcome::Completed);
        assert!(gate.input.accept("too late".into()).is_err());
        assert_eq!(rx.into_iter().collect::<Vec<_>>(), ["queued\n"]);
    }

    #[test]
    fn eof_is_not_cancellation_and_never_reopens_admission() {
        let mut gate = Gate::default();
        let (tx, rx) = sync_channel(1);
        gate.input.open(tx);
        gate.input.accept("before EOF".into()).unwrap();
        gate.input.close().unwrap();
        assert_eq!(gate.terminal, None);
        assert_eq!(gate.finish(Outcome::Cancelled), Outcome::Cancelled);
        assert_eq!(gate.finish(Outcome::Completed), Outcome::Cancelled);
        assert_eq!(rx.into_iter().collect::<Vec<_>>(), ["before EOF\n"]);
    }
}
