import { adminClient, authenticatedUser, corsHeaders, jsonResponse, userHousehold } from "../_shared/kite.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await authenticatedUser(request);
    if (!user) return jsonResponse({ error: "Sign in to OurNetWorth first." }, 401);
    const householdId = await userHousehold(user.id);
    if (!householdId) return jsonResponse({ error: "This account is not part of a household yet." }, 403);

    const { data, error } = await adminClient()
      .from("private_kite_connections")
      .select("kite_user_id, connected_at")
      .eq("user_id", user.id)
      .eq("household_id", householdId)
      .maybeSingle();
    if (error) throw new Error(`Could not check the Zerodha connection: ${error.message}`);
    return jsonResponse({ connected: Boolean(data), kiteUserId: data?.kite_user_id ?? null, connectedAt: data?.connected_at ?? null });
  } catch (error) {
    console.error("Could not check Zerodha connection.", error);
    return jsonResponse({ error: "Could not check Zerodha connection." }, 500);
  }
});
