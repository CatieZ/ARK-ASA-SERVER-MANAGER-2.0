use crate::services::ipv6_relay::{self, RelayStatus};
use crate::AppState;
use tauri::State;

/// Toggle the IPv6 → IPv4 relay for a server and persist the preference.
/// When the server is active the relay starts immediately; otherwise it will
/// start automatically once the server reaches a running state.
#[tauri::command]
pub async fn set_ipv6_relay(
    state: State<'_, AppState>,
    server_id: i64,
    server_type: String,
    enabled: bool,
) -> Result<RelayStatus, String> {
    let is_ase = server_type.eq_ignore_ascii_case("ASE");

    let info = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        ipv6_relay::set_relay_enabled(&conn, is_ase, server_id, enabled)?;
        ipv6_relay::load_server_relay_info(&conn, is_ase, server_id)
            .ok_or_else(|| "Server not found".to_string())?
    };

    let key = (is_ase, server_id);
    if enabled && info.active {
        let mut status = state
            .ipv6_relay
            .ensure(
                key,
                info.target_ipv4,
                info.udp_ports.clone(),
                info.tcp_ports.clone(),
            )
            .await?;
        status.enabled = enabled;
        status.server_active = info.active;
        Ok(status)
    } else {
        state.ipv6_relay.stop(key).await;
        Ok(RelayStatus {
            enabled,
            running: false,
            server_active: info.active,
            target_ipv4: info.target_ipv4.to_string(),
            udp_ports: info.udp_ports,
            tcp_ports: info.tcp_ports,
            error: None,
        })
    }
}

#[tauri::command]
pub fn get_ipv6_relay_status(
    state: State<'_, AppState>,
    server_id: i64,
    server_type: String,
) -> Result<RelayStatus, String> {
    let is_ase = server_type.eq_ignore_ascii_case("ASE");
    let info = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        ipv6_relay::load_server_relay_info(&conn, is_ase, server_id)
            .ok_or_else(|| "Server not found".to_string())?
    };

    if let Some(mut status) = state.ipv6_relay.status((is_ase, server_id)) {
        status.enabled = info.enabled;
        status.server_active = info.active;
        Ok(status)
    } else {
        Ok(RelayStatus {
            enabled: info.enabled,
            running: false,
            server_active: info.active,
            target_ipv4: info.target_ipv4.to_string(),
            udp_ports: info.udp_ports,
            tcp_ports: info.tcp_ports,
            error: None,
        })
    }
}
