import { GenericContainer, Wait } from "testcontainers";
import type { TestProject } from "vite-plus/test/node";
import { shouldSkipContainer } from "./docker";

// NOTE: Newer builds of 7.2.17 (seen in r25.1) order numbers as strings, e.g. 1000 < 2 < 300
const imageName = "openlink/virtuoso-opensource-7:7.2.17-r24-g49d82bd-alpine";
const port = 8890;

// NOTE: Compared to the default config, this one does not install the Conductor web UI nor load
// plugins, which would take longer than the rest of the startup
const virtuosoConfig = `[Database]
DatabaseFile = virtuoso.db
ErrorLogFile = virtuoso.log
LockFile = virtuoso.lck
TransactionFile = virtuoso.trx
xa_persistent_file = virtuoso.pxa

[TempDatabase]
DatabaseFile = virtuoso-temp.db
TransactionFile = virtuoso-temp.trx

[Parameters]
ServerPort = 1111
CaseMode = 2
MaxClientConnections = 20
CheckpointInterval = 0
DirsAllowed = .

[HTTPServer]
ServerPort = ${port}
ServerRoot = ../vsp
MaxClientConnections = 20
`;

// NOTE: By default anonymous users can only read. Virtuoso runs this file before it goes online.
const initScript = `GRANT SPARQL_UPDATE TO "SPARQL";
DB.DBA.RDF_DEFAULT_USER_PERMS_SET ('nobody', 7);
`;

/**
 * Start a single Virtuoso server for the whole test run. Vitest runs this once per process, so in
 * watch mode the server is also kept between reruns.
 */
export default async function setup(project: TestProject) {
  if (await shouldSkipContainer("Virtuoso")) {
    project.provide("virtuosoUrl", null);
    return;
  }

  const container = await new GenericContainer(imageName)
    .withExposedPorts(port)
    .withCopyContentToContainer([
      { content: virtuosoConfig, target: "/tmp/virtuoso.ini" },
      { content: initScript, target: "/tmp/autoexec.isql" },
    ])
    // NOTE: The entrypoint of the image starts the server three times to set the database up, but
    // the server also creates a missing database itself. The files are copied by the command
    // because the database directory is a volume.
    .withEntrypoint(["sh", "-c"])
    .withCommand(["cp /tmp/virtuoso.ini /tmp/autoexec.isql . && exec virtuoso-t -f"])
    .withWaitStrategy(Wait.forHttp("/sparql?query=ASK%7B%7D", port))
    .start();

  project.provide("virtuosoUrl", `http://${container.getHost()}:${container.getMappedPort(port)}`);

  return async () => {
    await container.stop();
  };
}
