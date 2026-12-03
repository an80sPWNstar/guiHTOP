// Win32_PerfRawData samples use 100 ns ticks. Keep counters as integers until
// after subtraction so long-running hosts retain precision.
use serde_json::{Value, json};
use std::{collections::HashMap, net::Ipv4Addr};

const TICKS_PER_SECOND: f64 = 10_000_000.0;

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn text<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap_or_default()
}

fn counter(row: &Value, key: &str) -> u64 {
    row[key]
        .as_u64()
        .or_else(|| row[key].as_str()?.parse().ok())
        .unwrap_or_default()
}

fn delta(current: &Value, previous: &Value, key: &str) -> u64 {
    counter(current, key).saturating_sub(counter(previous, key))
}

fn seconds(current: &Value, previous: &Value) -> f64 {
    delta(current, previous, "Timestamp_Sys100NS") as f64 / TICKS_PER_SECOND
}

fn rate(current: &Value, previous: Option<&Value>, key: &str, elapsed: f64) -> f64 {
    previous
        .filter(|_| elapsed > 0.0)
        .map_or(0.0, |before| delta(current, before, key) as f64 / elapsed)
}

fn by_name(values: &Value) -> HashMap<&str, &Value> {
    rows(values).map(|row| (text(row, "Name"), row)).collect()
}

fn tenth(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

fn percent(part: u64, total: u64) -> f64 {
    if total == 0 {
        0.0
    } else {
        (part as f64 / total as f64 * 1000.0).round() / 10.0
    }
}

fn cpu_usage(current: &Value, previous: &Value) -> (f64, Vec<f64>) {
    let before = by_name(previous);
    let mut usage = 0.0;
    let mut cores = Vec::new();
    for row in rows(current) {
        let name = text(row, "Name");
        let Some(previous) = before.get(name) else {
            continue;
        };
        let elapsed = seconds(row, previous);
        if elapsed <= 0.0 {
            continue;
        }
        // The processor counter measures idle time. The process counter measures busy time.
        let idle =
            delta(row, previous, "PercentProcessorTime") as f64 / (elapsed * TICKS_PER_SECOND);
        let busy = tenth((100.0 - idle * 100.0).clamp(0.0, 100.0));
        if name == "_Total" {
            usage = busy;
        } else if let Ok(index) = name.parse::<u32>() {
            cores.push((index, busy));
        }
    }
    cores.sort_by_key(|&(index, _)| index);
    (usage, cores.into_iter().map(|(_, busy)| busy).collect())
}

fn network(current: &Value, previous: &Value, elapsed: f64) -> Vec<Value> {
    let before = by_name(previous);
    rows(current)
        .map(|row| {
            let name = text(row, "Name");
            let previous = before.get(name).copied();
            json!({
                "name": name,
                "rxBytes": counter(row, "BytesReceivedPersec"),
                "txBytes": counter(row, "BytesSentPersec"),
                "rxPkts": counter(row, "PacketsReceivedPersec"),
                "txPkts": counter(row, "PacketsSentPersec"),
                "rxBps": rate(row, previous, "BytesReceivedPersec", elapsed),
                "txBps": rate(row, previous, "BytesSentPersec", elapsed),
            })
        })
        .collect()
}

fn drive_letters(instance: &str) -> Vec<String> {
    instance
        .split_whitespace()
        .filter(|piece| matches!(piece.as_bytes(), [letter, b':'] if letter.is_ascii_alphabetic()))
        .map(str::to_ascii_uppercase)
        .collect()
}

fn disks(current: &Value, previous: &Value, volumes: &Value, elapsed: f64) -> Vec<Value> {
    let before = by_name(previous);
    let capacities: HashMap<_, _> = rows(volumes)
        .map(|row| (text(row, "DeviceID").to_ascii_uppercase(), row))
        .collect();
    rows(current)
        .filter(|row| text(row, "Name") != "_Total")
        .map(|row| {
            let instance = text(row, "Name");
            let letters = drive_letters(instance);
            let name = if !letters.is_empty() {
                letters.join(" ")
            } else {
                let raw = instance.trim();
                raw.split_whitespace()
                    .next()
                    .filter(|index| index.bytes().all(|ch| ch.is_ascii_digit()))
                    .map_or_else(|| raw.to_owned(), |index| format!("disk {index}"))
            };
            let mut total = 0u64;
            let mut used = 0u64;
            let mut mounted = Vec::new();
            for letter in &letters {
                if let Some(volume) = capacities.get(letter) {
                    let size = counter(volume, "Size");
                    total = total.saturating_add(size);
                    used = used.saturating_add(size.saturating_sub(counter(volume, "FreeSpace")));
                    mounted.push(letter.as_str());
                }
            }
            let has_capacity = !mounted.is_empty();
            let previous = before.get(instance).copied();
            json!({
                "name": name,
                "readOps": counter(row, "DiskReadsPersec"), "readSectors": 0,
                "writeOps": counter(row, "DiskWritesPersec"), "writeSectors": 0, "ioTicks": 0,
                "readBps": rate(row, previous, "DiskReadBytesPersec", elapsed),
                "writeBps": rate(row, previous, "DiskWriteBytesPersec", elapsed),
                "mount": has_capacity.then(|| mounted.join(" ")),
                "capTotal": has_capacity.then_some(total),
                "capUsed": has_capacity.then_some(used),
                "capPercent": has_capacity.then(|| percent(used, total)),
            })
        })
        .collect()
}

fn processes(current: &Value, previous: &Value, memory_bytes: u64) -> (Vec<Value>, usize) {
    let before: HashMap<_, _> = rows(previous)
        .map(|row| (counter(row, "IDProcess"), row))
        .collect();
    let mut list = Vec::new();
    let mut running = 0;
    for row in rows(current) {
        let pid = counter(row, "IDProcess");
        if pid == 0 {
            continue; // Idle and _Total are pseudo-processes.
        }
        let mut cpu = 0.0;
        if let Some(previous) = before.get(&pid).copied() {
            let elapsed = seconds(row, previous);
            if elapsed > 0.0 {
                let used = delta(row, previous, "PercentProcessorTime") as f64 / TICKS_PER_SECOND;
                cpu = (used / elapsed * 1000.0).round() / 10.0;
            }
        }
        let raw_name = text(row, "Name");
        let name = raw_name
            .rsplit_once('#')
            .filter(|(_, suffix)| {
                !suffix.is_empty() && suffix.bytes().all(|ch| ch.is_ascii_digit())
            })
            .map_or(raw_name, |(base, _)| base);
        let frequency = counter(row, "Frequency_Object");
        let age = if frequency == 0 {
            0.0
        } else {
            (counter(row, "Timestamp_Object").saturating_sub(counter(row, "ElapsedTime")) as f64
                / frequency as f64)
                .round()
        };
        let memory = counter(row, "WorkingSetPrivate");
        let active = cpu > 0.0;
        running += usize::from(active);
        list.push(json!({
            "pid": pid, "ppid": counter(row, "CreatingProcessID"), "user": "—",
            "cpuPercent": cpu, "memPercent": percent(memory, memory_bytes), "memBytes": memory,
            "state": if active { "R" } else { "S" },
            "priority": 0, "nice": 0, "vsz": 0, "rss": memory, "elapsedSecs": age,
            "threads": counter(row, "ThreadCount"), "name": name, "args": "", "command": name,
        }));
    }
    (list, running)
}

pub(super) fn payload(
    label: &str,
    timestamp: u64,
    sample: &Value,
    previous: &Value,
    statics: &Value,
    gpus: Vec<Value>,
) -> Value {
    let (usage, cores) = cpu_usage(&sample["cpu"], &previous["cpu"]);
    let elapsed = seconds(&sample["cpu"][0], &previous["cpu"][0]);
    let os = &sample["os"];
    let total = counter(os, "TotalVisibleMemorySize");
    let free = counter(os, "FreePhysicalMemory");
    let used = total.saturating_sub(free);
    let swap = counter(os, "SizeStoredInPagingFiles");
    let swap_free = counter(os, "FreeSpaceInPagingFiles");
    let swap_used = swap.saturating_sub(swap_free);
    let (processes, running) = processes(
        &sample["processes"],
        &previous["processes"],
        total.saturating_mul(1024),
    );

    let system = &statics["os"];
    let cpu = &statics["cpu"];
    let ip = rows(&statics["ipAddresses"])
        .filter_map(Value::as_str)
        .find(|address| address.parse::<Ipv4Addr>().is_ok())
        .unwrap_or_default();
    let boot = counter(statics, "bootTimeMs");
    let uptime = if boot == 0 {
        0.0
    } else {
        (timestamp.saturating_sub(boot) as f64 / 1000.0).round()
    };
    let logical = counter(cpu, "NumberOfLogicalProcessors");
    let hostname = statics["hostname"]
        .as_str()
        .filter(|value| !value.is_empty())
        .unwrap_or(label);

    json!({
        "host": label, "ok": true, "error": null, "ts": timestamp,
        "hostinfo": {
            "os": system["Caption"].as_str().filter(|value| !value.is_empty()).unwrap_or("Windows").trim(),
            "kernel": text(system, "Version"), "arch": text(system, "OSArchitecture"), "ip": ip,
        },
        "system": {"hostname": hostname, "uptime": uptime, "loadAvg": null},
        "cpu": {
            "model": cpu["Name"].as_str().filter(|value| !value.is_empty()).unwrap_or("CPU").trim(),
            "logicalCores": if logical == 0 { cores.len() as u64 } else { logical },
            "physicalCores": counter(cpu, "NumberOfCores"), "usage": usage, "perCore": cores,
            "freq": counter(cpu, "MaxClockSpeed"), "temp": null,
        },
        "memory": {"total": total, "used": used, "free": free, "buffers": 0, "cached": 0,
            "available": free, "percent": percent(used, total)},
        "swap": {"total": swap, "used": swap_used, "free": swap_free, "percent": percent(swap_used, swap)},
        "disks": disks(&sample["disks"], &previous["disks"], &statics["volumes"], elapsed),
        "network": network(&sample["network"], &previous["network"], elapsed),
        "gpus": gpus, "procStats": {"total": processes.len(), "running": running}, "processes": processes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn normalize_numbers(value: &mut Value) {
        match value {
            Value::Object(object) => object.values_mut().for_each(normalize_numbers),
            Value::Array(list) => list.iter_mut().for_each(normalize_numbers),
            Value::Number(_) => *value = json!(value.as_f64().unwrap()),
            _ => {}
        }
    }

    #[test]
    fn windows_raw_sample_matches_electron_payload() {
        let fixture: Value =
            serde_json::from_str(include_str!("../../test/fixtures/windows-samples.json")).unwrap();
        let label = fixture["label"].as_str().unwrap();
        let timestamp = fixture["timestamp"].as_u64().unwrap();
        let current = &fixture["current"];
        let statics = &fixture["statics"];

        let mut actual = payload(
            label,
            timestamp,
            current,
            &fixture["previous"],
            statics,
            Vec::new(),
        );
        let mut expected = fixture["expected"].clone();
        normalize_numbers(&mut actual);
        normalize_numbers(&mut expected);
        assert_eq!(actual, expected);

        let first = payload(label, timestamp, current, &Value::Null, statics, Vec::new());
        assert_eq!(first["cpu"]["perCore"], json!([]));
        assert_eq!(first["cpu"]["usage"], 0.0);
        assert_eq!(first["network"][0]["rxBps"], 0.0);
        assert_eq!(first["processes"][0]["cpuPercent"], 0.0);
    }
}
