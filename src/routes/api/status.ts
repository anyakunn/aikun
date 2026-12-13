import { createFileRoute } from "@tanstack/react-router";
import { handleOptions, handleStatus, settle } from "@/lib/nexus/worker.server";

export const Route = createFileRoute("/api/status")({
  server: {
    handlers: {
      OPTIONS: () => handleOptions(),
      GET: () => settle(handleStatus()),
    },
  },
});
