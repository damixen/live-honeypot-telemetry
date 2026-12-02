
import {
    McpServer,
    createMcpHandler,
} from "@modelcontextprotocol/server";

import * as z from "zod/v4";

import core from "./telemetry-core.cjs";

const { queryTelemetry, TelemetryError } = core;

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

    server.registerTool(
        "get_honeypot_telemetry",
        {
            description:
                "Retrieve daily aggregated honeypot telemetry " +
                "for an inclusive UTC date range of up to 31 days.",
            inputSchema: z.object({
                host_id: z.string().describe(
                    "Honeypot host identifier, e.g. hp-do-sfo3"
                ),
                start_date: z.string().describe(
                    "Start date in YYYY-MM-DD format (UTC)"
                ),
                end_date: z.string().describe(
                    "End date in YYYY-MM-DD format (UTC)"
                ),
            }),
            annotations: {
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
            },
        },
        async ({ host_id, start_date, end_date }) => {
            try {
                const result = await queryTelemetry({
                    host_id,
                    mode: "range",
                    start_date,
                    end_date,
                });

                return {
                    content: [
                        {
                            type: "text",
                            text: JSON.stringify(result),
                        },
                    ],
                };
            } catch (error) {
                if (error instanceof TelemetryError) {
                    return {
                        isError: true,
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify(error.body),
                            },
                        ],
                    };
                }

                console.error("Telemetry retrieval failed:", error);

                return {
                    isError: true,
                    content: [
                        {
                            type: "text",
                            text: "Telemetry unavailable",
                        },
                    ],
                };
            }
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
