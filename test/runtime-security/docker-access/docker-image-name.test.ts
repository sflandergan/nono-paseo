import assert from "node:assert/strict";
import test from "node:test";
import {
  dockerRegistryHostOf,
  parseDockerImageName,
  type DockerImageName,
} from "../../../src/runtime-security/docker-access/docker-image-name.ts";

/** Tests for parsing Docker image names into their full form and reading their registry host. */

function imageName(text: string): DockerImageName {
  const name = parseDockerImageName(text);
  assert.ok(name !== null, `expected "${text}" to parse as an image name`);
  return name;
}

test("the image name app resolves to docker.io/library/app:latest", () => {
  assert.equal(parseDockerImageName("app"), "docker.io/library/app:latest");
});

test("the image name app:dev resolves to docker.io/library/app:dev", () => {
  assert.equal(parseDockerImageName("app:dev"), "docker.io/library/app:dev");
});

test("the image name me/app resolves to docker.io/me/app:latest", () => {
  assert.equal(parseDockerImageName("me/app"), "docker.io/me/app:latest");
});

test("the image name index.docker.io/me/app resolves to docker.io/me/app:latest", () => {
  assert.equal(parseDockerImageName("index.docker.io/me/app"), "docker.io/me/app:latest");
});

test("the image name ghcr.io/me/app:dev resolves to ghcr.io/me/app:dev", () => {
  assert.equal(parseDockerImageName("ghcr.io/me/app:dev"), "ghcr.io/me/app:dev");
});

test("the image name localhost/app resolves to localhost/app:latest", () => {
  assert.equal(parseDockerImageName("localhost/app"), "localhost/app:latest");
});

test("the image name localhost:5000/app belongs to the Docker registry host localhost:5000", () => {
  assert.equal(dockerRegistryHostOf(imageName("localhost:5000/app")), "localhost:5000");
});

test('the image name evil.io"]/app:dev is refused because its host contains a quote and a bracket', () => {
  assert.equal(parseDockerImageName('evil.io"]/app:dev'), null);
});

test("an image name whose host contains a line break is refused", () => {
  for (const rejected of ["evil.io\n/app:dev", "ghcr.io\r\nme/app:dev", "evil\n.io/app:dev"]) {
    assert.equal(parseDockerImageName(rejected), null);
  }
});

test("an image name given by digest is refused", () => {
  assert.equal(parseDockerImageName(`docker.io/library/app@sha256:${"0".repeat(64)}`), null);
  assert.equal(parseDockerImageName(`app@sha256:${"0".repeat(64)}`), null);
});

test("an image name of 600 characters is refused", () => {
  assert.equal(parseDockerImageName("a".repeat(600)), null);
});
