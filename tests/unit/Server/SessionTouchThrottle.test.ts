import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SessionTouchThrottle} from '../../../src/Server/HttpServer/SessionTouchThrottle.js';

describe('SessionTouchThrottle', () => {

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('lets the first touch of an unknown session through', () => {
        const t = new SessionTouchThrottle(60_000);

        expect(t.shouldTouch('a', 3_600_000)).toBe(true);
    });

    it('skips touches inside the window after a write and allows them after it', () => {
        const t = new SessionTouchThrottle(60_000);
        t.markWritten('a');

        vi.advanceTimersByTime(59_999);
        expect(t.shouldTouch('a', 3_600_000)).toBe(false);

        vi.advanceTimersByTime(1);
        expect(t.shouldTouch('a', 3_600_000)).toBe(true);
    });

    it('caps the window at 10% of the session maxAge', () => {
        const t = new SessionTouchThrottle(60_000);
        t.markWritten('a');

        // maxAge 100 s → window 10 s
        vi.advanceTimersByTime(9_999);
        expect(t.shouldTouch('a', 100_000)).toBe(false);

        vi.advanceTimersByTime(1);
        expect(t.shouldTouch('a', 100_000)).toBe(true);
    });

    it('touches on every call when disabled (0)', () => {
        const t = new SessionTouchThrottle(0);
        t.markWritten('a');

        expect(t.shouldTouch('a', 3_600_000)).toBe(true);
        expect(t.size()).toBe(0);
    });

    it('forgets destroyed sessions', () => {
        const t = new SessionTouchThrottle(60_000);
        t.markWritten('a');
        t.forget('a');

        expect(t.shouldTouch('a', 3_600_000)).toBe(true);
    });

    it('stays bounded and drops the oldest entry', () => {
        const t = new SessionTouchThrottle(60_000, 0.1, 2);
        t.markWritten('a');
        t.markWritten('b');
        t.markWritten('c');

        expect(t.size()).toBe(2);
        // 'a' was dropped → an extra (harmless) touch
        expect(t.shouldTouch('a', 3_600_000)).toBe(true);
        expect(t.shouldTouch('c', 3_600_000)).toBe(false);
    });

});