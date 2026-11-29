import { SimulationDemo } from "../components/simulation/simulation-demo";

export default function Page() {
  return (
    <main className="flex h-dvh min-h-[720px] min-w-[960px] flex-col overflow-auto bg-white p-4 font-mono text-neutral-900">
      <h1 className="mb-3 shrink-0 text-center text-xl">
        Factory Simulation Test
      </h1>
      <div className="min-h-0 flex-1">
        <SimulationDemo />
      </div>
    </main>
  );
}
