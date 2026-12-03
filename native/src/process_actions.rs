use futures_util::{Stream, StreamExt};
use serde_json::Value;
use std::time::Duration;
use tokio::{
    io::{AsyncWrite, AsyncWriteExt},
    sync::{mpsc, oneshot, watch},
    time,
};
use tokio_util::codec::LinesCodecError;

const ACTION_TIMEOUT: Duration = Duration::from_secs(8);

pub(super) fn contains_pid(sample: &Value, pid: i32) -> bool {
    sample["processes"].as_array().is_some_and(|rows| {
        rows.iter()
            .any(|row| row["pid"].as_i64() == Some(i64::from(pid)))
    })
}

#[derive(Clone, Copy, Debug)]
pub enum ProcessAction {
    Terminate,
    ForceKill,
    Renice(i32),
}

impl ProcessAction {
    pub(super) fn validate(self, pid: i32) -> Result<(), String> {
        if !(1..=4_194_304).contains(&pid) {
            return Err(format!("Invalid PID: {pid}"));
        }
        if let Self::Renice(value) = self
            && !(-20..=19).contains(&value)
        {
            return Err(format!("Invalid nice value: {value}"));
        }
        Ok(())
    }

    fn remote_request(self, pid: i32) -> String {
        match self {
            Self::Terminate => format!("kill {pid} -TERM\n"),
            Self::ForceKill => format!("kill {pid} -KILL\n"),
            Self::Renice(value) => format!("renice {pid} {value}\n"),
        }
    }
}

#[cfg(any(test, windows))]
fn windows_error(message: &str) -> &str {
    let lower = message.to_ascii_lowercase();
    if lower.contains("forcefully") {
        "Windows cannot close this process gracefully — use SIGKILL"
    } else if lower.contains("not found") {
        "No such process"
    } else if lower.contains("access is denied") {
        "Access denied — needs an elevated guiHTOP"
    } else {
        message
    }
}

#[cfg(unix)]
pub(super) async fn run_local(action: ProcessAction, pid: i32) -> Result<(), String> {
    use rustix::process::{Pid, Signal, kill_process};

    action.validate(pid)?;
    let pid = Pid::from_raw(pid).ok_or("Invalid PID")?;
    let result = match action {
        ProcessAction::Terminate => kill_process(pid, Signal::TERM),
        ProcessAction::ForceKill => kill_process(pid, Signal::KILL),
        #[cfg(target_os = "linux")]
        ProcessAction::Renice(value) => rustix::process::setpriority_process(Some(pid), value),
        #[cfg(not(target_os = "linux"))]
        ProcessAction::Renice(_) => return Err("renice is not available on this host".into()),
    };
    result.map_err(|err| std::io::Error::from(err).to_string())
}

#[cfg(windows)]
pub(super) async fn run_local(action: ProcessAction, pid: i32) -> Result<(), String> {
    action.validate(pid)?;
    match action {
        ProcessAction::Terminate => windows_close(pid).await,
        ProcessAction::ForceKill => windows_force_kill(pid as u32),
        ProcessAction::Renice(_) => Err("renice is not available on Windows hosts".into()),
    }
}

#[cfg(windows)]
fn windows_force_kill(pid: u32) -> Result<(), String> {
    use std::{
        io,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    };
    use windows_sys::Win32::{
        Foundation::{ERROR_ACCESS_DENIED, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0},
        System::Threading::{
            OpenProcess, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, TerminateProcess,
            WaitForSingleObject,
        },
    };

    let process_error = |err: io::Error| match err.raw_os_error().map(|code| code as u32) {
        Some(ERROR_INVALID_PARAMETER) => "No such process".to_owned(),
        Some(ERROR_ACCESS_DENIED) => "Access denied — needs an elevated guiHTOP".to_owned(),
        _ => err.to_string(),
    };

    // OpenProcess returns an owned process handle on success.
    let handle = unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, 0, pid) };
    if handle.is_null() {
        return Err(process_error(io::Error::last_os_error()));
    }
    let process = unsafe { OwnedHandle::from_raw_handle(handle) };
    // The open handle pins the process object across an exit and possible PID reuse.
    if unsafe { WaitForSingleObject(process.as_raw_handle(), 0) } == WAIT_OBJECT_0 {
        return Err("No such process".into());
    }
    if unsafe { TerminateProcess(process.as_raw_handle(), 1) } == 0 {
        let err = io::Error::last_os_error();
        if unsafe { WaitForSingleObject(process.as_raw_handle(), 0) } == WAIT_OBJECT_0 {
            return Err("No such process".into());
        }
        return Err(process_error(err));
    }
    Ok(())
}

#[cfg(windows)]
async fn windows_close(pid: i32) -> Result<(), String> {
    use std::process::Stdio;
    use tokio::{io::AsyncReadExt, process::Command};

    let program = "taskkill.exe";
    let mut command = Command::new(program);
    command
        .args(["/PID", &pid.to_string()])
        .env_remove("GUIHTOP_WEB_AUTH")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let mut child = command.spawn().map_err(|err| err.to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or("Process action output unavailable")?;
    let (status, error) = time::timeout(ACTION_TIMEOUT, async {
        let mut error = Vec::new();
        stderr.take(4096).read_to_end(&mut error).await?;
        Ok::<_, std::io::Error>((child.wait().await?, error))
    })
    .await
    .map_err(|_| "Process action timed out")?
    .map_err(|err| err.to_string())?;

    if status.success() {
        return Ok(());
    }
    let message = String::from_utf8_lossy(&error);
    let message = windows_error(message.trim());
    Err(if message.is_empty() {
        format!("{program} exited with {status}")
    } else {
        message.to_owned()
    })
}

pub(super) struct Request {
    pid: i32,
    action: ProcessAction,
    reply: oneshot::Sender<Result<(), String>>,
}

pub(super) type Remote = Option<mpsc::Sender<Request>>;

pub(super) async fn run_remote(
    remote: &watch::Receiver<Remote>,
    action: ProcessAction,
    pid: i32,
) -> Result<(), String> {
    let channel = remote.borrow().clone().ok_or("Host is disconnected")?;
    let (reply, result) = oneshot::channel();
    channel
        .try_send(Request { pid, action, reply })
        .map_err(|err| match err {
            mpsc::error::TrySendError::Full(_) => "Another process action is waiting",
            mpsc::error::TrySendError::Closed(_) => "Host is disconnected",
        })?;
    // The collector may be finishing one action before it starts this one.
    time::timeout(ACTION_TIMEOUT * 2 + Duration::from_secs(8), result)
        .await
        .map_err(|_| "No process action reply was received")?
        .map_err(|_| "The collector disconnected before it could confirm the result")?
}

pub(super) async fn remote_tick(
    input: &mut (impl AsyncWrite + Unpin),
    output: &mut (impl Stream<Item = Result<String, LinesCodecError>> + Unpin),
    nonce: &str,
    requests: &mut mpsc::Receiver<Request>,
    still_present: impl FnOnce(i32) -> bool,
) -> Result<(), String> {
    let next_sample = time::Instant::now() + Duration::from_secs(1);
    let request = tokio::select! {
        action = requests.recv() => action.filter(|request| !request.reply.is_closed()),
        _ = time::sleep_until(next_sample) => None,
    };
    let request = match request {
        Some(request) if !still_present(request.pid) => {
            let _ = request
                .reply
                .send(Err("No such process in the current sample".into()));
            None
        }
        request => request,
    };
    if let Some(request) = request {
        write_request(input, &request.action.remote_request(request.pid)).await?;
        let marker = format!("@@{nonce} ACTION ");
        let line = time::timeout(ACTION_TIMEOUT + Duration::from_secs(2), output.next())
            .await
            .map_err(|_| "SSH process action timed out")?
            .ok_or("SSH collector closed during a process action")?
            .map_err(|err| err.to_string())?;
        let (status, message) = line
            .strip_prefix(&marker)
            .and_then(|response| response.split_once(' '))
            .ok_or("Invalid SSH process action reply")?;
        let status: u8 = status
            .parse()
            .map_err(|_| "Invalid SSH process action status")?;
        let result = match status {
            0 => Ok(()),
            124 => Err("Process action timed out".into()),
            _ if message.is_empty() => Err(format!("Process action exited with status {status}")),
            _ => Err(message.to_owned()),
        };
        let _ = request.reply.send(result);
    }
    time::sleep_until(next_sample).await;
    write_request(input, "sample\n").await
}

async fn write_request(input: &mut (impl AsyncWrite + Unpin), message: &str) -> Result<(), String> {
    time::timeout(Duration::from_secs(2), input.write_all(message.as_bytes()))
        .await
        .map_err(|_| "Sending a request to the SSH collector timed out")?
        .map_err(|err| err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(any(windows, target_os = "linux"))]
    use std::process::Stdio;
    use tokio::process::Command;

    #[test]
    fn action_validation_and_windows_errors_match_electron() {
        for pid in [i32::MIN, -1, 0, 4_194_305] {
            assert!(ProcessAction::Terminate.validate(pid).is_err());
        }
        for nice in [-21, 20] {
            assert!(ProcessAction::Renice(nice).validate(1).is_err());
        }
        assert!(ProcessAction::Renice(-20).validate(1).is_ok());
        assert!(ProcessAction::Renice(19).validate(4_194_304).is_ok());
        assert_eq!(
            windows_error("ERROR: Access is denied."),
            "Access denied — needs an elevated guiHTOP"
        );
        assert_eq!(
            windows_error("ERROR: The process was not found."),
            "No such process"
        );
        assert_eq!(
            windows_error("It can only be terminated forcefully."),
            "Windows cannot close this process gracefully — use SIGKILL"
        );
    }

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[tokio::test]
    async fn unix_local_actions_send_both_signals_and_set_linux_priority() {
        use std::os::unix::process::ExitStatusExt;

        for (action, signal) in [
            (ProcessAction::Terminate, 15),
            (ProcessAction::ForceKill, 9),
        ] {
            let mut child = Command::new("sleep")
                .arg("30")
                .kill_on_drop(true)
                .spawn()
                .unwrap();
            let pid = i32::try_from(child.id().unwrap()).unwrap();
            #[cfg(target_os = "linux")]
            {
                let read_nice = || async {
                    let output = Command::new("ps")
                        .args(["-o", "ni=", "-p", &pid.to_string()])
                        .output()
                        .await
                        .unwrap();
                    String::from_utf8_lossy(&output.stdout)
                        .trim()
                        .parse::<i32>()
                        .unwrap()
                };
                let target = (read_nice().await + 5).min(19);
                run_local(ProcessAction::Renice(target), pid).await.unwrap();
                assert_eq!(read_nice().await, target);
            }
            run_local(action, pid).await.unwrap();
            assert_eq!(
                time::timeout(Duration::from_secs(3), child.wait())
                    .await
                    .unwrap()
                    .unwrap()
                    .signal(),
                Some(signal)
            );
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn windows_force_kills_a_disposable_process() {
        let mut child = Command::new("ping.exe")
            .args(["-n", "30", "127.0.0.1"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let pid = i32::try_from(child.id().unwrap()).unwrap();
        run_local(ProcessAction::ForceKill, pid).await.unwrap();
        assert!(
            !time::timeout(Duration::from_secs(3), child.wait())
                .await
                .unwrap()
                .unwrap()
                .success()
        );
        assert_eq!(
            run_local(ProcessAction::ForceKill, pid).await.unwrap_err(),
            "No such process"
        );
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn remote_actions_and_samples_share_one_collector_session() {
        use crate::{FrameMarkers, SAMPLE, read_frame};
        use std::os::unix::process::ExitStatusExt;
        use tokio_util::codec::{FramedRead, LinesCodec};

        let mut child = Command::new("sleep")
            .arg("30")
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let pid = i32::try_from(child.id().unwrap()).unwrap();
        let nonce = format!("test{pid}");
        let mut worker = Command::new("sh")
            .args(["-c", SAMPLE, "guihtop", &nonce, &nonce])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut input = worker.stdin.take().unwrap();
        let mut lines = FramedRead::new(worker.stdout.take().unwrap(), LinesCodec::new());
        let markers = FrameMarkers {
            begin: format!("@@{nonce} B"),
            end: format!("@@{nonce} Z"),
            busy: format!("@@{nonce} BUSY"),
        };
        let (sender, mut requests) = mpsc::channel(1);
        let remote = watch::channel(Some(sender)).1;

        let result = time::timeout(Duration::from_secs(8), async {
            let first = read_frame(&mut lines, &markers).await.unwrap();
            let (result, tick) = tokio::join!(
                run_remote(&remote, ProcessAction::ForceKill, pid),
                remote_tick(&mut input, &mut lines, &nonce, &mut requests, |_| false),
            );
            assert_eq!(result.unwrap_err(), "No such process in the current sample");
            tick.unwrap();
            assert!(child.try_wait().unwrap().is_none());
            let next = read_frame(&mut lines, &markers).await.unwrap();
            assert_ne!(next, first);

            let (result, tick) = tokio::join!(
                run_remote(&remote, ProcessAction::Terminate, pid),
                remote_tick(&mut input, &mut lines, &nonce, &mut requests, |_| true),
            );
            result.unwrap();
            tick.unwrap();
            assert_eq!(child.wait().await.unwrap().signal(), Some(15));

            read_frame(&mut lines, &markers).await.unwrap();
            let (result, tick) = tokio::join!(
                run_remote(&remote, ProcessAction::ForceKill, pid),
                remote_tick(&mut input, &mut lines, &nonce, &mut requests, |_| true),
            );
            assert!(
                result
                    .unwrap_err()
                    .to_lowercase()
                    .contains("no such process")
            );
            tick.unwrap();
            assert!(
                read_frame(&mut lines, &markers)
                    .await
                    .unwrap()
                    .contains("===UPTIME===")
            );
        })
        .await;
        let _ = std::fs::remove_file(format!(
            "/tmp/guihtop-{nonce}-{}.lock",
            String::from_utf8_lossy(
                &std::process::Command::new("id")
                    .arg("-u")
                    .output()
                    .unwrap()
                    .stdout
            )
            .trim()
        ));
        result.unwrap();
    }
}
