// Gives the test server a real https address, the way your host will: something in front
// takes the TLS connection and passes plain HTTP on. Only this process trusts the certificate
// and knows the name, and the key is made again on every run.
import { generateKeyPairSync, sign } from "node:crypto";
import dns from "node:dns";
import { connect, type AddressInfo } from "node:net";
import tls from "node:tls";

const HOST = "mcp.starter.test"; // .test is reserved for testing, so nobody can own it

// A certificate is a tree of tagged values. Node can sign one but has no function to build it.
const der = (tag: number, ...parts: Uint8Array[]) => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const list = (...parts: Uint8Array[]) => der(0x30, ...parts);
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const time = (ms: number) => der(0x17, Buffer.from(`${new Date(ms).toISOString().replace(/\D/g, "").slice(2, 14)}Z`));

function selfSigned(host: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const algorithm = list(oid("2a8648ce3d040302")); // ECDSA with SHA-256
  const name = list(der(0x31, list(oid("550403"), der(0x0c, Buffer.from(host)))));
  const altName = list(oid("551d11"), der(0x04, list(der(0x82, Buffer.from(host)))));
  const facts = list(
    der(0xa0, der(0x02, Buffer.from([2]))), // X.509 version 3
    der(0x02, Buffer.from([1])), // serial number
    algorithm,
    name,
    list(time(Date.now() - 3_600_000), time(Date.now() + 86_400_000)),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, list(altName)),
  );
  const cert = list(facts, algorithm, der(0x03, Buffer.from([0]), sign("sha256", facts, privateKey)));
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n`,
  };
}

// Pass `forward` the port of a plain HTTP server on this machine once it listens.
export async function httpsFront() {
  if (!tls.setDefaultCACertificates) throw new Error(`This test needs Node 22.19, 24.5 or later. You have ${process.version}.`);
  const { key, cert } = selfSigned(HOST);
  let port = 0;
  const server = tls.createServer({ key, cert, ALPNProtocols: ["http/1.1"] }, (visitor) => {
    const app = connect(port, "localhost");
    visitor.pipe(app).pipe(visitor);
    visitor.on("error", () => app.destroy());
    app.on("error", () => visitor.destroy());
    visitor.on("close", () => app.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();

  const trusted = tls.getCACertificates("default");
  tls.setDefaultCACertificates([...trusted, cert]);
  const realLookup = dns.lookup;
  const lookup = (host: string, ...rest: unknown[]) => Reflect.apply(realLookup, dns, [host === HOST ? "127.0.0.1" : host, ...rest]);
  dns.lookup = lookup as typeof dns.lookup;

  return {
    origin: `https://${HOST}:${(server.address() as AddressInfo).port}`,
    forward: (to: number) => void (port = to),
    close() {
      dns.lookup = realLookup;
      tls.setDefaultCACertificates(trusted);
      server.close();
    },
  };
}
