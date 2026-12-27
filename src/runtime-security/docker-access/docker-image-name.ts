/**
 * The full Docker image name value object, its Docker registry host, and the host and name rules
 * shared by the image mirror.
 */

declare const dockerImageNameBrand: unique symbol;
declare const dockerRegistryHostBrand: unique symbol;

/**
 * A Docker image name in its one full form: registry host, repository path, and tag, such as
 * `docker.io/library/app:latest`. Two spellings of one name are equal.
 *
 * Only `parseDockerImageName` creates it, from untrusted text such as an image name read from the
 * Docker builder.
 */
export type DockerImageName = string & { readonly [dockerImageNameBrand]: "DockerImageName" };

/**
 * The host, with an optional port, of the registry a Docker image name belongs to.
 *
 * Only letters, digits, dots, hyphens, and a port, so it is safe inside BuildKit's configuration
 * without further escaping.
 */
export type DockerRegistryHost = string & {
  readonly [dockerRegistryHostBrand]: "DockerRegistryHost";
};

const MAX_IMAGE_NAME_LENGTH = 512;
const HOST_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*(?::[0-9]+)?$/;
const PATH_COMPONENT_PATTERN = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/;
const TAG_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

const dockerHubHost = parseDockerRegistryHost("docker.io");
if (dockerHubHost === null) {
  throw new Error("The Docker Hub registry host must be valid.");
}

/** The Docker registry host of Docker Hub, `docker.io`. */
export const DOCKER_HUB_HOST: DockerRegistryHost = dockerHubHost;

/**
 * Returns the full, canonical Docker image name, or `null` for a name that is too long, uses a
 * digest, or has an invalid host, path, or tag.
 *
 * A first component is a Docker registry host only when it contains a dot, a colon, or an
 * upper-case letter, or is `localhost`. `index.docker.io` becomes `docker.io`, a single-component
 * Docker Hub path gets `library/`, and a missing tag becomes `latest`.
 */
export function parseDockerImageName(value: unknown): DockerImageName | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_IMAGE_NAME_LENGTH) {
    return null;
  }
  if (value.includes("@")) return null;
  const slash = value.indexOf("/");
  let host: DockerRegistryHost | null = DOCKER_HUB_HOST;
  let remainder = value;
  if (slash !== -1) {
    const candidate = value.slice(0, slash);
    if (isRegistryHostComponent(candidate)) {
      host = parseDockerRegistryHost(candidate);
      remainder = value.slice(slash + 1);
    }
  }
  if (host === null) return null;
  const colon = remainder.indexOf(":");
  const repository = colon === -1 ? remainder : remainder.slice(0, colon);
  const tag = colon === -1 ? "latest" : remainder.slice(colon + 1);
  if (!TAG_PATTERN.test(tag)) return null;
  const path = normalizeRepositoryPath(repository, host);
  if (path === null) return null;
  return `${host}/${path}:${tag}` as DockerImageName;
}

/** Returns the Docker registry host of an image name in its full form. */
export function dockerRegistryHostOf(name: DockerImageName): DockerRegistryHost {
  return name.slice(0, name.indexOf("/")) as DockerRegistryHost;
}

function isRegistryHostComponent(component: string): boolean {
  return component === "localhost" || /[.:A-Z]/.test(component);
}

function parseDockerRegistryHost(value: string): DockerRegistryHost | null {
  const host = value.toLowerCase();
  if (!HOST_PATTERN.test(host)) return null;
  return (host === "index.docker.io" ? "docker.io" : host) as DockerRegistryHost;
}

function normalizeRepositoryPath(repository: string, host: DockerRegistryHost): string | null {
  const components = repository.split("/");
  if (components.some((component) => !PATH_COMPONENT_PATTERN.test(component))) return null;
  return host === DOCKER_HUB_HOST && components.length === 1 ? `library/${repository}` : repository;
}
