// jobs/bootT4Instance.js-v1
import AWS from "aws-sdk";
import { NodeSSH } from "node-ssh";

const WAIT_POLL_MS = 3000;

async function waitForSSH(host, pemKeyContents, maxAttempts = 20) {
  console.log(`Waiting for SSH to be ready on ${host}...`);
  
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const ssh = new NodeSSH();
      await ssh.connect({
        host,
        username: "ubuntu",
        privateKey: pemKeyContents,
        readyTimeout: 10000, // 10 second timeout per attempt
        algorithms: {
          kex: ['diffie-hellman-group14-sha256', 'diffie-hellman-group14-sha1'],
          cipher: ['aes128-ctr', 'aes192-ctr', 'aes256-ctr'],
          serverHostKey: ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'],
          hmac: ['hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1']
        }
      });
      
      // Test the connection with a simple command
      await ssh.execCommand('echo "SSH ready"');
      ssh.dispose();
      console.log(`SSH is ready after ${i + 1} attempts`);
      return true;
    } catch (error) {
      console.log(`SSH attempt ${i + 1}/${maxAttempts} failed: ${error.code || error.message}`);
      if (i < maxAttempts - 1) {
        await new Promise(resolve => setTimeout(resolve, 10000)); // Wait 10 seconds between attempts
      }
    }
  }
  
  throw new Error(`SSH failed to become ready after ${maxAttempts} attempts`);
}

export async function bootT4Instance(instanceId, pemKeyContents = null, host = null) {
  const ec2 = new AWS.EC2();

  // 1. Describe
  const descRes = await ec2.describeInstances({ InstanceIds: [instanceId] }).promise();
  const instance = descRes.Reservations?.[0]?.Instances?.[0];
  if (!instance) throw new Error(`Instance ${instanceId} not found`);

  const state = instance.State?.Name;
  console.log(`Instance ${instanceId} state: ${state}`);

  if (state !== "running") {
    console.log(`Starting instance ${instanceId}...`);
    await ec2.startInstances({ InstanceIds: [instanceId] }).promise();

    // wait for running
    console.log("Waiting for instance to be running...");
    await ec2.waitFor("instanceRunning", { InstanceIds: [instanceId] }).promise();

    // re-describe to get updated info
    const done = await ec2.describeInstances({ InstanceIds: [instanceId] }).promise();
    const inst = done.Reservations?.[0]?.Instances?.[0];
    
    const instanceInfo = {
      instanceId: inst.InstanceId,
      publicIpAddress: inst.PublicIpAddress,
      publicDnsName: inst.PublicDnsName,
      state: inst.State?.Name
    };
    
    // If we have PEM key and host info, wait for SSH to be ready
    if (pemKeyContents && (host || instanceInfo.publicIpAddress)) {
      const sshHost = host || instanceInfo.publicIpAddress;
      await waitForSSH(sshHost, pemKeyContents);
    }
    
    return instanceInfo;
  }

  // already running: return metadata
  const instanceInfo = {
    instanceId: instance.InstanceId,
    publicIpAddress: instance.PublicIpAddress,
    publicDnsName: instance.PublicDnsName,
    state: instance.State?.Name
  };
  
  // Even if already running, check SSH if we have the info
  if (pemKeyContents && (host || instanceInfo.publicIpAddress)) {
    const sshHost = host || instanceInfo.publicIpAddress;
    try {
      await waitForSSH(sshHost, pemKeyContents, 5); // Fewer attempts for already running instance
    } catch (error) {
      console.warn("SSH check failed for running instance:", error.message);
      // Don't throw error for already running instances
    }
  }
  
  return instanceInfo;
}