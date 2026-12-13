import { createFileRoute } from "@tanstack/react-router";
import { handleGetConfig, handleOptions, handleSetConfig, settle } from "@/lib/nexus/worker.server";

export const Route = createFileRoute("/api/config")({
  server: {
    handlers: {
      OPTIONS: () => handleOptions(),
      GET: () => settle(handleGetConfig()),
      POST: ({ request }) => settle(handleSetConfig(request)),
    },
  },
});
