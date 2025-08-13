// lib/sshUtils.js-v0
import { Client } from "ssh2";

export function connectSSH({ host, port = 22, username = "ubuntu", privateKey }) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    conn
      .on("ready", () => resolve(conn))
      .on("error", (err) => reject(err))
      .connect({ host, port, username, privateKey });
  });
}

export function execCommand(conn, command, opts = {}) {
  const { streamStdout = true } = opts;
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, stream) => {
      if (err) return reject(err);
      let stdout = "";
      let stderr = "";
      stream
        .on("close", (code, signal) => {
          resolve({ code, signal, stdout, stderr });
        })
        .on("data", (data) => {
          stdout += data.toString();
          if (streamStdout) process.stdout.write(data.toString());
        })
        .stderr.on("data", (data) => {
          stderr += data.toString();
          process.stderr.write(data.toString());
        });
    });
  });
}

/**
 * Upload local file contents (string or Buffer) to remotePath on the host.
 * Uses an in-memory sftp write to avoid needing local disk on Lambda.
 * @param {Client} conn - connected ssh2 Client
 * @param {string} remotePath
 * @param {Buffer|string} contents
 */
export function uploadContents(conn, remotePath, contents, { mode = 0o644 } = {}) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      const stream = sftp.createWriteStream(remotePath, { mode });
      stream.on("close", () => resolve());
      stream.on("error", (err) => reject(err));
      stream.end(contents);
    });
  });
}
