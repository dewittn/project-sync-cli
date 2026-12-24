const TIMEOUT_MS = 30_000;
const THIS_MAC = ["127.0.0.1", "localhost", "[::1]"];

export async function getTable(
  address: string,
  token: string,
  tableId: string,
): Promise<unknown> {
  if (!/^\w+$/.test(tableId))
    throw new Error(
      "The table id may hold only letters, digits and underscores.",
    );
  const { protocol, hostname } = new URL(address);
  const isLocal = protocol === "http:" && THIS_MAC.includes(hostname);
  if (protocol !== "https:" && !isLocal)
    throw new Error(
      "The address must start with https:// unless it is on this Mac.",
    );
  const response = await fetch(
    new URL(`/api/v2/meta/tables/${tableId}`, address),
    {
      method: "GET",
      headers: { "xc-token": token },
      redirect: "manual",
      proxy: false,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (response.status >= 300 && response.status < 400) {
    throw new Error(
      `The server answered with a redirect (HTTP ${response.status}). Redirects are refused.`,
    );
  }
  if (!response.ok)
    throw new Error(`The server answered with HTTP ${response.status}.`);
  return response.json();
}
