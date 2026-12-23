import { isJsonObject } from "../../../../json-object.ts";
import type { DockerFieldPolicy } from "../../docker-field-policy.ts";
import { deny, type Deny } from "../../docker-policy-decision.ts";

/**
 * The tmpfs options a container create may set: listed flags and sizes only, never mount flags such
 * as bind.
 */

const TMPFS_FLAGS: readonly string[] = [
  "rw",
  "ro",
  "exec",
  "noexec",
  "suid",
  "nosuid",
  "dev",
  "nodev",
  "tmpcopyup",
  "notmpcopyup",
];

const TMPFS_KEYED_OPTIONS: readonly string[] = [
  "size",
  "mode",
  "uid",
  "gid",
  "nr_inodes",
  "nr_blocks",
];

/** A `HostConfig.Tmpfs` map: absolute container paths to comma-separated listed tmpfs options. */
export const tmpfsField: DockerFieldPolicy = {
  review: (value, field) => {
    if (value === undefined || value === null) return null;
    if (!isJsonObject(value)) return deny(`${field} must be an object`, "forbidden");
    for (const [target, options] of Object.entries(value)) {
      if (!target.startsWith("/")) {
        return deny(`tmpfs target "${target}" must be an absolute container path`, "forbidden");
      }
      if (typeof options !== "string") {
        return tmpfsOptionDenial(String(options));
      }
      const denial = reviewTmpfsOptionString(options);
      if (denial !== null) return denial;
    }
    return null;
  },
};

/** A `Mounts[].TmpfsOptions.Options` list: listed flags or listed key-and-value pairs. */
export const tmpfsOptionsField: DockerFieldPolicy = {
  review: (value) => {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value)) return deny("Options must be a list", "forbidden");
    for (const entry of value) {
      const denial = reviewTmpfsOptionEntry(entry);
      if (denial !== null) return denial;
    }
    return null;
  },
};

/** Checks each comma-separated option; the empty string sets no options and is allowed. */
function reviewTmpfsOptionString(options: string): Deny | null {
  if (options === "") return null;
  for (const option of options.split(",")) {
    if (!isListedTmpfsOption(option)) return tmpfsOptionDenial(option);
  }
  return null;
}

function reviewTmpfsOptionEntry(entry: unknown): Deny | null {
  if (!Array.isArray(entry)) return tmpfsOptionDenial(String(entry));
  if (entry.length === 1 && typeof entry[0] === "string" && TMPFS_FLAGS.includes(entry[0])) {
    return null;
  }
  if (
    entry.length === 2 &&
    typeof entry[0] === "string" &&
    typeof entry[1] === "string" &&
    TMPFS_KEYED_OPTIONS.includes(entry[0])
  ) {
    return null;
  }
  return tmpfsOptionDenial(entry.map((part) => String(part)).join("="));
}

function isListedTmpfsOption(option: string): boolean {
  if (TMPFS_FLAGS.includes(option)) return true;
  const separator = option.indexOf("=");
  return separator !== -1 && TMPFS_KEYED_OPTIONS.includes(option.slice(0, separator));
}

function tmpfsOptionDenial(option: string): Deny {
  return deny(`tmpfs option "${option}" is not allowed`, "forbidden");
}
