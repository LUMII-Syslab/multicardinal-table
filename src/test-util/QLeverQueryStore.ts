import type { MainModule } from "@ad-freiburg/qlever";
import type { QueryStoreProvider } from "./QueryStore";

const minNodeVersion = 24;

let modulePromise: Promise<MainModule> | undefined;
let storeCount = 0;

async function loadModule(): Promise<MainModule> {
  // NOTE: Older versions cannot compile the module (it is wasm64) and fail with an obscure error
  if (Number(process.versions.node.split(".")[0]) < minNodeVersion) {
    throw new Error(`QLever requires Node.js ${minNodeVersion}+, got ${process.versions.node}`);
  }
  const { default: createQleverModule } = await import("@ad-freiburg/qlever");
  // NOTE: Index builder and engine logs are discarded
  return await createQleverModule({ print: () => {}, printErr: () => {} });
}

/** QLever throws C++ exceptions, which have no message on the JS side. */
function withReadableErrors<T>(qlever: MainModule, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof Error) throw e;
    throw new Error([qlever.getExceptionMessage(e)].flat().join(": "), { cause: e });
  }
}

/**
 * Runs QLever in-process via WASM. Every store has its own index in the in-memory filesystem.
 */
export const QLeverQueryStoreProvider: QueryStoreProvider = {
  storeFromTtl: async ({ ttl }) => {
    const qlever = await (modulePromise ??= loadModule());

    const baseName = `/store-${storeCount++}`;
    const ttlFile = `${baseName}.ttl`;
    qlever.FS.writeFile(ttlFile, ttl);

    // NOTE: The objects are never freed, they live as long as the worker of the test file
    const engine = withReadableErrors(qlever, () => {
      const file = new qlever.InputFileSpecification();
      file.filename = ttlFile;
      file.filetype = qlever.Filetype.Turtle;
      const inputFiles = new qlever.InputFileSpecificationVector();
      inputFiles.push_back(file);

      const config = new qlever.IndexBuilderConfig();
      config.baseName = baseName;
      config.inputFiles = inputFiles;
      config.vocabType = qlever.VocabularyType.OnDiskCompressed;
      qlever.Qlever.buildIndex(config);

      return new qlever.Qlever(new qlever.EngineConfig(config));
    });

    return {
      executeQuery: async ({ query }) =>
        JSON.parse(
          withReadableErrors(qlever, () => engine.query(query, qlever.MediaType.sparqlJson)),
        ),
    };
  },
};
