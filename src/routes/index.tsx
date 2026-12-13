import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { ChatApp } from "@/components/nexus/chat-app";
import type { EngineSnapshot } from "@/lib/nexus/types";

const getEngineSnapshot = createServerFn({ method: "GET" }).handler(async (): Promise<EngineSnapshot> => {
  const { publicSnapshot } = await import("@/lib/nexus/worker.server");
  return publicSnapshot();
});

export const Route = createFileRoute("/")({
  loader: () => getEngineSnapshot(),
  component: Home,
});

function Home() {
  const snapshot = Route.useLoaderData();
  return <ChatApp initial={snapshot} />;
}
