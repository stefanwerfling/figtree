/**
 * Poll an async condition until it is true or the timeout hits.
 * @param {Function} predicate
 * @param {number} timeoutMs
 * @param {number} intervalMs
 */
export const pollUntil = async(
    predicate: () => Promise<boolean>,
    timeoutMs: number = 2000,
    intervalMs: number = 10
): Promise<void> => {
    const start = Date.now();

    // eslint-disable-next-line no-await-in-loop -- polling loop
    while (!await predicate()) {
        if (Date.now() - start > timeoutMs) {
            throw new Error(`pollUntil: condition not met within ${timeoutMs}ms`);
        }

        // eslint-disable-next-line no-await-in-loop -- polling loop
        await new Promise((r) => {
            setTimeout(r, intervalMs);
        });
    }
};