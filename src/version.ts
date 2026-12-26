declare const __ACTOS_MCP_VERSION__: string | undefined;

export const VERSION: string =
  typeof __ACTOS_MCP_VERSION__ === "string" ? __ACTOS_MCP_VERSION__ : "0.1.0";
