use crate::{
    Monitor, Target,
    credentials::{self, Password},
    ssh_transport::{self, ConnectError, Trust},
    ssh_trust::{self, PendingKey, TrustStore},
    validate_label,
};
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tempfile::NamedTempFile;
use tokio::time;
use zeroize::Zeroizing;

const CREDENTIAL: &str = "nativeCredential";

pub(super) struct SavedHosts {
    path: PathBuf,
    load_error: Option<String>,
    pub(super) entries: Vec<Value>,
    pub(super) no_local: bool,
}

impl SavedHosts {
    pub(super) fn load(hostname: &str, no_local: bool) -> Result<Self, String> {
        let config =
            dirs::config_dir().ok_or("Could not locate the user configuration directory")?;
        let default_path = config.join("guihtop").join("hosts.json");
        let packaged_path = config.join("guiHTOP").join("hosts.json");
        let path = if !default_path.exists() && packaged_path.exists() {
            packaged_path
        } else {
            default_path
        };
        Ok(Self::load_from(path, hostname, no_local))
    }

    fn load_from(path: PathBuf, hostname: &str, no_local: bool) -> Self {
        let entries: std::io::Result<Vec<Value>> = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(std::io::Error::from),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(error),
        };
        let (mut entries, load_error) = match entries {
            Ok(entries) => (entries, None),
            Err(error) => (
                Vec::new(),
                Some(format!(
                    "Could not read {} ({error}). Restore or move this file, then restart guiHTOP to edit saved hosts.",
                    path.display()
                )),
            ),
        };
        if entries.is_empty() {
            entries.push(json!({"label":hostname,"host":"127.0.0.1","local":true}));
        }
        for entry in &mut entries {
            if entry["local"] == true {
                entry["label"] = json!(hostname);
            }
        }
        Self {
            path,
            load_error,
            entries,
            no_local,
        }
    }

    pub(super) fn targets(&self, entries: &[Value]) -> Result<Vec<Target>, String> {
        entries
            .iter()
            .enumerate()
            .filter(|(_, entry)| !self.no_local || entry["local"] != true)
            .map(|(index, entry)| parse(entry).map_err(|error| format!("hosts[{index}]: {error}")))
            .collect()
    }

    pub(super) fn trust(&self, destination: &str) -> Option<TrustStore> {
        TrustStore::new(&self.path, destination)
    }

    pub(super) fn credential(&self, destination: &str) -> Option<String> {
        self.entries
            .iter()
            .filter(|entry| at_destination(entry, destination))
            .find_map(credential_id)
            .map(str::to_owned)
    }

    pub(super) fn write(&self, entries: &[Value]) -> Result<(), String> {
        self.check_writable()?;
        write_entries(&self.path, entries)
            .map_err(|error| format!("Could not save {}: {error}", self.path.display()))
    }

    fn check_writable(&self) -> Result<(), String> {
        self.load_error.clone().map_or(Ok(()), Err)
    }
}

fn write_entries(path: &Path, entries: &[Value]) -> std::io::Result<()> {
    let mut data = serde_json::to_vec_pretty(entries)?;
    data.push(b'\n');
    atomic_write(path, &data)
}

pub(super) fn atomic_write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().expect("configuration file has a directory");
    fs::create_dir_all(parent)?;
    let mut file = NamedTempFile::new_in(parent)?;
    file.write_all(data)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|error| error.error)?;
    Ok(())
}

fn parse(entry: &Value) -> Result<Target, String> {
    let label = entry["label"].as_str().unwrap_or_default().trim();
    validate_label(label)?;
    let host = entry["host"]
        .as_str()
        .filter(|host| valid_address(host))
        .ok_or("Invalid hostname. Use letters, digits, dots, hyphens or underscores")?;
    let destination = if entry["local"] == true {
        None
    } else {
        let user = entry["username"]
            .as_str()
            .filter(|name| valid_address(name))
            .ok_or("Invalid SSH username")?;
        let port = match &entry["port"] {
            Value::Null => Some(22),
            Value::Number(number) => number.as_u64().and_then(|port| u16::try_from(port).ok()),
            Value::String(port) => port.trim().parse::<u16>().ok(),
            _ => None,
        }
        .filter(|&port| port != 0)
        .ok_or("SSH port must be between 1 and 65535")?;
        Some(format!("ssh://{user}@{host}:{port}"))
    };
    Ok(Target {
        label: label.into(),
        destination,
    })
}

fn valid_address(field: &str) -> bool {
    !field.is_empty()
        && field
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
}

fn at_destination(entry: &Value, destination: &str) -> bool {
    parse(entry).is_ok_and(|target| target.destination.as_deref() == Some(destination))
}

fn credential_id(entry: &Value) -> Option<&str> {
    entry[CREDENTIAL]
        .as_str()
        .filter(|id| credentials::saved_id(id))
}

fn credential_ids(entries: &[Value]) -> BTreeSet<String> {
    entries
        .iter()
        .filter_map(credential_id)
        .map(str::to_owned)
        .collect()
}

impl Monitor {
    pub fn saved_hosts_error(&self) -> Option<String> {
        self.registry
            .lock()
            .expect("host registry lock")
            .saved
            .as_ref()
            .and_then(|saved| saved.load_error.clone())
    }

    pub async fn add_host(
        &self,
        host: &str,
        username: &str,
        port: &str,
        label: &str,
        accepted: &str,
        password: String,
    ) -> Result<Option<String>, String> {
        let host = host.trim();
        let label = label.trim();
        let discover = label.is_empty() || label == host;
        let mut entry = json!({
            "label": if discover { host } else { label },
            "host": host,
            "username": username.trim(),
            "port": port.trim().parse::<u16>().map_err(|_| "SSH port must be between 1 and 65535")?,
        });
        let target = parse(&entry)?;
        let destination = target.destination.expect("remote host");
        let password = (!password.is_empty()).then(|| Arc::new(Zeroizing::new(password)));
        let (config, logins, trust, pending) = {
            let mut registry = self.registry.lock().expect("host registry lock");
            let saved = registry
                .saved
                .as_ref()
                .ok_or("Host management is available in the desktop app")?;
            saved.check_writable()?;
            let trust = saved.trust(&destination).ok_or("Invalid SSH destination")?;
            if !discover
                && registry
                    .targets
                    .iter()
                    .any(|existing| existing.label == target.label)
            {
                return Err(format!("Host \"{label}\" already exists"));
            }
            let pending = registry.pending_key.take();
            (
                registry.ssh_config.clone(),
                registry.login_budget(&destination),
                trust,
                pending,
            )
        };
        let reserve_login = || {
            logins
                .lock()
                .expect("SSH login lock")
                .reserve(time::Instant::now())
                .map_err(|_| "Too many SSH login attempts. Wait before retrying")
        };
        let expected = trust.expected()?;
        let fingerprint = if accepted.is_empty() {
            expected
        } else {
            let pending = pending
                .filter(|pending| {
                    pending.destination == destination
                        && pending.expires > time::Instant::now()
                        && pending.fingerprint == accepted
                })
                .ok_or("The displayed fingerprint expired. Test the connection again")?;
            if expected
                .as_ref()
                .is_some_and(|expected| !ssh_trust::matches_pin(expected, accepted))
            {
                return Err("The saved SSH fingerprint changed. Test the connection again".into());
            }
            Some(pending.fingerprint)
        };
        reserve_login()?;
        let mode = fingerprint.clone().map_or(Trust::Discover, Trust::Pin);
        let session = match ssh_transport::connect(
            &destination,
            config.as_deref(),
            mode,
            password.as_ref().map(|password| password.as_str()),
        )
        .await
        {
            Ok(session) => session,
            Err(ConnectError::UnknownKey(fingerprint)) => {
                self.registry
                    .lock()
                    .expect("host registry lock")
                    .pending_key = Some(PendingKey {
                    destination: destination.clone(),
                    fingerprint: fingerprint.clone(),
                    expires: time::Instant::now() + Duration::from_secs(300),
                });
                return Ok(Some(fingerprint));
            }
            Err(error) => return Err(error.to_string()),
        };
        let output =
            ssh_transport::probe(&session, if discover { "hostname || true" } else { "true" })
                .await?;
        drop(session);
        let fingerprint = fingerprint.ok_or("Missing approved SSH fingerprint")?;
        if discover {
            let name = String::from_utf8_lossy(&output);
            let name = name.trim();
            if validate_label(name).is_ok() {
                entry["label"] = json!(name);
            }
        }
        let credential_change = password.map(|password| (destination.as_str(), password));
        self.change_saved_hosts(credential_change, |saved, entries| {
            let label = entry["label"].as_str().expect("validated host label");
            if entries.iter().any(|entry| {
                entry["label"]
                    .as_str()
                    .is_some_and(|name| name.trim() == label)
            }) {
                return Err(format!("Host \"{label}\" already exists"));
            }
            trust.pin(&fingerprint)?;
            if let Some(id) = saved.credential(&destination) {
                entry[CREDENTIAL] = json!(id);
            }
            entries.push(entry);
            Ok(())
        })
        .await?;
        Ok(None)
    }

    pub async fn remove_host(&self, label: &str) -> Result<(), String> {
        self.change_saved_hosts(None, |saved, entries| {
            let index = entries
                .iter()
                .position(|entry| {
                    (!saved.no_local || entry["local"] != true)
                        && entry["label"]
                            .as_str()
                            .is_some_and(|name| name.trim() == label)
                })
                .ok_or_else(|| format!("Host \"{label}\" is not in the saved host list"))?;
            entries.remove(index);
            Ok(())
        })
        .await
    }

    pub async fn update_host_password(&self, label: &str, password: String) -> Result<(), String> {
        if password.is_empty() {
            return self.reconnect_host(label);
        }
        let password = Arc::new(Zeroizing::new(password));
        let (destination, config, trust, logins) = {
            let mut registry = self.registry.lock().expect("host registry lock");
            let destination = registry
                .targets
                .iter()
                .find(|target| target.label == label)
                .and_then(|target| target.destination.clone())
                .ok_or("Remote host not found")?;
            let trust = registry
                .saved
                .as_ref()
                .filter(|saved| {
                    saved.entries.iter().any(|entry| {
                        entry["label"]
                            .as_str()
                            .is_some_and(|name| name.trim() == label)
                            && at_destination(entry, &destination)
                    })
                })
                .and_then(|saved| saved.trust(&destination))
                .ok_or("Remote host is not managed by the desktop app")?;
            let logins = registry.login_budget(&destination);
            (destination, registry.ssh_config.clone(), trust, logins)
        };
        let mode = trust.expected()?.map_or(Trust::KnownHosts, Trust::Pin);
        logins
            .lock()
            .expect("SSH login lock")
            .reserve(time::Instant::now())
            .map_err(|_| "Too many SSH login attempts. Wait before retrying")?;
        ssh_transport::connect(
            &destination,
            config.as_deref(),
            mode,
            Some(password.as_str()),
        )
        .await
        .map_err(|error| error.to_string())?;
        self.change_saved_hosts(Some((&destination, password)), |_, entries| {
            if entries.iter().any(|entry| {
                entry["label"]
                    .as_str()
                    .is_some_and(|name| name.trim() == label)
                    && at_destination(entry, &destination)
            }) {
                Ok(())
            } else {
                Err("Remote host was removed while reconnecting".into())
            }
        })
        .await
    }

    async fn change_saved_hosts(
        &self,
        password: Option<(&str, Password)>,
        change: impl FnOnce(&SavedHosts, &mut Vec<Value>) -> Result<(), String>,
    ) -> Result<(), String> {
        let new_id = match &password {
            Some((_, password)) => credentials::store(password.clone()).await,
            None => None,
        };
        let result = self.commit_saved_hosts(password, new_id.as_deref(), change);
        match result {
            Ok(obsolete) => {
                credentials::delete(obsolete).await;
                Ok(())
            }
            Err(error) => {
                credentials::delete(new_id.into_iter().collect()).await;
                Err(error)
            }
        }
    }

    fn commit_saved_hosts(
        &self,
        password: Option<(&str, Password)>,
        new_id: Option<&str>,
        change: impl FnOnce(&SavedHosts, &mut Vec<Value>) -> Result<(), String>,
    ) -> Result<Vec<String>, String> {
        let mut registry = self.registry.lock().expect("host registry lock");
        let saved = registry
            .saved
            .as_ref()
            .ok_or("Host management is available in the desktop app")?;
        saved.check_writable()?;
        let mut entries = saved.entries.clone();
        change(saved, &mut entries)?;
        if let Some((destination, _)) = &password {
            for entry in entries
                .iter_mut()
                .filter(|entry| at_destination(entry, destination))
            {
                if let Some(id) = new_id {
                    entry[CREDENTIAL] = json!(id);
                } else if let Some(entry) = entry.as_object_mut() {
                    entry.remove(CREDENTIAL);
                }
            }
        }
        let targets = saved.targets(&entries)?;
        let cli_start = targets.len();
        let mut targets = targets;
        targets.extend(registry.cli.iter().cloned());
        super::validate_targets(&targets)?;
        saved.write(&entries)?;
        let obsolete = credential_ids(&saved.entries)
            .difference(&credential_ids(&entries))
            .cloned()
            .collect();
        registry.saved.as_mut().expect("saved hosts").entries = entries;
        let restart = password.and_then(|(destination, password)| {
            registry.passwords.insert(destination.into(), password);
            registry
                .workers
                .get(&Some(destination.into()))
                .map(|worker| worker.reconnect.clone())
        });
        registry.apply(targets, cli_start);
        if let Some(restart) = restart {
            restart.notify_one();
        }
        Ok(obsolete)
    }

    pub fn reconnect_host(&self, label: &str) -> Result<(), String> {
        let registry = self.registry.lock().expect("host registry lock");
        let target = registry
            .targets
            .iter()
            .find(|target| target.label == label)
            .ok_or_else(|| format!("Host \"{label}\" not found"))?;
        let worker = &registry.workers[&target.destination];
        let labels = worker.labels.borrow();
        registry.updates.states.send_modify(|states| {
            for label in labels.iter() {
                states.get_mut(label).expect("configured host").latest = None;
            }
        });
        worker.reconnect.notify_one();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::{
        keys::{
            PrivateKey,
            ssh_key::private::{Ed25519Keypair, KeypairData},
        },
        server::{self, Server as _},
    };
    use std::{
        net::SocketAddr,
        sync::atomic::{AtomicUsize, Ordering},
    };
    use tokio::net::TcpListener;

    #[derive(Clone, Default)]
    struct PasswordServer(Arc<AtomicUsize>);

    impl server::Server for PasswordServer {
        type Handler = Self;

        fn new_client(&mut self, _: Option<SocketAddr>) -> Self {
            self.clone()
        }
    }

    impl server::Handler for PasswordServer {
        type Error = russh::Error;

        async fn auth_password(
            &mut self,
            user: &str,
            password: &str,
        ) -> Result<server::Auth, Self::Error> {
            self.0.fetch_add(1, Ordering::Relaxed);
            if user == "fixture" && password == "fixture-password" {
                Ok(server::Auth::Accept)
            } else {
                Ok(server::Auth::reject())
            }
        }
    }

    #[tokio::test]
    async fn ssh_password_reaches_only_a_trusted_server() {
        let directory = tempfile::tempdir().unwrap();
        let ssh_config = directory.path().join("ssh_config");
        fs::write(&ssh_config, "Host *\n    IdentityFile none\n").unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let endpoint = format!("ssh://fixture@{}", listener.local_addr().unwrap());
        let key = PrivateKey::new(
            KeypairData::Ed25519(Ed25519Keypair::from_seed(&[33; 32])),
            "loopback fixture",
        )
        .unwrap();
        let fingerprint = ssh_trust::fingerprint(key.public_key());
        let config = Arc::new(server::Config {
            keys: vec![key],
            auth_rejection_time: Duration::ZERO,
            ..Default::default()
        });
        let mut server = PasswordServer::default();
        let attempts = server.0.clone();
        let worker = tokio::spawn(async move {
            server.run_on_socket(config, &listener).await.unwrap();
        });

        let discover = ssh_transport::connect(
            &endpoint,
            Some(&ssh_config),
            Trust::Discover,
            Some("fixture-password"),
        )
        .await;
        assert!(
            matches!(discover, Err(ConnectError::UnknownKey(offered)) if offered == fingerprint)
        );
        let mismatch = ssh_transport::connect(
            &endpoint,
            Some(&ssh_config),
            Trust::Pin("SHA256:wrong".into()),
            Some("fixture-password"),
        )
        .await;
        assert!(
            matches!(mismatch, Err(ConnectError::Failed(error)) if error.contains("HOST KEY MISMATCH"))
        );
        assert_eq!(attempts.load(Ordering::Relaxed), 0);

        let rejected = ssh_transport::connect(
            &endpoint,
            Some(&ssh_config),
            Trust::Pin(fingerprint.clone()),
            Some("wrong-password"),
        )
        .await;
        assert!(
            matches!(rejected, Err(ConnectError::Failed(error)) if error.starts_with(ssh_transport::AUTHENTICATION_FAILED))
        );
        assert!(
            ssh_transport::connect(
                &endpoint,
                Some(&ssh_config),
                Trust::Pin(fingerprint),
                Some("fixture-password"),
            )
            .await
            .is_ok()
        );
        assert_eq!(attempts.load(Ordering::Relaxed), 2);
        worker.abort();
    }

    #[test]
    fn electron_hosts_preserve_existing_fields_when_the_roster_changes() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("hosts.json");
        let remote = json!({
            "label": " Lab ", "host": "lab.example", "username": "user", "port": "2222",
            "encryptedPassword": "electron-credential", "extension": {"value": true},
        });
        write_entries(
            &path,
            &[
                json!({"label":"Old hostname","host":"127.0.0.1","local":true}),
                remote.clone(),
            ],
        )
        .unwrap();

        let mut saved = SavedHosts::load_from(path.clone(), "New hostname", false);
        let targets = saved.targets(&saved.entries).unwrap();
        assert_eq!(targets[0].label, "New hostname");
        assert_eq!(targets[1].label, "Lab");
        assert_eq!(
            targets[1].destination.as_deref(),
            Some("ssh://user@lab.example:2222")
        );

        saved.entries.remove(0);
        saved.write(&saved.entries).unwrap();
        let saved = SavedHosts::load_from(path, "New hostname", false);
        assert_eq!(saved.entries, [remote]);
    }

    #[test]
    fn malformed_saved_hosts_fall_back_without_overwriting_the_roster() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("hosts.json");
        fs::write(&path, "{broken").unwrap();

        let saved = SavedHosts::load_from(path.clone(), "Local", false);
        let targets = saved.targets(&saved.entries).unwrap();
        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].label, "Local");
        assert!(targets[0].destination.is_none());
        assert!(saved.write(&saved.entries).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{broken");

        let saved = SavedHosts::load_from(path.clone(), "Local", true);
        assert!(saved.targets(&saved.entries).unwrap().is_empty());
        fs::rename(&path, directory.path().join("hosts.json.old")).unwrap();
        let saved = SavedHosts::load_from(path, "Local", false);
        saved.write(&saved.entries).unwrap();
    }
}
