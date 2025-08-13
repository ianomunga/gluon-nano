// lambda/index.js-v8
import AWS from "aws-sdk";
import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from "@aws-sdk/client-secrets-manager";
import { bootT4Instance } from "../jobs/bootT4Instance.js";
import { connectInstance } from "../jobs/connectInstance.js";
import { uploadNotebooksToSupabase } from "../utils/notebooks.js";
import fetch from "node-fetch";
import fs from "fs";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

const ec2 = new AWS.EC2({ region: process.env.AWS_REGION });

async function getSecret(secretName) {
  const client = new SecretsManagerClient({ region: "us-east-1" });
  const response = await client.send(
    new GetSecretValueCommand({ SecretId: secretName })
  );
  return response.SecretString;
}

export const handler = async (event) => {
  try {
    const { user_id, end_session, session_id } = JSON.parse(event.body || "{}");
    if (!user_id) {
      return { statusCode: 400, body: "Missing user_id" };
    }
    
    // Fetch secrets
    const rawPemKeyContents = await getSecret("dataspiresCC-aws");
    const supabaseAnonKey = await getSecret("supabase-anon-key");
    
    // Debug: Log raw key info
    console.log("Raw PEM length:", rawPemKeyContents.length);
    console.log("Raw PEM first 100 chars:", rawPemKeyContents.slice(0, 100));
    console.log("Raw PEM last 100 chars:", rawPemKeyContents.slice(-100));
    console.log("Contains \\r\\n:", rawPemKeyContents.includes('\r\n'));
    console.log("Contains \\r:", rawPemKeyContents.includes('\r'));
    
    // Clean up PEM key content and fix formatting
    let pemKeyContents = rawPemKeyContents
      .replace(/\r\n/g, '\n')  // Convert Windows line endings to Unix
      .replace(/\r/g, '\n')    // Convert old Mac line endings to Unix
      .trim();                 // Remove leading/trailing whitespace
    
    // Debug: Log cleaned key info
    console.log("Cleaned PEM length:", pemKeyContents.length);
    console.log("Cleaned PEM first 100 chars:", pemKeyContents.slice(0, 100));
    
    // Fix the most common issue: missing line breaks in the key content
    // The key should have proper line breaks every 64 characters
    const beginMarker = '-----BEGIN RSA PRIVATE KEY-----';
    const endMarker = '-----END RSA PRIVATE KEY-----';
    
    if (!pemKeyContents.includes(beginMarker) || !pemKeyContents.includes(endMarker)) {
      throw new Error('Invalid PEM key format in secrets manager');
    }
    
    // Extract just the base64 content between markers
    const keyStart = pemKeyContents.indexOf(beginMarker) + beginMarker.length;
    const keyEnd = pemKeyContents.indexOf(endMarker);
    const base64Content = pemKeyContents.substring(keyStart, keyEnd).replace(/\s/g, '');
    
    // Reconstruct the key with proper line breaks (64 chars per line)
    const formattedBase64 = base64Content.match(/.{1,64}/g).join('\n');
    pemKeyContents = `${beginMarker}\n${formattedBase64}\n${endMarker}`;
    
    // Final validation
    const lines = pemKeyContents.split('\n').filter(line => line.trim());
    console.log("Fixed PEM has", lines.length, "non-empty lines");
    console.log("First line:", lines[0]);
    console.log("Last line:", lines[lines.length - 1]);
    
    // Check if it's an encrypted key
    if (pemKeyContents.includes('Proc-Type: 4,ENCRYPTED')) {
      throw new Error('Encrypted PEM keys require a passphrase, which is not supported');
    }
    
    // Init Supabase client
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabase = createSupabaseClient(supabaseUrl, supabaseAnonKey);
    
    // Ensure /tmp/notebooks exists
    const localFolder = "/tmp/notebooks";
    fs.mkdirSync(localFolder, { recursive: true });
    
    // If ending session, cleanup
    if (end_session) {
      console.log(`Cleaning up notebooks for ${user_id}...`);
      await uploadNotebooksToSupabase({
        supabase,
        user_id,
        session_id: session_id || "default-session",
        localFolder,
      });
      console.log("Stopping T4 instance...");
      await ec2
        .stopInstances({ InstanceIds: [process.env.T4_INSTANCE_ID] })
        .promise();
      return { statusCode: 200, body: "Session ended and cleaned up." };
    }
    
    // Boot or reuse T4 and wait for SSH to be ready
    await bootT4Instance(
      process.env.T4_INSTANCE_ID,
      pemKeyContents,
      process.env.T4_INSTANCE_HOST
    );
    
    // Setup env + launch Jupyter on a free port
    // Pass the key contents directly instead of writing to file first
    const { port, ssh_command } = await connectInstance({
      host: process.env.T4_INSTANCE_HOST,
      pemKeyContents, // Pass key contents directly
      user_id,
    });
    
    // Liveness check for Jupyter with better error handling
    console.log(`Checking Jupyter liveness on port ${port}...`);
    const jupyterURL = `http://${process.env.T4_INSTANCE_HOST}:${port}/api/status`;
    let alive = false;
    let lastError = null;
    
    // Reduce iterations to prevent Lambda timeout (max 15 minutes)
    for (let i = 0; i < 6; i++) { // 6 attempts instead of 10
      try {
        console.log(`Attempt ${i + 1}/6: Testing ${jupyterURL}`);
        const res = await fetch(jupyterURL, { 
          timeout: 10000,  // 10 second timeout per request
          headers: {
            'User-Agent': 'Lambda-Health-Check'
          }
        });
        console.log(`Response status: ${res.status}`);
        if (res.ok) {
          alive = true;
          break;
        }
        lastError = `HTTP ${res.status}: ${res.statusText}`;
      } catch (fetchError) {
        lastError = fetchError.message;
        console.log(`Fetch attempt ${i + 1} failed:`, fetchError.message);
      }
      
      if (i < 5) { // Don't wait after the last attempt
        console.log("Waiting 15 seconds before next attempt...");
        await new Promise((r) => setTimeout(r, 15000)); // 15 seconds instead of 5
      }
    }
    
    if (!alive) {
      // Try to get more debugging info from the instance
      try {
        const { NodeSSH } = await import("node-ssh");
        const ssh = new NodeSSH();
        await ssh.connect({
          host: process.env.T4_INSTANCE_HOST,
          username: "ubuntu", 
          privateKey: pemKeyContents
        });
        
        const logResult = await ssh.execCommand(`tail -20 /home/ubuntu/jupyter_${user_id}.log || echo "No log file"`);
        console.log("Jupyter log contents:", logResult.stdout);
        
        const processResult = await ssh.execCommand(`ps aux | grep jupyter | grep ${port} || echo "No process"`);
        console.log("Jupyter processes:", processResult.stdout);
        
        ssh.dispose();
      } catch (debugError) {
        console.error("Failed to get debug info:", debugError.message);
      }
      
      throw new Error(`Jupyter failed to start after 6 attempts. Last error: ${lastError}`);
    }
    
    // Return SSH command and localhost URL
    return {
      statusCode: 200,
      body: JSON.stringify({
        message: `Jupyter ready for ${user_id} on port ${port}`,
        ssh_command,
        local_url: `http://localhost:${port}/`,
      }),
    };
  } catch (err) {
    console.error("Lambda execution failed:", err);
    return { 
      statusCode: 500, 
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        message: "Error executing Lambda function",
        error: err.message,
        timestamp: new Date().toISOString()
      })
    };
  }
};