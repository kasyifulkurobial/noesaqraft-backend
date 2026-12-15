"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Authenticated = exports.AUTHENTICATED_KEY = void 0;
const common_1 = require("@nestjs/common");
exports.AUTHENTICATED_KEY = 'isAuthenticatedOnly';
const Authenticated = () => (0, common_1.SetMetadata)(exports.AUTHENTICATED_KEY, true);
exports.Authenticated = Authenticated;
//# sourceMappingURL=authenticated.decorator.js.map