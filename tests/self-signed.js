// 測試用：當場做一張自己簽的憑證（像 Hue Bridge 那樣），不用在專案裡放金鑰
const crypto = require("node:crypto");

const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts), n = body.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), body]);
};
const hex = (s) => Buffer.from(s, "hex");

module.exports = function selfSigned(name = "bridge") {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const alg = tlv(0x30, tlv(0x06, hex("2a8648ce3d040302"))); // ecdsa-with-SHA256
  const who = tlv(0x30, tlv(0x31, tlv(0x30, tlv(0x06, hex("550403")), tlv(0x0c, Buffer.from(name)))));
  const serial = crypto.randomBytes(8);
  serial[0] = (serial[0] & 0x7f) | 1;
  const body = tlv(0x30, tlv(0xa0, tlv(0x02, hex("02"))), tlv(0x02, serial), alg, who,
    tlv(0x30, tlv(0x17, Buffer.from("200101000000Z")), tlv(0x17, Buffer.from("400101000000Z"))),
    who, publicKey.export({ type: "spki", format: "der" }));
  const cert = tlv(0x30, body, alg, tlv(0x03, hex("00"), crypto.sign("sha256", body, privateKey)));
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`,
  };
};
