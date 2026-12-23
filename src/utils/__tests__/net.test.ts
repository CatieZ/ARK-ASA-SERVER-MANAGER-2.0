import { describe, expect, it } from 'vitest';
import { formatHostPort, isIpv6Host } from '../net';

describe('net utils', () => {
    it('detects IPv6 literals with and without brackets', () => {
        expect(isIpv6Host('::1')).toBe(true);
        expect(isIpv6Host('[2001:db8::1]')).toBe(true);
        expect(isIpv6Host('127.0.0.1')).toBe(false);
        expect(isIpv6Host('example.com')).toBe(false);
        expect(isIpv6Host('')).toBe(false);
        expect(isIpv6Host(null)).toBe(false);
    });

    it('formats IPv4, hostnames and IPv6 hosts with ports', () => {
        expect(formatHostPort('192.168.1.5', 7777)).toBe('192.168.1.5:7777');
        expect(formatHostPort('example.com', 27015)).toBe('example.com:27015');
        expect(formatHostPort('::1', 27020)).toBe('[::1]:27020');
        expect(formatHostPort('[::1]', 27020)).toBe('[::1]:27020');
        expect(formatHostPort('2001:db8::1234', 7777)).toBe('[2001:db8::1234]:7777');
        expect(formatHostPort('[2001:db8::1234]', 7777)).toBe('[2001:db8::1234]:7777');
    });

    it('keeps bare hosts when no port is provided', () => {
        expect(formatHostPort('::1')).toBe('[::1]');
        expect(formatHostPort('192.168.1.5')).toBe('192.168.1.5');
        expect(formatHostPort('')).toBe('');
    });
});
