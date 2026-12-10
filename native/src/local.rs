use serde_json::{Value, json};
use std::time::Instant;
use sysinfo::{Disks, Networks, ProcessStatus, ProcessesToUpdate, System};

pub struct Local {
    system: System,
    disks: Disks,
    networks: Networks,
    last: Option<Instant>,
    hostinfo: Value,
    hostname: Option<String>,
    physical_cores: Option<usize>,
}

impl Local {
    pub fn new() -> Result<Self, sysinfo::Error> {
        Ok(Self {
            system: System::new()?,
            disks: Disks::new()?,
            networks: Networks::new()?,
            last: None,
            hostinfo: json!({"os": System::long_os_version().ok(),
                "kernel": System::kernel_version().ok(), "arch": System::cpu_arch()}),
            hostname: System::host_name().ok().filter(|name| !name.is_empty()),
            physical_cores: System::physical_core_count().ok(),
        })
    }

    pub fn sample(&mut self, host: &str, ts: u64) -> Value {
        let system = &mut self.system;
        system.refresh_cpu_all();
        system.refresh_memory();
        system.refresh_processes(ProcessesToUpdate::All, true);
        self.disks.refresh(true);
        self.networks.refresh(true);
        let now = Instant::now();
        let seconds = self
            .last
            .replace(now)
            .map(|previous| now.duration_since(previous).as_secs_f64());
        let rate = |bytes: u64| {
            seconds
                .filter(|elapsed| *elapsed > 0.0)
                .map_or(0.0, |elapsed| bytes as f64 / elapsed)
        };

        let percent =
            |used: u64, total: u64| (used as f64 * 1000.0 / total.max(1) as f64).round() / 10.0;
        let total = system.total_memory();
        let used = system.used_memory();
        let swap = system.total_swap();
        let swap_used = system.used_swap();
        let cpus = system.cpus();
        let frequency = cpus
            .first()
            .map(|cpu| cpu.frequency())
            .filter(|mhz| *mhz > 0);

        let mut processes: Vec<_> = system.processes().values().collect();
        let total_processes = processes.len();
        let running_processes = processes
            .iter()
            .filter(|process| process.status() == ProcessStatus::Run)
            .count();
        processes.sort_unstable_by(|a, b| {
            b.cpu_usage()
                .total_cmp(&a.cpu_usage())
                .then_with(|| a.pid().cmp(&b.pid()))
        });
        let processes: Vec<_> = processes.into_iter().take(300).map(|process| {
            let name = process.name().to_string_lossy();
            json!({"pid": process.pid().as_u32(), "ppid": process.parent().map(|p| p.as_u32()),
                "name": name, "command": name, "args": "", "cpuPercent": process.cpu_usage(),
                "memBytes": process.memory(), "rss": process.memory(), "memPercent": percent(process.memory(), total),
                "vsz": process.virtual_memory(), "state": state_letter(process.status()),
                // Another user's process reports start time 0 without root; its age is unknown.
                "elapsedSecs": (process.start_time() > 0).then(|| process.run_time())})
        }).collect();
        let disks: Vec<_> = self.disks.iter().map(|disk| {
            let total = disk.total_space();
            let used = total.saturating_sub(disk.available_space());
            let io = disk.usage();
            json!({"name": disk.name().to_string_lossy(), "mount": disk.mount_point().to_string_lossy(),
                "capTotal": total, "capUsed": used, "capPercent": percent(used, total),
                "readBps": rate(io.read_bytes), "writeBps": rate(io.written_bytes)})
        }).collect();
        let mut interfaces: Vec<_> = self.networks.iter().collect();
        interfaces.sort_unstable_by_key(|(name, _)| *name);
        let network: Vec<_> = interfaces
            .into_iter()
            .map(|(name, interface)| {
                json!({"name": name, "rxBytes": interface.total_received(), "txBytes": interface.total_transmitted(),
                "rxPkts": interface.total_packets_received(), "txPkts": interface.total_packets_transmitted(),
                "rxBps": rate(interface.received()), "txBps": rate(interface.transmitted())})
            })
            .collect();
        let load = System::load_average()
            .ok()
            .map(|load| [load.one, load.five, load.fifteen]);
        let mut hostinfo = self.hostinfo.clone();
        hostinfo["ip"] = json!(
            self.networks
                .values()
                .flat_map(|interface| interface.ip_networks())
                .map(|network| network.addr)
                .filter(|address| address.is_ipv4()
                    && !address.is_loopback()
                    && !address.is_unspecified())
                .min()
        );

        json!({
            "host": host, "ok": true, "ts": ts, "error": null, "hostinfo": hostinfo,
            "system": {"hostname": self.hostname.as_deref().unwrap_or(host), "uptime": System::uptime().unwrap_or_default(), "loadAvg": load},
            "cpu": {"model": cpus.first().map(|cpu| cpu.brand()).unwrap_or("Unknown CPU"),
                "logicalCores": cpus.len(), "physicalCores": self.physical_cores, "usage": system.global_cpu_usage(),
                "perCore": cpus.iter().map(|cpu| cpu.usage()).collect::<Vec<_>>(), "freq": frequency, "temp": null},
            "memory": {"total": total / 1024, "used": used / 1024,
                "available": system.available_memory() / 1024, "free": system.free_memory() / 1024,
                "percent": percent(used, total)},
            "swap": {"total": swap / 1024, "used": swap_used / 1024, "free": system.free_swap() / 1024,
                "percent": percent(swap_used, swap)},
            "disks": disks, "network": network, "gpus": [], "processes": processes,
            "procStats": {"total": total_processes, "running": running_processes}
        })
    }
}

fn state_letter(status: ProcessStatus) -> &'static str {
    match status {
        ProcessStatus::Run => "R",
        ProcessStatus::Sleep => "S",
        ProcessStatus::Idle => "I",
        ProcessStatus::Stop => "T",
        ProcessStatus::Zombie => "Z",
        _ => "?",
    }
}
