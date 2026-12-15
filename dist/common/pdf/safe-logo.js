"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LOGO_MAX_SIDE = void 0;
exports.isSafeLogoImage = isSafeLogoImage;
const zlib_1 = require("zlib");
exports.LOGO_MAX_SIDE = 2000;
const LOGO_MAX_PIXELS = 2_000_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
function isSafeLogoImage(buf) {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
        return true;
    if (buf.length < 8 + 12 + 13 || !buf.subarray(0, 8).equals(PNG_SIGNATURE))
        return false;
    let offset = 8;
    let width = 0;
    let height = 0;
    let colorType = -1;
    let bitDepth = 0;
    let sawEnd = false;
    let first = true;
    let dataState = 0;
    const data = [];
    let dataBytes = 0;
    while (offset + 12 <= buf.length) {
        const length = buf.readUInt32BE(offset);
        const type = buf.toString('latin1', offset + 4, offset + 8);
        const body = offset + 8;
        if (length > buf.length || body + length + 4 > buf.length)
            return false;
        if (first) {
            if (type !== 'IHDR' || length !== 13)
                return false;
            width = buf.readUInt32BE(body);
            height = buf.readUInt32BE(body + 4);
            bitDepth = buf[body + 8];
            colorType = buf[body + 9];
            const interlace = buf[body + 12];
            if (!(width > 0 && height > 0) || width > exports.LOGO_MAX_SIDE || height > exports.LOGO_MAX_SIDE || width * height > LOGO_MAX_PIXELS)
                return false;
            if (!(colorType in CHANNELS) || !DEPTHS[colorType].includes(bitDepth) || buf[body + 10] !== 0 || buf[body + 11] !== 0)
                return false;
            if (interlace !== 0)
                return false;
            first = false;
        }
        else if (type === 'IHDR') {
            return false;
        }
        else if (type === 'IDAT') {
            if (dataState === 2)
                return false;
            dataState = 1;
            data.push(buf.subarray(body, body + length));
            dataBytes += length;
        }
        else {
            if (dataState === 1)
                dataState = 2;
            if (type === 'IEND') {
                sawEnd = true;
                break;
            }
        }
        offset = body + length + 4;
    }
    if (first || !sawEnd || dataBytes === 0)
        return false;
    const rowBytes = 1 + Math.ceil((width * CHANNELS[colorType] * bitDepth) / 8);
    const expected = rowBytes * height;
    try {
        const raw = (0, zlib_1.inflateSync)(Buffer.concat(data, dataBytes), { maxOutputLength: expected });
        if (raw.length !== expected)
            return false;
        for (let row = 0; row < height; row++)
            if (raw[row * rowBytes] > 4)
                return false;
        return true;
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=safe-logo.js.map