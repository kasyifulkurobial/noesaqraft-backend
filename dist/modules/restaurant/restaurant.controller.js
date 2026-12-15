"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RestaurantController = exports.RestaurantActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const restaurant_service_1 = require("./restaurant.service");
const restaurant_dto_1 = require("./dto/restaurant.dto");
exports.RestaurantActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('restaurant', 'Restaurant');
const uuid = new common_1.ParseUUIDPipe();
let RestaurantController = class RestaurantController {
    restaurant;
    constructor(restaurant) {
        this.restaurant = restaurant;
    }
    areas(user) {
        return this.restaurant.areas((0, module_active_guard_1.moduleActor)(user));
    }
    createArea(user, dto) {
        return this.restaurant.createArea((0, module_active_guard_1.moduleActor)(user), dto);
    }
    tables(user) {
        return this.restaurant.tables((0, module_active_guard_1.moduleActor)(user));
    }
    createTable(user, dto) {
        return this.restaurant.saveTable((0, module_active_guard_1.moduleActor)(user), null, dto);
    }
    updateTable(user, id, dto) {
        return this.restaurant.saveTable((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    list(user, q) {
        return this.restaurant.list((0, module_active_guard_1.moduleActor)(user), q);
    }
    get(user, id) {
        return this.restaurant.get((0, module_active_guard_1.moduleActor)(user), id);
    }
    create(user, dto) {
        return this.restaurant.create((0, module_active_guard_1.moduleActor)(user), dto);
    }
    setLines(user, id, dto) {
        return this.restaurant.setLines((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    send(user, id, dto) {
        return this.restaurant.send((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    transfer(user, id, dto) {
        return this.restaurant.transferTable((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    split(user, id, dto) {
        return this.restaurant.split((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    merge(user, id, dto) {
        return this.restaurant.merge((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    pay(user, id, dto) {
        return this.restaurant.pay((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    settle(user, id) {
        return this.restaurant.settle((0, module_active_guard_1.moduleActor)(user), id);
    }
    cancel(user, id, dto) {
        return this.restaurant.cancel((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    kitchen(user) {
        return this.restaurant.kitchen((0, module_active_guard_1.moduleActor)(user));
    }
    ticketStatus(user, id, dto) {
        return this.restaurant.setTicketStatus((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    forPosOrder(user, id) {
        return this.restaurant.forPosOrder((0, module_active_guard_1.moduleActor)(user), id);
    }
};
exports.RestaurantController = RestaurantController;
__decorate([
    (0, common_1.Get)('areas'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "areas", null);
__decorate([
    (0, common_1.Post)('areas'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, restaurant_dto_1.AreaDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "createArea", null);
__decorate([
    (0, common_1.Get)('tables'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "tables", null);
__decorate([
    (0, common_1.Post)('tables'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, restaurant_dto_1.TableDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "createTable", null);
__decorate([
    (0, common_1.Put)('tables/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.TableDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "updateTable", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, restaurant_dto_1.QueryRestaurantOrdersDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "get", null);
__decorate([
    (0, common_1.Post)('orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, restaurant_dto_1.CreateOrderDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "create", null);
__decorate([
    (0, common_1.Put)('orders/:id/lines'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.OrderLinesDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "setLines", null);
__decorate([
    (0, common_1.Post)('orders/:id/send'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.SendToKitchenDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "send", null);
__decorate([
    (0, common_1.Post)('orders/:id/transfer'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.TransferTableDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "transfer", null);
__decorate([
    (0, common_1.Post)('orders/:id/split'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.SplitOrderDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "split", null);
__decorate([
    (0, common_1.Post)('orders/:id/merge'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.MergeOrderDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "merge", null);
__decorate([
    (0, common_1.Post)('orders/:id/pay'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.PayOrderDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "pay", null);
__decorate([
    (0, common_1.Post)('orders/:id/settle'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "settle", null);
__decorate([
    (0, common_1.Post)('orders/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.CancelRestaurantOrderDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "cancel", null);
__decorate([
    (0, common_1.Get)('kitchen'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "kitchen", null);
__decorate([
    (0, common_1.Post)('tickets/:id/status'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.kitchen'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, restaurant_dto_1.TicketStatusDto]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "ticketStatus", null);
__decorate([
    (0, common_1.Get)('integrations/pos-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('restaurant.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], RestaurantController.prototype, "forPosOrder", null);
exports.RestaurantController = RestaurantController = __decorate([
    (0, common_1.Controller)('restaurant'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.RestaurantActiveGuard),
    __metadata("design:paramtypes", [restaurant_service_1.RestaurantService])
], RestaurantController);
//# sourceMappingURL=restaurant.controller.js.map