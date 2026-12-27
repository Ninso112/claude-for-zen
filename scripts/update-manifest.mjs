// Prints the updates.json that installed extensions poll, for the built .xpi given as argument.
import crypto from "node:crypto";
import fs from "node:fs";

const { version, homepage_url, browser_specific_settings } =
  JSON.parse(fs.readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
const { id, strict_min_version } = browser_specific_settings.gecko;
const hash = crypto.createHash("sha256").update(fs.readFileSync(process.argv[2])).digest("hex");

console.log(JSON.stringify({
  addons: {
    [id]: {
      updates: [{
        version,
        update_link: `${homepage_url}/releases/download/v${version}/claude-for-zen.xpi`,
        update_hash: `sha256:${hash}`,
        applications: { gecko: { strict_min_version } },
      }],
    },
  },
}, null, 2));
