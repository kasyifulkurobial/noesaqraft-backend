"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadTrustRegistry = loadTrustRegistry;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const common_1 = require("@nestjs/common");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const PRODUCTION_KEYS = [];
const REVOKED_LICENSE_IDS = [];
const DEV_KEY_PREFIX = 'dev-';
function toTrustedKey(keyId, pem, retiredAfter) {
    const publicKey = (0, node_crypto_1.createPublicKey)(pem);
    if (publicKey.asymmetricKeyType !== 'ed25519')
        throw new Error(`Kunci lisensi "${keyId}" bukan kunci publik Ed25519.`);
    return { keyId, publicKey, retiredAfter: retiredAfter ? Date.parse(retiredAfter) : undefined };
}
function loadTrustRegistry(env = process.env, logger = new common_1.Logger('LicenseTrust')) {
    const keys = new Map();
    for (const k of PRODUCTION_KEYS) {
        if (k.keyId.startsWith(DEV_KEY_PREFIX) || !core_manifest_1.LICENSE_KEY_ID_PATTERN.test(k.keyId))
            throw new Error(`Id kunci produksi tidak valid: ${k.keyId}`);
        keys.set(k.keyId, toTrustedKey(k.keyId, k.publicKeyPem, k.retiredAfter));
    }
    const dir = env.LICENSE_DEV_KEYS_DIR?.trim();
    if (dir) {
        if (env.NODE_ENV === 'production') {
            logger.warn('LICENSE_DEV_KEYS_DIR diabaikan karena NODE_ENV=production.');
        }
        else {
            for (const file of (0, node_fs_1.readdirSync)(dir).filter((f) => f.endsWith('.pub.pem'))) {
                const keyId = file.slice(0, -'.pub.pem'.length);
                if (!keyId.startsWith(DEV_KEY_PREFIX) || !core_manifest_1.LICENSE_KEY_ID_PATTERN.test(keyId)) {
                    logger.warn(`Kunci pengembangan "${file}" diabaikan: id harus diawali "${DEV_KEY_PREFIX}".`);
                    continue;
                }
                keys.set(keyId, toTrustedKey(keyId, (0, node_fs_1.readFileSync)((0, node_path_1.join)(dir, file), 'utf8')));
            }
            logger.warn(`Kunci lisensi PENGEMBANGAN dipercaya: ${[...keys.keys()].filter((k) => k.startsWith(DEV_KEY_PREFIX)).join(', ') || '(tidak ada)'}`);
        }
    }
    return { keys, revokedLicenseIds: new Set(REVOKED_LICENSE_IDS) };
}
//# sourceMappingURL=trusted-keys.js.map