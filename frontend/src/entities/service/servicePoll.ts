/**
 * Fallback polling interval while SSE is disconnected, so Vision server and ComfyUI status still
 * updates globally without reloading. While SSE is connected, the backend pushes status changes.
 */
export const SERVICE_POLL_MS = 5_000;
