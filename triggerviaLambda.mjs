// triggerViaLambda.mjs
import fetch from "node-fetch";

const apiURL = "https://cw9ahgiyrl.execute-api.us-east-1.amazonaws.com/staging/launch";
const userId = "ad7655af-9938-4d24-952e-eab663f19d3c"; // Change as needed
const endSession = true; // false = start session, true = cleanup

const payload = {
  user_id: userId,
  end_session: endSession,
};

console.log(`\n📡 Sending request to Lambda...`);
const res = await fetch(apiURL, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});

const data = await res.json();

if (res.ok) {
  console.log("\n✅ Lambda Response:");
  console.log(`Message: ${data.message}`);

  if (data.ssh_command && data.local_url) {
    console.log("\n--- Connection Details ---");
    console.log(`\nSSH Command to run:\n  ${data.ssh_command}`);
    console.log(`\nOnce SSH is running, open:\n  ${data.local_url}`);
    console.log("\n💡 Tip: You can Cmd+Click the URL in most terminals to open it.");
    console.log("--------------------------\n");
  }
} else {
  console.error("\n❌ Lambda returned an error:", data);
}
