import { createFileRoute } from "@tanstack/react-router";
import { handleGetMcp, handleOptions, handleRegisterMcp, settle } from "@/lib/nexus/worker.server";

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      OPTIONS: () => handleOptions(),
      GET: () => settle(handleGetMcp()),
      POST: ({ request }) => settle(handleRegisterMcp(request)),
    },
  },
});
