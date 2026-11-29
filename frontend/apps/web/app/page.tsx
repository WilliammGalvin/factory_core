import { SimulationDemo } from "../components/simulation/simulation-demo";

export default function Page() {
  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-white p-6 font-mono text-neutral-900">
      <h1 className="mb-4 text-center text-xl">Factory Simulation Test</h1>
      <div className="min-h-0 flex-1">
        <SimulationDemo />
      </div>
    </main>
  );
}
