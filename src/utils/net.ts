/** Networking helpers shared by the UI (IPv4 / IPv6 address formatting). */

/** True when the host string is an IPv6 literal (brackets allowed). */
export function isIpv6Host(host?: string | null): boolean {
    if (!host) return false;
    const bare = host.trim().replace(/^\[/, '').replace(/\]$/, '');
    if (!bare.includes(':')) return false;
    // IPv6 literal characters: hex digits, colons and dots (IPv4-mapped forms).
    return /^[0-9a-fA-F:.]+$/.test(bare);
}

/**
 * Join a host and port into an address string. IPv6 literals are wrapped in
 * brackets (e.g. `[2001:db8::1]:7777`); IPv4 and hostnames are left as-is.
 */
export function formatHostPort(host?: string | null, port?: number | string | null): string {
    const trimmed = (host ?? '').trim();
    if (!trimmed) return '';
    const bare = trimmed.replace(/^\[/, '').replace(/\]$/, '');
    const formattedHost = isIpv6Host(bare) ? `[${bare}]` : trimmed;
    if (port === undefined || port === null || port === '') return formattedHost;
    return `${formattedHost}:${port}`;
}
