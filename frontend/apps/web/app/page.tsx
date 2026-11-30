import { FactorySimulationEditor } from "@orbit/simulation-ui";

export default function Page() {
  const apiBaseUrl =
    process.env.NEXT_PUBLIC_FACTORY_GO_API_URL ?? "http://127.0.0.1:8080";
  const runEndpoint = new URL("/api/v1/runs", apiBaseUrl).toString();
  const verifyEndpoint = new URL("/api/v1/verify", apiBaseUrl).toString();

  return (
    <main className="flex h-dvh min-h-[720px] min-w-[960px] flex-col overflow-auto bg-white p-4 font-mono text-neutral-900">
      <h1 className="mb-3 shrink-0 text-center text-xl">
        Factory Simulation Editor
      </h1>
      <div className="min-h-0 flex-1">
        <FactorySimulationEditor
          runEndpoint={runEndpoint}
          verifyEndpoint={verifyEndpoint}
        />
      </div>
    </main>
  );
}
