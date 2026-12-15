"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PostingHooksService = void 0;
const common_1 = require("@nestjs/common");
let PostingHooksService = class PostingHooksService {
    hooks = new Map();
    register(name, hook) {
        this.hooks.set(name, [...(this.hooks.get(name) ?? []), hook]);
    }
    returnRoutes = [];
    registerReturnRoute(fn) {
        this.returnRoutes.push(fn);
    }
    async returnRoute(tx, ctx) {
        for (const fn of this.returnRoutes) {
            const route = await fn(tx, ctx);
            if (route)
                return route;
        }
        return null;
    }
    async run(name, tx, ctx) {
        for (const hook of this.hooks.get(name) ?? [])
            await hook(tx, ctx);
    }
};
exports.PostingHooksService = PostingHooksService;
exports.PostingHooksService = PostingHooksService = __decorate([
    (0, common_1.Injectable)()
], PostingHooksService);
//# sourceMappingURL=posting-hooks.service.js.map