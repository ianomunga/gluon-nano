// jobs/connectInstance.js-v5
import { NodeSSH } from "node-ssh";
import fs from "fs";
import net from "net";

function findFreePort(start = 8800, end = 8899) {
  return new Promise((resolve, reject) => {
    let port = start;
    const checkPort = () => {
      if (port > end) return reject(new Error("No free ports found"));
      const server = net.createServer();
      server.once("error", () => {
        port++;
        checkPort();
      });
      server.once("listening", () => {
        server.close(() => resolve(port));
      });
      server.listen(port);
    };
    checkPort();
  });
}

export async function connectInstance({ host, pemKeyContents, user_id }) {
  const ssh = new NodeSSH();
  
  console.log("Attempting SSH connection...");
  console.log("Host:", host);
  console.log("Username: ubuntu");
  console.log("PEM key length:", pemKeyContents.length);
  
  try {
    await ssh.connect({
      host: host.trim(),
      username: "ubuntu",
      privateKey: pemKeyContents,
      readyTimeout: 30000,
      algorithms: {
        kex: ['diffie-hellman-group14-sha256', 'diffie-hellman-group14-sha1', 'diffie-hellman-group-exchange-sha256'],
        cipher: ['aes128-ctr', 'aes192-ctr', 'aes256-ctr'],
        serverHostKey: ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'],
        hmac: ['hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1']
      }
    });
  } catch (sshError) {
    console.error("SSH connection failed:", sshError.message);
    ssh.dispose();
    throw sshError;
  }

  console.log("Connected to EC2, finding free port...");
  const port = await findFreePort();

  console.log(`Assigning port ${port} to user ${user_id}...`);
  
  try {
    // Upload and execute bootstrap script
    await ssh.putFile("./scripts/bootstrap-ec2.sh", "/home/ubuntu/bootstrap-ec2.sh");
    await ssh.execCommand(`chmod +x /home/ubuntu/bootstrap-ec2.sh`);
    
    // Execute bootstrap and wait for completion
    const bootstrapResult = await ssh.execCommand(`/home/ubuntu/bootstrap-ec2.sh ${user_id} ${port}`);
    console.log("Bootstrap script output:", bootstrapResult.stdout);
    if (bootstrapResult.stderr) {
      console.error("Bootstrap script errors:", bootstrapResult.stderr);
    }
    
    // Wait a bit for Jupyter to fully start
    console.log("Waiting for Jupyter to initialize...");
    await new Promise(resolve => setTimeout(resolve, 10000)); // 10 second wait
    
    // Check if Jupyter process is running
    const processCheck = await ssh.execCommand(`pgrep -f "jupyter.*${port}"`);
    if (!processCheck.stdout.trim()) {
      console.error("Jupyter process not found for port", port);
      
      // Check the Jupyter log for errors
      const logCheck = await ssh.execCommand(`tail -50 /home/ubuntu/jupyter_${user_id}.log || echo "No log file found"`);
      console.log("Jupyter log:", logCheck.stdout);
      
      ssh.dispose();
      throw new Error(`Jupyter failed to start on port ${port}. Check bootstrap script and dependencies.`);
    }
    
    console.log("Jupyter process confirmed running");

    ssh.dispose();

    return {
      port,
      ssh_command: `ssh -i ~/.ssh/t4key.pem -L ${port}:localhost:${port} ubuntu@${host}`,
    };
  } catch (error) {
    ssh.dispose();
    throw error;
  }
}