use reqwest::Client;
use std::io::ErrorKind;
use std::net::{IpAddr, Ipv6Addr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::time::Duration;

const PUBLIC_IPV4_URLS: &[&str] = &["https://api-ipv4.ip.sb/ip", "https://api.ip.sb/ip"];
const PUBLIC_IPV6_URLS: &[&str] = &[
    "https://api-ipv6.ip.sb/ip",
    "https://ipv6.icanhazip.com",
    "https://v6.ident.me",
];

async fn fetch_public_ip(url: &str, want_v6: bool) -> Result<String, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;

    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("{}: {}", url, e))?;
    let text = response
        .text()
        .await
        .map_err(|e| format!("{}: {}", url, e))?;
    let ip = text.trim().to_string();
    match ip.parse::<IpAddr>() {
        Ok(IpAddr::V6(_)) if want_v6 => Ok(ip),
        Ok(IpAddr::V4(_)) if !want_v6 => Ok(ip),
        _ => Err(format!("Unexpected response from {}: {}", url, ip)),
    }
}

/// Detect the host's public IPv4 address.
pub async fn get_public_ipv4() -> Result<String, String> {
    let mut last_err = String::from("no public IP endpoint configured");
    for url in PUBLIC_IPV4_URLS {
        match fetch_public_ip(url, false).await {
            Ok(ip) => return Ok(ip),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

/// Quick, packet-free check for a usable IPv6 default route.
fn ipv6_route_available() -> bool {
    UdpSocket::bind("[::]:0")
        .and_then(|socket| socket.connect("[2606:4700:4700::1111]:53"))
        .is_ok()
}

/// Detect the host's public IPv6 address (only succeeds on IPv6-capable hosts).
/// All IPv6-only endpoints are raced so an unreachable one cannot stall the UI.
pub async fn get_public_ipv6() -> Result<String, String> {
    if !ipv6_route_available() {
        return Err("No IPv6 route available on this host".to_string());
    }
    let mut pending = futures_util::stream::FuturesUnordered::new();
    for url in PUBLIC_IPV6_URLS {
        pending.push(fetch_public_ip(url, true));
    }
    let mut last_err = String::from("No IPv6 endpoint succeeded");
    while let Some(result) = futures_util::StreamExt::next(&mut pending).await {
        match result {
            Ok(ip) => return Ok(ip),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

/// Backwards-compatible IPv4 lookup used by existing callers.
pub async fn get_public_ip() -> Result<String, String> {
    get_public_ipv4().await
}

#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicIps {
    pub ipv4: Option<String>,
    pub ipv6: Option<String>,
}

/// Detect both public addresses concurrently. Either side may be `None`.
pub async fn get_public_ips() -> PublicIps {
    let (v4, v6) = tokio::join!(get_public_ipv4(), get_public_ipv6());
    PublicIps {
        ipv4: v4.ok(),
        ipv6: v6.ok(),
    }
}

fn is_ipv6_literal(host: &str) -> bool {
    let unbracketed = host
        .trim()
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or_else(|| host.trim());
    unbracketed.parse::<Ipv6Addr>().is_ok()
}

/// Join a host (IPv4, hostname, or bare/bracketed IPv6) and port into an
/// address string usable by `ToSocketAddrs` / `UdpSocket::connect`.
pub fn format_host_port(host: &str, port: u16) -> String {
    let trimmed = host.trim();
    let unbracketed = trimmed
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(trimmed);
    if unbracketed.parse::<Ipv6Addr>().is_ok() {
        format!("[{}]:{}", unbracketed, port)
    } else {
        format!("{}:{}", trimmed, port)
    }
}

/// True when the address is an IPv6 literal (with or without brackets).
pub fn is_ipv6_host(host: &str) -> bool {
    is_ipv6_literal(host)
}

fn is_link_local_v6(ip: &Ipv6Addr) -> bool {
    (ip.segments()[0] & 0xffc0) == 0xfe80
}

fn is_global_unicast_v6(ip: &Ipv6Addr) -> bool {
    (ip.segments()[0] & 0xe000) == 0x2000
}

fn is_unique_local_v6(ip: &Ipv6Addr) -> bool {
    (ip.segments()[0] & 0xfe00) == 0xfc00
}

#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalIps {
    pub ipv4: Option<String>,
    pub ipv6: Option<String>,
}

/// Returns preferred local IPv4 and IPv6 interface addresses.
/// IPv6 prefers a global unicast address, then a unique-local (ULA) address;
/// loopback, unspecified and link-local addresses are skipped.
pub fn get_local_ips() -> LocalIps {
    let mut v4: Option<String> = None;
    let mut v6_global: Option<String> = None;
    let mut v6_ula: Option<String> = None;

    if let Ok(interfaces) = local_ip_address::list_afinet_netifas() {
        for (_name, ip) in interfaces {
            match ip {
                IpAddr::V4(a) if !a.is_loopback() && !a.is_unspecified() => {
                    if v4.is_none() {
                        v4 = Some(a.to_string());
                    }
                }
                IpAddr::V6(a) if !a.is_loopback() && !a.is_unspecified() && !is_link_local_v6(&a) => {
                    let s = a.to_string();
                    if is_global_unicast_v6(&a) {
                        if v6_global.is_none() {
                            v6_global = Some(s);
                        }
                    } else if is_unique_local_v6(&a) && v6_ula.is_none() {
                        v6_ula = Some(s);
                    }
                }
                _ => {}
            }
        }
    }

    LocalIps {
        ipv4: v4,
        ipv6: v6_global.or(v6_ula),
    }
}

/// Check if an IP address string belongs to a local network interface on this machine.
/// Used to prevent passing public/WAN IPs to `-MultiHome`, which causes UE5/ShooterGame
/// socket bind failures (WSAEADDRNOTAVAIL 10049) and crashes.
pub fn is_local_interface_ip(ip_str: &str) -> bool {
    let trimmed = ip_str.trim();
    let unbracketed = trimmed
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(trimmed);

    if unbracketed.is_empty()
        || unbracketed.eq_ignore_ascii_case("localhost")
        || unbracketed == "0.0.0.0"
        || unbracketed == "::"
    {
        return true;
    }

    let target_ip: IpAddr = match unbracketed.parse() {
        Ok(ip) => ip,
        Err(_) => return false,
    };

    if target_ip.is_loopback() || target_ip.is_unspecified() {
        return true;
    }

    // Check all network interfaces on the host
    if let Ok(interfaces) = local_ip_address::list_afinet_netifas() {
        for (_name, iface_ip) in interfaces {
            if iface_ip == target_ip {
                return true;
            }
        }
    } else if let Ok(default_local) = local_ip_address::local_ip() {
        if default_local == target_ip {
            return true;
        }
    }

    false
}

pub fn check_port_open(ip: &str, port: u16) -> bool {
    let addr = format_host_port(ip, port);
    if let Ok(addrs) = addr.to_socket_addrs() {
        for addr in addrs {
            if TcpStream::connect_timeout(&addr, Duration::from_secs(2)).is_ok() {
                return true;
            }
        }
    }
    false
}

fn bind_conflicts<T>(result: std::io::Result<T>) -> bool {
    match result {
        Ok(_) => false,
        // IPv6 (or IPv4) may simply be unavailable on this host; that is not a conflict.
        Err(e) => !matches!(e.kind(), ErrorKind::AddrNotAvailable | ErrorKind::Unsupported),
    }
}

/// Check if a local UDP port is already in use by trying to bind to it (IPv4 or IPv6)
pub fn is_udp_port_in_use(port: u16) -> bool {
    if port == 0 {
        return false;
    }
    bind_conflicts(UdpSocket::bind(("0.0.0.0", port)))
        || bind_conflicts(UdpSocket::bind(("::", port)))
}

/// Check if a local TCP port is actively in use or listening
pub fn is_tcp_port_in_use(port: u16) -> bool {
    if port == 0 {
        return false;
    }
    // Check if an active TCP listener responds to connection (IPv4 or IPv6 loopback)
    for host in ["127.0.0.1", "::1"] {
        let addr = format_host_port(host, port);
        if let Ok(socket_addrs) = addr.to_socket_addrs() {
            for sa in socket_addrs {
                if TcpStream::connect_timeout(&sa, Duration::from_millis(150)).is_ok() {
                    return true;
                }
            }
        }
    }
    // If no active listener accepted connection, test bindability on both families
    bind_conflicts(TcpListener::bind(("0.0.0.0", port)))
        || bind_conflicts(TcpListener::bind(("::", port)))
}

/// Check if a local port is already in use across either protocol
pub fn is_port_in_use(port: u16) -> bool {
    if port == 0 {
        return false;
    }
    is_udp_port_in_use(port) || is_tcp_port_in_use(port)
}

/// Query the server using A2S_INFO protocol to check if it's reachable and ready
/// Returns True if the server responds to the query (IPv4 or IPv6)
pub fn query_server(ip: &str, port: u16) -> bool {
    // A2S_INFO Request: 0xFF 0xFF 0xFF 0xFF 'T' Source Engine Query \0
    let request = [
        0xFF, 0xFF, 0xFF, 0xFF, // Header
        0x54, // 'T' (A2S_INFO)
        0x53, 0x6F, 0x75, 0x72, 0x63, 0x65, 0x20, 0x45, 0x6E, 0x67, 0x69, 0x6E, 0x65, 0x20, 0x51,
        0x75, 0x65, 0x72, 0x79, // "Source Engine Query"
        0x00, // Null terminator
    ];

    // Bind a socket of the same family as the destination address.
    let bind_addr = if is_ipv6_host(ip) { "[::]:0" } else { "0.0.0.0:0" };

    match UdpSocket::bind(bind_addr) {
        Ok(socket) => {
            // Set a short timeout
            if socket.set_read_timeout(Some(Duration::from_secs(2))).is_err() {
                return false;
            }
            if socket.set_write_timeout(Some(Duration::from_secs(2))).is_err() {
                return false;
            }

            let addr = format_host_port(ip, port);
            if socket.connect(addr).is_err() {
                return false;
            }

            if socket.send(&request).is_err() {
                return false;
            }

            let mut buffer = [0u8; 1400];
            match socket.recv(&mut buffer) {
                Ok(size) => {
                    // Verify response header: 0xFF 0xFF 0xFF 0xFF
                    if size > 4
                        && buffer[0] == 0xFF
                        && buffer[1] == 0xFF
                        && buffer[2] == 0xFF
                        && buffer[3] == 0xFF
                    {
                        return true;
                    }
                    false
                }
                Err(_) => false,
            }
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_host_ports_for_ipv4_ipv6_and_hostnames() {
        assert_eq!(format_host_port("192.168.1.5", 7777), "192.168.1.5:7777");
        assert_eq!(format_host_port("example.com", 27015), "example.com:27015");
        assert_eq!(format_host_port("::1", 27020), "[::1]:27020");
        assert_eq!(format_host_port("[::1]", 27020), "[::1]:27020");
        assert_eq!(
            format_host_port("2001:db8::1234", 7777),
            "[2001:db8::1234]:7777"
        );
        assert_eq!(
            format_host_port("[2001:db8::1234]", 7777),
            "[2001:db8::1234]:7777"
        );
    }

    #[test]
    fn recognizes_ipv6_literals() {
        assert!(is_ipv6_host("::1"));
        assert!(is_ipv6_host("[2001:db8::1]"));
        assert!(!is_ipv6_host("127.0.0.1"));
        assert!(!is_ipv6_host("example.com"));
    }

    #[test]
    fn wildcard_and_loopback_are_local_interface_values() {
        assert!(is_local_interface_ip("0.0.0.0"));
        assert!(is_local_interface_ip("::"));
        assert!(is_local_interface_ip("127.0.0.1"));
        assert!(is_local_interface_ip("::1"));
        assert!(is_local_interface_ip("[::1]"));
        assert!(is_local_interface_ip("localhost"));
    }
}
