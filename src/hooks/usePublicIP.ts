import { useQuery } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';

export interface PublicIps {
    ipv4: string | null;
    ipv6: string | null;
}

/**
 * Detects both the public IPv4 and IPv6 address via the backend. Either family
 * may be `null` when the host has no connectivity for it.
 */
export function usePublicIPs() {
    return useQuery({
        queryKey: ['publicIPs'],
        queryFn: async (): Promise<PublicIps> => {
            const result = await invoke<PublicIps>('get_public_ips');
            return {
                ipv4: result?.ipv4 ?? null,
                ipv6: result?.ipv6 ?? null,
            };
        },
        staleTime: 60 * 1000 * 30, // 30 minutes
        retry: 2,
    });
}

/**
 * Backwards-compatible hook returning the primary public address
 * (IPv4 preferred, IPv6 fallback).
 */
export function usePublicIP() {
    const query = usePublicIPs();
    return {
        ...query,
        data: query.data?.ipv4 ?? query.data?.ipv6 ?? undefined,
    };
}
