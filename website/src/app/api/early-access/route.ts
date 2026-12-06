import { NextResponse } from "next/server";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Early Access signup handler.
 *
 * TODO: Set `EARLY_ACCESS_ENDPOINT` in your environment variables (.env.local)
 * to your form service or webhook URL (e.g. Formspree, Loops, Resend, or a
 * custom backend endpoint). Never fake a successful response when unset.
 */
export async function POST(request: Request) {
  let body: { email?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 }
    );
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!email || !EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 }
    );
  }

  const endpoint = process.env.EARLY_ACCESS_ENDPOINT;
  if (!endpoint) {
    return NextResponse.json(
      {
        error:
          "Early access signup is not connected yet. Configure EARLY_ACCESS_ENDPOINT to enable submissions.",
      },
      { status: 503 }
    );
  }

  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        email,
        source: "clipki-website",
        submittedAt: new Date().toISOString(),
      }),
    });

    if (!upstream.ok) {
      return NextResponse.json(
        { error: "Could not save your email right now. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json(
      { ok: true, message: "You are on the early access list." },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: "Network error while submitting. Please try again." },
      { status: 502 }
    );
  }
}
