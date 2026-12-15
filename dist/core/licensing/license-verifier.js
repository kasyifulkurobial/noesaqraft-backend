"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LicenseVerificationError = void 0;
exports.normalizeArtifact = normalizeArtifact;
exports.verifyLicenseArtifact = verifyLicenseArtifact;
exports.assertDeployment = assertDeployment;
exports.assertUsableNow = assertUsableNow;
const node_crypto_1 = require("node:crypto");
const core_manifest_1 = require("@nusa-erp/core-manifest");
class LicenseVerificationError extends Error {
    code;
    details;
    constructor(code, message, details) {
        super(message);
        this.code = code;
        this.details = details;
    }
}
exports.LicenseVerificationError = LicenseVerificationError;
const B64URL = /^[A-Za-z0-9_-]+$/;
const HEADER_KEYS = ['alg', 'kid', 'typ'];
function normalizeArtifact(input) {
    if (typeof input !== 'string' || input.length > core_manifest_1.LICENSE_MAX_ARTIFACT_LENGTH) {
        throw new LicenseVerificationError('LICENSE_TOO_LARGE', `The license file exceeds the ${core_manifest_1.LICENSE_MAX_ARTIFACT_LENGTH}-character limit.`);
    }
    return input.replace(core_manifest_1.LICENSE_ARMOR_BEGIN, '').replace(core_manifest_1.LICENSE_ARMOR_END, '').replace(/\s+/g, '');
}
function decodeJson(segment, what) {
    try {
        return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    }
    catch {
        throw new LicenseVerificationError('LICENSE_MALFORMED', `The license ${what} is not valid JSON.`);
    }
}
function verifyLicenseArtifact(input, registry) {
    const artifact = normalizeArtifact(input);
    const parts = artifact.split('.');
    if (parts.length !== 3 || !parts.every((p) => p.length > 0 && B64URL.test(p))) {
        throw new LicenseVerificationError('LICENSE_MALFORMED', 'Unrecognized license format. Paste the full content of the .lic file unchanged.');
    }
    const [h, p, s] = parts;
    const header = decodeJson(h, 'header');
    if (typeof header !== 'object' || header === null || Array.isArray(header)) {
        throw new LicenseVerificationError('LICENSE_MALFORMED', 'Invalid license header.');
    }
    const hdr = header;
    if (hdr.alg !== core_manifest_1.LICENSE_JWS_ALG) {
        throw new LicenseVerificationError('LICENSE_UNSUPPORTED_ALGORITHM', `Signature algorithm "${String(hdr.alg)}" is not supported. Only ${core_manifest_1.LICENSE_JWS_ALG} (Ed25519) is accepted.`);
    }
    const keys = Object.keys(hdr).sort();
    if (hdr.typ !== core_manifest_1.LICENSE_JWS_TYP || keys.length !== HEADER_KEYS.length || keys.some((k, i) => k !== HEADER_KEYS[i])) {
        throw new LicenseVerificationError('LICENSE_MALFORMED', 'The license header contains fields that are not allowed.');
    }
    const kid = hdr.kid;
    const key = typeof kid === 'string' ? registry.keys.get(kid) : undefined;
    if (!key) {
        throw new LicenseVerificationError('LICENSE_UNKNOWN_KEY', `The license is signed with key "${String(kid)}", which this installation does not trust.`);
    }
    const signature = Buffer.from(s, 'base64url');
    const valid = signature.length === 64 && (0, node_crypto_1.verify)(null, Buffer.from(`${h}.${p}`, 'ascii'), key.publicKey, signature);
    if (!valid) {
        throw new LicenseVerificationError('LICENSE_BAD_SIGNATURE', 'The license digital signature is invalid. The file was modified or was not issued by Nusa ERP.');
    }
    const result = (0, core_manifest_1.validateLicensePayload)(decodeJson(p, 'isi'));
    if (!result.ok) {
        throw result.unsupportedSchema
            ? new LicenseVerificationError('LICENSE_UNSUPPORTED_SCHEMA', result.errors[0])
            : new LicenseVerificationError('LICENSE_INVALID_PAYLOAD', 'The license content does not match the schema.', result.errors);
    }
    const payload = result.payload;
    if (payload.keyId !== kid) {
        throw new LicenseVerificationError('LICENSE_KEY_MISMATCH', 'The keyId in the license content does not match the signing key.');
    }
    if (key.retiredAfter !== undefined && Date.parse(payload.issuedAt) > key.retiredAfter) {
        throw new LicenseVerificationError('LICENSE_KEY_RETIRED', `Key "${kid}" was retired before this license was issued.`);
    }
    if (registry.revokedLicenseIds.has(payload.licenseId)) {
        throw new LicenseVerificationError('LICENSE_REVOKED', `License ${payload.licenseId} has been revoked.`);
    }
    return { payload, artifact, artifactHash: (0, node_crypto_1.createHash)('sha256').update(artifact).digest('hex') };
}
function assertDeployment(payload, deploymentId) {
    if (payload.deploymentId !== deploymentId) {
        throw new LicenseVerificationError('LICENSE_DEPLOYMENT_MISMATCH', `The license was issued for deployment ${payload.deploymentId}, not for this installation (${deploymentId}).`);
    }
}
function assertUsableNow(payload, now) {
    if (Date.parse(payload.issuedAt) > now + 24 * 3_600_000) {
        throw new LicenseVerificationError('LICENSE_ISSUED_IN_FUTURE', 'The license issue date is in the future according to the server clock. Check the server date and time settings.');
    }
    if (now < Date.parse(payload.validFrom)) {
        throw new LicenseVerificationError('LICENSE_NOT_YET_VALID', `The license is valid from ${payload.validFrom}.`);
    }
    if (now >= Date.parse(payload.expiresAt)) {
        throw new LicenseVerificationError('LICENSE_EXPIRED', `The license expired on ${payload.expiresAt}.`);
    }
}
//# sourceMappingURL=license-verifier.js.map