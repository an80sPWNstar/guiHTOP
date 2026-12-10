//! Windows Firewall state for the web view. Port of Electron's `src/web/win-firewall.js`.
//!
//! Once the firewall prompt is dismissed for an exe, Windows keeps an inbound BLOCK rule for it
//! and never prompts again, so other devices on the LAN fail to connect with no message anywhere.
//! This module detects that state and, when the owner approves a UAC prompt, disables those
//! prompt-made block rules and adds one narrow allow rule of our own (TCP, the web port only,
//! Private and Domain profiles; Public is left out on purpose). PowerShell gets every script as
//! -EncodedCommand (UTF-16LE base64), so no shell quoting is involved.
//!
//! The script builders are pure and compile everywhere; `check` and `allow` only do work on
//! Windows and answer "unknown" elsewhere.

use std::time::Duration;

use base64::{Engine, engine::general_purpose::STANDARD};

pub const RULE_NAME: &str = "guiHTOP-web-view";
/// Name pattern of the rules Windows writes when its own prompt is dismissed
/// ("TCP Query User{GUID}<path>"). Only those are switched off.
const QUERY_USER_RULE: &str = "* Query User{*";
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
/// The owner may sit at the UAC prompt for a while before answering it.
const ALLOW_TIMEOUT: Duration = Duration::from_secs(120);

/// What the inbound rules for the exe say.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FirewallState {
    Blocked,
    Allowed,
    None,
    Unknown,
}

impl FirewallState {
    /// "blocked", "allowed", "none", "unknown".
    pub fn as_str(self) -> &'static str {
        match self {
            FirewallState::Blocked => "blocked",
            FirewallState::Allowed => "allowed",
            FirewallState::None => "none",
            FirewallState::Unknown => "unknown",
        }
    }
}

/// Result of `allow`: ok only when a re-check after the change reports Allowed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AllowOutcome {
    pub ok: bool,
    pub state: FirewallState,
    /// A user-facing sentence, None when ok.
    pub error: Option<String>,
}

/// A PowerShell single-quoted literal. Err("rejects NUL, CR and LF") when `s` contains '\0',
/// '\r' or '\n'. Otherwise wrap in ASCII single quotes, doubling every one of the five
/// characters PowerShell treats as a single quote: '\'' U+2018 U+2019 U+201A U+201B (each is
/// written twice, as itself). `$` and backticks are not special inside single quotes.
pub fn ps_quote(s: &str) -> Result<String, String> {
    if s.contains(['\0', '\r', '\n']) {
        return Err("rejects NUL, CR and LF".to_string());
    }
    let mut out = String::with_capacity(s.len() + 2);
    out.push('\'');
    for c in s.chars() {
        match c {
            '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' => {
                out.push(c);
                out.push(c);
            }
            _ => out.push(c),
        }
    }
    out.push('\'');
    Ok(out)
}

/// `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`, taking SystemRoot from the
/// environment, then windir, then "C:\Windows". Never the bare name: one of these runs elevated.
pub fn powershell_path() -> String {
    let root = std::env::var("SystemRoot")
        .or_else(|_| std::env::var("windir"))
        .unwrap_or_else(|_| r"C:\Windows".to_string());
    format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe")
}

/// Base64 (standard alphabet, padded) of the script's UTF-16LE bytes, as -EncodedCommand wants.
pub fn encode(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    STANDARD.encode(bytes)
}

/// Read-only check, runs without elevation. Exactly these three lines joined with "\n":
/// 1. `$p = <ps_quote(exe_path)>`
/// 2. `$rules = @(Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' })`
/// 3. `if ($rules | Where-Object { $_.Action -eq 'Block' }) { 'BLOCK' } elseif ($rules | Where-Object { $_.Action -eq 'Allow' }) { 'ALLOW' } else { 'NONE' }`
///
/// Err from ps_quote propagates.
pub fn build_check_script(exe_path: &str) -> Result<String, String> {
    let p = ps_quote(exe_path)?;
    Ok([
        format!("$p = {p}"),
        "$rules = @(Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' })".to_string(),
        "if ($rules | Where-Object { $_.Action -eq 'Block' }) { 'BLOCK' } elseif ($rules | Where-Object { $_.Action -eq 'Allow' }) { 'ALLOW' } else { 'NONE' }".to_string(),
    ]
    .join("\n"))
}

/// The ELEVATED script. Err("invalid port") when port is 0. Exactly these lines joined with "\n":
/// 1. `$ErrorActionPreference = 'Stop'`
/// 2. `try {`
/// 3. `  $p = <ps_quote(exe_path)>`
/// 4. `  Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' -and $_.Enabled -eq 'True' -and $_.Name -like '<QUERY_USER_RULE>' } | Disable-NetFirewallRule`
/// 5. `  Remove-NetFirewallRule -Name '<RULE_NAME>' -ErrorAction SilentlyContinue`
/// 6. `  New-NetFirewallRule -Name '<RULE_NAME>' -DisplayName 'guiHTOP web view' -Direction Inbound -Program $p -Action Allow -Profile Private,Domain -Protocol TCP -LocalPort <port> | Out-Null`
/// 7. `  exit 0`
/// 8. `} catch { exit 1 }`
///
/// Port is validated before the path is quoted.
pub fn build_allow_script(exe_path: &str, port: u16) -> Result<String, String> {
    if port == 0 {
        return Err("invalid port".to_string());
    }
    let p = ps_quote(exe_path)?;
    Ok([
        "$ErrorActionPreference = 'Stop'".to_string(),
        "try {".to_string(),
        format!("  $p = {p}"),
        format!(
            "  Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object {{ $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' -and $_.Enabled -eq 'True' -and $_.Name -like '{QUERY_USER_RULE}' }} | Disable-NetFirewallRule"
        ),
        format!("  Remove-NetFirewallRule -Name '{RULE_NAME}' -ErrorAction SilentlyContinue"),
        format!(
            "  New-NetFirewallRule -Name '{RULE_NAME}' -DisplayName 'guiHTOP web view' -Direction Inbound -Program $p -Action Allow -Profile Private,Domain -Protocol TCP -LocalPort {port} | Out-Null"
        ),
        "  exit 0".to_string(),
        "} catch { exit 1 }".to_string(),
    ]
    .join("\n"))
}

/// Non-elevated wrapper that raises UAC for `inner` and prints one word. Exactly these lines
/// joined with "\n":
/// 1. `try {`
/// 2. `  $pr = Start-Process (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','<encode(inner)>'`
/// 3. `  if ($pr.ExitCode -eq 0) { 'OK' } else { 'FAIL' }`
/// 4. `} catch { 'DECLINED' }`
pub fn build_elevate_script(inner: &str) -> String {
    let encoded = encode(inner);
    [
        "try {".to_string(),
        format!(
            "  $pr = Start-Process (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','{encoded}'"
        ),
        "  if ($pr.ExitCode -eq 0) { 'OK' } else { 'FAIL' }".to_string(),
        "} catch { 'DECLINED' }".to_string(),
    ]
    .join("\n")
}

/// The last non-empty line of `stdout` after trimming each line (lines split on "\n", a trailing
/// '\r' counts as whitespace); "" when there is none.
pub fn last_line(stdout: &str) -> &str {
    stdout
        .split('\n')
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("")
}

/// last_line: "BLOCK" => Blocked, "ALLOW" => Allowed, "NONE" => None, anything else => Unknown.
pub fn parse_check(stdout: &str) -> FirewallState {
    match last_line(stdout) {
        "BLOCK" => FirewallState::Blocked,
        "ALLOW" => FirewallState::Allowed,
        "NONE" => FirewallState::None,
        _ => FirewallState::Unknown,
    }
}

/// Run `script` with powershell_path() and args ["-NoProfile", "-NonInteractive",
/// "-EncodedCommand", encode(script)], CREATE_NO_WINDOW (0x0800_0000), stdin null, stdout piped,
/// stderr null, kill_on_drop, inside tokio::time::timeout(timeout). Some(stdout lossy) when it
/// ran, did not time out and exited 0; otherwise None. Never panics.
#[cfg(windows)]
async fn run_ps(script: &str, timeout: Duration) -> Option<String> {
    use std::process::Stdio;
    let encoded = encode(script);
    let mut cmd = tokio::process::Command::new(powershell_path());
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        encoded.as_str(),
    ])
    .creation_flags(0x0800_0000)
    .kill_on_drop(true)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    match tokio::time::timeout(timeout, cmd.output()).await {
        Ok(Ok(out)) if out.status.success() => {
            Some(String::from_utf8_lossy(&out.stdout).into_owned())
        }
        _ => None,
    }
}

/// Windows: build_check_script(exe_path) (Err => Unknown), run_ps with CHECK_TIMEOUT
/// (None => Unknown), then parse_check. Other platforms: Unknown.
pub async fn check(exe_path: &str) -> FirewallState {
    #[cfg(windows)]
    {
        let Ok(script) = build_check_script(exe_path) else {
            return FirewallState::Unknown;
        };
        match run_ps(&script, CHECK_TIMEOUT).await {
            Some(out) => parse_check(&out),
            None => FirewallState::Unknown,
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (exe_path, CHECK_TIMEOUT);
        FirewallState::Unknown
    }
}

/// Other platforms: AllowOutcome { ok: false, state: Unknown, error: Some("Only available on
/// Windows.") }. On Windows:
/// - inner = build_allow_script(exe_path, port); Err => { ok: false, state: Unknown, error:
///   "Invalid port." when port == 0, else "Invalid program path." }.
/// - word = last_line of run_ps(build_elevate_script(&inner), ALLOW_TIMEOUT), "" on None.
/// - "DECLINED" => { ok: false, state: Blocked, error: "Permission was not given, or Windows
///   could not show the prompt. Nothing was changed." }
/// - anything but "OK" => { ok: false, state: Blocked, error: "Windows Firewall could not be
///   changed." }
/// - "OK" => after = check(exe_path).await; ok = after == Allowed; error None when ok, else
///   "The rule was added, but another firewall rule still blocks guiHTOP. It was not made by the
///   Windows prompt, so it was left alone."; state = after.
pub async fn allow(exe_path: &str, port: u16) -> AllowOutcome {
    #[cfg(not(windows))]
    {
        let _ = (exe_path, port, ALLOW_TIMEOUT);
        AllowOutcome {
            ok: false,
            state: FirewallState::Unknown,
            error: Some("Only available on Windows.".to_string()),
        }
    }
    #[cfg(windows)]
    {
        let inner = match build_allow_script(exe_path, port) {
            Ok(script) => script,
            Err(_) => {
                let error = if port == 0 {
                    "Invalid port."
                } else {
                    "Invalid program path."
                };
                return AllowOutcome {
                    ok: false,
                    state: FirewallState::Unknown,
                    error: Some(error.to_string()),
                };
            }
        };
        let stdout = run_ps(&build_elevate_script(&inner), ALLOW_TIMEOUT).await;
        match stdout.as_deref().map(last_line).unwrap_or("") {
            "DECLINED" => AllowOutcome {
                ok: false,
                state: FirewallState::Blocked,
                error: Some(
                    "Permission was not given, or Windows could not show the prompt. Nothing was changed."
                        .to_string(),
                ),
            },
            "OK" => {
                let after = check(exe_path).await;
                let ok = after == FirewallState::Allowed;
                AllowOutcome {
                    ok,
                    state: after,
                    error: if ok {
                        None
                    } else {
                        Some(
                            "The rule was added, but another firewall rule still blocks guiHTOP. It was not made by the Windows prompt, so it was left alone."
                                .to_string(),
                        )
                    },
                }
            }
            _ => AllowOutcome {
                ok: false,
                state: FirewallState::Blocked,
                error: Some("Windows Firewall could not be changed.".to_string()),
            },
        }
    }
}

#[cfg(test)]
#[path = "win_firewall_tests.rs"]
mod tests;
