/**
 * The minimal logger the plugin uses for recoverable failures. Callers include the operation and
 * target in each message and prefix it with `nono-paseo:`; credentials are never logged.
 */
export interface PluginLogger {
  warn(message: string): void;
}
