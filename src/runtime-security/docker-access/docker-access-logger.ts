/**
 * Receives warnings about Docker access in this Paseo plugin process.
 *
 * Every message is already prefixed with `nono-paseo:` and names the failed operation and its
 * target, so a caller only decides where the warning goes.
 */
export interface DockerAccessLogger {
  warn(message: string): void;
}
