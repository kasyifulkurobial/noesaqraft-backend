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
Object.defineProperty(exports, "__esModule", { value: true });
exports.MergeOrderDto = exports.SplitOrderDto = exports.SplitLineDto = exports.TransferTableDto = exports.QueryRestaurantOrdersDto = exports.CancelRestaurantOrderDto = exports.PayOrderDto = exports.TicketStatusDto = exports.SendToKitchenDto = exports.OrderLinesDto = exports.OrderLineInputDto = exports.CreateOrderDto = exports.TableDto = exports.AreaDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const pos_dto_1 = require("../../pos/dto/pos.dto");
const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
class AreaDto {
    name;
    sequence;
}
exports.AreaDto = AreaDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(60),
    __metadata("design:type", String)
], AreaDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], AreaDto.prototype, "sequence", void 0);
class TableDto {
    areaId;
    name;
    capacity;
    isActive;
}
exports.TableDto = TableDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose an area' }),
    __metadata("design:type", String)
], TableDto.prototype, "areaId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1, { message: 'Enter the table name' }),
    (0, class_validator_1.MaxLength)(30),
    __metadata("design:type", String)
], TableDto.prototype, "name", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1, { message: 'The capacity must be at least 1' }),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], TableDto.prototype, "capacity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], TableDto.prototype, "isActive", void 0);
class CreateOrderDto {
    type;
    registerId;
    tableId;
    guestCount;
    customerName;
}
exports.CreateOrderDto = CreateOrderDto;
__decorate([
    (0, class_validator_1.IsIn)(['DINE_IN', 'TAKEAWAY']),
    __metadata("design:type", String)
], CreateOrderDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose a register' }),
    __metadata("design:type", String)
], CreateOrderDto.prototype, "registerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateOrderDto.prototype, "tableId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], CreateOrderDto.prototype, "guestCount", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", Object)
], CreateOrderDto.prototype, "customerName", void 0);
class OrderLineInputDto {
    id;
    productId;
    quantity;
    note;
}
exports.OrderLineInputDto = OrderLineInputDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], OrderLineInputDto.prototype, "id", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid menu item' }),
    __metadata("design:type", String)
], OrderLineInputDto.prototype, "productId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)(QTY),
    (0, class_validator_1.Min)(0.0001, { message: 'The quantity must be greater than 0' }),
    (0, class_validator_1.Max)(1000),
    __metadata("design:type", Number)
], OrderLineInputDto.prototype, "quantity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", Object)
], OrderLineInputDto.prototype, "note", void 0);
class OrderLinesDto {
    version;
    lines;
}
exports.OrderLinesDto = OrderLinesDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], OrderLinesDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => OrderLineInputDto),
    __metadata("design:type", Array)
], OrderLinesDto.prototype, "lines", void 0);
class SendToKitchenDto {
    version;
    sendKey;
}
exports.SendToKitchenDto = SendToKitchenDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], SendToKitchenDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid send key' }),
    __metadata("design:type", String)
], SendToKitchenDto.prototype, "sendKey", void 0);
class TicketStatusDto {
    version;
    status;
}
exports.TicketStatusDto = TicketStatusDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], TicketStatusDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['PREPARING', 'READY', 'SERVED', 'CANCELLED']),
    __metadata("design:type", String)
], TicketStatusDto.prototype, "status", void 0);
class PayOrderDto {
    version;
    customerId;
    couponCode;
    loyaltyPointsSpent;
    sessionId;
    payments;
}
exports.PayOrderDto = PayOrderDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], PayOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], PayOrderDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(50),
    __metadata("design:type", Object)
], PayOrderDto.prototype, "couponCode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], PayOrderDto.prototype, "loyaltyPointsSpent", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Choose a session' }),
    __metadata("design:type", String)
], PayOrderDto.prototype, "sessionId", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1),
    (0, class_validator_1.ArrayMaxSize)(5),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => pos_dto_1.CheckoutPaymentDto),
    __metadata("design:type", Array)
], PayOrderDto.prototype, "payments", void 0);
class CancelRestaurantOrderDto {
    version;
    reason;
}
exports.CancelRestaurantOrderDto = CancelRestaurantOrderDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CancelRestaurantOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The reason needs at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], CancelRestaurantOrderDto.prototype, "reason", void 0);
class QueryRestaurantOrdersDto {
    status;
    page;
    limit;
}
exports.QueryRestaurantOrdersDto = QueryRestaurantOrdersDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['OPEN', 'PAID', 'CANCELLED']),
    __metadata("design:type", String)
], QueryRestaurantOrdersDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryRestaurantOrdersDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryRestaurantOrdersDto.prototype, "limit", void 0);
class TransferTableDto {
    version;
    tableId;
}
exports.TransferTableDto = TransferTableDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], TransferTableDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], TransferTableDto.prototype, "tableId", void 0);
class SplitLineDto {
    lineId;
    quantity;
}
exports.SplitLineDto = SplitLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], SplitLineDto.prototype, "lineId", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 4 }),
    (0, class_validator_1.Min)(0.0001),
    __metadata("design:type", Number)
], SplitLineDto.prototype, "quantity", void 0);
class SplitOrderDto {
    version;
    mode;
    lines;
    parts;
}
exports.SplitOrderDto = SplitOrderDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], SplitOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['LINES', 'EQUAL']),
    __metadata("design:type", String)
], SplitOrderDto.prototype, "mode", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => SplitLineDto),
    (0, class_validator_1.ArrayMaxSize)(300),
    __metadata("design:type", Array)
], SplitOrderDto.prototype, "lines", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(2),
    (0, class_validator_1.Max)(10),
    __metadata("design:type", Number)
], SplitOrderDto.prototype, "parts", void 0);
class MergeOrderDto {
    version;
    sourceId;
}
exports.MergeOrderDto = MergeOrderDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], MergeOrderDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], MergeOrderDto.prototype, "sourceId", void 0);
//# sourceMappingURL=restaurant.dto.js.map