"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PasswordUtil = void 0;
const crypto_1 = require("crypto");
class PasswordUtil {
    static ITERATIONS = 100_000;
    static KEY_LEN = 64;
    static DIGEST = 'sha512';
    static hash(password) {
        const salt = (0, crypto_1.randomBytes)(16).toString('hex');
        const hash = (0, crypto_1.pbkdf2Sync)(password, salt, this.ITERATIONS, this.KEY_LEN, this.DIGEST).toString('hex');
        return `${salt}:${hash}`;
    }
    static verify(password, combinedHash) {
        if (!password || !combinedHash)
            return false;
        const parts = combinedHash.split(':');
        if (parts.length !== 2)
            return false;
        const [salt, storedHash] = parts;
        if (!salt || !storedHash)
            return false;
        try {
            const computedHash = (0, crypto_1.pbkdf2Sync)(password, salt, this.ITERATIONS, this.KEY_LEN, this.DIGEST).toString('hex');
            const bufStored = Buffer.from(storedHash, 'hex');
            const bufComputed = Buffer.from(computedHash, 'hex');
            if (bufStored.length !== bufComputed.length)
                return false;
            return (0, crypto_1.timingSafeEqual)(bufStored, bufComputed);
        }
        catch {
            return false;
        }
    }
}
exports.PasswordUtil = PasswordUtil;
//# sourceMappingURL=password.util.js.map