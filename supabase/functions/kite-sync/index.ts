import { adminClient, authenticatedUser, corsHeaders, jsonResponse, userHousehold } from "../_shared/kite.ts";

interface KiteHolding {
  tradingsymbol?: string;
  exchange?: string;
  instrument_token?: number;
  quantity?: number;
  t1_quantity?: number;
  last_price?: number;
  close_price?: number;
}

interface KiteProfile {
  email?: string;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await authenticatedUser(request);
    if (!user) return jsonResponse({ error: "Sign in to OurNetWorth first." }, 401);
    const householdId = await userHousehold(user.id);
    if (!householdId) return jsonResponse({ error: "This account is not part of a household yet." }, 403);

    const admin = adminClient();
    const { data: connection, error: connectionError } = await admin
      .from("private_kite_connections")
      .select("access_token, kite_user_id")
      .eq("user_id", user.id)
      .eq("household_id", householdId)
      .maybeSingle();
    if (connectionError) throw new Error(`Could not read the private Zerodha connection: ${connectionError.message}`);
    if (!connection) return jsonResponse({ code: "KITE_NOT_CONNECTED", error: "Connect your Zerodha account first." }, 409);

    const headers = {
      "X-Kite-Version": "3",
      Authorization: `token ${Deno.env.get("KITE_API_KEY")}:${connection.access_token}`,
    };
    const profileResponse = await fetch("https://api.kite.trade/user/profile", { headers });
    const profileResult: { status?: string; data?: KiteProfile } = await profileResponse.json();
    const holder = profileResult.data?.email?.trim();
    if (!profileResponse.ok || profileResult.status !== "success" || !holder || holder.length > 254) {
      console.error("Could not retrieve the connected Zerodha account email.", { status: profileResponse.status });
      if (profileResponse.status === 401 || profileResponse.status === 403) {
        return jsonResponse({
          code: "KITE_REAUTH_REQUIRED",
          error: "Zerodha could not provide the connected account email. Reconnect your account and try again.",
        }, 401);
      }
      return jsonResponse({
        error: "Could not read the connected Zerodha email. Try syncing again or reconnect your account.",
      }, 502);
    }

    const response = await fetch("https://api.kite.trade/portfolio/holdings", {
      headers,
    });
    const result = await response.json();
    if (!response.ok || result?.status !== "success" || !Array.isArray(result?.data)) {
      console.error("Zerodha holdings request failed.", { status: response.status, message: result?.message });
      return jsonResponse({
        code: "KITE_REAUTH_REQUIRED",
        error: "Zerodha could not provide holdings. Reconnect your account and try again.",
      }, 401);
    }

    const holdings = (result.data as KiteHolding[]).flatMap((holding) => {
      const exchange = holding.exchange;
      const symbol = holding.tradingsymbol;
      const token = holding.instrument_token;
      const quantity = Number(holding.quantity ?? 0) + Number(holding.t1_quantity ?? 0);
      const lastPrice = Number(holding.last_price ?? 0);
      const closePrice = Number(holding.close_price ?? 0);
      const price = lastPrice > 0 ? lastPrice : closePrice;
      if (quantity === 0) return [];
      if (!exchange || !/^[A-Z0-9]+$/.test(exchange) ||
        !symbol || !/^[A-Z0-9&._-]+$/.test(symbol) ||
        !Number.isSafeInteger(token) || !Number.isFinite(quantity) || quantity < 0 ||
        !Number.isFinite(price) || price <= 0) {
        throw new Error("Zerodha returned an incomplete holding; no saved holdings were changed.");
      }
      return [{
        name: `Zerodha · ${symbol} (${exchange})`,
        holder,
        source_key: `${exchange}-${token}`,
        value: Math.round(quantity * price * 100) / 100,
      }];
    });

    const { data: syncedCount, error: syncError } = await admin.rpc("replace_zerodha_entries", {
      p_user_id: user.id,
      p_household_id: householdId,
      p_entries: holdings,
    });
    if (syncError) throw new Error(`Could not update the household stocks: ${syncError.message}`);

    return jsonResponse({
      synced: Number(syncedCount ?? 0),
      kiteUserId: connection.kite_user_id,
      note: "Holdings only; value uses Zerodha last price × quantity, including T+1 quantity.",
    });
  } catch (error) {
    console.error("Could not sync Zerodha holdings.", error);
    return jsonResponse({ error: "Could not sync Zerodha holdings. Check the Edge Function logs." }, 500);
  }
});
