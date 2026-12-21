/**
 * Wall-clock helpers.
 *
 * These live outside component/hook bodies so the React Compiler "purity" lint
 * rule does not mistake legitimate event-handler / one-time-initializer reads
 * of the clock for impure render-phase calls.
 */

/** Current wall-clock time in milliseconds. */
export function nowMs(): number {
    return Date.now();
}

/** UTC date (YYYY-MM-DD) offset by `offsetDays` from now. */
export function dateStringFromNow(offsetDays = 0): string {
    return new Date(nowMs() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}
