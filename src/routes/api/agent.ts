import { createFileRoute } from "@tanstack/react-router";
import { handleOptions, settle, handleAgent } from "@/lib/nexus/worker.server";

export const Route = createFileRoute("/api/agent")({
  server: {
    handlers: {
      OPTIONS: () => handleOptions(),
      POST: ({ request }) => settle(handleAgent(request)),
    },
  },
});
