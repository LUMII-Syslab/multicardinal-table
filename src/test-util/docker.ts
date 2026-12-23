import { getContainerRuntimeClient } from "testcontainers";

async function isDockerAvailable(): Promise<boolean> {
  try {
    await getContainerRuntimeClient();
    return true;
  } catch {
    return false;
  }
}

/** Whether tests of an engine that runs in a container should be skipped, warns if so. */
export async function shouldSkipContainer(engineName: string): Promise<boolean> {
  // NOTE: CI must not pass without testing every engine, so there the container start fails instead
  if (process.env.CI || (await isDockerAvailable())) return false;
  console.warn(`Docker is not available, skipping ${engineName} integration tests`);
  return true;
}
