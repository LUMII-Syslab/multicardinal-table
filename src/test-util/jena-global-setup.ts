import { GenericContainer, Wait, getContainerRuntimeClient } from "testcontainers";
import type { TestProject } from "vite-plus/test/node";

const imageName = "stain/jena-fuseki:5.1.0";
const port = 3030;

// NOTE: By default only the admin user can manage datasets
const shiroConfig = `[urls]
/** = anon
`;

async function isDockerAvailable(): Promise<boolean> {
  try {
    await getContainerRuntimeClient();
    return true;
  } catch {
    return false;
  }
}

/**
 * Start a single Fuseki server for the whole test run. Vitest runs this once per process, so in
 * watch mode the server is also kept between reruns.
 */
export default async function setup(project: TestProject) {
  // NOTE: CI must not pass without testing every engine, so there the container start fails instead
  if (!process.env.CI && !(await isDockerAvailable())) {
    console.warn("Docker is not available, skipping Jena integration tests");
    project.provide("jenaUrl", null);
    return;
  }

  const container = await new GenericContainer(imageName)
    .withExposedPorts(port)
    // NOTE: The server is short-lived, so quick startup matters more than fully optimized code
    .withEnvironment({ JVM_ARGS: "-Xmx1G -XX:TieredStopAtLevel=1" })
    .withEntrypoint(["/jena-fuseki/fuseki-server"])
    .withCopyContentToContainer([{ content: shiroConfig, target: "/fuseki/shiro.ini" }])
    .withWaitStrategy(Wait.forHttp("/$/ping", port))
    .start();

  project.provide("jenaUrl", `http://${container.getHost()}:${container.getMappedPort(port)}`);

  return async () => {
    await container.stop();
  };
}
