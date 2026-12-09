import { GET as dispatch } from "../route";

export const runtime = "nodejs";
export const maxDuration = 60;

/** One agent per invocation, retaining the dispatcher's bearer authentication. */
export async function GET(
  request: Request,
  context: { params: Promise<{ agent: string }> },
) {
  const { agent } = await context.params;
  const url = new URL(request.url);
  url.searchParams.set("agent", agent);
  return dispatch(new Request(url, { headers: request.headers }));
}
