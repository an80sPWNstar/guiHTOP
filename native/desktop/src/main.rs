use clap::Parser;
use cxx_qt::Threading;
use cxx_qt_lib::{QGuiApplication, QQmlApplicationEngine, QString, QUrl};
use guihtop::{
    Monitor, MonitorOptions, ProcessAction,
    web::{WebOptions, WebServer},
    win_firewall,
};
use std::{
    future::Future,
    pin::Pin,
    process::ExitCode,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
};
use tokio::runtime::{Handle, Runtime};

#[cxx_qt::bridge]
mod qobject {
    unsafe extern "C++" {
        include!("cxx-qt-lib/qstring.h");
        type QString = cxx_qt_lib::QString;

        include!("desktop-application.h");
        fn set_application_icon();
        fn apply_desktop_style();
        fn use_dark_window_frames();
        fn skin_preference() -> QString;
        fn save_skin_preference(skin: &QString);
    }

    unsafe extern "RustQt" {
        #[qobject]
        #[qml_element]
        type Dashboard = super::DashboardRust;

        #[qinvokable]
        fn snapshot(self: &Dashboard) -> QString;
        #[qinvokable]
        #[cxx_name = "webAddresses"]
        fn web_addresses(self: &Dashboard) -> QString;
        #[qinvokable]
        #[cxx_name = "initialWebError"]
        fn initial_web_error(self: &Dashboard) -> QString;
        #[qinvokable]
        #[cxx_name = "savedHostsError"]
        fn saved_hosts_error(self: &Dashboard) -> QString;
        #[qinvokable]
        #[cxx_name = "skinPreference"]
        fn skin_preference(self: &Dashboard) -> QString;
        #[qinvokable]
        #[cxx_name = "saveSkinPreference"]
        fn save_skin_preference(self: &Dashboard, skin: &QString);
        #[qinvokable]
        #[cxx_name = "setWebEnabled"]
        fn set_web_enabled(self: &Dashboard, enabled: bool) -> QString;
        #[qinvokable]
        #[cxx_name = "runProcessAction"]
        fn run_process_action(
            self: Pin<&mut Dashboard>,
            request: i32,
            host: &QString,
            pid: i32,
            operation: &QString,
            nice_value: i32,
        );
        #[qinvokable]
        #[cxx_name = "addHost"]
        fn add_host(
            self: Pin<&mut Dashboard>,
            host: &QString,
            username: &QString,
            port: &QString,
            label: &QString,
            accepted: &QString,
            password: &QString,
        );
        #[qinvokable]
        #[cxx_name = "removeHost"]
        fn remove_host(self: Pin<&mut Dashboard>, label: &QString);
        #[qinvokable]
        #[cxx_name = "reconnectHost"]
        fn reconnect_host(self: Pin<&mut Dashboard>, label: &QString);
        #[qinvokable]
        #[cxx_name = "updateHostPassword"]
        fn update_host_password(self: Pin<&mut Dashboard>, label: &QString, password: &QString);
        #[qinvokable]
        #[cxx_name = "checkFirewall"]
        fn check_firewall(self: Pin<&mut Dashboard>);
        #[qinvokable]
        #[cxx_name = "allowFirewall"]
        fn allow_firewall(self: Pin<&mut Dashboard>);
        #[qsignal]
        #[cxx_name = "firewallChecked"]
        fn firewall_checked(self: Pin<&mut Dashboard>, state: QString, error: QString);
        #[qsignal]
        #[cxx_name = "hostChangeFinished"]
        fn host_change_finished(self: Pin<&mut Dashboard>, error: QString, fingerprint: QString);
        #[qsignal]
        #[cxx_name = "processActionFinished"]
        fn process_action_finished(self: Pin<&mut Dashboard>, request: i32, error: QString);
    }

    impl cxx_qt::Threading for Dashboard {}
}

#[derive(Default)]
pub struct DashboardRust;

struct Desktop {
    monitor: Monitor,
    web: Mutex<WebServer>,
    initial_web_error: String,
    runtime: Handle,
}

static DESKTOP: OnceLock<Desktop> = OnceLock::new();

impl qobject::Dashboard {
    fn run_process_action(
        self: Pin<&mut Self>,
        request: i32,
        host: &QString,
        pid: i32,
        operation: &QString,
        nice_value: i32,
    ) {
        let action = match operation.to_string().as_str() {
            "SIGTERM" => ProcessAction::Terminate,
            "SIGKILL" => ProcessAction::ForceKill,
            "renice" => ProcessAction::Renice(nice_value),
            _ => {
                self.process_action_finished(request, QString::from("Invalid process action"));
                return;
            }
        };
        let desktop = DESKTOP.get().expect("desktop initialized");
        let host = host.to_string();
        let qt_thread = self.qt_thread();
        desktop.runtime.spawn(async move {
            let error = desktop
                .monitor
                .process_action(&host, pid, action)
                .await
                .err();
            let _ = qt_thread.queue(move |dashboard| {
                dashboard
                    .process_action_finished(request, QString::from(error.unwrap_or_default()));
            });
        });
    }

    fn add_host(
        self: Pin<&mut Self>,
        host: &QString,
        username: &QString,
        port: &QString,
        label: &QString,
        accepted: &QString,
        password: &QString,
    ) {
        let (host, username, port, label, accepted, password) = (
            host.to_string(),
            username.to_string(),
            port.to_string(),
            label.to_string(),
            accepted.to_string(),
            password.to_string(),
        );
        self.request_host_change(move |monitor| async move {
            monitor
                .add_host(&host, &username, &port, &label, &accepted, password)
                .await
        });
    }

    fn remove_host(self: Pin<&mut Self>, label: &QString) {
        let label = label.to_string();
        self.request_host_change(move |monitor| async move {
            monitor.remove_host(&label).await.map(|()| None)
        });
    }

    fn reconnect_host(self: Pin<&mut Self>, label: &QString) {
        let label = label.to_string();
        self.request_host_change(move |monitor| async move {
            monitor.reconnect_host(&label).map(|()| None)
        });
    }

    fn update_host_password(self: Pin<&mut Self>, label: &QString, password: &QString) {
        let (label, password) = (label.to_string(), password.to_string());
        self.request_host_change(move |monitor| async move {
            monitor
                .update_host_password(&label, password)
                .await
                .map(|()| None)
        });
    }

    fn check_firewall(self: Pin<&mut Self>) {
        self.firewall_request(false);
    }

    fn allow_firewall(self: Pin<&mut Self>) {
        self.firewall_request(true);
    }

    /// Checks, or with `allow` changes, the Windows Firewall rules for this exe and the web
    /// port, then emits firewallChecked. The state is "unknown" while the web view is off or
    /// bound to loopback, since no other device could reach it anyway.
    fn firewall_request(self: Pin<&mut Self>, allow: bool) {
        let desktop = DESKTOP.get().expect("desktop initialized");
        let address = desktop.web.lock().expect("web lock").address();
        let target = address
            .filter(|address| !address.ip().is_loopback())
            .zip(std::env::current_exe().ok());
        let qt_thread = self.qt_thread();
        desktop.runtime.spawn(async move {
            let (state, error) = match target {
                None => (win_firewall::FirewallState::Unknown, None),
                Some((address, exe)) => {
                    let exe = exe.to_string_lossy();
                    if allow {
                        let outcome = win_firewall::allow(&exe, address.port()).await;
                        (outcome.state, outcome.error)
                    } else {
                        (win_firewall::check(&exe).await, None)
                    }
                }
            };
            let _ = qt_thread.queue(move |dashboard| {
                dashboard.firewall_checked(
                    QString::from(state.as_str()),
                    QString::from(error.unwrap_or_default()),
                );
            });
        });
    }

    fn request_host_change<F>(self: Pin<&mut Self>, change: impl FnOnce(Monitor) -> F)
    where
        F: Future<Output = Result<Option<String>, String>> + Send + 'static,
    {
        let desktop = DESKTOP.get().expect("desktop initialized");
        let change = change(desktop.monitor.clone());
        let qt_thread = self.qt_thread();
        desktop.runtime.spawn(async move {
            let (error, fingerprint) = match change.await {
                Ok(fingerprint) => (String::new(), fingerprint.unwrap_or_default()),
                Err(error) => (error, String::new()),
            };
            let _ = qt_thread.queue(move |dashboard| {
                dashboard.host_change_finished(QString::from(error), QString::from(fingerprint));
            });
        });
    }

    fn skin_preference(&self) -> QString {
        qobject::skin_preference()
    }

    fn save_skin_preference(&self, skin: &QString) {
        qobject::save_skin_preference(skin);
    }

    fn snapshot(&self) -> QString {
        QString::from(
            DESKTOP
                .get()
                .expect("desktop initialized")
                .monitor
                .desktop_snapshot(),
        )
    }

    fn web_addresses(&self) -> QString {
        let web = DESKTOP
            .get()
            .expect("desktop initialized")
            .web
            .lock()
            .expect("web lock");
        QString::from(
            web.browser_addresses()
                .into_iter()
                .map(|address| format!("http://{address}"))
                .collect::<Vec<_>>()
                .join("\n"),
        )
    }

    fn initial_web_error(&self) -> QString {
        QString::from(
            DESKTOP
                .get()
                .expect("desktop initialized")
                .initial_web_error
                .as_str(),
        )
    }

    fn saved_hosts_error(&self) -> QString {
        let desktop = DESKTOP.get().expect("desktop initialized");
        QString::from(desktop.monitor.saved_hosts_error().unwrap_or_default())
    }

    fn set_web_enabled(&self, enabled: bool) -> QString {
        let desktop = DESKTOP.get().expect("desktop initialized");
        let mut web = desktop.web.lock().expect("web lock");
        if enabled {
            if let Err(error) = desktop.runtime.block_on(web.start()) {
                return QString::from(error.to_string());
            }
        } else {
            desktop.runtime.block_on(web.stop());
        }
        QString::default()
    }
}

#[derive(Parser)]
#[command(about = "guiHTOP native Qt desktop")]
struct Options {
    #[command(flatten)]
    monitor: MonitorOptions,
    #[command(flatten)]
    web_options: WebOptions,
    /// Start the browser dashboard when the desktop opens.
    #[arg(long)]
    web: bool,
}

fn main() -> Result<ExitCode, Box<dyn std::error::Error>> {
    let options = Options::parse();
    let runtime = Runtime::new()?;
    let monitor = {
        let _runtime = runtime.enter();
        Monitor::start_desktop(options.monitor)?
    };
    let mut web = WebServer::new(monitor.clone(), options.web_options)?;
    let initial_web_error = if options.web {
        match runtime.block_on(web.start()) {
            Ok(address) => {
                println!("guiHTOP web dashboard listening on http://{address}");
                String::new()
            }
            Err(error) => error.to_string(),
        }
    } else {
        String::new()
    };
    let _ = DESKTOP.set(Desktop {
        monitor,
        web: Mutex::new(web),
        initial_web_error,
        runtime: runtime.handle().clone(),
    });

    let mut app = QGuiApplication::new();
    qobject::set_application_icon();
    qobject::apply_desktop_style();
    let mut engine = QQmlApplicationEngine::new();
    let mut engine = engine.as_mut().ok_or("Unable to create QML engine")?;
    let loaded = Arc::new(AtomicBool::new(false));
    let loaded_for_signal = loaded.clone();
    // Loading a local resource is synchronous. Qt passes a null object on failure.
    let _connection = engine.as_mut().on_object_created(move |_, object, _| {
        loaded_for_signal.store(!object.is_null(), Ordering::Relaxed);
    });
    engine
        .as_mut()
        .load(&QUrl::from("qrc:/qt/qml/GuiHTop/qml/Main.qml"));
    if !loaded.load(Ordering::Relaxed) {
        return Err("Unable to load the guiHTOP QML window".into());
    }
    qobject::use_dark_window_frames();

    let exit = app
        .as_mut()
        .ok_or("Unable to create Qt application")?
        .exec();
    let desktop = DESKTOP.get().expect("desktop initialized");
    runtime.block_on(desktop.web.lock().expect("web lock").stop());
    Ok(ExitCode::from(u8::try_from(exit).unwrap_or(1)))
}
