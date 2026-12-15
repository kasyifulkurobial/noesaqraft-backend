"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ToNumber = void 0;
const class_transformer_1 = require("class-transformer");
const ToNumber = () => (0, class_transformer_1.Transform)(({ value }) => (value === null || value === undefined || value === '' || typeof value === 'number' ? value : Number(value)));
exports.ToNumber = ToNumber;
//# sourceMappingURL=to-number.js.map