/**
 * Wire protocol shared by the agent stream route and the client chat store.
 *
 * The body is the raw JSON text of the plan being generated. A control byte
 * (which can never appear inside JSON text) may be appended at the very end:
 *
 *  - ERROR_SENTINEL — everything after it is a human-readable error message.
 *
 * A clean end without it means the run finished.
 */
export const ERROR_SENTINEL = String.fromCodePoint(0);
