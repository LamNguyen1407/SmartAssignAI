// C5: for the health check of the container and of the proxy.
export function GET() {
  return Response.json({ status: "ok" });
}
