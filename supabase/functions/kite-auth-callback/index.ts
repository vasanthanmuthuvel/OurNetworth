import { adminClient, callbackUrl, redirectResponse, requiredEnv } from "../_shared/kite.ts";

async function checksum(apiKey: string, requestToken: string, apiSecret: string): Promise<string> {
  const input = new TextEncoder().encode(`${apiKey}${requestToken}${apiSecret}`);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  if (request.method !== "GET") return new Response("Method not allowed.", { status: 405 });
  const appUrl = Deno.env.get("APP_URL");
  if (!appUrl) return new Response("The app redirect URL is not configured.", { status: 500 });

  const incoming = new URL(request.url);
  const state = incoming.searchParams.get("state");
  const requestToken = incoming.searchParams.get("request_token");
  if (!state || !requestToken) {
    return redirectResponse(callbackUrl(appUrl, "error"));
  }

  try {
    const admin = adminClient();
    const { data: oauthState, error: stateError } = await admin
      .from("private_kite_oauth_states")
      .update({ used_at: new Date().toISOString() })
      .eq("state", state)
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("user_id, household_id")
      .maybeSingle();
    if (stateError || !oauthState) return redirectResponse(callbackUrl(appUrl, "error"));

    const apiKey = requiredEnv("KITE_API_KEY");
    const apiSecret = requiredEnv("KITE_API_SECRET");
    const form = new URLSearchParams({
      api_key: apiKey,
      request_token: requestToken,
      checksum: await checksum(apiKey, requestToken, apiSecret),
    });
    const exchange = await fetch("https://api.kite.trade/session/token", {
      method: "POST",
      headers: { "X-Kite-Version": "3", "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const result = await exchange.json();
    const accessToken = result?.data?.access_token;
    const kiteUserId = result?.data?.user_id;
    if (!exchange.ok || result?.status !== "success" || typeof accessToken !== "string" || typeof kiteUserId !== "string") {
      console.error("Zerodha rejected the token exchange.", { status: exchange.status, message: result?.message });
      return redirectResponse(callbackUrl(appUrl, "error"));
    }

    const { error: saveError } = await admin.from("private_kite_connections").upsert({
      user_id: oauthState.user_id,
      household_id: oauthState.household_id,
      kite_user_id: kiteUserId,
      access_token: accessToken,
      connected_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    if (saveError) {
      console.error("Could not save the private Zerodha connection.", saveError);
      return redirectResponse(callbackUrl(appUrl, "error"));
    }
    return redirectResponse(callbackUrl(appUrl, "connected"));
  } catch (error) {
    console.error("Zerodha OAuth callback failed.", error);
    return redirectResponse(callbackUrl(appUrl, "error"));
  }
});
