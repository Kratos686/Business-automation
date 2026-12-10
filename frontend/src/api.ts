const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${apiBaseUrl}/api/v1${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") ?? "";
  const result = contentType.includes("application/json")
    ? await response.json()
    : await response.text();
  if (!response.ok) {
    const detail =
      typeof result === "object" && result !== null && "detail" in result
        ? String(result.detail)
        : `Request failed (HTTP ${response.status}).`;
    throw new Error(detail);
  }
  return result as T;
}

export async function downloadReport(
  format: "csv" | "pdf",
  range: { start: string; end: string },
): Promise<void> {
  const query = new URLSearchParams(range);
  const response = await fetch(
    `${apiBaseUrl}/api/v1/reports/summary.${format}?${query.toString()}`,
    {
      credentials: "include",
    },
  );
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.detail ?? `Report download failed (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ameera-business-report.${format}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
