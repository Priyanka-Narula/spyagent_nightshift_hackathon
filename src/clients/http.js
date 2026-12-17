export async function requestJson(fetchImpl, url, { token, method = "GET", body } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      accept: "application/json",
      "user-agent": "omega-nightshift",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`${method} ${new URL(url).pathname} returned ${response.status}: ${detail}`);
  }
  return response.json();
}
