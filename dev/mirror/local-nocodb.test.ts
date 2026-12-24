import { expect, test } from "bun:test";
import { LocalNocoDb } from "./local-nocodb.ts";

test("calls to the local NocoDB do not go through a proxy", async () => {
  let proxied = 0;
  using proxy = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      proxied++;
      return Response.json({});
    },
  });
  using local = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => Response.json({ title: "Projects" }),
  });
  const before = process.env.HTTP_PROXY;
  process.env.HTTP_PROXY = proxy.url.href;
  try {
    const client = new LocalNocoDb(`http://127.0.0.1:${local.port}`, {});
    expect(await client.getTable("mtable")).toEqual({ title: "Projects" });
    expect(proxied).toBe(0);
  } finally {
    if (before === undefined) delete process.env.HTTP_PROXY;
    if (before !== undefined) process.env.HTTP_PROXY = before;
  }
});
