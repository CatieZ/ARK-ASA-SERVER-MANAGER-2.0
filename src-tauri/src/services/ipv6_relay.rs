//! IPv6 → IPv4 relay.
//!
//! ARK's dedicated server is effectively IPv4-only. To let IPv6 clients reach
//! it without modifying the game, this service listens on IPv6 wildcard ports
//! (`[::]:<port>`, IPv6-only sockets) and forwards UDP (game / peer / query)
//! and TCP (RCON) traffic to the ARK server on `127.0.0.1` (or its configured
//! local IPv4 bind address), using the same port number.
//!
//! Relay state is persisted per server in the `settings` table as
//! `ipv6_relay_<asa|ase>_<server_id>` = `1`/`0`. A background reconciler keeps
//! relays running exactly while the server is active and the setting is on.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::Connection;
use tauri::Manager;
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::{mpsc, watch};

use crate::AppState;

pub type RelayKey = (bool, i64); // (is_ase, server_id)

const MAX_UDP_SESSIONS: usize = 4096;
const UDP_SESSION_IDLE: Duration = Duration::from_secs(60);
const RELAY_SETTING_PREFIX: &str = "ipv6_relay_";

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayStatus {
    pub enabled: bool,
    pub running: bool,
    pub server_active: bool,
    pub target_ipv4: String,
    pub udp_ports: Vec<u16>,
    pub tcp_ports: Vec<u16>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ServerRelayInfo {
    pub enabled: bool,
    pub active: bool,
    pub target_ipv4: Ipv4Addr,
    pub udp_ports: Vec<u16>,
    pub tcp_ports: Vec<u16>,
}

struct RelayEntry {
    shutdown: watch::Sender<bool>,
    target_ipv4: Ipv4Addr,
    udp_ports: Vec<u16>,
    tcp_ports: Vec<u16>,
}

pub struct RelayManager {
    entries: Mutex<HashMap<RelayKey, RelayEntry>>,
    op_lock: tokio::sync::Mutex<()>,
}

impl Default for RelayManager {
    fn default() -> Self {
        Self::new()
    }
}

impl RelayManager {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            op_lock: tokio::sync::Mutex::new(()),
        }
    }

    pub fn status(&self, key: RelayKey) -> Option<RelayStatus> {
        let map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        map.get(&key).map(|entry| RelayStatus {
            enabled: true,
            running: true,
            server_active: true,
            target_ipv4: entry.target_ipv4.to_string(),
            udp_ports: entry.udp_ports.clone(),
            tcp_ports: entry.tcp_ports.clone(),
            error: None,
        })
    }

    pub fn active_keys(&self) -> Vec<RelayKey> {
        let map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        map.keys().copied().collect()
    }

    /// Ensure a relay is running for `key` with the given configuration.
    /// Restarts it if the configuration changed.
    pub async fn ensure(
        &self,
        key: RelayKey,
        target_ipv4: Ipv4Addr,
        udp_ports: Vec<u16>,
        tcp_ports: Vec<u16>,
    ) -> Result<RelayStatus, String> {
        let _guard = self.op_lock.lock().await;

        let mut udp: Vec<u16> = udp_ports.into_iter().filter(|p| *p > 0).collect();
        udp.sort_unstable();
        udp.dedup();
        let mut tcp: Vec<u16> = tcp_ports.into_iter().filter(|p| *p > 0).collect();
        tcp.sort_unstable();
        tcp.dedup();

        {
            let map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = map.get(&key) {
                if entry.target_ipv4 == target_ipv4
                    && entry.udp_ports == udp
                    && entry.tcp_ports == tcp
                {
                    return Ok(RelayStatus {
                        enabled: true,
                        running: true,
                        server_active: true,
                        target_ipv4: target_ipv4.to_string(),
                        udp_ports: udp,
                        tcp_ports: tcp,
                        error: None,
                    });
                }
            }
        }

        // Drop old sockets before rebinding.
        self.stop_locked(key);

        let mut udp_sockets = Vec::new();
        for port in &udp {
            let socket = bind_udp_v6(*port)
                .map_err(|e| format!("Failed to bind [::]:{} (UDP): {}", port, e))?;
            udp_sockets.push((*port, socket));
        }
        let mut tcp_listeners = Vec::new();
        for port in &tcp {
            let listener = bind_tcp_v6(*port)
                .map_err(|e| format!("Failed to bind [::]:{} (TCP): {}", port, e))?;
            tcp_listeners.push((*port, listener));
        }

        let (shutdown_tx, shutdown_rx) = watch::channel(false);

        for (port, socket) in udp_sockets {
            let target = SocketAddr::new(IpAddr::V4(target_ipv4), port);
            let rx = shutdown_rx.clone();
            tokio::spawn(run_udp_relay(socket, target, rx));
        }
        for (port, listener) in tcp_listeners {
            let target = SocketAddr::new(IpAddr::V4(target_ipv4), port);
            let rx = shutdown_rx.clone();
            tokio::spawn(run_tcp_relay(listener, target, rx));
        }

        {
            let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
            map.insert(
                key,
                RelayEntry {
                    shutdown: shutdown_tx,
                    target_ipv4,
                    udp_ports: udp.clone(),
                    tcp_ports: tcp.clone(),
                },
            );
        }

        Ok(RelayStatus {
            enabled: true,
            running: true,
            server_active: true,
            target_ipv4: target_ipv4.to_string(),
            udp_ports: udp,
            tcp_ports: tcp,
            error: None,
        })
    }

    pub async fn stop(&self, key: RelayKey) {
        let _guard = self.op_lock.lock().await;
        self.stop_locked(key);
    }

    fn stop_locked(&self, key: RelayKey) {
        let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = map.remove(&key) {
            let _ = entry.shutdown.send(true);
        }
    }
}

fn bind_udp_v6(port: u16) -> Result<UdpSocket, std::io::Error> {
    let socket = socket2::Socket::new(
        socket2::Domain::IPV6,
        socket2::Type::DGRAM,
        Some(socket2::Protocol::UDP),
    )?;
    socket.set_only_v6(true)?;
    let addr: socket2::SockAddr = SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), port).into();
    socket.bind(&addr)?;
    socket.set_nonblocking(true)?;
    UdpSocket::from_std(std::net::UdpSocket::from(socket))
}

fn bind_tcp_v6(port: u16) -> Result<TcpListener, std::io::Error> {
    let socket = socket2::Socket::new(
        socket2::Domain::IPV6,
        socket2::Type::STREAM,
        Some(socket2::Protocol::TCP),
    )?;
    socket.set_only_v6(true)?;
    let addr: socket2::SockAddr = SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), port).into();
    socket.bind(&addr)?;
    socket.listen(1024)?;
    socket.set_nonblocking(true)?;
    TcpListener::from_std(std::net::TcpListener::from(socket))
}

async fn run_udp_relay(
    socket: UdpSocket,
    target: SocketAddr,
    mut shutdown: watch::Receiver<bool>,
) {
    let listener = Arc::new(socket);
    let sessions: Arc<Mutex<HashMap<SocketAddr, mpsc::Sender<Vec<u8>>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let mut buf = [0u8; 2048];

    loop {
        tokio::select! {
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow() {
                    break;
                }
            }
            result = listener.recv_from(&mut buf) => {
                let Ok((len, client)) = result else {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                };
                let data = buf[..len].to_vec();

                let existing = sessions
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get(&client)
                    .cloned();
                if let Some(tx) = existing {
                    let _ = tx.try_send(data);
                    continue;
                }

                if sessions.lock().unwrap_or_else(|e| e.into_inner()).len() >= MAX_UDP_SESSIONS {
                    continue;
                }

                let upstream = match UdpSocket::bind(("0.0.0.0", 0)).await {
                    Ok(s) => s,
                    Err(_) => continue,
                };
                if upstream.connect(target).await.is_err() {
                    continue;
                }

                let (tx, mut rx) = mpsc::channel::<Vec<u8>>(256);
                sessions
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(client, tx.clone());
                let _ = tx.try_send(data);

                let listener_ref = listener.clone();
                let sessions_ref = sessions.clone();
                let mut sd = shutdown.clone();
                let tx_ref = tx;
                tokio::spawn(async move {
                    let mut up_buf = [0u8; 2048];
                    loop {
                        tokio::select! {
                            changed = sd.changed() => {
                                if changed.is_err() || *sd.borrow() {
                                    break;
                                }
                            }
                            message = rx.recv() => {
                                let Some(data) = message else { break };
                                if upstream.send(&data).await.is_err() {
                                    break;
                                }
                            }
                            reply = tokio::time::timeout(UDP_SESSION_IDLE, upstream.recv(&mut up_buf)) => {
                                match reply {
                                    Ok(Ok(n)) => {
                                        if listener_ref.send_to(&up_buf[..n], client).await.is_err() {
                                            break;
                                        }
                                    }
                                    _ => break,
                                }
                            }
                        }
                    }
                    let mut map = sessions_ref.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(existing) = map.get(&client) {
                        if existing.same_channel(&tx_ref) {
                            map.remove(&client);
                        }
                    }
                });
            }
        }
    }

    sessions.lock().unwrap_or_else(|e| e.into_inner()).clear();
}

async fn run_tcp_relay(
    listener: TcpListener,
    target: SocketAddr,
    mut shutdown: watch::Receiver<bool>,
) {
    loop {
        tokio::select! {
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow() {
                    break;
                }
            }
            result = listener.accept() => {
                let Ok((mut inbound, _peer)) = result else { continue };
                let mut sd = shutdown.clone();
                tokio::spawn(async move {
                    let connect = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(target)).await;
                    let Ok(Ok(mut outbound)) = connect else { return };
                    tokio::select! {
                        changed = sd.changed() => { let _ = changed; }
                        _ = tokio::io::copy_bidirectional(&mut inbound, &mut outbound) => {}
                    }
                });
            }
        }
    }
}

pub fn relay_setting_key(is_ase: bool, server_id: i64) -> String {
    format!(
        "{}{}_{}",
        RELAY_SETTING_PREFIX,
        if is_ase { "ase" } else { "asa" },
        server_id
    )
}

pub fn set_relay_enabled(
    conn: &Connection,
    is_ase: bool,
    server_id: i64,
    enabled: bool,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
        rusqlite::params![
            relay_setting_key(is_ase, server_id),
            if enabled { "1" } else { "0" }
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn to_port(value: i32) -> Option<u16> {
    if value > 0 && value <= u16::MAX as i32 {
        Some(value as u16)
    } else {
        None
    }
}

/// Translate the configured server IP into the IPv4 address the relay should
/// forward to. Specific local IPv4 bind addresses are honoured; everything else
/// (wildcard, IPv6, public/non-local addresses) falls back to loopback.
fn target_ipv4_from(ip: &str) -> Ipv4Addr {
    let trimmed = ip.trim();
    let bare = trimmed
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(trimmed);
    match bare.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => {
            if v4.is_unspecified() || v4.is_loopback() {
                Ipv4Addr::LOCALHOST
            } else if crate::services::network::is_local_interface_ip(bare) {
                v4
            } else {
                Ipv4Addr::LOCALHOST
            }
        }
        _ => Ipv4Addr::LOCALHOST,
    }
}

pub fn load_server_relay_info(
    conn: &Connection,
    is_ase: bool,
    server_id: i64,
) -> Option<ServerRelayInfo> {
    let (status, game_port, query_port, rcon_port, ip_address): (String, i32, i32, i32, String) =
        if is_ase {
            conn.query_row(
                "SELECT status, port, query_port, rcon_port, COALESCE(ip_address, '') \
                 FROM ase_servers WHERE id = ?1",
                [server_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .ok()?
        } else {
            conn.query_row(
                "SELECT status, game_port, query_port, rcon_port, COALESCE(ip_address, '') \
                 FROM servers WHERE id = ?1",
                [server_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .ok()?
        };

    let enabled = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [relay_setting_key(is_ase, server_id)],
            |row| row.get::<_, String>(0),
        )
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    let active = matches!(
        status.to_ascii_lowercase().as_str(),
        "online" | "running" | "starting" | "restarting"
    );

    let mut udp_ports = Vec::new();
    if let Some(game) = to_port(game_port) {
        udp_ports.push(game);
        if let Some(peer) = game.checked_add(1) {
            if peer > 0 {
                udp_ports.push(peer);
            }
        }
    }
    if let Some(query) = to_port(query_port) {
        udp_ports.push(query);
    }
    udp_ports.sort_unstable();
    udp_ports.dedup();

    let mut tcp_ports = Vec::new();
    if let Some(rcon) = to_port(rcon_port) {
        tcp_ports.push(rcon);
    }

    Some(ServerRelayInfo {
        enabled,
        active,
        target_ipv4: target_ipv4_from(&ip_address),
        udp_ports,
        tcp_ports,
    })
}

/// Reconcile running relays with the database: enabled + active servers get a
/// relay, everything else is stopped. Called by the background watcher and
/// after the toggle command.
pub async fn reconcile_from_app(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let manager = state.ipv6_relay.clone();

    let mut server_infos: Vec<(RelayKey, ServerRelayInfo)> = Vec::new();
    if let Ok(db) = state.db.lock() {
        if let Ok(conn) = db.get_connection() {
            let collect_ids = |table: &str| -> Vec<i64> {
                let mut ids = Vec::new();
                if let Ok(mut stmt) = conn.prepare(&format!("SELECT id FROM {}", table)) {
                    if let Ok(rows) = stmt.query_map([], |row| row.get::<_, i64>(0)) {
                        for id in rows.flatten() {
                            ids.push(id);
                        }
                    }
                }
                ids
            };
            for id in collect_ids("servers") {
                if let Some(info) = load_server_relay_info(&conn, false, id) {
                    server_infos.push(((false, id), info));
                }
            }
            for id in collect_ids("ase_servers") {
                if let Some(info) = load_server_relay_info(&conn, true, id) {
                    server_infos.push(((true, id), info));
                }
            }
        }
    }

    let desired: HashMap<RelayKey, ServerRelayInfo> = server_infos
        .into_iter()
        .filter(|(_, info)| info.enabled && info.active)
        .collect();

    for key in manager.active_keys() {
        if !desired.contains_key(&key) {
            manager.stop(key).await;
        }
    }

    for (key, info) in desired {
        if let Err(e) = manager
            .ensure(
                key,
                info.target_ipv4,
                info.udp_ports.clone(),
                info.tcp_ports.clone(),
            )
            .await
        {
            log::warn!(
                "[IPv6 Relay] Failed for {} server {}: {}",
                if key.0 { "ASE" } else { "ASA" },
                key.1,
                e
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn free_port() -> u16 {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.local_addr().unwrap().port()
    }

    #[tokio::test]
    async fn udp_relay_forwards_ipv6_to_ipv4() {
        let port = free_port();
        let backend = UdpSocket::bind(("127.0.0.1", port)).await.unwrap();
        let echo = tokio::spawn(async move {
            let mut buf = [0u8; 128];
            loop {
                let Ok((n, peer)) = backend.recv_from(&mut buf).await else {
                    break;
                };
                let _ = backend.send_to(&buf[..n], peer).await;
            }
        });

        let manager = RelayManager::new();
        manager
            .ensure((false, 1), Ipv4Addr::LOCALHOST, vec![port], Vec::new())
            .await
            .unwrap();

        let client = UdpSocket::bind("[::1]:0").await.unwrap();
        let dest = format!("[::1]:{}", port);
        client.send_to(b"hello", &dest).await.unwrap();
        let mut buf = [0u8; 64];
        let (n, _) = tokio::time::timeout(Duration::from_secs(3), client.recv_from(&mut buf))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(&buf[..n], b"hello");

        manager.stop((false, 1)).await;
        echo.abort();
    }

    #[tokio::test]
    async fn tcp_relay_forwards_ipv6_to_ipv4() {
        let port = free_port();
        let backend = TcpListener::bind(("127.0.0.1", port)).await.unwrap();
        let echo = tokio::spawn(async move {
            loop {
                let Ok((stream, _)) = backend.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let (mut rd, mut wr) = tokio::io::split(stream);
                    let _ = tokio::io::copy(&mut rd, &mut wr).await;
                });
            }
        });

        let manager = RelayManager::new();
        manager
            .ensure((false, 2), Ipv4Addr::LOCALHOST, Vec::new(), vec![port])
            .await
            .unwrap();

        let mut client = TcpStream::connect(("::1", port)).await.unwrap();
        client.write_all(b"ping").await.unwrap();
        let mut buf = [0u8; 4];
        client.read_exact(&mut buf).await.unwrap();
        assert_eq!(&buf, b"ping");

        manager.stop((false, 2)).await;
        echo.abort();
    }

    #[test]
    fn relay_routes_to_specific_local_ipv4_otherwise_loopback() {
        assert_eq!(target_ipv4_from("127.0.0.1"), Ipv4Addr::LOCALHOST);
        assert_eq!(target_ipv4_from("0.0.0.0"), Ipv4Addr::LOCALHOST);
        assert_eq!(target_ipv4_from("2001:db8::1"), Ipv4Addr::LOCALHOST);
        assert_eq!(target_ipv4_from(""), Ipv4Addr::LOCALHOST);
        assert_eq!(target_ipv4_from("203.0.113.5"), Ipv4Addr::LOCALHOST);
    }
}
