import { adminClient, authenticatedUser, corsHeaders, jsonResponse, randomState, userHousehold } from "../_shared/kite.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await authenticatedUser(request);
    if (!user) return jsonResponse({ error: "Sign in to OurNetWorth first." }, 401);

    const householdId = await userHousehold(user.id);
    if (!householdId) return jsonResponse({ error: "This account is not part of a household yet." }, 403);

    const apiKey = Deno.env.get("KITE_API_KEY");
    if (!apiKey) {
      return jsonResponse({ error: "Zerodha connection is not configured on the server yet." }, 503);
    }

    const state = randomState();
    const admin = adminClient();
    const { error: cleanupError } = await admin
      .from("private_kite_oauth_states")
      .delete()
      .lt("expires_at", new Date().toISOString());
    if (cleanupError) throw new Error(`Could not clean up expired Zerodha sign-ins: ${cleanupError.message}`);
    const { error } = await admin.from("private_kite_oauth_states").insert({
      state,
      user_id: user.id,
      household_id: householdId,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    if (error) throw new Error(`Could not start secure Zerodha sign-in: ${error.message}`);

    const login = new URL("https://kite.zerodha.com/connect/login");
    login.searchParams.set("v", "3");
    login.searchParams.set("api_key", apiKey);
    login.searchParams.set("redirect_params", `state=${state}`);
    return jsonResponse({ loginUrl: login.toString() });
  } catch (error) {
    console.error("Could not start Zerodha authorization.", error);
    return jsonResponse({ error: "Could not start Zerodha authorization. Check the Edge Function configuration." }, 500);
  }
});
