import { version } from "@orbit/sim-view";

export default function Page() {
  return (
    <main style={{ padding: 24 }}>
      <h1>sim-view test</h1>
      <p>library version: {version}</p>
    </main>
  );
}
