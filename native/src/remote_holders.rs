use crate::{
    metrics::{GpuHolders, parse_gpu_holders},
    ssh_transport::{self, Session},
};
use std::{sync::Arc, time::Duration};
use tokio_util::task::AbortOnDropHandle;

const REFRESH_TICKS: usize = 5;
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const OUTPUT_LIMIT: usize = 128 * 1024;

pub(super) struct RemoteHolders {
    session: Arc<Session>,
    command: Arc<str>,
    tick: usize,
    pending: Option<AbortOnDropHandle<Result<GpuHolders, String>>>,
    cache: GpuHolders,
}

impl RemoteHolders {
    pub(super) fn new(session: Session, lock_id: &str) -> Self {
        // Keep a driver-stalled holder probe from accumulating across reconnects.
        // This lock is independent of the core sampler lock.
        let command = format!(
            r#"export LC_ALL=C
if command -v flock >/dev/null 2>&1; then
    exec 9>>"/tmp/guihtop-{lock_id}-$(id -u).holders.lock"
    flock -n 9 || exit 75
fi
exec timeout -k 1 4 nvidia-smi --query-compute-apps=gpu_uuid,pid,used_memory,process_name --format=csv,noheader,nounits 2>/dev/null"#,
        );
        Self {
            session: Arc::new(session),
            command: command.into(),
            tick: 0,
            pending: None,
            cache: GpuHolders::new(),
        }
    }

    pub(super) async fn cache(&mut self) -> &GpuHolders {
        if let Some(task) = self.pending.take_if(|task| task.is_finished())
            && let Ok(Ok(holders)) = task.await
        {
            self.cache = holders;
        }
        &self.cache
    }

    pub(super) fn refresh(&mut self) {
        let due = self.tick == 0;
        self.tick = (self.tick + 1) % REFRESH_TICKS;
        if !due || self.pending.is_some() {
            return;
        }
        let session = Arc::clone(&self.session);
        let command = Arc::clone(&self.command);
        self.pending = Some(AbortOnDropHandle::new(tokio::spawn(async move {
            let output = ssh_transport::command_output(
                &session,
                &command,
                PROBE_TIMEOUT,
                OUTPUT_LIMIT,
                "SSH GPU holder query",
            )
            .await?;
            Ok(parse_gpu_holders(&String::from_utf8_lossy(&output)))
        })));
    }
}
