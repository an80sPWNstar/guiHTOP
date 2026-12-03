use crate::Monitor;
use axum::{
    Extension, Router,
    body::{Body, Bytes},
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    middleware::{self, AddExtension, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use clap::Args;
use rust_embed::RustEmbed;
use serde_json::{Value, json};
use socket2::{SockRef, Socket};
use std::{
    convert::Infallible,
    future::{Ready, ready},
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr},
    sync::{Arc, Mutex, Weak},
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{OwnedSemaphorePermit, Semaphore, mpsc},
    task::JoinHandle,
    time::{self, MissedTickBehavior},
};
use tokio_util::sync::CancellationToken;
use tower_layer::Layer;

const MAX_CONNECTIONS: usize = 128;
const MAX_EVENT_STREAMS: usize = 16;
const MAX_PENDING_EVENT_BYTES: usize = 1024 * 1024;
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(20);
const INDEX_PATH: &str = "/renderer/index.html";
const LOCAL_SUFFIXES: &[&str] = &[
    "local",
    "lan",
    "home",
    "internal",
    "localdomain",
    "home.arpa",
];
const HOST_REFUSED: &str = "forbidden: open this page by IP address or by this machine's name\n";

#[derive(Args)]
pub struct WebOptions {
    /// IP and port of the read-only browser dashboard.
    #[arg(long, default_value = "127.0.0.1:17592")]
    listen: SocketAddr,
    /// Additional accepted HTTP Host name, for a reverse proxy or LAN DNS.
    #[arg(long)]
    web_host: Option<String>,
    /// HTTP Basic credentials provided as USER:PASSWORD.
    #[arg(skip)]
    credentials: Option<String>,
}

#[derive(RustEmbed)]
#[folder = "../renderer/"]
struct Renderer;

#[derive(RustEmbed)]
#[folder = "../styles/"]
struct Styles;

#[derive(RustEmbed)]
#[folder = "../assets/"]
struct Assets;

pub struct WebServer {
    monitor: Monitor,
    options: WebOptions,
    running: Option<Running>,
}

struct Running {
    address: SocketAddr,
    stop: CancellationToken,
    handle: axum_server::Handle<SocketAddr>,
    task: JoinHandle<io::Result<()>>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.stop.cancel();
        self.handle.shutdown();
    }
}

#[derive(Clone)]
struct LimitConnections(axum_server::Handle<SocketAddr>);

impl<S> axum_server::accept::Accept<TcpStream, S> for LimitConnections {
    type Stream = TcpStream;
    type Service = AddExtension<S, Arc<Socket>>;
    type Future = Ready<io::Result<(TcpStream, Self::Service)>>;

    fn accept(&self, stream: TcpStream, service: S) -> Self::Future {
        // The server includes this socket in the count before calling the acceptor.
        ready(if self.0.connection_count() > MAX_CONNECTIONS {
            Err(io::Error::other("too many connections"))
        } else {
            // Keep a socket handle so an overflowing stream can be closed even
            // while Hyper is waiting for its peer to read from the socket.
            SockRef::from(&stream).try_clone().map(|socket| {
                let service = Extension(Arc::new(socket)).layer(service);
                (stream, service)
            })
        })
    }
}

#[derive(Default)]
pub(super) struct BrowserEvents(Mutex<Vec<EventClient>>);

struct EventClient {
    outgoing: mpsc::UnboundedSender<Bytes>,
    budget: Arc<Semaphore>,
    socket: Weak<Socket>,
}

struct PendingFrame {
    data: Bytes,
    _budget: OwnedSemaphorePermit,
}

impl AsRef<[u8]> for PendingFrame {
    fn as_ref(&self) -> &[u8] {
        &self.data
    }
}

impl BrowserEvents {
    fn subscribe(&self, socket: &Arc<Socket>) -> mpsc::UnboundedReceiver<Bytes> {
        let (outgoing, incoming) = mpsc::unbounded_channel();
        let mut clients = self.0.lock().expect("browser event clients");
        clients.retain(|client| !client.outgoing.is_closed());
        clients.push(EventClient {
            outgoing,
            budget: Arc::new(Semaphore::new(MAX_PENDING_EVENT_BYTES)),
            socket: Arc::downgrade(socket),
        });
        incoming
    }

    fn publish(&self, frame: impl FnOnce() -> Bytes) {
        let mut clients = self.0.lock().expect("browser event clients");
        clients.retain(|client| !client.outgoing.is_closed());
        if clients.is_empty() {
            return;
        }
        let frame = frame();
        clients.retain(|client| {
            let budget = u32::try_from(frame.len())
                .ok()
                .and_then(|size| client.budget.clone().try_acquire_many_owned(size).ok());
            let Some(budget) = budget else {
                if let Some(socket) = client.socket.upgrade() {
                    let _ = socket.shutdown(Shutdown::Both);
                }
                return false;
            };
            // Hyper keeps the byte permits until it writes or drops the frame.
            let pending = Bytes::from_owner(PendingFrame {
                data: frame.clone(),
                _budget: budget,
            });
            client.outgoing.send(pending).is_ok()
        });
    }

    pub(super) fn publish_hosts(&self, hosts: &[String]) {
        self.publish(|| event_frame("host-list", &json!(hosts)));
    }

    pub(super) fn publish_sample(&self, sample: &Value) {
        self.publish(|| event_frame("sys-data", &browser_sample(sample)));
    }
}

fn event_frame(channel: &str, payload: &Value) -> Bytes {
    Bytes::from(format!("event: {channel}\ndata: {payload}\n\n"))
}

#[derive(Clone)]
struct App {
    monitor: Monitor,
    hostname: Option<String>,
    web_host: Option<String>,
    authorization: Option<HeaderValue>,
    clients: Arc<Semaphore>,
    stop: CancellationToken,
}

impl WebServer {
    pub fn new(monitor: Monitor, mut options: WebOptions) -> Result<Self, String> {
        options.credentials = match std::env::var("GUIHTOP_WEB_AUTH") {
            Ok(value) => {
                let (user, password) = value
                    .split_once(':')
                    .ok_or("GUIHTOP_WEB_AUTH must be USER:PASSWORD")?;
                if user.is_empty() || password.is_empty() {
                    return Err("GUIHTOP_WEB_AUTH requires a username and a password".into());
                }
                Some(value)
            }
            Err(std::env::VarError::NotPresent) => None,
            Err(err) => return Err(err.to_string()),
        };
        Ok(Self {
            monitor,
            options,
            running: None,
        })
    }

    pub fn address(&self) -> Option<SocketAddr> {
        self.running
            .as_ref()
            .filter(|run| !run.task.is_finished())
            .map(|run| run.address)
    }

    pub fn browser_addresses(&self) -> Vec<SocketAddr> {
        let Some(address) = self.address() else {
            return Vec::new();
        };
        match address.ip() {
            IpAddr::V4(ip) if ip.is_unspecified() => {
                let mut addresses: Vec<_> = if_addrs::get_if_addrs()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|interface| interface.is_oper_up())
                    .filter_map(|interface| match interface.ip() {
                        IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => {
                            Some(SocketAddr::new(ip.into(), address.port()))
                        }
                        _ => None,
                    })
                    .collect();
                if addresses.is_empty() {
                    addresses.push(SocketAddr::new(Ipv4Addr::LOCALHOST.into(), address.port()));
                }
                addresses
            }
            IpAddr::V6(ip) if ip.is_unspecified() => {
                vec![SocketAddr::new(Ipv6Addr::LOCALHOST.into(), address.port())]
            }
            _ => vec![address],
        }
    }

    pub async fn start(&mut self) -> io::Result<SocketAddr> {
        if let Some(address) = self.address() {
            return Ok(address);
        }
        let listener = TcpListener::bind(self.options.listen).await?;
        let address = listener.local_addr()?;
        let stop = CancellationToken::new();
        let app = App {
            monitor: self.monitor.clone(),
            hostname: crate::local_hostname(),
            web_host: self.options.web_host.clone(),
            authorization: self.options.credentials.as_ref().map(|value| {
                HeaderValue::from_str(&format!("Basic {}", STANDARD.encode(value)))
                    .expect("base64 is valid in an HTTP header")
            }),
            clients: Arc::new(Semaphore::new(MAX_EVENT_STREAMS)),
            stop: stop.clone(),
        };
        let router = Router::new()
            .route(
                "/",
                get(|| async { (StatusCode::FOUND, [(header::LOCATION, INDEX_PATH)]) }),
            )
            .route("/api/hosts", get(hosts))
            .route("/events", get(events))
            .fallback(get(static_file))
            .layer(middleware::from_fn_with_state(app.clone(), guard))
            .with_state(app);
        let handle = axum_server::Handle::new();
        let server = axum_server::Server::from_listener(listener)
            .acceptor(LimitConnections(handle.clone()))
            .handle(handle.clone())
            .http1_only();
        let browser = self.monitor.browser.clone();
        let task = tokio::spawn(async move {
            let listen = server.serve(router.into_make_service());
            tokio::pin!(listen);
            let start = time::Instant::now() + HEARTBEAT_INTERVAL;
            let mut clock = time::interval_at(start, HEARTBEAT_INTERVAL);
            clock.set_missed_tick_behavior(MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    result = &mut listen => break result,
                    _ = clock.tick() => browser.publish(|| Bytes::from_static(b": hb\n\n")),
                }
            }
        });
        self.running = Some(Running {
            address,
            stop,
            handle,
            task,
        });
        Ok(address)
    }

    pub async fn stop(&mut self) {
        if let Some(mut run) = self.running.take() {
            run.stop.cancel();
            run.handle
                .graceful_shutdown(Some(Duration::from_millis(750)));
            let _ = (&mut run.task).await;
        }
    }
}

async fn guard(State(app): State<App>, request: Request, next: Next) -> Response {
    if !host_allowed(
        request.headers(),
        request.uri(),
        app.hostname.as_deref(),
        app.web_host.as_deref(),
    ) {
        return (
            StatusCode::FORBIDDEN,
            [(header::X_CONTENT_TYPE_OPTIONS, "nosniff")],
            HOST_REFUSED,
        )
            .into_response();
    }
    if let Some(expected) = app.authorization
        && !request
            .headers()
            .get(header::AUTHORIZATION)
            .is_some_and(|value| value.as_bytes().ct_eq(expected.as_bytes()).into())
    {
        return (
            StatusCode::UNAUTHORIZED,
            [(
                header::WWW_AUTHENTICATE,
                "Basic realm=\"guiHTOP\", charset=\"UTF-8\"",
            )],
        )
            .into_response();
    }
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
        .headers_mut()
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    response
}

fn host_allowed(
    headers: &HeaderMap,
    uri: &Uri,
    hostname: Option<&str>,
    web_host: Option<&str>,
) -> bool {
    let allowed = |host: &str| {
        host.trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<IpAddr>()
            .is_ok()
            || host.eq_ignore_ascii_case("localhost")
            || web_host.is_some_and(|alias| host.eq_ignore_ascii_case(alias))
            || hostname
                .filter(|name| !name.is_empty())
                .is_some_and(|name| {
                    host.eq_ignore_ascii_case(name)
                        || host
                            .split_at_checked(name.len())
                            .is_some_and(|(prefix, rest)| {
                                prefix.eq_ignore_ascii_case(name)
                                    && rest.strip_prefix('.').is_some_and(|suffix| {
                                        LOCAL_SUFFIXES
                                            .iter()
                                            .any(|local| suffix.eq_ignore_ascii_case(local))
                                    })
                            })
                })
    };
    let authority = uri.authority();
    if let Some(header) = headers.get(header::HOST) {
        header
            .to_str()
            .ok()
            .and_then(|value| value.parse::<axum::http::uri::Authority>().ok())
            .is_some_and(|host| allowed(host.host()))
            && authority.is_none_or(|host| allowed(host.host()))
    } else {
        authority.is_some_and(|host| allowed(host.host()))
    }
}

async fn hosts(State(app): State<App>) -> impl IntoResponse {
    axum::Json(crate::ordered_hosts(&app.monitor.updates.borrow()))
}

fn browser_sample(sample: &Value) -> Value {
    let mut payload = sample.clone();
    if let Some(error) = sample.get("error").filter(|error| match error {
        Value::Null | Value::Bool(false) => false,
        Value::String(message) => !message.is_empty(),
        Value::Number(number) => number.as_f64() != Some(0.0),
        _ => true,
    }) {
        let lower = error.as_str().unwrap_or_default().to_ascii_lowercase();
        let auth = [
            "no ssh agent or password",
            "authentication fail",
            "auth fail",
            "all configured authentication",
        ]
        .iter()
        .any(|phrase| lower.contains(phrase));
        payload["error"] = json!(if auth {
            "Sign-in to this host was refused. Details are shown in the guiHTOP app."
        } else {
            "This host is not reporting. Details are shown in the guiHTOP app."
        });
    }
    let processes = payload.get_mut("processes").and_then(Value::as_array_mut);
    for process in processes.into_iter().flatten() {
        let Some(process) = process.as_object_mut() else {
            continue;
        };
        let name = process
            .get("name")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
            .or_else(|| {
                process
                    .get("command")
                    .and_then(Value::as_str)?
                    .split_whitespace()
                    .next()
            })
            .unwrap_or_default()
            .to_owned();
        process.insert("name".into(), json!(name));
        process.insert("command".into(), json!(name));
        process.insert("args".into(), json!(""));
    }
    payload
}

async fn events(
    State(app): State<App>,
    Extension(socket): Extension<Arc<Socket>>,
    method: Method,
) -> Response {
    let Ok(permit) = app.clients.try_acquire_owned() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "too many event streams\n").into_response();
    };
    let headers = [
        (header::CONTENT_TYPE.as_str(), "text/event-stream"),
        ("x-accel-buffering", "no"),
    ];
    if method == Method::HEAD {
        return headers.into_response();
    }
    let (mut incoming, hosts, samples) = {
        // Register while holding the snapshot read lock so a publish cannot slip
        // between the initial snapshot and the live stream.
        let states = app.monitor.updates.borrow();
        let hosts = crate::ordered_hosts(&states);
        let samples = hosts
            .iter()
            .filter_map(|host| states[host].latest.clone())
            .collect::<Vec<_>>();
        (app.monitor.browser.subscribe(&socket), hosts, samples)
    };
    let stream = async_stream::stream! {
        let _permit = permit;
        yield Ok::<_, Infallible>(Bytes::from_static(b"retry: 3000\n\n"));
        yield Ok(event_frame("host-list", &json!(hosts)));
        for sample in samples {
            yield Ok(event_frame("sys-data", &browser_sample(&sample)));
        }
        loop {
            let frame = tokio::select! {
                biased;
                _ = app.stop.cancelled() => break,
                frame = incoming.recv() => frame,
            };
            let Some(frame) = frame else { break };
            yield Ok(frame);
        }
    };
    (headers, Body::from_stream(stream)).into_response()
}

async fn static_file(uri: Uri) -> Response {
    let path = uri.path();
    let entry = if let Some(file) = path.strip_prefix("/renderer/") {
        Renderer::get(file)
    } else if let Some(file) = path.strip_prefix("/styles/") {
        Styles::get(file)
    } else if let Some(file) = path.strip_prefix("/assets/") {
        Assets::get(file)
    } else {
        None
    };
    let Some(entry) = entry else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    (
        [
            (header::CONTENT_TYPE, mime.as_ref()),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        Body::from(entry.data),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn loopback_server() -> WebServer {
        let monitor = Monitor::start(crate::MonitorOptions {
            remote: Vec::new(),
            ssh_config: None,
            no_local: false,
        })
        .unwrap();
        WebServer {
            monitor,
            options: WebOptions {
                listen: "127.0.0.1:0".parse().unwrap(),
                web_host: None,
                credentials: None,
            },
            running: None,
        }
    }

    #[tokio::test]
    async fn browser_addresses_use_the_actual_listen_port_and_reachable_interfaces() {
        let mut web = loopback_server();
        assert!(web.browser_addresses().is_empty());
        let loopback = web.start().await.unwrap();
        assert_eq!(web.browser_addresses(), vec![loopback]);
        web.stop().await;

        // Keep the test server's roster empty when binding all interfaces.
        let (_empty, receiver) = tokio::sync::watch::channel(Default::default());
        web.monitor.updates = receiver;
        web.monitor.browser = Arc::new(BrowserEvents::default());
        web.options.listen = "0.0.0.0:0".parse().unwrap();
        let wildcard = web.start().await.unwrap();
        let addresses = web.browser_addresses();
        assert!(!addresses.is_empty());
        for address in addresses {
            assert!(!address.ip().is_unspecified());
            assert_eq!(address.port(), wildcard.port());
            TcpStream::connect(address).await.unwrap();
        }
        web.stop().await;
        assert!(web.browser_addresses().is_empty());
    }

    #[tokio::test]
    async fn connection_limit_counts_keep_alive_sockets_and_stop_releases_them() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let mut web = loopback_server();
        let address = web.start().await.unwrap();
        let mut clients = Vec::new();
        tokio::time::timeout(Duration::from_secs(5), async {
            for _ in 0..MAX_CONNECTIONS {
                let mut client = TcpStream::connect(address).await.unwrap();
                client
                    .write_all(b"GET /api/hosts HTTP/1.1\r\nHost: localhost\r\n\r\n")
                    .await
                    .unwrap();
                let mut status = [0; 15];
                client.read_exact(&mut status).await.unwrap();
                assert_eq!(&status, b"HTTP/1.1 200 OK");
                clients.push(client);
            }
            let mut extra = TcpStream::connect(address).await.unwrap();
            match extra.read(&mut [0]).await {
                Ok(0) => (),
                Err(err) if err.kind() == io::ErrorKind::ConnectionReset => (),
                result => panic!("socket beyond the connection limit stayed open: {result:?}"),
            }

            web.stop().await;
            clients[0].read_to_end(&mut Vec::new()).await.unwrap();
            assert!(TcpStream::connect(address).await.is_err());
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn event_stream_replays_a_large_snapshot_in_roster_order() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

        let mut web = loopback_server();
        let payload = "x".repeat(600 * 1024);
        let hosts = ["Zebra", "Antelope"];
        let (_updates, receiver) = tokio::sync::watch::channel(
            hosts
                .iter()
                .enumerate()
                .map(|(position, host)| {
                    let sample = json!({"host": host, "ok": true, "fixture": payload});
                    (
                        host.to_string(),
                        crate::HostState {
                            position,
                            latest: Some(Arc::new(sample)),
                            ..Default::default()
                        },
                    )
                })
                .collect(),
        );
        web.monitor.updates = receiver;
        let address = web.start().await.unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            let mut client = BufReader::new(TcpStream::connect(address).await.unwrap());
            client
                .write_all(b"GET /events HTTP/1.1\r\nHost: localhost\r\n\r\n")
                .await
                .unwrap();
            let mut lines = client.lines();
            let mut received = Vec::new();
            while received.len() < 3 {
                let line = lines.next_line().await.unwrap().expect("snapshot event");
                if let Some(data) = line.strip_prefix("data: ") {
                    received.push(serde_json::from_str::<Value>(data).unwrap());
                }
            }
            assert_eq!(received[0], json!(hosts));
            for (sample, host) in received[1..].iter().zip(hosts) {
                assert_eq!(sample["host"], host);
                assert_eq!(sample["fixture"].as_str(), Some(payload.as_str()));
            }
        })
        .await
        .unwrap();
        web.stop().await;
    }

    #[tokio::test]
    async fn stalled_event_stream_disconnects_while_a_reader_keeps_every_sample() {
        use tokio::{
            io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, Lines},
            net::TcpSocket,
            sync::watch,
        };

        async fn next_sample(reader: &mut Lines<BufReader<TcpStream>>) -> Value {
            loop {
                let line = reader.next_line().await.unwrap().expect("live event");
                if let Some(data) = line
                    .strip_prefix("data: ")
                    .filter(|data| data.starts_with('{'))
                {
                    return serde_json::from_str(data).unwrap();
                }
            }
        }

        let mut web = loopback_server();
        let host = String::from("Test");
        let labels = [host.clone()];
        let (states, receiver) = watch::channel([(host, crate::HostState::default())].into());
        web.monitor.updates = receiver;
        web.monitor.browser = Arc::new(BrowserEvents::default());
        let updates = crate::MonitorUpdates {
            states,
            browser: web.monitor.browser.clone(),
        };
        let address = web.start().await.unwrap();
        let request = b"GET /events HTTP/1.1\r\nHost: localhost\r\n\r\n";
        tokio::time::timeout(Duration::from_secs(10), async {
            let small_buffer = TcpSocket::new_v4().unwrap();
            small_buffer.set_recv_buffer_size(8192).unwrap();
            let mut stalled = small_buffer.connect(address).await.unwrap();
            stalled.write_all(request).await.unwrap();
            let mut status = [0; 15];
            stalled.read_exact(&mut status).await.unwrap();
            assert_eq!(&status, b"HTTP/1.1 200 OK");

            let mut active = TcpStream::connect(address).await.unwrap();
            active.write_all(request).await.unwrap();
            active.read_exact(&mut status).await.unwrap();
            assert_eq!(&status, b"HTTP/1.1 200 OK");
            let mut reader = BufReader::new(active).lines();
            for tick in 0..5 {
                crate::publish(&updates, &labels, json!({"host":labels[0],"tick":tick}));
            }
            for tick in 0..5 {
                assert_eq!(next_sample(&mut reader).await["tick"], tick);
            }

            let payload = "x".repeat(128 * 1024);
            let mut evicted = false;
            for tick in 5..100 {
                crate::publish(
                    &updates,
                    &labels,
                    json!({"host":labels[0],"tick":tick,"fixture":payload}),
                );
                assert_eq!(next_sample(&mut reader).await["tick"], tick);
                if updates.browser.0.lock().unwrap().len() == 1 {
                    evicted = true;
                    break;
                }
            }
            assert!(
                evicted,
                "stalled stream exceeded the byte limit without eviction"
            );
            crate::publish(&updates, &labels, json!({"host":labels[0],"tick":100}));
            assert_eq!(next_sample(&mut reader).await["tick"], 100);
            let mut stale_body = Vec::new();
            match stalled.read_to_end(&mut stale_body).await {
                Ok(_) => (),
                Err(err) if err.kind() == io::ErrorKind::ConnectionReset => (),
                Err(err) => panic!("stalled socket did not close: {err}"),
            }

            let mut reconnected = TcpStream::connect(address).await.unwrap();
            reconnected.write_all(request).await.unwrap();
            assert_eq!(
                next_sample(&mut BufReader::new(reconnected).lines()).await["tick"],
                100
            );
        })
        .await
        .unwrap();
        web.stop().await;
    }

    #[test]
    fn host_headers_match_the_electron_lan_allowlist() {
        let uri = Uri::from_static("/events");
        for host in [
            "192.0.2.10:17592",
            "127.0.0.1",
            "[::1]:17592",
            "localhost:1",
            "myhost",
            "MYHOST.lan:17592",
            "myhost.local",
            "myhost.home.arpa:17592",
            "monitor.example.net",
        ] {
            let mut headers = HeaderMap::new();
            headers.insert(header::HOST, HeaderValue::from_static(host));
            assert!(
                host_allowed(&headers, &uri, Some("myhost"), Some("monitor.example.net")),
                "{host}"
            );
        }
        for host in [
            "evil.example.com",
            "myhostx.evil.com",
            "myhost.evil.com",
            "myhost.com:17592",
            "myhost.lan.evil.com",
            "monitor.example.net.local",
            "",
        ] {
            let mut headers = HeaderMap::new();
            headers.insert(header::HOST, HeaderValue::from_static(host));
            assert!(
                !host_allowed(&headers, &uri, Some("myhost"), Some("monitor.example.net")),
                "{host}"
            );
        }
        assert!(!host_allowed(&HeaderMap::new(), &uri, Some("myhost"), None));
    }

    #[test]
    fn browser_payload_removes_private_process_details_without_changing_desktop_data() {
        let sample = json!({"host": "Test", "ok": true, "processes": [
            {"pid": 2, "name": "my-app", "args": "--token sample-private-value",
                "command": "my-app --token sample-private-value"},
            {"pid": 3, "command": "helper --config sample-private-path"},
            null
        ]});
        let web = browser_sample(&sample);
        assert_eq!(web["processes"][0]["command"], "my-app");
        assert_eq!(web["processes"][0]["args"], "");
        assert_eq!(web["processes"][1]["name"], "helper");
        assert!(web["processes"][2].is_null());
        assert!(!web.to_string().contains("sample-private"));
        assert!(sample.to_string().contains("sample-private"));
        let error =
            json!({"host": "Test", "ok": false, "ts": 123, "error": "ssh sample-private-address"});
        let redacted = browser_sample(&error);
        assert_eq!(
            redacted,
            json!({"host": "Test", "ok": false, "ts": 123,
            "error": "This host is not reporting. Details are shown in the guiHTOP app."})
        );
        let refused = json!({"host": "Test", "ok": false, "ts": 123,
            "error": "SSH authentication failed for private-user@example.org"});
        assert_eq!(
            browser_sample(&refused)["error"],
            "Sign-in to this host was refused. Details are shown in the guiHTOP app."
        );
        let structured_error = json!({"error": {"address": "private-user@example.org"}});
        assert_eq!(
            browser_sample(&structured_error)["error"],
            redacted["error"]
        );
    }
}
