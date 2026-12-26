import React, { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { Globe, Wifi, Terminal, AlertTriangle, Loader2, Copy, Check, Activity, Cpu, HelpCircle, GraduationCap, X, Save } from 'lucide-react';
import { cn } from '../../utils/helpers';
import { formatHostPort } from '../../utils/net';
import StatusBadge from '../ui/StatusBadge';
import { getEngineTheme } from '../../utils/gameTheme';
import { getSetting, setSetting } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { tc as __i18nText } from "../../i18n/hardcoded";


interface ServerStatusBarProps {
    serverId: number;
    serverType: 'ASA' | 'ASE';
}

interface VisibilityReport {
    status: string;
    availability: string;
    localIp: string;
    localIpv6?: string | null;
    publicIp: string | null;
    publicIpv6?: string | null;
    queryPort: number;
    gamePort?: number;
    processRunning?: boolean;
    startupConfirmed?: boolean;
    rconReachable?: boolean;
    localQueryOk?: boolean;
    publicQueryOk?: boolean;
    externalListingStatus?: string;
    readinessStage?: string;
}

export const ServerStatusBar: React.FC<ServerStatusBarProps> = ({ serverId, serverType }) => {
    const { t } = useTranslation();
    const tokens = getEngineTheme(serverType);
    const [report, setReport] = useState<VisibilityReport | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [copiedType, setCopiedType] = useState<'lan' | 'lan6' | 'wan' | 'wan6' | null>(null);
    const [showGuide, setShowGuide] = useState(false);
    const [showNat64Guide, setShowNat64Guide] = useState(false);
    const [hostname, setHostname] = useState('');
    const [savedHostname, setSavedHostname] = useState('');
    const [savingHostname, setSavingHostname] = useState(false);
    const hostnameSettingKey = `ipv6_client_hostname_${serverType.toLowerCase()}_${serverId}`;
    const inFlightRef = useRef(false);
    const mountedRef = useRef(true);

    useEffect(() => {
        let cancelled = false;
        getSetting(hostnameSettingKey)
            .then((value) => {
                if (cancelled) return;
                setHostname(value ?? '');
                setSavedHostname(value ?? '');
            })
            .catch(() => { /* hostname is optional */ });
        return () => {
            cancelled = true;
        };
    }, [hostnameSettingKey]);

    const fetchStatus = useCallback(async () => {
        if (inFlightRef.current) return;
        inFlightRef.current = true;
        try {
            const res = await invoke<VisibilityReport>('get_server_visibility_status', {
                serverId,
                serverType,
            });
            if (!mountedRef.current) return;
            setReport(res);
            setError(null);
        } catch (err: any) {
            if (!mountedRef.current) return;
            console.error(__i18nText("Failed to query visibility status:"), err);
            setError(String(err));
        } finally {
            inFlightRef.current = false;
            if (mountedRef.current) {
                setLoading(false);
            }
        }
    }, [serverId, serverType]);

    useEffect(() => {
        mountedRef.current = true;
        fetchStatus();
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchStatus();
            }
        }, 10000);
        return () => {
            mountedRef.current = false;
            clearInterval(interval);
        };
    }, [fetchStatus]);

    useTauriEvent<{ server_id: number; status: string; is_ase?: boolean; server_type?: string }>(
        'server-status-change',
        useCallback((payload) => {
            if (payload.server_type && payload.server_type !== serverType) return;
            if (payload.is_ase !== undefined && payload.is_ase !== (serverType === 'ASE')) return;
            if (payload.server_id === serverId) {
                fetchStatus();
            }
        }, [serverId, serverType, fetchStatus])
    );

    const handleCopy = async (text: string, type: 'lan' | 'lan6' | 'wan' | 'wan6') => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedType(type);
            setTimeout(() => setCopiedType(null), 2000);
        } catch (err) {
            console.error(__i18nText("Failed to copy to clipboard:"), err);
        }
    };

    const gamePort = report?.gamePort ?? report?.queryPort ?? 0;
    const publicGameAddress = report?.publicIp ? formatHostPort(report.publicIp, gamePort) : null;
    const hostnameAddress = savedHostname.trim() ? formatHostPort(savedHostname.trim(), gamePort) : null;

    const copyToClipboard = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            toast.success(t('common.copied', 'Copied to clipboard'));
        } catch (err) {
            console.error(__i18nText("Failed to copy to clipboard:"), err);
            toast.error(String(err));
        }
    };

    const saveHostname = async () => {
        const raw = hostname.trim().toLowerCase();
        let clean = raw.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        if (clean && !clean.startsWith('[') && clean.includes(':') && clean.indexOf(':') === clean.lastIndexOf(':')) {
            clean = clean.slice(0, clean.indexOf(':'));
        }
        if (clean && !/^[a-z0-9.-]+$/.test(clean)) {
            toast.error('请输入有效的主机名（例如 ark.example.com）');
            return;
        }
        setSavingHostname(true);
        try {
            await setSetting(hostnameSettingKey, clean);
            setHostname(clean);
            setSavedHostname(clean);
            toast.success(clean ? '玩家连接域名已保存' : '玩家连接域名已清空');
        } catch (err) {
            toast.error(String(err));
        } finally {
            setSavingHostname(false);
        }
    };

    if (loading && !report) {
        return (
            <div className="w-full flex items-center justify-center bg-[var(--surface)] border border-[var(--border)] rounded-xl px-6 py-8 mt-4">
                <div className="flex flex-col items-center gap-2.5">
                    <Loader2 className={cn('w-6 h-6 animate-spin', tokens.accentText)} />
                    <span className="text-xs text-[var(--text-secondary)]">
                        {t('serverManager.statusBar.loading', 'Checking visibility diagnostics')}
                    </span>
                </div>
            </div>
        );
    }

    if (error && !report) {
        return (
            <div className="w-full flex flex-col sm:flex-row items-center justify-between bg-[var(--surface)] border border-rose-500/30 rounded-xl p-5 mt-4 gap-4">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 bg-rose-500/12 rounded-[8px] border border-rose-500/25 flex items-center justify-center text-rose-500 dark:text-[#e5484d]">
                        <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <div>
                        <h4 className="font-medium text-sm text-[var(--text-primary)]">{t('serverManager.statusBar.diagnosticsFailed', 'Diagnostics unavailable')}</h4>
                        <p className="text-xs text-rose-500 dark:text-[#e5484d] mt-0.5">{error}</p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={fetchStatus}
                    className="px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-[8px] font-medium border border-[var(--border)] transition-colors text-xs cursor-pointer shrink-0"
                >
                    {t('common.retry', 'Retry')}
                </button>
            </div>
        );
    }

    const currentStatus = report?.status || 'stopped';
    const currentAvailability = report?.availability || 'unavailable';

    const isProcessActive =
        report?.processRunning !== undefined
            ? report.processRunning
            : currentStatus !== 'stopped' && currentStatus !== 'uninstalled';
    const isPortBound =
        report?.localQueryOk === true ||
        report?.rconReachable === true ||
        report?.startupConfirmed === true ||
        currentAvailability === 'lan' ||
        currentAvailability === 'global';
    const isLanVisible =
        report?.localQueryOk !== undefined
            ? report.localQueryOk
            : currentAvailability === 'lan' || currentAvailability === 'global';
    const isWanVisible =
        report?.publicQueryOk !== undefined
            ? report.publicQueryOk
            : currentAvailability === 'global';

    const edgeColor =
        isWanVisible
            ? 'bg-emerald-500'
            : isLanVisible || report?.rconReachable
                ? 'bg-amber-500'
                : 'bg-[var(--border-hover)]';

    const lanStepText = isLanVisible
        ? t('serverManager.diagnostics.lanVisible', 'Responsive (A2S)')
        : report?.rconReachable
            ? t('serverManager.diagnostics.rconOnly', 'RCON open (A2S pending)')
            : isProcessActive
                ? t('serverManager.diagnostics.queryPending', 'Awaiting response')
                : t('serverManager.diagnostics.lanBlocked', 'No response');

    const wanStepText = isWanVisible
        ? t('serverManager.diagnostics.wanQueryOk', 'Public query OK (listing unconfirmed)')
        : isProcessActive
            ? t('serverManager.diagnostics.wanBlocked', 'Unconfirmed / filtered')
            : t('serverManager.diagnostics.unavailable', 'Unavailable');

    const diagnosticSteps = [
        {
            title: t('serverManager.diagnostics.process', 'Game process'),
            active: isProcessActive,
            text: isProcessActive ? t('serverManager.diagnostics.processRunning', 'Active PID') : t('serverManager.diagnostics.processInactive', 'Inactive'),
            icon: Cpu,
            tone: 'positive' as const,
        },
        {
            title: t('serverManager.diagnostics.port', 'UDP port binding'),
            active: isPortBound,
            text: report?.localQueryOk
                ? t('serverManager.diagnostics.portBound', 'Listening')
                : report?.rconReachable
                    ? t('serverManager.diagnostics.rconOpen', 'RCON open')
                    : report?.startupConfirmed
                        ? t('serverManager.diagnostics.initializing', 'Initializing')
                        : t('serverManager.diagnostics.portClosed', 'Closed'),
            icon: Terminal,
            tone: 'positive' as const,
        },
        {
            title: t('serverManager.diagnostics.lan', 'LAN reachability'),
            active: isLanVisible,
            text: lanStepText,
            icon: Wifi,
            tone: 'warning' as const,
        },
        {
            title: t('serverManager.diagnostics.wan', 'Global visibility'),
            active: isWanVisible,
            text: wanStepText,
            icon: Globe,
            tone: 'engine' as const,
        },
    ];

    return (
        <div className="@container w-full flex flex-col bg-[var(--surface)] border border-[var(--border)] rounded-xl mt-4 relative overflow-hidden">
            <div className={cn('absolute left-0 top-0 bottom-0 w-1', edgeColor)} aria-hidden="true" />

            {/* Header */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 pl-5 border-b border-[var(--border)] gap-3">
                <div className="flex items-center gap-3">
                    <Activity className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <div>
                        <span className="text-xs text-[var(--text-muted)] block">
                            {t('serverManager.statusBar.systemLabel', 'Network diagnostics')}
                        </span>
                        <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs font-medium text-[var(--text-primary)]">
                                {t('serverManager.statusBar.visibility', 'Visibility').replace(/[\s:\u00a0]+$/, '')}:
                            </span>
                            <StatusBadge
                                status={currentStatus}
                                label={t(`serverManager.serverStatus.${currentStatus.toLowerCase()}`, currentStatus)}
                            />
                        </div>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setShowGuide(!showGuide)}
                        className={cn(
                            'flex items-center gap-1.5 px-3 h-8 rounded-[8px] border text-xs font-medium transition-colors cursor-pointer',
                            showGuide
                                ? cn(tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)
                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <HelpCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{showGuide ? t('serverManager.statusBar.hideTroubleshoot', 'Hide guide') : t('serverManager.statusBar.troubleshoot', 'Troubleshoot')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowNat64Guide(true)}
                        className="flex items-center gap-1.5 px-3 h-8 rounded-[8px] border text-xs font-medium transition-colors cursor-pointer bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        title="IPv6-only 玩家如何通过 NAT64 / 464XLAT 连接这台 IPv4 服务器"
                    >
                        <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>IPv6 / NAT64</span>
                    </button>

                    {report && (currentStatus === 'online' || currentStatus === 'starting') && (
                        <>
                            <div className="flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] h-8 px-2.5 gap-2">
                                <span className="text-xs text-[var(--text-muted)]">{t('serverManager.statusBar.lanLabel', 'LAN')}</span>
                                <span className="text-xs font-mono tabular-nums text-[var(--text-primary)] select-text">
                                    {formatHostPort(report.localIp, report.queryPort)}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => handleCopy(formatHostPort(report.localIp, report.queryPort), 'lan')}
                                    className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                    title={t('serverManager.statusBar.copyLan', 'Copy LAN address')}
                                >
                                    {copiedType === 'lan' ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                </button>
                            </div>

                            {report.localIpv6 && (
                                <div className="flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] h-8 px-2.5 gap-2">
                                    <span className="text-xs text-[var(--text-muted)]">LAN IPv6</span>
                                    <span className="text-xs font-mono tabular-nums text-[var(--text-primary)] select-text max-w-[280px] truncate" title={formatHostPort(report.localIpv6, report.queryPort)}>
                                        {formatHostPort(report.localIpv6, report.queryPort)}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => handleCopy(formatHostPort(report.localIpv6, report.queryPort), 'lan6')}
                                        className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                        title={t('serverManager.statusBar.copyLan', 'Copy LAN address')}
                                    >
                                        {copiedType === 'lan6' ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                    </button>
                                </div>
                            )}

                            {report.publicIp && (
                                <div className="flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] h-8 px-2.5 gap-2">
                                    <span className="text-xs text-[var(--text-muted)]">{t('serverManager.statusBar.wanLabel', 'WAN')}</span>
                                    <span
                                        className={cn(
                                            'text-xs font-mono tabular-nums select-text',
                                            isWanVisible ? tokens.accentText : 'text-[var(--text-muted)] line-through'
                                        )}
                                    >
                                        {formatHostPort(report.publicIp, report.queryPort)}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => isWanVisible && handleCopy(formatHostPort(report.publicIp, report.queryPort), 'wan')}
                                        disabled={!isWanVisible}
                                        className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-colors"
                                        title={isWanVisible ? t('serverManager.statusBar.copyWan', 'Copy WAN address') : t('serverManager.statusBar.wanUnavailable', 'Public IP queries blocked')}
                                    >
                                        {copiedType === 'wan' ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                    </button>
                                </div>
                            )}

                            {report.publicIpv6 && (
                                <div className="flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] h-8 px-2.5 gap-2">
                                    <span className="text-xs text-[var(--text-muted)]">WAN IPv6</span>
                                    <span
                                        className={cn(
                                            'text-xs font-mono tabular-nums select-text max-w-[280px] truncate',
                                            isWanVisible ? tokens.accentText : 'text-[var(--text-muted)] line-through'
                                        )}
                                        title={formatHostPort(report.publicIpv6, report.queryPort)}
                                    >
                                        {formatHostPort(report.publicIpv6, report.queryPort)}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => isWanVisible && handleCopy(formatHostPort(report.publicIpv6, report.queryPort), 'wan6')}
                                        disabled={!isWanVisible}
                                        className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-colors"
                                        title={isWanVisible ? t('serverManager.statusBar.copyWan', 'Copy WAN address') : t('serverManager.statusBar.wanUnavailable', 'Public IP queries blocked')}
                                    >
                                        {copiedType === 'wan6' ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Diagnostic Grid */}
            <div className="grid grid-cols-1 @[26rem]:grid-cols-2 @[52rem]:grid-cols-4 gap-3 p-4 pl-5">
                {diagnosticSteps.map((step) => {
                    const Icon = step.icon;
                    const activeBox =
                        step.tone === 'positive'
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]'
                            : step.tone === 'warning'
                                ? 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400'
                                : cn(tokens.accentSoftBg, tokens.accentBorder, tokens.accentText);

                    return (
                        <div
                            key={step.title}
                            className="flex items-center gap-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] p-3 min-w-0"
                        >
                            <div
                                className={cn(
                                    'w-9 h-9 rounded-[8px] border flex items-center justify-center shrink-0',
                                    step.active ? activeBox : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)]'
                                )}
                            >
                                <Icon className="w-4 h-4" strokeWidth={1.5} />
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="text-xs text-[var(--text-muted)] truncate">{step.title}</div>
                                <div className="text-xs font-medium text-[var(--text-primary)] mt-0.5 truncate">{step.text}</div>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Guide */}
            {showGuide && (
                <div className="border-t border-[var(--border)] bg-[var(--bg-deep)] p-5 pl-6 space-y-4">
                    <div className="flex items-center gap-2">
                        <GraduationCap className={cn('w-4 h-4', tokens.accentText)} strokeWidth={1.5} />
                        <h4 className="font-medium text-sm text-[var(--text-primary)]">
                            {t('serverManager.statusBar.guide.title', 'Diagnostics guide')}
                        </h4>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] max-w-4xl leading-relaxed">
                        {t('serverManager.statusBar.guide.intro', 'Diagnostics run sequentially from local process startup through public query reachability.')}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className="flex items-center gap-2 text-emerald-600 dark:text-[#4cc38a] text-xs font-medium">
                                <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>1. {t('serverManager.diagnostics.process', 'Game process')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.processDesc', 'Confirms whether the server executable is actively running on the host.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className="text-emerald-600 dark:text-[#4cc38a] font-medium">{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {t('serverManager.statusBar.guide.processFix', 'Start the server instance from the control panel.')}
                            </div>
                        </div>

                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className="flex items-center gap-2 text-emerald-600 dark:text-[#4cc38a] text-xs font-medium">
                                <Terminal className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>2. {t('serverManager.diagnostics.port', 'UDP port binding')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.portDesc', 'Checks whether the game/query UDP sockets are bound and listening.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className="text-emerald-600 dark:text-[#4cc38a] font-medium">{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {serverType === 'ASE'
                                    ? t('serverManager.statusBar.guide.portFixAse', 'Check that no other server occupies the same game or query port (7777 / 27015).')
                                    : t('serverManager.statusBar.guide.portFixAsa', 'ASA needs 1-5 minutes to load maps and mods before binding port 7777. Check conflicts with netstat -ano | findstr :7777.')}
                            </div>
                        </div>

                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-xs font-medium">
                                <Wifi className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>3. {t('serverManager.diagnostics.lan', 'LAN reachability')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.lanDesc', 'Queries localhost A2S responsiveness for local network joins.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className="text-amber-600 dark:text-amber-400 font-medium">{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {t('serverManager.statusBar.guide.lanFix', 'Allow the server binary through Windows Firewall for inbound UDP/TCP traffic.')}
                            </div>
                        </div>

                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className={cn('flex items-center gap-2 text-xs font-medium', tokens.accentText)}>
                                <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>4. {t('serverManager.diagnostics.wan', 'Global visibility')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.wanDesc', 'Tests public reachability from external nodes.')}{' '}
                                {t('serverManager.statusBar.guide.wanNote', 'Routers without NAT loopback may report filtered locally even when public players can join.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className={cn('font-medium', tokens.accentText)}>{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {serverType === 'ASE'
                                    ? t('serverManager.statusBar.guide.wanFixAse', 'Forward Game Port (7777 UDP), Raw Port (7778 UDP), and Query Port (27015 UDP).')
                                    : t('serverManager.statusBar.guide.wanFixAsa', 'Forward Game Port (7777 UDP) on your router. Behind CGNAT, use a tunnel such as playit.gg.')}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {showNat64Guide && createPortal(
                <div
                    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget) setShowNat64Guide(false);
                    }}
                >
                    <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl">
                        <div className="flex items-center justify-between gap-3 mb-3">
                            <div className="flex items-center gap-2">
                                <Globe className={cn('w-4 h-4', tokens.accentText)} strokeWidth={1.5} />
                                <h3 className="text-sm font-semibold text-[var(--text-primary)]">IPv6 玩家访问指南（NAT64 / 464XLAT）</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowNat64Guide(false)}
                                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                                title={__i18nText("Close")}
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>

                        <div className="space-y-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                            <p>
                                服务器仍然以 IPv4 运行，<strong className="text-[var(--text-primary)]">不需要修改 ARK 或网络</strong>。
                                IPv6-only 的玩家可以借助其网络的 <strong>NAT64 + DNS64</strong> 或 <strong>464XLAT / CLAT</strong> 连接到这台服务器。
                            </p>

                            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-3 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[var(--text-muted)]">玩家 IPv4 连接地址</span>
                                    <span className="font-mono text-[var(--text-primary)] select-text">{publicGameAddress ?? 'N/A'}</span>
                                    {publicGameAddress && (
                                        <button
                                            type="button"
                                            onClick={() => copyToClipboard(publicGameAddress)}
                                            className="p-1 rounded-[4px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                            title={__i18nText("Copy")}
                                        >
                                            <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <label className="block text-[var(--text-muted)]" htmlFor={`nat64-hostname-${serverId}`}>
                                        玩家连接域名（可选；指向服务器公网 IPv4 的域名 / DDNS）
                                    </label>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <input
                                            id={`nat64-hostname-${serverId}`}
                                            type="text"
                                            value={hostname}
                                            onChange={(e) => setHostname(e.target.value)}
                                            placeholder="ark.example.com"
                                            className="flex-1 min-w-[180px] h-8 px-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--input-background)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                                        />
                                        <button
                                            type="button"
                                            onClick={saveHostname}
                                            disabled={savingHostname}
                                            className={cn('h-8 px-3 rounded-[8px] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer', tokens.primaryButton)}
                                        >
                                            <Save className="w-3.5 h-3.5" strokeWidth={1.5} /> 保存
                                        </button>
                                    </div>
                                    {hostnameAddress && (
                                        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                                            <span>玩家连接地址（域名）</span>
                                            <span className="font-mono text-[var(--text-primary)] select-text">{hostnameAddress}</span>
                                            <button
                                                type="button"
                                                onClick={() => copyToClipboard(hostnameAddress)}
                                                className="p-1 rounded-[4px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                                title={__i18nText("Copy")}
                                            >
                                                <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            </button>
                                        </div>
                                    )}
                                    <p className="text-[11px] text-[var(--text-muted)]">
                                        DNS64 只会为域名合成 IPv6 地址（64:ff9b::/96），直接输入 IPv4 字面量不会触发 NAT64。
                                    </p>
                                </div>
                            </div>

                            <div>
                                <h4 className="text-xs font-semibold text-[var(--text-primary)] mb-1">方式 A：NAT64 / DNS64（由玩家网络提供）</h4>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li>玩家网络需要 DNS64 把域名解析成 <code className="font-mono">64:ff9b::/96</code> 前缀的 IPv6 地址，并把发往该前缀的流量交给 NAT64。</li>
                                    <li>
                                        玩家使用<strong>域名</strong>连接：ARK 控制台执行{' '}
                                        <code className="font-mono">open {savedHostname || '你的域名'}:{gamePort || 7777}</code>
                                        （EOS/Steam 服务器列表仍可能只走 IPv4，直接连接更可靠）。
                                    </li>
                                    <li>如果域名解析不出 64:ff9b:: 地址，说明玩家侧没有可用的 DNS64/NAT64。</li>
                                </ul>
                            </div>

                            <div>
                                <h4 className="text-xs font-semibold text-[var(--text-primary)] mb-1">方式 B：464XLAT / CLAT（由玩家设备提供本地 IPv4）</h4>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li>Android / iOS 在 IPv6-only 蜂窝网络通常自带 464XLAT，玩家可直接填服务器 IPv4 地址连接。</li>
                                    <li>Linux 可用 clatd（配合 Jool/Tayga + DNS64）；Windows 10/11 没有内置 CLAT，需要双栈网络或额外的 CLAT 网关（例如 Linux/WSL 网关）。</li>
                                    <li>对 ARK 来说客户端就是普通 IPv4 连接，服务器端无需任何改动。</li>
                                </ul>
                            </div>

                            <div className="rounded-[8px] border border-[var(--border)] bg-[var(--bg-deep)] p-3">
                                <div className="font-semibold text-[var(--text-primary)] mb-1">自建 NAT64 / DNS64 网关（局域网 / IPv6-only 网络）</div>
                                <p>
                                    Linux 可用 Jool 或 Tayga 做 NAT64（前缀 <code className="font-mono">64:ff9b::/96</code>），再配 Unbound/BIND 的 DNS64 模块，把玩家 DNS 指向网关即可。
                                    示例配置和排查步骤见仓库文档 <code className="font-mono">documentation/guides/IPV6_NAT64_464XLAT.md</code>。
                                </p>
                            </div>

                            <div>
                                <div className="font-semibold text-[var(--text-primary)] mb-1">限制</div>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li>前提是服务器本身有可达的公网 IPv4（或已通过隧道暴露 IPv4）；玩家侧网络没有 NAT64/464XLAT 时此方案无效。</li>
                                    <li>NAT64 会减少可用 MTU（IPv4→IPv6 多 20 字节），玩家侧如遇断线可尝试调低 MTU。</li>
                                    <li>本分支（方案二）不含服务器侧 IPv6→IPv4 中继；如需玩家完全无需客户端/网络支持，请使用主分支的 IPv6 Relay 功能。</li>
                                </ul>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default ServerStatusBar;
