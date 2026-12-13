import { createFileRoute } from "@tanstack/react-router";
import { handleOptions, handleProxy, settle } from "@/lib/nexus/worker.server";

const proxy = ({ request }: { request: Request }) => settle(handleProxy(request));

export const Route = createFileRoute("/proxy/$")({
  server: {
    handlers: {
      OPTIONS: () => handleOptions(),
      GET: proxy,
      POST: proxy,
      PUT: proxy,
      PATCH: proxy,
      DELETE: proxy,
      HEAD: proxy,
    },
  },
});
