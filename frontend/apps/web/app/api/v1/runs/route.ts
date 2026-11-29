import { NextResponse } from "next/server";

export const runtime = "nodejs";

const MAX_REQUEST_BYTES = 1_000_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const GO_API_TIMEOUT_MS = 125_000;
const DEFAULT_GO_API_URL = "http://127.0.0.1:8080";

export async function POST(request: Request) {
  let body: string;
  try {
    body = await request.text();
  } catch (error) {
    console.error("Failed to read simulator run request.", error);
    return NextResponse.json({ error: "Unable to read request body." }, {
      status: 400,
    });
  }

  if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BYTES) {
    return NextResponse.json(
      { error: "Request body exceeds the 1 MB limit." },
      { status: 413 },
    );
  }

  try {
    const apiUrl = process.env.FACTORY_GO_API_URL ?? DEFAULT_GO_API_URL;
    const upstream = await fetch(new URL("/api/v1/runs", apiUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(GO_API_TIMEOUT_MS),
    });

    const responseBody = await upstream.arrayBuffer();
    if (responseBody.byteLength > MAX_RESPONSE_BYTES) {
      console.error("Go simulator API response exceeded the 2 MB limit.");
      return NextResponse.json(
        { error: "Simulator API response exceeded the 2 MB limit." },
        { status: 502 },
      );
    }

    return new Response(responseBody, {
      status: upstream.status,
      headers: {
        "Content-Type":
          upstream.headers.get("Content-Type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Go simulator API is unavailable.";
    console.error("Unable to reach Go simulator API.", error);
    return NextResponse.json(
      { error: `Unable to reach Go simulator API: ${message}` },
      { status: 502 },
    );
  }
}
