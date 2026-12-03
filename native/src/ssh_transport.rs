use crate::ssh_trust::{KnownKeys, fingerprint, matches_pin};
use russh::{
    Channel, ChannelMsg, client,
    keys::{
        self, Algorithm, HashAlg, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate,
        agent::{AgentIdentity, client::AgentClient},
    },
};
use ssh2_config::{HostParams, ParseRule, SshConfig};
use std::{
    borrow::Cow,
    fs::File,
    io::{BufReader, ErrorKind},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    time,
};

const TIMEOUT: Duration = Duration::from_secs(10);
const OUTPUT_LIMIT: usize = 16 * 1024;
const DEFAULT_IDENTITIES: &[&str] = &["id_rsa", "id_ecdsa", "id_ed25519"];
pub(super) const AUTHENTICATION_FAILED: &str = "SSH authentication failed";

#[derive(Debug)]
pub(super) enum ConnectError {
    UnknownKey(String),
    Failed(String),
}

impl std::fmt::Display for ConnectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UnknownKey(fp) => write!(f, "Unknown SSH host key ({fp})"),
            Self::Failed(error) => f.write_str(error),
        }
    }
}

impl From<russh::Error> for ConnectError {
    fn from(error: russh::Error) -> Self {
        Self::Failed(error.to_string())
    }
}

pub(super) enum Trust {
    Discover,
    Pin(String),
    KnownHosts,
}

pub(super) struct HostKeyCheck {
    mode: Trust,
    host: String,
    port: u16,
    known_keys: KnownKeys,
}

impl client::Handler for HostKeyCheck {
    type Error = ConnectError;

    async fn check_server_key(
        &mut self,
        offered: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = offered.public_key();
        match &self.mode {
            Trust::Discover => Err(ConnectError::UnknownKey(fingerprint(&key))),
            Trust::Pin(expected) => {
                let actual = fingerprint(&key);
                if matches_pin(expected, &actual) {
                    Ok(true)
                } else {
                    Err(ConnectError::Failed(format!(
                        "HOST KEY MISMATCH for {} — expected {expected}, got {actual}",
                        self.host
                    )))
                }
            }
            Trust::KnownHosts => {
                if self
                    .known_keys
                    .verifies(&self.host, offered)
                    .map_err(ConnectError::Failed)?
                {
                    Ok(true)
                } else {
                    Err(ConnectError::Failed(format!(
                        "No matching SSH host key for {}:{} ({})",
                        self.host,
                        self.port,
                        fingerprint(&key)
                    )))
                }
            }
        }
    }
}

struct Destination {
    alias: String,
    host: String,
    port: u16,
    user: String,
    params: HostParams,
}

fn setting<'a>(params: &'a HostParams, name: &str) -> Option<&'a str> {
    params
        .unsupported_fields
        .get(name)?
        .first()
        .map(String::as_str)
}

impl Destination {
    fn resolve(input: &str, config: &SshConfig) -> Result<Self, ConnectError> {
        let input = input.strip_prefix("ssh://").unwrap_or(input);
        let (user, address) = input
            .split_once('@')
            .map_or((None, input), |(user, address)| (Some(user), address));
        let (alias, port) = if let Some(ip) = address.strip_prefix('[') {
            let (host, suffix) = ip
                .split_once(']')
                .ok_or_else(|| ConnectError::Failed("Invalid SSH address".into()))?;
            (host, suffix.strip_prefix(':'))
        } else if address.matches(':').count() == 1 {
            let (host, port) = address.split_once(':').expect("one separator");
            (host, Some(port))
        } else {
            (address, None)
        };
        let params = config.query(alias);
        if setting(&params, "proxycommand").is_some_and(|value| value != "none") {
            return Err(ConnectError::Failed(
                "ProxyCommand requires an external program. Use ProxyJump or a direct SSH target."
                    .into(),
            ));
        }
        let port = port
            .map(|value| {
                value
                    .parse::<u16>()
                    .ok()
                    .filter(|&port| port > 0)
                    .ok_or_else(|| ConnectError::Failed("Invalid SSH port".into()))
            })
            .transpose()?
            .or(params.port)
            .unwrap_or(22);
        let user = user
            .map(str::to_owned)
            .or_else(|| params.user.clone())
            .map_or_else(
                || whoami::username().map_err(|error| ConnectError::Failed(error.to_string())),
                Ok,
            )?;
        Ok(Self {
            alias: alias.into(),
            host: params
                .host_name
                .as_deref()
                .unwrap_or(alias)
                .replace("%h", alias),
            port,
            user,
            params,
        })
    }

    fn key_check(&self, mode: Trust) -> Result<HostKeyCheck, ConnectError> {
        let alias = setting(&self.params, "hostkeyalias");
        let host = alias.unwrap_or(&self.host);
        let port = if alias.is_some() { 22 } else { self.port };
        if !matches!(mode, Trust::KnownHosts) {
            return Ok(HostKeyCheck {
                mode,
                host: host.into(),
                port,
                known_keys: KnownKeys::default(),
            });
        }
        let files: Vec<_> = ["userknownhostsfile", "globalknownhostsfile"]
            .into_iter()
            .flat_map(|setting| {
                if let Some(paths) = self.params.unsupported_fields.get(setting) {
                    paths
                        .iter()
                        .filter(|path| path.as_str() != "none")
                        .filter_map(|path| self.expand_path(path))
                        .collect::<Vec<_>>()
                } else if setting == "userknownhostsfile" {
                    dirs::home_dir()
                        .into_iter()
                        .flat_map(|home| {
                            ["known_hosts", "known_hosts2"].map(|name| home.join(".ssh").join(name))
                        })
                        .collect()
                } else {
                    #[cfg(windows)]
                    let system = std::env::var_os("PROGRAMDATA")
                        .map(PathBuf::from)
                        .map(|path| path.join("ssh"));
                    #[cfg(unix)]
                    let system = Some(PathBuf::from("/etc/ssh"));
                    system
                        .into_iter()
                        .flat_map(|path| {
                            ["ssh_known_hosts", "ssh_known_hosts2"].map(|name| path.join(name))
                        })
                        .collect()
                }
            })
            .collect();
        let known_keys = KnownKeys::load(host, port, &files).map_err(ConnectError::Failed)?;
        Ok(HostKeyCheck {
            mode,
            host: host.into(),
            port,
            known_keys,
        })
    }

    fn expand_path(&self, path: &str) -> Option<PathBuf> {
        let path = path
            .replace("%h", &self.host)
            .replace("%n", &self.alias)
            .replace("%p", &self.port.to_string())
            .replace("%r", &self.user);
        if let Some(relative) = path.strip_prefix("~/") {
            Some(dirs::home_dir()?.join(relative))
        } else {
            Some(path.into())
        }
    }

    fn identities(&self) -> Vec<PathBuf> {
        if let Some(paths) = &self.params.identity_file {
            paths
                .iter()
                .filter_map(|path| path.to_str())
                .filter(|path| *path != "none")
                .filter_map(|path| self.expand_path(path))
                .collect()
        } else {
            dirs::home_dir()
                .into_iter()
                .flat_map(|home| {
                    DEFAULT_IDENTITIES
                        .iter()
                        .map(move |name| home.join(".ssh").join(name))
                })
                .collect()
        }
    }
}

fn load_config(path: Option<&Path>) -> Result<SshConfig, ConnectError> {
    let default = dirs::home_dir().map(|home| home.join(".ssh").join("config"));
    let explicit = path.is_some();
    let Some(path) = path.or(default.as_deref()) else {
        return Ok(SshConfig::default());
    };
    match File::open(path) {
        Ok(file) => SshConfig::default()
            .parse(
                &mut BufReader::new(file),
                ParseRule::ALLOW_UNSUPPORTED_FIELDS | ParseRule::ALLOW_UNKNOWN_FIELDS,
            )
            .map_err(|error| ConnectError::Failed(format!("{}: {error}", path.display()))),
        Err(error) if !explicit && error.kind() == ErrorKind::NotFound => Ok(SshConfig::default()),
        Err(error) => Err(ConnectError::Failed(format!("{}: {error}", path.display()))),
    }
}

pub(super) type Session = client::Handle<HostKeyCheck>;

pub(super) async fn connect(
    destination: &str,
    path: Option<&Path>,
    trust: Trust,
    password: Option<&str>,
) -> Result<Session, ConnectError> {
    time::timeout(TIMEOUT, connect_inner(destination, path, trust, password))
        .await
        .map_err(|_| ConnectError::Failed("SSH connection timed out".into()))?
}

async fn connect_inner(
    destination: &str,
    path: Option<&Path>,
    trust: Trust,
    password: Option<&str>,
) -> Result<Session, ConnectError> {
    let config = load_config(path)?;
    let target = Destination::resolve(destination, &config)?;
    let mut previous = None;
    if let Some(jumps) = &target.params.proxy_jump {
        for jump in jumps.iter().filter(|jump| jump.as_str() != "none") {
            let jump = Destination::resolve(jump, &config)?;
            previous = Some(connect_host(&jump, Trust::KnownHosts, previous, None).await?);
        }
    }
    connect_host(&target, trust, previous, password).await
}

async fn connect_host(
    destination: &Destination,
    trust: Trust,
    previous: Option<Session>,
    password: Option<&str>,
) -> Result<Session, ConnectError> {
    let handler = destination.key_check(trust)?;
    let mut config = client::Config {
        inactivity_timeout: Some(Duration::from_secs(30)),
        keepalive_interval: Some(Duration::from_secs(15)),
        keepalive_max: 3,
        nodelay: true,
        ..Default::default()
    };
    if matches!(handler.mode, Trust::KnownHosts) {
        let key_order = config.preferred.key.to_mut();
        key_order.sort_by_key(|algorithm| !handler.known_keys.has_algorithm(algorithm));
        if handler.known_keys.has_authority() {
            config.preferred.host_key_certificates = config.preferred.key.clone();
        }
    } else {
        // Match ssh2's host-key negotiation for Electron fingerprints.
        config.preferred.key = Cow::Owned(
            [
                "ssh-ed25519",
                "ecdsa-sha2-nistp256",
                "ecdsa-sha2-nistp384",
                "ecdsa-sha2-nistp521",
                "rsa-sha2-512",
                "rsa-sha2-256",
                "ssh-rsa",
            ]
            .into_iter()
            .filter_map(|name| Algorithm::new(name).ok())
            .collect(),
        );
    }
    let config = Arc::new(config);
    let mut session = if let Some(previous) = previous {
        let channel = previous
            .channel_open_direct_tcpip(
                &destination.host,
                u32::from(destination.port),
                "127.0.0.1",
                0,
            )
            .await?;
        client::connect_stream(config, channel.into_stream(), handler).await?
    } else {
        client::connect(
            config,
            (destination.host.as_str(), destination.port),
            handler,
        )
        .await?
    };
    if let Some(password) = password {
        if !session
            .authenticate_password(&destination.user, password)
            .await?
            .success()
        {
            return Err(ConnectError::Failed(format!(
                "{AUTHENTICATION_FAILED}. Check the password."
            )));
        }
    } else {
        authenticate(&mut session, destination).await?;
    }
    Ok(session)
}

async fn authenticate(
    session: &mut Session,
    destination: &Destination,
) -> Result<(), ConnectError> {
    let identities = destination.identities();
    let hash = session.best_supported_rsa_hash().await?.flatten();
    let mut selected = Vec::new();
    if destination.params.pubkey_authentication != Some(false) {
        for path in &identities {
            if let Ok(key) = keys::load_secret_key(path, None) {
                selected.push(key.public_key().clone());
                let certificate = destination
                    .params
                    .certificate_file
                    .as_ref()
                    .and_then(|path| keys::load_openssh_certificate(path).ok());
                let key = Arc::new(key);
                let result = if let Some(certificate) = certificate {
                    session
                        .authenticate_openssh_cert(&destination.user, key, certificate)
                        .await?
                } else {
                    session
                        .authenticate_publickey(
                            &destination.user,
                            PrivateKeyWithHashAlg::new(key, hash),
                        )
                        .await?
                };
                if result.success() {
                    return Ok(());
                }
            } else if let Ok(key) = keys::load_public_key(
                path.with_extension(
                    path.extension()
                        .and_then(|part| part.to_str())
                        .map_or("pub".into(), |part| format!("{part}.pub")),
                ),
            )
            .or_else(|_| keys::load_public_key(path))
            {
                selected.push(key);
            }
        }
        let filter = (setting(&destination.params, "identitiesonly") == Some("yes"))
            .then_some(selected.as_slice());
        let agent = setting(&destination.params, "identityagent").unwrap_or("SSH_AUTH_SOCK");
        if agent != "none" {
            let path = if ["SSH_AUTH_SOCK", "${SSH_AUTH_SOCK}"].contains(&agent) {
                std::env::var_os("SSH_AUTH_SOCK").map(PathBuf::from)
            } else {
                destination.expand_path(agent)
            };
            #[cfg(unix)]
            if let Some(path) = path
                && let Ok(agent) = AgentClient::connect_uds(path).await
                && authenticate_agent(session, &destination.user, agent, filter, hash).await
            {
                return Ok(());
            }
            #[cfg(windows)]
            {
                let use_default =
                    path.is_none() && ["SSH_AUTH_SOCK", "${SSH_AUTH_SOCK}"].contains(&agent);
                let path = path
                    .or_else(|| use_default.then(|| PathBuf::from(r"\\.\pipe\openssh-ssh-agent")));
                if let Some(path) = path {
                    if let Ok(agent) = AgentClient::connect_named_pipe(path).await {
                        if authenticate_agent(session, &destination.user, agent, filter, hash).await
                        {
                            return Ok(());
                        }
                    } else if use_default
                        && let Ok(agent) = AgentClient::connect_pageant().await
                        && authenticate_agent(session, &destination.user, agent, filter, hash).await
                    {
                        return Ok(());
                    }
                }
            }
        }
    }
    Err(ConnectError::Failed(format!(
        "{AUTHENTICATION_FAILED} for {}@{}. Supply a password or configure a key.",
        destination.user, destination.host
    )))
}

async fn authenticate_agent<S: AsyncRead + AsyncWrite + Unpin + Send>(
    session: &mut Session,
    user: &str,
    mut agent: AgentClient<S>,
    filter: Option<&[PublicKey]>,
    hash: Option<HashAlg>,
) -> bool {
    if let Some(binding) = session.agent_session_binding() {
        // Older agents may decline the optional session-binding extension.
        let _ = agent.bind_session(binding, false).await;
    }
    let Ok(identities) = agent.request_identities().await else {
        return false;
    };
    for identity in identities {
        if filter.is_some_and(|keys| {
            !keys
                .iter()
                .any(|key| key.key_data() == identity.public_key().key_data())
        }) {
            continue;
        }
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => {
                session
                    .authenticate_publickey_with(user, key, hash, &mut agent)
                    .await
            }
            AgentIdentity::Certificate { certificate, .. } => {
                session
                    .authenticate_certificate_with(user, certificate, hash, &mut agent)
                    .await
            }
        };
        if result.is_ok_and(|result| result.success()) {
            return true;
        }
    }
    false
}

pub(super) async fn exec(session: &Session, command: &str) -> Result<Channel<client::Msg>, String> {
    time::timeout(TIMEOUT, async {
        let channel = session.channel_open_session().await?;
        channel.exec(true, command).await?;
        Ok::<_, russh::Error>(channel)
    })
    .await
    .map_err(|_| "SSH command start timed out".to_owned())?
    .map_err(|error| error.to_string())
}

pub(super) async fn probe(session: &Session, command: &str) -> Result<Vec<u8>, String> {
    command_output(
        session,
        command,
        TIMEOUT,
        OUTPUT_LIMIT,
        "SSH connection test",
    )
    .await
}

pub(super) async fn command_output(
    session: &Session,
    command: &str,
    timeout: Duration,
    output_limit: usize,
    operation: &str,
) -> Result<Vec<u8>, String> {
    let deadline = time::Instant::now() + timeout;
    let timed_out = || format!("{operation} timed out");
    let mut channel = time::timeout_at(deadline, exec(session, command))
        .await
        .map_err(|_| timed_out())??;
    let output = time::timeout_at(deadline, async {
        channel.eof().await.map_err(|error| error.to_string())?;
        let mut stdout = Vec::new();
        let mut status = None;
        while let Some(message) = channel.wait().await {
            match message {
                ChannelMsg::Data { data } => {
                    if stdout.len() + data.len() > output_limit {
                        return Err(format!("{operation} returned too much output"));
                    }
                    stdout.extend_from_slice(&data);
                }
                ChannelMsg::ExitStatus { exit_status } => status = Some(exit_status),
                ChannelMsg::Failure => return Err(format!("{operation} failed")),
                _ => {}
            }
        }
        if status == Some(0) {
            Ok(stdout)
        } else {
            Err(format!("{operation} failed"))
        }
    })
    .await
    .unwrap_or_else(|_| Err(timed_out()));
    if output.is_err() {
        let _ = time::timeout(Duration::from_secs(1), channel.close()).await;
    }
    output
}
