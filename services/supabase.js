// services/supabase.js-v0
import fetch from "node-fetch";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.warn("SUPABASE_URL or SUPABASE_KEY not set — supabase services will be no-op.");
}

export async function recordSessionStart({
  user_id,
  instance_id,
  host,
  jupyter_port,
  jupyter_url,
  started_at
}) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return;
  const url = `${SUPABASE_URL}/rest/v1/sessions`;
  const payload = {
    user_id,
    instance_id,
    host,
    jupyter_port,
    jupyter_url,
    started_at
  };
  const res = await fetch(url, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Supabase insert failed: ${res.status} ${txt}`);
  }
  return true;
}

export async function recordSessionEnd({ user_id, instance_id, ended_at }) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return;
  const url = `${SUPABASE_URL}/rest/v1/sessions`;
  // This simplistic example marks sessions by instance and user — adapt to your table schema.
  const res = await fetch(
    url +
      `?user_id=eq.${encodeURIComponent(user_id)}&instance_id=eq.${encodeURIComponent(instance_id)}`,
    {
      method: "PATCH",
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({ ended_at })
    }
  );
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Supabase patch failed: ${res.status} ${txt}`);
  }
  return true;
}
