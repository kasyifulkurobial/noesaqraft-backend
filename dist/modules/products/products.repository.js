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
exports.ProductsRepository = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
let ProductsRepository = class ProductsRepository {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async count(where) {
        return this.prisma.product.count({ where });
    }
    async findMany(options) {
        return this.prisma.product.findMany({
            where: options.where,
            skip: options.skip,
            take: options.take,
            orderBy: options.orderBy,
            include: {
                category: {
                    select: { id: true, name: true, code: true },
                },
                baseUom: {
                    select: { id: true, name: true, symbol: true, categoryId: true },
                },
                purchaseUom: {
                    select: { id: true, name: true, symbol: true, categoryId: true },
                },
            },
        });
    }
    async findById(tenantId, companyId, id) {
        return this.prisma.product.findFirst({
            where: { id, tenantId, companyId },
            include: {
                category: {
                    select: {
                        id: true,
                        companyId: true,
                        name: true,
                        code: true,
                        parentId: true,
                        costingMethod: true,
                        valuationMode: true,
                        isActive: true,
                        createdAt: true,
                        updatedAt: true,
                    },
                },
                baseUom: {
                    include: { category: true },
                },
                purchaseUom: {
                    include: { category: true },
                },
                saleTaxCode: {
                    select: { id: true, name: true },
                },
                purchaseTaxCode: {
                    select: { id: true, name: true },
                },
            },
        });
    }
    async findBySku(companyId, sku, excludeId) {
        return this.prisma.product.findFirst({
            where: {
                companyId,
                internalReference: sku,
                ...(excludeId ? { NOT: { id: excludeId } } : {}),
            },
            select: { id: true, name: true, internalReference: true },
        });
    }
    async findByBarcode(companyId, barcode, excludeId) {
        return this.prisma.product.findFirst({
            where: {
                companyId,
                barcode,
                ...(excludeId ? { NOT: { id: excludeId } } : {}),
            },
            select: { id: true, name: true, barcode: true },
        });
    }
    async create(data) {
        return this.prisma.product.create({
            data,
            include: {
                category: true,
                baseUom: true,
                purchaseUom: true,
            },
        });
    }
    async update(id, data) {
        return this.prisma.product.update({
            where: { id },
            data,
            include: {
                category: true,
                baseUom: true,
                purchaseUom: true,
            },
        });
    }
    async setActiveState(id, isActive, userId) {
        return this.prisma.product.update({
            where: { id },
            data: {
                isActive,
                updatedById: userId,
            },
        });
    }
};
exports.ProductsRepository = ProductsRepository;
exports.ProductsRepository = ProductsRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], ProductsRepository);
//# sourceMappingURL=products.repository.js.map