use keyring::v1::Entry;
use std::sync::Arc;
use zeroize::Zeroizing;

const SERVICE: &str = "guiHTOP SSH";
pub(super) type Password = Arc<Zeroizing<String>>;

#[derive(Clone)]
pub(super) enum Credential {
    Session(Password),
    Saved(String),
}

impl Credential {
    pub async fn password(self) -> Option<Password> {
        match self {
            Self::Session(password) => Some(password),
            Self::Saved(id) => tokio::task::spawn_blocking(move || {
                let password = Entry::new(SERVICE, &id).ok()?.get_password().ok()?;
                Some(Arc::new(Zeroizing::new(password)))
            })
            .await
            .ok()
            .flatten(),
        }
    }
}

pub(super) fn saved_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(super) async fn store(password: Password) -> Option<String> {
    tokio::task::spawn_blocking(move || {
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).ok()?;
        let id: String = nonce.iter().map(|byte| format!("{byte:02x}")).collect();
        Entry::new(SERVICE, &id)
            .ok()?
            .set_password(&password)
            .ok()?;
        Some(id)
    })
    .await
    .ok()
    .flatten()
}

pub(super) async fn delete(ids: Vec<String>) {
    if !ids.is_empty() {
        let _ = tokio::task::spawn_blocking(move || {
            for id in ids {
                if let Ok(entry) = Entry::new(SERVICE, &id) {
                    let _ = entry.delete_credential();
                }
            }
        })
        .await;
    }
}
