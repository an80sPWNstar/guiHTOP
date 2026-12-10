use super::metrics::{MIB, gpu_holder, gpu_holder_rank, gpu_reading};
use nvml_wrapper::{
    Device, Nvml, enum_wrappers::device::TemperatureSensor, enums::device::UsedGpuMemory,
    error::NvmlError,
};
use serde_json::Value;
use std::{
    sync::mpsc::{SyncSender, sync_channel},
    thread,
    time::Duration,
};
use tokio::{sync::oneshot, time};

pub(super) struct Collector(SyncSender<oneshot::Sender<Vec<Value>>>);

impl Collector {
    pub(super) fn start() -> Option<Self> {
        let (requests, next) = sync_channel::<oneshot::Sender<Vec<Value>>>(1);
        // A stuck driver must not block the host sampler or Tokio runtime shutdown.
        thread::Builder::new()
            .name("guihtop-nvml".into())
            .spawn(move || {
                let mut nvml = None;
                while let Ok(reply) = next.recv() {
                    if reply.is_closed() {
                        continue;
                    }
                    nvml = nvml.or_else(|| Nvml::init().ok());
                    let readings = nvml.as_ref().map_or_else(Vec::new, devices);
                    let _ = reply.send(readings);
                }
            })
            .ok()?;
        Some(Self(requests))
    }

    pub(super) async fn sample(&self) -> Vec<Value> {
        let (reply, result) = oneshot::channel();
        if self.0.try_send(reply).is_err() {
            return Vec::new();
        }
        time::timeout(Duration::from_millis(500), result)
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default()
    }
}

fn devices(nvml: &Nvml) -> Vec<Value> {
    (0..nvml.device_count().unwrap_or_default())
        .filter_map(|index| {
            let device = nvml.device_by_index(index).ok()?;
            let name = device.name().unwrap_or_else(|_| "[N/A]".into());
            let util = device
                .utilization_rates()
                .ok()
                .map(|rates| rates.gpu.into());
            let (used, total) = memory(nvml, &device).unzip();
            let temp = device
                .temperature(TemperatureSensor::Gpu)
                .ok()
                .map(f64::from);
            let power_draw = device.power_usage().ok().map(|mw| f64::from(mw) / 1000.0);
            let power_limit = device
                .enforced_power_limit()
                .ok()
                .map(|mw| f64::from(mw) / 1000.0);
            let mut gpu = gpu_reading(
                index as usize,
                name.trim(),
                util,
                used,
                total,
                temp,
                power_draw,
                power_limit,
            );
            let processes = device
                .running_compute_processes()
                .or_else(|err| match err {
                    NvmlError::FailedToLoadSymbol(_) | NvmlError::FunctionNotFound => {
                        device.running_compute_processes_v2()
                    }
                    _ => Err(err),
                })
                .unwrap_or_default();
            let largest = processes
                .into_iter()
                .filter(|process| process.pid != 0)
                .map(|process| {
                    let memory = match process.used_gpu_memory {
                        UsedGpuMemory::Used(bytes) => Some(rounded_mib(bytes)),
                        UsedGpuMemory::Unavailable => None,
                    };
                    (process.pid, memory)
                })
                .max_by(|&(a, a_memory), &(b, b_memory)| {
                    gpu_holder_rank(a, a_memory)
                        .partial_cmp(&gpu_holder_rank(b, b_memory))
                        .expect("GPU memory is finite")
                });
            gpu["holder"] = largest.map_or(Value::Null, |(pid, memory)| {
                let program = nvml
                    .sys_process_name(pid, 4096)
                    .unwrap_or_else(|_| "[N/A]".into());
                gpu_holder(pid, program.trim(), memory)
            });
            Some(gpu)
        })
        .collect()
}

fn memory(nvml: &Nvml, device: &Device<'_>) -> Option<(f64, f64)> {
    let (used, total) = match device.memory_info() {
        Ok(memory) => (memory.used, memory.total),
        Err(NvmlError::FailedToLoadSymbol(_) | NvmlError::FunctionNotFound) => {
            // The safe wrapper exposes the v2 entry point. Older drivers only have v1.
            let query = nvml.lib().nvmlDeviceGetMemoryInfo.as_ref().ok()?;
            let mut memory = std::mem::MaybeUninit::uninit();
            // The live handle belongs to this library. A successful call initializes the v1 struct.
            if unsafe { query(device.handle(), memory.as_mut_ptr()) } != 0 {
                return None;
            }
            let memory = unsafe { memory.assume_init() };
            (memory.used, memory.total)
        }
        Err(_) => return None,
    };
    Some((rounded_mib(used), rounded_mib(total)))
}

fn rounded_mib(bytes: u64) -> f64 {
    (bytes as f64 / MIB as f64).round()
}
