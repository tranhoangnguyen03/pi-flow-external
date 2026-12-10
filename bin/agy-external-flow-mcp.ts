#!/usr/bin/env node
import { createMcpHost } from "../src/mcp/host.ts";
import { startMcpStdioServer } from "../src/mcp/server.ts";

async function main(): Promise<void> {
  const host = await createMcpHost();
  const server = startMcpStdioServer({ host });

  const shutdown = () => {
    void server.close().catch((error) => {
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      process.stderr.write(`[agy-external-flow-mcp] shutdown error: ${message}\n`);
      process.exitCode = 1;
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await server.closed;
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`[agy-external-flow-mcp] fatal: ${message}\n`);
  process.exitCode = 1;
});
