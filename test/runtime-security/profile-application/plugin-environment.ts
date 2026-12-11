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

function setEnvironmentValue(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
