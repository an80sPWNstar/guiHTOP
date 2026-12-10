// Port of the pure parts of Electron's test/win-firewall.test.js.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};

fn decode(b64: &str) -> String {
    let bytes = STANDARD.decode(b64).unwrap();
    let units: Vec<u16> = bytes
        .chunks(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    String::from_utf16(&units).unwrap()
}

#[test]
fn ps_quote_wraps_and_doubles_every_single_quote_form() {
    assert_eq!(
        ps_quote(r"C:\Program Files\guiHTOP\guihtop.exe").unwrap(),
        r"'C:\Program Files\guiHTOP\guihtop.exe'"
    );
    assert_eq!(ps_quote("it's").unwrap(), "'it''s'");
    for q in ['\u{2018}', '\u{2019}', '\u{201A}', '\u{201B}'] {
        let quoted = ps_quote(&format!("a{q}b")).unwrap();
        assert_eq!(quoted, format!("'a{q}{q}b'"), "U+{:04X}", q as u32);
    }
    assert_eq!(ps_quote("$env:x `n").unwrap(), "'$env:x `n'");
    assert_eq!(ps_quote("").unwrap(), "''");
}

#[test]
fn ps_quote_rejects_line_breaks_and_nul() {
    for bad in ["a\nb", "a\rb", "a\0b"] {
        assert!(ps_quote(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn encode_is_utf16le_base64() {
    assert_eq!(encode("A"), "QQA=");
    assert_eq!(decode(&encode("Write-Output 'é ✓'")), "Write-Output 'é ✓'");
}

#[test]
fn powershell_path_is_absolute_system32() {
    let path = powershell_path();
    assert!(
        path.ends_with(r"\System32\WindowsPowerShell\v1.0\powershell.exe"),
        "{path}"
    );
    assert!(path.len() > "powershell.exe".len() + 10);
}

#[test]
fn check_script_is_read_only_and_quotes_the_path() {
    let script = build_check_script(r"C:\it's\guihtop.exe").unwrap();
    let lines: Vec<_> = script.lines().collect();
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0], r"$p = 'C:\it''s\guihtop.exe'");
    assert!(lines[1].contains("Get-NetFirewallApplicationFilter -Program $p"));
    assert!(
        lines[2].contains("'BLOCK'") && lines[2].contains("'ALLOW'") && lines[2].contains("'NONE'")
    );
    for verb in [
        "New-NetFirewallRule",
        "Disable-NetFirewallRule",
        "Remove-NetFirewallRule",
        "Set-NetFirewallRule",
    ] {
        assert!(
            !script.contains(verb),
            "check must not change anything: {verb}"
        );
    }
    assert!(build_check_script("a\nb").is_err());
}

#[test]
fn allow_script_adds_one_narrow_rule_and_only_disables_prompt_blocks() {
    let script = build_allow_script(r"C:\g\guihtop.exe", 17592).unwrap();
    let lines: Vec<_> = script.lines().collect();
    assert_eq!(lines.len(), 8);
    assert_eq!(lines[0], "$ErrorActionPreference = 'Stop'");
    assert_eq!(lines[2], r"  $p = 'C:\g\guihtop.exe'");
    assert!(
        lines[3].contains("-Name -like '* Query User{*'")
            || lines[3].contains("$_.Name -like '* Query User{*'")
    );
    assert!(lines[3].ends_with("| Disable-NetFirewallRule"));
    assert!(
        !script.contains("Remove-NetFirewallRule -Name '* Query"),
        "prompt rules are disabled, never deleted"
    );
    assert_eq!(
        lines[4],
        "  Remove-NetFirewallRule -Name 'guiHTOP-web-view' -ErrorAction SilentlyContinue"
    );
    assert!(lines[5].contains("-Name 'guiHTOP-web-view'"));
    assert!(lines[5].contains("-Profile Private,Domain"));
    assert!(!lines[5].contains("Public"));
    assert!(lines[5].contains("-Protocol TCP -LocalPort 17592"));
    assert!(lines[5].contains("-Direction Inbound -Program $p -Action Allow"));
    assert_eq!(lines[7], "} catch { exit 1 }");
}

#[test]
fn allow_script_validates_port_and_path() {
    assert!(build_allow_script(r"C:\g.exe", 0).is_err());
    assert!(build_allow_script("bad\r\npath", 80).is_err());
    assert!(
        build_allow_script(r"C:\g.exe", 65535)
            .unwrap()
            .contains("-LocalPort 65535")
    );
}

#[test]
fn elevate_script_runs_the_inner_script_encoded_and_reports_one_word() {
    let inner = "exit 0";
    let script = build_elevate_script(inner);
    let lines: Vec<_> = script.lines().collect();
    assert_eq!(lines.len(), 4);
    assert!(lines[1].contains("Start-Process (Join-Path $PSHOME 'powershell.exe') -Verb RunAs"));
    let encoded = lines[1]
        .rsplit("'-EncodedCommand','")
        .next()
        .unwrap()
        .trim_end_matches('\'');
    assert_eq!(decode(encoded), inner);
    assert!(lines[2].contains("'OK'") && lines[2].contains("'FAIL'"));
    assert_eq!(lines[3], "} catch { 'DECLINED' }");
}

#[test]
fn parse_check_reads_the_last_line() {
    assert_eq!(parse_check("BLOCK\r\n"), FirewallState::Blocked);
    assert_eq!(parse_check("warning: noise\nALLOW"), FirewallState::Allowed);
    assert_eq!(parse_check("NONE\n\n  \n"), FirewallState::None);
    assert_eq!(parse_check(""), FirewallState::Unknown);
    assert_eq!(parse_check("ALLOW\nsomething else"), FirewallState::Unknown);
    assert_eq!(last_line("  a \r\n b \r\n\r\n"), "b");
    assert_eq!(last_line(""), "");
}

#[test]
fn state_names() {
    assert_eq!(FirewallState::Blocked.as_str(), "blocked");
    assert_eq!(FirewallState::Allowed.as_str(), "allowed");
    assert_eq!(FirewallState::None.as_str(), "none");
    assert_eq!(FirewallState::Unknown.as_str(), "unknown");
}

#[tokio::test]
async fn invalid_requests_never_reach_powershell() {
    let outcome = allow(r"C:\g.exe", 0).await;
    assert!(!outcome.ok);
    assert_eq!(outcome.state, FirewallState::Unknown);
    if cfg!(windows) {
        assert_eq!(outcome.error.as_deref(), Some("Invalid port."));
        let bad_path = allow("bad\npath", 80).await;
        assert_eq!(bad_path.error.as_deref(), Some("Invalid program path."));
    } else {
        assert_eq!(outcome.error.as_deref(), Some("Only available on Windows."));
    }
}

#[cfg(windows)]
#[tokio::test]
async fn check_runs_without_elevation_for_an_unknown_program() {
    // A path with no rules: the read-only check must come back NONE (or Unknown when the
    // NetSecurity module is unavailable), never Blocked or Allowed.
    let state = check(r"C:\definitely\not\a\real\guihtop-test.exe").await;
    assert!(
        matches!(state, FirewallState::None | FirewallState::Unknown),
        "{state:?}"
    );
}
