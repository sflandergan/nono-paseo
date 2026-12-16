import { nestedFields, text, unrestricted } from "../../docker-field-policy-expressions.ts";
import type { DockerFieldPolicies } from "../../docker-field-policy.ts";
import { clientLabels } from "../../owner-label.ts";
import { hostConfigFields } from "./host-config-fields.ts";
import { volumesField } from "./mount-fields.ts";
import { endpointsConfig } from "./network-mode-fields.ts";

/**
 * The reviewed top-level fields of a container create body, including `HostConfig` and
 * `NetworkingConfig`.
 */

export const containerConfigFields: DockerFieldPolicies = {
  Hostname: unrestricted,
  Domainname: unrestricted,
  User: unrestricted,
  AttachStdin: unrestricted,
  AttachStdout: unrestricted,
  AttachStderr: unrestricted,
  ExposedPorts: unrestricted,
  Tty: unrestricted,
  OpenStdin: unrestricted,
  StdinOnce: unrestricted,
  Env: unrestricted,
  Cmd: unrestricted,
  Healthcheck: unrestricted,
  ArgsEscaped: unrestricted,
  Image: text,
  Volumes: volumesField,
  WorkingDir: unrestricted,
  Entrypoint: unrestricted,
  NetworkDisabled: unrestricted,
  MacAddress: unrestricted,
  OnBuild: unrestricted,
  Labels: clientLabels,
  StopSignal: unrestricted,
  StopTimeout: unrestricted,
  Shell: unrestricted,
  HostConfig: nestedFields(hostConfigFields),
  NetworkingConfig: nestedFields({ EndpointsConfig: endpointsConfig }),
};
