/**
 * Runs `operation` with temporary plugin-process environment overrides and restores every touched
 * variable afterward, including when the operation throws.
 *
 * Tests that call this helper mutate the plugin process environment and must stay sequential
 * within a file; node:test runs top-level tests in a file sequentially by default.
 */
export async function withPluginEnvironment<T>(
  overrides: Readonly<Record<string, string | undefined>>,
  operation: () => Promise<T>,
): Promise<T> {
  const previousValues = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(overrides)) {
    previousValues.set(name, process.env[name]);
    setEnvironmentValue(name, value);
  }
  try {
    return await operation();
  } finally {
    for (const [name, value] of previousValues) {
      setEnvironmentValue(name, value);
    }
  }
}

/**
 * Environment overrides under which the host's own GitHub CLI configuration cannot be found:
 * `GH_CONFIG_DIR` and `XDG_CONFIG_HOME` are removed and `HOME` is `home`, a directory the test
 * owns. Spread it into the overrides of every test that opens a supported provider, so a login on
 * the machine running the tests never varies a launch.
 */
export function hostGitHubCliConfigurationAbsent(
  home: string,
): Readonly<Record<string, string | undefined>> {
  return { GH_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined, HOME: home };
}

function setEnvironmentValue(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
