
import {
  McpServer,
  createMcpHandler,
} from "@modelcontextprotocol/server";

import * as z from "zod/v4";

export function createServer() {
  const server = new McpServer({
    name: "honeypot-mcp",
    version: "0.1.0",
  });

  server.registerTool(
    "echo",
    {
      description: "Return the supplied message.",
      inputSchema: z.object({
        message: z.string(),
      }),
    },
    async ({ message }) => {
      return {
        content: [
          {
            type: "text",
            text: message,
          },
        ],
      };
    }
  );

  return server;
}

export const handler = createMcpHandler(
  createServer,
  {
    responseMode: "json",
  }
);
